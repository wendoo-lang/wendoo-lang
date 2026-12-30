import {
  type CreateBrainOptions,
  type IBrainDef,
  type IBrainPageDef,
  type IBrainRuleDef,
  type IBrainTileSet,
  logger,
  type Vector2,
  type WendooBrain,
} from "@wendoo/core/app";
import { ChatBubble } from "@/game/chat-bubble";
import type { EnergyGauge } from "@/game/energy-gauge";
import type { SoundBubble } from "@/game/sound-bubble";
import { SAY_DEFAULT_DURATION_SECONDS } from "./actions/utils";
import { ARCHETYPES } from "./archetypes";
import type { Engine } from "./engine";
import { Mover, type MoverConfig, type Steering } from "./movement";
import { isSameProgram, type RunnableProgram } from "./same-program";
import { thinkTurnAt } from "./think-turn";
import { TileCapabilityBits } from "./tileids";
import type { SightResult } from "./vision";

export type Archetype = "carnivore" | "herbivore" | "plant";

/** Distance in pixels from the center of an actor up to the tip of its chat bubble. */
const CHAT_BUBBLE_RISE = 20;

/** True when any tile in the tile set carries the given capability bit. */
function tileSetHasCapability(tileSet: IBrainTileSet, bit: number): boolean {
  const tiles = tileSet.tiles();
  for (let i = 0; i < tiles.size(); i++) {
    if (tiles.get(i).capabilities().get(bit) !== 0) return true;
  }
  return false;
}

/** True when the rule or any of its descendant rules uses a tile with the given capability bit. */
function ruleHasCapability(rule: IBrainRuleDef, bit: number): boolean {
  if (tileSetHasCapability(rule.when(), bit) || tileSetHasCapability(rule.do(), bit)) return true;
  const children = rule.children();
  for (let i = 0; i < children.size(); i++) {
    if (ruleHasCapability(children.get(i), bit)) return true;
  }
  return false;
}

/** True when any rule on the page uses a tile that carries the given capability bit. */
function pageHasCapability(page: IBrainPageDef, bit: number): boolean {
  const rules = page.children();
  for (let i = 0; i < rules.size(); i++) {
    if (ruleHasCapability(rules.get(i), bit)) return true;
  }
  return false;
}

export class AnimalComp {
  /** The course the last think set, followed on every tick until the next one sets another. */
  steeringQueue: Steering[] = [];
  constructor(public actor: Actor) {}
  physicsTick(_time: number, _dt: number): void {}
  gameplayTick(time: number, dt: number): void {
    const dtSec = dt / 1000;
    const forceMag = this.actor.mover.step(this.actor.sprite, dtSec, this.steeringQueue);

    // Drain energy proportional to thrust force applied this frame.
    const costPerForce = ARCHETYPES[this.actor.archetype].energy.movementCostPerForce;
    if (costPerForce > 0 && forceMag > 0) {
      this.actor.drainEnergy(forceMag * costPerForce * dtSec);
    }
  }
}

export class PlantComp {
  // Spring anchor for plants
  springAnchor?: { x: number; y: number };

  // Self-tracked velocity (px/sec) for a damped harmonic oscillator.
  // Kept independent of Matter body velocity so the spring behaves
  // identically at any timeScale.
  private springVelX = 0;
  private springVelY = 0;

