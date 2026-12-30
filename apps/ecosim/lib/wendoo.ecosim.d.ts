declare module "wendoo" {
  interface WendooTypeMap {
    Vector2: Vector2;
    Page: Page;
    Sound: Sound;
    PlaySoundOptions: PlaySoundOptions;
    ActorRef: ActorRef;
    "Vector2?": Vector2 | null;
    "ActorRef?": ActorRef | null;
  }

  export interface Vector2 {
    x: number;
    y: number;
    add(other: Vector2): Vector2;
    sub(other: Vector2): Vector2;
    mul(scalar: number): Vector2;
    div(scalar: number): Vector2;
    dot(other: Vector2): number;
    cross(other: Vector2): number;
    magnitude(): number;
    normalize(): Vector2;
    distance(other: Vector2): number;
    lerp(goal: Vector2, alpha: number): Vector2;
    angle(other: Vector2): number;
    rotate(angle: number): Vector2;
  }
  export interface Page {
    readonly __brand: unique symbol;
    readonly name: string;
    readonly number: number;
  }
  export interface Sound {
    name: string;
  }
  export interface PlaySoundOptions {
    immediately?: boolean;
  }
  export interface ActorRef {
    readonly __brand: unique symbol;
    readonly id: number;
    position: Vector2;
    rotation: number;
    readonly "energy pct"?: number;
    readonly forward: Vector2;
    readonly kind: string;
    readonly "current page"?: Page;
    readonly sound?: Sound;
    nearestPointOn(target: ActorRef, side?: string): Vector2 | null;
    playSound(sound: Sound, options?: PlaySoundOptions): Promise<boolean>;
  }
  export interface BrainContext {
    getTargetActor(): ActorRef | null;
    getTargetPosition(): Vector2 | null;
    setTargetActor(target: ActorRef | null, found?: Array<ActorRef>): void;
  }
  export interface EngineContext {
    getActorsByArchetype(archetype: string): Array<ActorRef>;
    getActorById(id: number): ActorRef | null;
    getObstacles(): Array<ActorRef>;
    getWalls(): Array<ActorRef>;
  }
  export interface Context {
    readonly self: ActorRef;
  }
}
