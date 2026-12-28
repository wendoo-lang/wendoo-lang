import type { BrainDef, Vector2 } from "@wendoo/core/app";
import { Scene } from "phaser";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPES, type ArchetypePhysicsConfig } from "@/brain/archetypes";
import type { Blip } from "@/brain/blip";
import { BLIP_RADIUS } from "@/brain/blip";
import { type BrainLoadFailure, toBrainLoadFailure } from "@/brain/brain-load-failure";
import { Engine } from "@/brain/engine";
import type { ScoreSnapshot } from "@/brain/score";
import {
  actorBodyOptions,
  actorBodyRadiusBeforeScale,
  blipBodyOptions,
  blipCollisionFilter,
  CollisionCategory,
  obstacleBodyOptions,
  randomFacing,
  randomSpawnPosition,
  WALL_THICKNESS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type WorldRandom,
} from "@/brain/world-definition";
import { takeGamePicture } from "@/game/game-picture";
import { STORE_REGISTRY_KEY } from "@/game/main";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";
/**
 * Registry key where `StartGame` stores its brain-state callback.
 * Playground reads this to notify React without an EventBus.
 */
export const SCENE_BRAIN_STATE_KEY = "__onSceneBrainState";

/**
 * What the {@link SCENE_BRAIN_STATE_KEY} callback receives each time the
 * scene's brain availability changes.
 */
export interface SceneBrainState {
  /** The running scene. Live and interactive whether or not brains loaded. */
  scene: Playground;
  /**
   * Whether the scene can supply a brain def right now. False while a load is
   * in flight, after a load failed, and from the moment a project switch tears
   * the engine down until the next load resolves.
   */
  brainsLoaded: boolean;
  /**
   * Why the archetype brains could not be loaded, or undefined when they
   * loaded. While it is set the scene spawns no actors and holds no brain to
   * edit.
   */
  brainLoadFailure?: BrainLoadFailure;
}

/** The scene's world-construction draws, taken from the renderer's unseeded RNG. */
const sceneRandom: WorldRandom = {
  int: (min: number, max: number) => Phaser.Math.Between(min, max),
  unit: () => Phaser.Math.FloatBetween(0, 1),
};

type ObstacleBody = MatterJS.BodyType & { _obstacleSize: { width: number; height: number } };

export class Playground extends Scene {
  private engine: Engine;
  private gameplayPaused: boolean = false;
  private withdrawPictureSource?: () => void;
  private unsubProjectUnloading?: () => void;
  private unsubProjectLoaded?: () => void;
  private unsubExternalProjectData?: () => void;
  private obstacleBodies: ObstacleBody[] = [];
  /** Matter world whose steps drive the gameplay, from `create` until the scene shuts down. */
  private steppedWorld?: Phaser.Physics.Matter.World;

  constructor() {
    super("Playground");
  }

  create() {
    // scene.restart() re-runs create() on the same Scene instance, so any
    // class fields populated below would otherwise accumulate across reloads.
    this.obstacleBodies = [];

    // Set physics world bounds (creates boundary walls)
    this.matter.world.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT, WALL_THICKNESS, true, true, true, true);

    // Create Actor textures
    const createActorTexture = (archetype: Archetype, config: ArchetypePhysicsConfig) => {
      const graphics = this.add.graphics();
      graphics.fillStyle(config.color, 1);
      graphics.fillCircle(config.radius, config.radius, config.radius);
      if (archetype !== "plant") {
        // eyes near the front to indicate orientation
        graphics.fillStyle(0xffffff, 1);
        graphics.fillCircle(2 * config.radius - 7.2, config.radius - 4.5, 5);
        graphics.fillCircle(2 * config.radius - 7.2, config.radius + 4.5, 5);
        graphics.fillStyle(0x000000, 1);
        graphics.fillCircle(2 * config.radius - 5, config.radius - 3.6, 1.5);
        graphics.fillCircle(2 * config.radius - 5, config.radius + 3.6, 1.5);
      }
      graphics.generateTexture(`tex_${archetype}`, config.radius * 2, config.radius * 2);
      graphics.destroy();
    };