  constructor(public actor: Actor) {}
  gameplayTick(_time: number, _dt: number): void {}
  physicsTick(time: number, dt: number) {
    if (this.springAnchor && this.actor.sprite.body) {
      const dtSec = dt / 1000;
      if (dtSec <= 0) return;

      // Damped harmonic oscillator: a = -k * x - c * v
      // k=200, c=12 -> omega0 ~ 14.1 rad/s, period ~ 0.44s
      // zeta = c / (2 * sqrt(k)) ~ 0.42 (underdamped -- visible bounce)
      const k = 200;
      const c = 12;

      // Sub-step the integration so large frame dt (from high timeScale or
      // frame drops) cannot cause a single Euler step to overshoot.
      const maxStep = 0.004; // 4ms ceiling per sub-step
      const steps = Math.ceil(dtSec / maxStep);
      const h = dtSec / steps;

      // Cap spring velocity to bound energy injected by collision bombardment.
      // 300 px/s -> max oscillation amplitude ~ 300/omega0 ~ 21px
      const maxVel = 300;

      for (let i = 0; i < steps; i++) {
        const dispX = this.actor.sprite.x - this.springAnchor.x;
        const dispY = this.actor.sprite.y - this.springAnchor.y;

        const ax = -k * dispX - c * this.springVelX;
        const ay = -k * dispY - c * this.springVelY;

        // Semi-implicit Euler: velocity first, then position
        this.springVelX += ax * h;
        this.springVelY += ay * h;

        // Clamp velocity magnitude
        const velSq = this.springVelX * this.springVelX + this.springVelY * this.springVelY;
        if (velSq > maxVel * maxVel) {
          const s = maxVel / Math.sqrt(velSq);
          this.springVelX *= s;
          this.springVelY *= s;
        }

        this.actor.sprite.setPosition(
          this.actor.sprite.x + this.springVelX * h,
          this.actor.sprite.y + this.springVelY * h
        );
      }

      // Zero Matter velocity so the engine does not redundantly integrate.
      // Collision impulses from Matter still appear as position corrections
      // that feed back into the displacement reading next frame.
      this.actor.sprite.setVelocity(0, 0);
    }
  }

  /**
   * Inject a velocity impulse into the spring integrator.
   * Use this instead of setVelocity() on the Matter body -- tick() zeros
   * Matter velocity every frame, so body impulses are discarded immediately.
   */
  applyImpulse(vx: number, vy: number): void {
    this.springVelX += vx;
    this.springVelY += vy;
  }
}

export class Actor {
  engine: Engine;
  actorId: number;
  archetype: Archetype;
  brainDef: IBrainDef;
  brain: WendooBrain;
  mover: Mover;
  sprite: Phaser.Physics.Matter.Sprite;
  debugGraphics?: Phaser.GameObjects.Graphics; // For debug visualization
  energyGauge?: EnergyGauge; // Energy drawn under the body while the actor is hungry
  soundBubble?: SoundBubble; // Picture of the sound the actor is making, beside its body
  readonly bumpQueue = new Set<number>(); // IDs of actors this one has bumped into since its last think
  sightQueue: SightResult[] = []; // Actors that were visible at the last think
  /** When the turn to think it last took began ({@link thinkTurnAt}); undefined before its first think. */
  private lastTurn?: number;
  /**
   * The engine tick of its last think; before the first one, the tick it was
   * spawned in, and while it is dragged, the current one. A sound over since
   * then can still be heard at the next think.
   */
  lastThinkTick: number;
  /** Whether the brain is thinking right now. */
  private isThinking = false;
  private chatBubble?: ChatBubble;
  /** Simulation time in ms at which the chat bubble closes. */
  private chatBubbleExpiresAt = 0;
  private chatBubbleText?: string;
  readonly animalComp?: AnimalComp;
  readonly plantComp?: PlantComp;
  bornAt: number = 0;
  /** Current energy level (0-maxEnergy). Reaching 0 triggers death. */
  energy: number;
  maxEnergy: number;
  /**
   * Set to true once the actor has been marked for removal so the engine
   * does not double-process a death within the same tick.
   */
  isDying = false;
  /**
   * Set to true while a user is dragging this actor. The body remains
   * physical (so it still collides with other bodies), but the brain does
   * not think and steering/component logic is skipped.
   */
  isBeingDragged = false;
  hasVision = false;
  visionRange: number;
  visionFOV: number;
  lastIntent?: { turn: number; throttle: number; speedMultiplier: number }; // Movement intent of the last think for debug visualization
  readonly debugTargetPositions = new Map<number, Vector2>(); // target actor or barrier id -> position, populated at each think by sensors

  /** Current energy as a part of the most the actor can have, from 0 to 1. */
  get energyRatio(): number {
    return this.energy / this.maxEnergy;
  }

  get age(): number {
    return this.engine.simTime - this.bornAt;
  }

