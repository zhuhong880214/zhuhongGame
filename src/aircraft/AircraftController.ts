import type { CameraLookMode } from './AircraftCamera';
import type { FlightInput } from './FlightModel';

export interface PlayerControlState extends FlightInput {
  fire: boolean;
  rocket: boolean;
  lookMode: CameraLookMode;
}

/**
 * Merges keyboard and multi-touch inputs into a single clamped command state.
 */
export class AircraftController {
  private readonly keyboard: PlayerControlState = {
    pitch: 0,
    turn: 0,
    boost: false,
    levelOff: false,
    fire: false,
    rocket: false,
    lookMode: 'front',
  };
  private readonly touch: PlayerControlState = {
    pitch: 0,
    turn: 0,
    boost: false,
    levelOff: false,
    fire: false,
    rocket: false,
    lookMode: 'front',
  };

  setKeyboardState(
    pitch: number,
    turn: number,
    boost: boolean,
    fire: boolean,
    rocket: boolean,
    lookMode: CameraLookMode,
    levelOff = false
  ): void {
    this.keyboard.pitch = pitch;
    this.keyboard.turn = turn;
    this.keyboard.boost = boost;
    this.keyboard.levelOff = levelOff;
    this.keyboard.fire = fire;
    this.keyboard.rocket = rocket;
    this.keyboard.lookMode = lookMode;
  }

  setTouchState(
    pitch: number,
    turn: number,
    boost: boolean,
    fire: boolean,
    rocket: boolean,
    lookMode: CameraLookMode,
    levelOff = false
  ): void {
    this.touch.pitch = pitch;
    this.touch.turn = turn;
    this.touch.boost = boost;
    this.touch.levelOff = levelOff;
    this.touch.fire = fire;
    this.touch.rocket = rocket;
    this.touch.lookMode = lookMode;
  }

  getState(out: PlayerControlState): PlayerControlState {
    out.pitch = Math.max(-1, Math.min(1, this.keyboard.pitch + this.touch.pitch));
    out.turn = Math.max(-1, Math.min(1, this.keyboard.turn + this.touch.turn));
    out.boost = this.keyboard.boost || this.touch.boost;
    out.levelOff = Boolean(this.keyboard.levelOff || this.touch.levelOff);
    out.fire = this.keyboard.fire || this.touch.fire;
    out.rocket = this.keyboard.rocket || this.touch.rocket;
    out.lookMode = this.touch.lookMode !== 'front' ? this.touch.lookMode : this.keyboard.lookMode;
    return out;
  }

  reset(): void {
    this.keyboard.pitch = 0;
    this.keyboard.turn = 0;
    this.keyboard.boost = false;
    this.keyboard.levelOff = false;
    this.keyboard.fire = false;
    this.keyboard.rocket = false;
    this.keyboard.lookMode = 'front';
    this.touch.pitch = 0;
    this.touch.turn = 0;
    this.touch.boost = false;
    this.touch.levelOff = false;
    this.touch.fire = false;
    this.touch.rocket = false;
    this.touch.lookMode = 'front';
  }
}
