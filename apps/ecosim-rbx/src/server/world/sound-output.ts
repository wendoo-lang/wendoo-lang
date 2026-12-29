import type { Actor } from "../brain/actor";
import type { SoundDef } from "../brain/sounds";

/**
 * Where the sounds of the creatures reach the player's ears. The engine calls
 * {@link started} and {@link ended} in pairs, at most one pair open for each
 * creature. Both do nothing: the app makes no audible sound. An
 * implementation plays the sound from the creature's part, `actor.sprite.part`.
 */
export class SoundOutput {
  /**
   * `actor` has begun to make `sound`.
   *
   * @param _actor - The creature that makes it.
   * @param _sound - The sound, which lasts `sound.ms` of simulation time.
   */
  started(_actor: Actor, _sound: SoundDef): void {}

  /**
   * The sound `actor` was making is over, or was broken off by the creature's
   * death or by another sound, which {@link started} then tells of. The
   * creature's part still exists.
   *
   * @param _actor - The creature that made it.
   */
  ended(_actor: Actor): void {}
}