    // Create textures for all archetypes using their configs
    Object.entries(ARCHETYPES).forEach(([archetype, config]) => {
      createActorTexture(archetype as Archetype, config.physics);
    });

    // Create blip (projectile) texture -- small white circle
    {
      const g = this.add.graphics();
      g.fillStyle(0xffffff, 1);
      g.fillCircle(BLIP_RADIUS, BLIP_RADIUS, BLIP_RADIUS);
      g.generateTexture("tex_blip", BLIP_RADIUS * 2, BLIP_RADIUS * 2);
      g.destroy();
    }

    // Create the project's static obstacles.
    const store = this.game.registry.get(STORE_REGISTRY_KEY) as EcosimEnvironmentStore;
    const brownColor = 0x6c757d;

    for (const { x, y, width, height, rotation = 0 } of store.getObstacles()) {
      const rect = this.add.rectangle(x, y, width, height, brownColor, 0.8);
      const obstacleGO = this.matter.add.gameObject(rect, {
        shape: { type: "rectangle", width, height },
        ...obstacleBodyOptions(rotation),
      }) as Phaser.GameObjects.Rectangle & { body: MatterJS.BodyType };

      // Construct dynamic so Matter computes a real mass/inertia from
      // density*area, then freeze. If we constructed static, the dynamic
      // properties would be zeroed and a later setStatic(false) on drag
      // would leave the body with bad mass/inertia (NaN propagates and
      // the visual disappears).
      const obstacleBody = obstacleGO.body as ObstacleBody;
      obstacleBody._obstacleSize = { width, height };
      this.matter.body.setStatic(obstacleBody, true);
      this.obstacleBodies.push(obstacleBody);
    }

    this.engine = new Engine(this, this.obstacleBodies, store);

    // Pointer drag for actors and obstacles. The pointer
    // constraint is a soft spring (low stiffness, zero angularStiffness)
    // so pulling a body by its corner generates real torque and rotates
    // it like a box dragged across a floor. Per-body drag-time tweaks
    // (density boost for heft, frictionAir for ground-friction-style
    // damping) are applied on DRAG_START and restored on DRAG_END.
    const DRAG_DENSITY = 0.05;
    const DRAG_FRICTION_AIR = 0.4;
    const dragOriginals = new Map<MatterJS.BodyType, { density: number; frictionAir: number }>();

    this.matter.add.pointerConstraint({
      stiffness: 0.05,
      damping: 0.1,
      angularStiffness: 0,
      collisionFilter: {
        category: CollisionCategory.Wall,
        mask: CollisionCategory.Wall | CollisionCategory.Actor,
        group: 0,
      },
    } as Phaser.Types.Physics.Matter.MatterConstraintConfig);

    this.matter.world.on("dragstart", (body: MatterJS.BodyType) => {
      if ("_obstacleSize" in body) {
        // Obstacle was static; flip dynamic so the constraint can move it.
        this.matter.body.setStatic(body, false);
      }
      dragOriginals.set(body, { density: body.density, frictionAir: body.frictionAir });
      this.matter.body.setDensity(body, DRAG_DENSITY);
      body.frictionAir = DRAG_FRICTION_AIR;
      const actor = this.lookupActorByBody(body);
      if (actor) actor.isBeingDragged = true;
    });

    this.matter.world.on("dragend", (body: MatterJS.BodyType) => {
      const orig = dragOriginals.get(body);
      if (orig) {
        this.matter.body.setDensity(body, orig.density);
        body.frictionAir = orig.frictionAir;
        dragOriginals.delete(body);
      }
      const isObstacle = "_obstacleSize" in body;
      if (isObstacle) {
        this.matter.body.setStatic(body, true);
        this.persistObstacles();
      } else {
        //this.matter.body.setAngularVelocity(body, 0);
        //this.matter.body.setVelocity(body, { x: 0, y: 0 });
        const actor = this.lookupActorByBody(body);
        if (actor) {
          actor.isBeingDragged = false;
          if (actor.plantComp?.springAnchor) {
            actor.plantComp.springAnchor.x = body.position.x;
            actor.plantComp.springAnchor.y = body.position.y;
          }
        }
      }
    });