  constructor(engine: Engine, archetype: Archetype, brainDef: IBrainDef, moverCfg?: Partial<MoverConfig>) {
    this.engine = engine;
    this.actorId = 0; // to be assigned later
    this.lastThinkTick = engine.tickCount;
    this.archetype = archetype;
    this.brainDef = brainDef;
    this.brain = this.createBrain();
    this.mover = new Mover(moverCfg);
    this.sprite = null!; // to be assigned later
    this.bornAt = this.engine.simTime;

    const energyCfg = ARCHETYPES[archetype].energy;
    this.maxEnergy = energyCfg.maxEnergy;
    this.energy = energyCfg.initialEnergy;

    const visionCfg = ARCHETYPES[archetype].vision;
    this.visionRange = visionCfg.range;
    this.visionFOV = visionCfg.halfFOV;

    if (archetype === "plant") {
      this.plantComp = new PlantComp(this);
    } else {
      this.animalComp = new AnimalComp(this);
    }

    this.brain.events().on("page_activated", this.pageActivated);
    this.brain.events().on("page_deactivated", this.pageDeactivated);
    this.brain.startup();
  }

  /**
   * Create this actor's brain from its current def. When the def references an
   * action the active bundle does not provide, the returned brain is tracked
   * and invalidated by the environment; the per-tick rebuild revives it once
   * the action becomes available.
   *
   * @param replaces - The brain the actor runs now, whose place, page and variables the new one takes over.
   */
  private createBrain(replaces?: WendooBrain): WendooBrain {
    const env = this.engine.env;
    const brainOptions: CreateBrainOptions = {
      context: this,
      vmEvents: {
        onFiberFault: ({ fiberId, err }) => {
          logger.error("[Actor] Brain fiber fault", {
            actorId: this.actorId,
            archetype: this.archetype,
            fiberId,
            code: err.code,
            message: err.message,
          });
        },
      },
      replaces,
    };
    return env.createBrain(this.brainDef, brainOptions);
  }

  /**
   * Run `brainDef` in place of the current brain, which is disposed. The new
   * brain enters the page the current one is on afresh, or its first page where
   * it does not have that one. Each variable keeps its value where the new
   * brain has one of its name that can hold it.
   *
   * @param brainDef - The new def; defaults to re-instantiating the current one.
   */
  replaceBrain(brainDef: IBrainDef = this.brainDef) {
    this.brainDef = brainDef;
    this.brain = this.createBrain(this.brain);
    this.brain.events().on("page_activated", this.pageActivated);
    this.brain.events().on("page_deactivated", this.pageDeactivated);
    this.brain.startup();
  }

  /** Whether the actor's brain is running a program the same as `linked`. */
  runsProgram(linked: RunnableProgram): boolean {
    const program = this.brain.getProgram();
    return (
      this.brain.status === "active" &&
      program !== undefined &&
      isSameProgram({ program, pages: this.brain.getPages() }, linked)
    );
  }

  pageActivated = ({ pageIndex }: { pageIndex: number }) => {
    const page = this.brainDef.pages().at(pageIndex);
    this.hasVision = page !== undefined && pageHasCapability(page, TileCapabilityBits.Vision);
    // The rules of a page entered at a think run in that same think.
    if (this.isThinking) this.look();
  };

  pageDeactivated = (_: { pageIndex: number }) => {
    this.debugTargetPositions.clear();
  };

  physicsTick(time: number, dt: number): void {
    if (this.isBeingDragged) return;
    this.plantComp?.physicsTick(time, dt);
    this.animalComp?.physicsTick(time, dt);
  }

  /**
   * Run one engine tick: passive energy, a think when it is the actor's turn,
   * and motion along the course the last think set.
   *
   * @param time - Clock time in ms.
   * @param dt - Simulation time in ms that the tick covers.
   */
  tick(time: number, dt: number) {
    if (this.isBeingDragged) {
      this.lastThinkTick = this.engine.tickCount;
      this.expireChatBubble();
      return;
    }

    // Update passive energy regen / decay
    const dtSec = dt / 1000;
    const energyCfg = ARCHETYPES[this.archetype].energy;
    if (energyCfg.regenRate > 0 && this.energy > 0) {
      this.energy = Math.min(this.maxEnergy, this.energy + energyCfg.regenRate * dtSec);
    }
    if (energyCfg.decayRate > 0) {
      this.energy = Math.max(0, this.energy - energyCfg.decayRate * dtSec);
    }

    // At time scale 0 the world still ticks, over no time at all.
    if (dt > 0) this.thinkInTurn();

    // Apply component logic
    this.plantComp?.gameplayTick(time, dt);
    this.animalComp?.gameplayTick(time, dt);

    this.expireChatBubble();
  }

