import type { FlightInput } from './FlightModel';

export interface PlayerControlState extends FlightInput {
  fire: boolean;
}

/**
 * Merges keyboard and multi-touch inputs into a single clamped command state.
 */
export class AircraftController {
  private readonly keyboard: PlayerControlState = { pitch: 0, turn: 0, boost: false, fire: false };
  private readonly touch: PlayerControlState = { pitch: 0, turn: 0, boost: false, fire: false };

  setKeyboardState(pitch: number, turn: number, boost: boolean, fire: boolean): void {
    this.keyboard.pitch = pitch;
    this.keyboard.turn = turn;
    this.keyboard.boost = boost;
    this.keyboard.fire = fire;
  }

  setTouchState(pitch: number, turn: number, boost: boolean, fire: boolean): void {
    this.touch.pitch = pitch;
    this.touch.turn = turn;
    this.touch.boost = boost;
    this.touch.fire = fire;
  }

  getState(out: PlayerControlState): PlayerControlState {
    out.pitch = Math.max(-1, Math.min(1, this.keyboard.pitch + this.touch.pitch));
    out.turn = Math.max(-1, Math.min(1, this.keyboard.turn + this.touch.turn));
    out.boost = this.keyboard.boost || this.touch.boost;
    out.fire = this.keyboard.fire || this.touch.fire;
    return out;
  }

  reset(): void {
    this.keyboard.pitch = 0;
    this.keyboard.turn = 0;
    this.keyboard.boost = false;
    this.keyboard.fire = false;
    this.touch.pitch = 0;
    this.touch.turn = 0;
    this.touch.boost = false;
    this.touch.fire = false;
  }
}
