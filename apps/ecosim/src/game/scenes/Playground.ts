import type { BrainDef, Vector2 } from "@wendoo/core/app";
import { Scene } from "phaser";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES, ARCHETYPES, type ArchetypePhysicsConfig } from "@/brain/archetypes";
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
import { EnergyGauge } from "@/game/energy-gauge";
import { takeGamePicture } from "@/game/game-picture";
import { Ground } from "@/game/ground";
import { STORE_REGISTRY_KEY } from "@/game/main";
import { ObstacleBlock } from "@/game/obstacle-block";
import { scaleBrightness } from "@/lib/color";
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

/** Where the light on the creatures comes from: up, and a little to the right. In radians, as Phaser turns. */
const LIGHT_ANGLE = -Math.PI / 2 + 0.55;
/** How far toward the light the lit circle of a body is moved, as a part of the body's radius. */
const LIT_CIRCLE_SHIFT = 0.3;
/** Brightness of the shaded part of a body, as a part of the body color's own. */
const SHADE_BRIGHTNESS = 0.72;

/**
 * Side in pixels of the texture a circle is drawn on, a body, its eyes or a
 * blip. It has more pixels than the largest canvas shows any of them with. A
 * power of two, the only sizes a browser makes the smaller copies for that keep
 * a texture smooth where it is shown much smaller.
 */
const TEXTURE_SIZE = 128;
/** Clear space in a texture around the circle, in units of the circle's radius. */
const TEXTURE_MARGIN = 1;
/** Pixels of the texture to one unit of the radius of a circle of `radius`. */
const textureDensity = (radius: number) => TEXTURE_SIZE / (2 * (radius + TEXTURE_MARGIN));

/** Texture of a kind's body, drawn upright. */
const bodyTextureKey = (archetype: Archetype) => `tex_${archetype}_body`;
/** Texture of a kind's eyes, facing right. Blank for a plant. */
const eyesTextureKey = (archetype: Archetype) => `tex_${archetype}_eyes`;

/**
 * Draw a body in the square from (0, 0) of side `2 * radius`: the part of its
 * circle inside an equal circle moved toward the light in `color`, and the
 * crescent left over in a darker tone.
 */
function drawBody(graphics: Phaser.GameObjects.Graphics, { radius, color }: ArchetypePhysicsConfig): void {
  const shift = radius * LIT_CIRCLE_SHIFT;
  // The two circles cross at this angle to either side of the light.
  const tip = Math.acos(shift / 2 / radius);

  // The rim in the shade, closed by the straight line between the crossings.
  // The lit part covers that line.
  graphics.fillStyle(scaleBrightness(color, SHADE_BRIGHTNESS), 1);
  graphics.beginPath();
  graphics.arc(radius, radius, radius, LIGHT_ANGLE + tip, LIGHT_ANGLE - tip + 2 * Math.PI);
  graphics.fillPath();

  // The rim in the light, then the edge of the moved circle back across the body.
  const litX = radius + shift * Math.cos(LIGHT_ANGLE);
  const litY = radius + shift * Math.sin(LIGHT_ANGLE);
  graphics.fillStyle(color, 1);
  graphics.beginPath();
  graphics.arc(radius, radius, radius, LIGHT_ANGLE - tip, LIGHT_ANGLE + tip);
  graphics.arc(litX, litY, radius, LIGHT_ANGLE + Math.PI - tip, LIGHT_ANGLE + Math.PI + tip);
  graphics.fillPath();
}

/** Draw the eyes over a body of `radius` drawn by {@link drawBody}, near the front to show which way it faces. */
function drawEyes(graphics: Phaser.GameObjects.Graphics, radius: number): void {
  graphics.fillStyle(0xffffff, 1);
  graphics.fillCircle(2 * radius - 7.2, radius - 4.5, 5);
  graphics.fillCircle(2 * radius - 7.2, radius + 4.5, 5);
  graphics.fillStyle(0x000000, 1);
  graphics.fillCircle(2 * radius - 5, radius - 3.6, 1.5);
  graphics.fillCircle(2 * radius - 5, radius + 3.6, 1.5);
}

type ObstacleBody = MatterJS.BodyType & { _obstacleSize: { width: number; height: number } };

export class Playground extends Scene {
  private engine: Engine;
  private ground: Ground;
  private gameplayPaused: boolean = false;
  private withdrawPictureSource?: () => void;
  private unsubProjectUnloading?: () => void;
  private unsubProjectLoaded?: () => void;
  private unsubExternalProjectData?: () => void;
  private obstacleBodies: ObstacleBody[] = [];
  private obstacleBlocks: ObstacleBlock[] = [];
  /**
   * The body image of each living creature, by the sprite it belongs to. The
   * sprite carries the physics and the eyes and turns; the image stays upright,
   * so its shade is always at the bottom.
   */
  private readonly bodyImages = new Map<Phaser.Physics.Matter.Sprite, Phaser.GameObjects.Image>();
  /** Matter world whose steps drive the gameplay, from `create` until the scene shuts down. */
  private steppedWorld?: Phaser.Physics.Matter.World;

  constructor() {
    super("Playground");
  }

  create() {
    // scene.restart() re-runs create() on the same Scene instance, so any
    // class fields populated below would otherwise accumulate across reloads.
    this.obstacleBodies = [];
    this.obstacleBlocks = [];

    this.cameras.main.setOrigin(0, 0);
    this.fitCamera();
    this.scale.on("resize", this.fitCamera, this);

    this.ground = new Ground(this);

    // Set physics world bounds (creates boundary walls)
    this.matter.world.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT, WALL_THICKNESS, true, true, true, true);