    this.withdrawPictureSource = store.setPictureSource(() => this.takePicture());
    this.unsubProjectUnloading = store.onProjectUnloading((reason) => {
      // The world is about to go, so its picture is taken first.
      if (reason !== "deleted") void store.saveProjectPicture();
      this.engine.shutdown();
      this.reportBrainState();
    });
    this.unsubProjectLoaded = store.onProjectLoaded(() => {
      this.engine.shutdown();
      this.reportBrainState();
      // Wait for the store to finish reloading project app data (obstacles,
      // desired counts) before restarting the scene. Otherwise create() may
      // run with stale cached data from the previous project.
      void store.waitForProjectDataReload().then(() => {
        // The game may have been destroyed meanwhile.
        if (this.unsubProjectLoaded) this.scene.restart();
      });
    });
    this.unsubExternalProjectData = store.onExternalProjectDataChange((change) => {
      if (change.obstaclesChanged) {
        this.engine.shutdown();
        this.reportBrainState();
        this.scene.restart();
        return;
      }
      for (const archetype of change.brains) {
        this.engine.reloadBrain(archetype).catch((err: unknown) => {
          console.error(`Failed to reload the ${archetype} brain:`, err);
        });
      }
    });

    // Set up Matter collision events -- handle both initial contact and
    // ongoing contact so bump sensors fire every frame while actors overlap
    const handleCollisionPairs = (pairs: Phaser.Types.Physics.Matter.MatterCollisionPair[]) => {
      if (this.gameplayPaused) return;
      for (const pair of pairs) {
        const bodyA = pair.bodyA;
        const bodyB = pair.bodyB;

        // Check if both bodies belong to actors (have actorId in gameObject data)
        const spriteA = bodyA.gameObject as Phaser.Physics.Matter.Sprite | null;
        const spriteB = bodyB.gameObject as Phaser.Physics.Matter.Sprite | null;

        if (spriteA?.data && spriteB?.data) {
          const actorIdA = spriteA.data.get("actorId");
          const actorIdB = spriteB.data.get("actorId");
          const blipIdA = spriteA.data.get("blipId");
          const blipIdB = spriteB.data.get("blipId");

          // Blip-Actor collision
          if (blipIdA !== undefined && actorIdB !== undefined) {
            this.engine.handleBlipActorCollision(blipIdA, actorIdB);
          } else if (blipIdB !== undefined && actorIdA !== undefined) {
            this.engine.handleBlipActorCollision(blipIdB, actorIdA);
          } else if (actorIdA !== undefined && actorIdB !== undefined) {
            // Actor-Actor collision
            this.engine.handleActorCollision(actorIdA, actorIdB);
          }
        } else {
          // One body may be a wall. Check for blip-wall collisions.
          if (spriteA?.data) {
            const blipId = spriteA.data.get("blipId");
            if (blipId !== undefined) this.engine.handleBlipWallCollision(blipId);
          }
          if (spriteB?.data) {
            const blipId = spriteB.data.get("blipId");
            if (blipId !== undefined) this.engine.handleBlipWallCollision(blipId);
          }
        }
      }
    };

    this.matter.world.on("collisionstart", (event: Phaser.Physics.Matter.Events.CollisionStartEvent) => {
      handleCollisionPairs(event.pairs);
    });

    this.matter.world.on("collisionactive", (event: Phaser.Physics.Matter.Events.CollisionActiveEvent) => {
      handleCollisionPairs(event.pairs);
    });

    this.engine.start();

    this.steppedWorld = this.matter.world;
    this.steppedWorld.on("beforeupdate", this.tickGameplay, this);

    // Each scene.restart() builds a new Matter world, whose time scale is 1.
    this.setTimeSpeed(store.getUiPreferences().timeScale);

    // Clean up when the scene restarts, and when the game is destroyed, which
    // emits no "shutdown".
    this.events.once("shutdown", this.shutdown, this);
    this.events.once("destroy", this.shutdown, this);