  /**
   * Have the brain think if a turn to think ({@link thinkTurnAt}) has begun
   * since its last think, or it has not thought yet. It finds the sight of this
   * tick and every bump since the last think, and sets the course anew.
   */
  private thinkInTurn(): void {
    const { engine } = this;
    const turn = thinkTurnAt(this.actorId, engine.simTime);
    if (turn === this.lastTurn) return;
    // The brain's clock goes by turns, so that its timers do not wait a whole turn for the part of a tick.
    const now = this.lastTurn === undefined ? engine.simTime : turn;
    this.lastTurn = turn;

    this.look();
    this.debugTargetPositions.clear();
    if (this.animalComp) this.animalComp.steeringQueue.length = 0;

    this.isThinking = true;
    this.brain.think(now);
    this.isThinking = false;

    this.lastThinkTick = engine.tickCount;
    this.bumpQueue.clear();
    const course = this.animalComp?.steeringQueue;
    this.lastIntent = course?.length ? this.mover.buildIntent(course) : undefined;
  }

  /** Fill {@link sightQueue} with what is in sight now, or empty it for a page that does not look. */
  private look(): void {
    if (this.hasVision) {
      this.engine.queryVisibleActors(this, this.visionRange, this.visionFOV);
    } else {
      this.sightQueue.length = 0;
    }
  }

  /**
   * Remove energy from this actor (e.g. when being eaten).
   * Returns the actual amount drained (capped to available energy).
   * Does not kill the actor directly -- the engine detects zero energy next tick.
   */
  drainEnergy(amount: number): number {
    const actual = Math.min(this.energy, amount);
    this.energy -= actual;
    return actual;
  }

  /**
   * Add energy to this actor (e.g. after a successful eat action).
   * Capped at maxEnergy.
   */
  gainEnergy(amount: number): void {
    this.energy = Math.min(this.maxEnergy, this.energy + amount);
  }

  randomPosition(): Vector2 {
    return this.engine.randomPosition();
  }

  enqueueBump(otherActorId: number) {
    this.bumpQueue.add(otherActorId);
  }

  /** Whether a chat bubble is open above the actor. */
  get hasChatBubble(): boolean {
    return this.chatBubble !== undefined;
  }

  /** Close the chat bubble once its simulation time is up. */
  private expireChatBubble(): void {
    if (this.chatBubble && this.engine.simTime >= this.chatBubbleExpiresAt) this.clearDisplayString();
  }

  /** Put the chat bubble, if one is open, above the sprite. */
  placeChatBubble(): void {
    this.chatBubble?.place(this.sprite.x, this.sprite.y - CHAT_BUBBLE_RISE);
  }

  /**
   * Display a chat bubble with the given text above the actor, closing after
   * `durationSecs` of simulation time. A call with the text already showing
   * sets the closing time from its own duration; other text replaces the
   * bubble, and absent or empty text closes it.
   *
   * @param text - The text to display in the bubble.
   * @param durationSecs - Seconds before auto-dismiss; {@link SAY_DEFAULT_DURATION_SECONDS} when absent.
   */
  displayString(text?: string, durationSecs?: number) {
    const dismissMs = (durationSecs ?? SAY_DEFAULT_DURATION_SECONDS) * 1000;

    if (this.chatBubble && this.chatBubbleText === text) {
      this.chatBubbleExpiresAt = this.engine.simTime + dismissMs;
      return;
    }

    // Clear any existing chat bubble
    this.clearDisplayString();

    if (!text) {
      return;
    }

    this.chatBubble = new ChatBubble(this.sprite.scene, text);
    this.chatBubbleText = text;
    this.chatBubbleExpiresAt = this.engine.simTime + dismissMs;
  }

  /** Remove the current chat bubble, if any. */
  clearDisplayString() {
    if (this.chatBubble) {
      this.chatBubble.destroy();
      this.chatBubble = undefined;
    }
    this.chatBubbleText = undefined;
    this.chatBubbleExpiresAt = 0;
  }

  /** Clean up all owned resources (graphics, bubbles, brain). */
  destroy() {
    this.clearDisplayString();
    if (this.debugGraphics) {
      this.debugGraphics.destroy();
      this.debugGraphics = undefined;
    }
    this.energyGauge?.destroy();
    this.energyGauge = undefined;
    this.soundBubble?.destroy();
    this.soundBubble = undefined;
    this.brain.dispose();
  }
}