    for (const archetype of ARCHETYPE_NAMES) {
      const { physics } = ARCHETYPES[archetype];
      const { radius } = physics;
      this.createTexture(bodyTextureKey(archetype), radius, (graphics) => drawBody(graphics, physics));
      this.createTexture(eyesTextureKey(archetype), radius, (graphics) => {
        if (archetype !== "plant") drawEyes(graphics, radius);
      });
    }

    // Blip (projectile) -- small white circle
    this.createTexture("tex_blip", BLIP_RADIUS, (graphics) => {
      graphics.fillStyle(0xffffff, 1);
      graphics.fillCircle(BLIP_RADIUS, BLIP_RADIUS, BLIP_RADIUS);
    });

    // Create the project's static obstacles.
    const store = this.game.registry.get(STORE_REGISTRY_KEY) as EcosimEnvironmentStore;
    for (const { x, y, width, height, rotation = 0 } of store.getObstacles()) {
      const block = new ObstacleBlock(this, { x, y, width, height, rotation });
      this.obstacleBlocks.push(block);
      this.matter.add.gameObject(block.top, {
        shape: { type: "rectangle", width, height },
        ...obstacleBodyOptions(rotation),
      });

      // Construct dynamic so Matter computes a real mass/inertia from
      // density*area, then freeze. If we constructed static, the dynamic
      // properties would be zeroed and a later setStatic(false) on drag
      // would leave the body with bad mass/inertia (NaN propagates and
      // the visual disappears).
      const obstacleBody = block.top.body as ObstacleBody;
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

  /** Have the camera show the world, 1 unit to a world pixel, on the whole of the canvas. */
  private fitCamera(): void {
    const camera = this.cameras.main;
    camera.setZoom(this.scale.width / WORLD_WIDTH);
    // A drag asks the camera where the pointer is before the next frame is drawn.
    camera.preRender();
  }

  /**
   * Create the texture of a circle of `radius` from what `draw` draws in the
   * square from (0, 0) of side `2 * radius`. Show it at `1 / textureDensity(radius)`
   * for its size in the world. Textures outlive a scene restart, so one that
   * exists is kept.
   */
  private createTexture(key: string, radius: number, draw: (graphics: Phaser.GameObjects.Graphics) => void): void {
    if (this.textures.exists(key)) return;
    const graphics = this.add.graphics();
    const density = textureDensity(radius);
    graphics.scaleCanvas(density, density);
    graphics.translateCanvas(TEXTURE_MARGIN, TEXTURE_MARGIN);
    draw(graphics);
    graphics.generateTexture(key, TEXTURE_SIZE, TEXTURE_SIZE);
    graphics.destroy();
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
    this.scale.off("resize", this.fitCamera, this);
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

  /**
   * Move the ground and redraw what follows the obstacles and the actors, once
   * for each screen refresh, after its physics steps and before it is drawn.
   */
  update(_time: number, delta: number): void {
    if (!this.gameplayPaused) this.ground.advance(delta, this.matter.world.engine.timing.timeScale);

    for (const block of this.obstacleBlocks) block.follow();
    for (const [sprite, image] of this.bodyImages) image.setPosition(sprite.x, sprite.y);

    this.engine.placeChatBubbles(this.cameras.main.zoom);

    this.engine.updateEnergyGauges(delta);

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

  /**
   * Add a Matter sprite with a circular body of `radius`, body and picture then
   * scaled by `scale`. `key` names a texture made by {@link createTexture}.
   * Leave the scale of the sprite as it is: `setScale` would take the density of
   * the texture for a size of the body.
   */
  private addCircleSprite(
    x: number,
    y: number,
    key: string,
    radius: number,
    scale: number,
    options: Phaser.Types.Physics.Matter.MatterBodyConfig
  ): Phaser.Physics.Matter.Sprite {
    // Scaled before it has a body, so the density of the texture does not reach the body.
    const picture = this.add.sprite(x, y, key).setScale(scale / textureDensity(radius));
    const shape = { type: "circle", radius };
    const sprite = this.matter.add.gameObject(picture, { ...options, shape }) as Phaser.Physics.Matter.Sprite;
    this.matter.body.scale(sprite.body as MatterJS.BodyType, scale, scale);
    return sprite;
  }

  public spawn(actor: Actor): Phaser.Physics.Matter.Sprite {
    const config = ARCHETYPES[actor.archetype].physics;
    const pos = this.randomPositionWithinBounds(config.radius);

    // Made right before the sprite, so it lies under its own eyes and over every earlier creature.
    const bodyImage = this.add.image(pos.X, pos.Y, bodyTextureKey(actor.archetype));
    bodyImage.setScale(config.scale / textureDensity(config.radius));

    const sprite = this.addCircleSprite(
      pos.X,
      pos.Y,
      eyesTextureKey(actor.archetype),
      actorBodyRadiusBeforeScale(config),
      config.scale,
      actorBodyOptions(config)
    );

    this.bodyImages.set(sprite, bodyImage);
    sprite.once("destroy", () => {
      this.bodyImages.delete(sprite);
      bodyImage.destroy();
    });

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

    actor.energyGauge = new EnergyGauge(this, actor.archetype, actor.energyRatio);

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
      const sprite = this.addCircleSprite(x, y, "tex_blip", BLIP_RADIUS, 1, blipBodyOptions());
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