    // Pause update loop until async brain loading finishes
    this.scene.pause();
    const { engine } = this;
    engine.loadBrains().then(
      () => {
        if (engine.isShutdown) return;
        this.scene.resume();
        this.reportBrainState();
      },
      (err) => {
        if (engine.isShutdown) return;
        console.error("Failed to load brains:", err);
        this.scene.resume();
        this.reportBrainState(toBrainLoadFailure(err));
      }
    );
  }

  /**
   * Push this scene's brain availability, read from the engine, to the
   * {@link SCENE_BRAIN_STATE_KEY} callback. Does nothing when no callback is
   * registered.
   *
   * @param brainLoadFailure Why the last load failed, when it did.
   */
  private reportBrainState(brainLoadFailure?: BrainLoadFailure): void {
    const onBrainState = this.registry.get(SCENE_BRAIN_STATE_KEY) as ((state: SceneBrainState) => void) | undefined;
    onBrainState?.({ scene: this, brainsLoaded: this.engine.hasLoadedBrains, brainLoadFailure });
  }

  private shutdown() {
    this.events.off("shutdown", this.shutdown, this);
    this.events.off("destroy", this.shutdown, this);
    this.withdrawPictureSource?.();
    this.withdrawPictureSource = undefined;
    this.unsubProjectUnloading?.();
    this.unsubProjectUnloading = undefined;
    this.unsubProjectLoaded?.();
    this.unsubProjectLoaded = undefined;
    this.unsubExternalProjectData?.();
    this.unsubExternalProjectData = undefined;
    // The scene has let go of `this.matter.world` when the game is destroyed.
    this.steppedWorld?.off("beforeupdate", this.tickGameplay, this);
    this.steppedWorld = undefined;
    this.engine.shutdown();
  }

  /**
   * A picture of the world as it stands, or undefined when there is none to
   * take: the brains are loading or failed to load, no tick has spawned
   * anything yet, or the world was torn down.
   */
  private takePicture(): string | undefined {
    const hasAppeared = this.engine.hasLoadedBrains && this.engine.tickCount > 0;
    return hasAppeared ? takeGamePicture(this.game) : undefined;
  }

  /**
   * Run one gameplay tick ahead of the physics step about to be taken, over
   * the step's own `delta`: milliseconds of simulation time, the world's time
   * scale included. A screen refresh takes any number of steps, zero included.
   */
  private tickGameplay({ timestamp, delta }: { timestamp: number; delta: number }): void {
    if (this.gameplayPaused) return;
    this.engine.tick(timestamp, delta);
  }

  /** Redraw what follows the actors, once for each screen refresh. */
  update(): void {
    this.engine.placeChatBubbles();

    // Update sprite tints to reflect each actor's current energy level.
    this.engine.updateEnergyVisuals();

    // Always update debug vision cones (clears them when debug is off)
    this.engine.drawDebugVisionCones();
  }

  private lookupActorByBody(body: MatterJS.BodyType): Actor | undefined {
    const sprite = body.gameObject as Phaser.Physics.Matter.Sprite | null;
    const actorId = sprite?.data?.get("actorId");
    if (typeof actorId !== "number") return undefined;
    return this.engine.getActorById(actorId);
  }

  private persistObstacles(): void {
    const store = this.game.registry.get(STORE_REGISTRY_KEY) as EcosimEnvironmentStore;
    store.setObstacles(
      this.obstacleBodies.map((b) => ({
        x: b.position.x,
        y: b.position.y,
        width: b._obstacleSize.width,
        height: b._obstacleSize.height,
        rotation: b.angle,
      }))
    );
  }

  /** A spawn position inside the world bounds that clears every obstacle by `radius` pixels. */
  public randomPositionWithinBounds(radius?: number): Vector2 {
    return randomSpawnPosition(sceneRandom, this.obstacleBodies, radius);
  }

  public spawn(actor: Actor): Phaser.Physics.Matter.Sprite {
    const config = ARCHETYPES[actor.archetype].physics;
    const pos = this.randomPositionWithinBounds(config.radius);
    const textureKey = `tex_${actor.archetype}`;

    // Create a Matter sprite with a circular body
    const sprite = this.matter.add.sprite(pos.X, pos.Y, textureKey, undefined, {
      shape: {
        type: "circle",
        radius: actorBodyRadiusBeforeScale(config),
      },
      ...actorBodyOptions(config),
    });

    sprite.setScale(config.scale);

    // Set initial random facing direction
    sprite.setRotation(randomFacing(sceneRandom));

    // Configure spring anchor if archetype uses it
    if (actor.plantComp) {
      actor.plantComp.springAnchor = { x: pos.X, y: pos.Y };
    }

    sprite.setDataEnabled();
    sprite.data.set("actorId", actor.actorId);

    // Create debug graphics for this actor
    actor.debugGraphics = this.add.graphics();
    actor.debugGraphics.setDepth(-1); // Render below actors

    // Create health bar graphics, rendered above actors
    actor.healthBarGfx = this.add.graphics();
    actor.healthBarGfx.setDepth(2);

    return sprite;
  }

  /**
   * Activate a pooled blip at the given position with initial velocity.
   * If the blip does not yet have a sprite, one is created; otherwise
   * the existing sprite is repositioned and re-enabled.
   *
   * Blip bodies are **sensors** -- they trigger collision callbacks
   * without participating in the constraint solver, which keeps the
   * Matter.js step cheap even with thousands of active blips.
   */
  public activateBlip(blip: Blip, x: number, y: number, velX: number, velY: number): void {
    if (!blip.sprite) {
      // First activation -- create the sprite once; it will be reused.
      const sprite = this.matter.add.sprite(x, y, "tex_blip", undefined, {
        shape: { type: "circle", radius: BLIP_RADIUS },
        ...blipBodyOptions(),
      });

      sprite.setScale(1);
      sprite.setFixedRotation();

      sprite.setDataEnabled();
      blip.sprite = sprite;
    } else {
      // Reuse existing sprite -- reposition and re-enable
      const body = blip.sprite.body as MatterJS.BodyType;
      const filter = blipCollisionFilter();
      body.collisionFilter.category = filter.category;
      body.collisionFilter.mask = filter.mask;
      blip.sprite.setPosition(x, y);
      blip.sprite.setVisible(true);
      blip.sprite.setActive(true);
    }

    blip.sprite.data.set("blipId", blip.blipId);
    blip.sprite.setVelocity(velX, velY);
  }

  // Method to toggle physics debug mode
  toggleDebugMode() {
    if (this.matter.world.drawDebug) {
      this.matter.world.debugGraphic.clear();
      this.matter.world.drawDebug = false;
    } else {
      this.matter.world.createDebugGraphic();
      this.matter.world.drawDebug = true;
      this.matter.world.debugConfig.showPositions = false;
    }
  }

  setPaused(paused: boolean) {
    this.gameplayPaused = paused;
  }

  /** Set how much simulation time each physics step, and the gameplay tick ahead of it, covers: 1 is real time. */
  setTimeSpeed(speed: number) {
    this.matter.world.engine.timing.timeScale = speed;
  }

  /**
   * The archetype's current brain def, or undefined while the scene's engine
   * is still loading brains. A scene restart puts the engine back into that
   * state.
   */
  getBrainDef(archetype: Archetype): BrainDef | undefined {
    return this.engine.getBrainDef(archetype);
  }

  /**
   * Replace the archetype's brain def and push it onto every live actor of
   * that archetype. Does nothing while the engine is still loading brains.
   */
  updateBrainDef(archetype: Archetype, newBrainDef: BrainDef) {
    this.engine.updateBrainDef(archetype, newBrainDef);
  }

  getScoreSnapshot(): ScoreSnapshot {
    return this.engine.getScoreSnapshot();
  }

  setDesiredCount(archetype: Archetype, count: number): void {
    this.engine.setDesiredCount(archetype, count);
  }

  getDesiredCount(archetype: Archetype): number {
    return this.engine.getDesiredCount(archetype);
  }
}
