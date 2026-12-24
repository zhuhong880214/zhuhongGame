import { BALANCE } from '../config/balance';

/**
 * Manages fuel consumption, low-fuel alert, and 15-second emergency glide state (V3 §6.2).
 */
export class FuelSystem {
  fuel: number = BALANCE.FUEL.max;
  readonly maxFuel: number = BALANCE.FUEL.max;
  inEmergency = false;
  emergencyRemaining: number = BALANCE.FUEL.emergencyGlideSec;

  reset(): void {
    this.fuel = this.maxFuel;
    this.inEmergency = false;
    this.emergencyRemaining = BALANCE.FUEL.emergencyGlideSec;
  }

  get ratio(): number {
    return this.fuel / this.maxFuel;
  }

  get isLow(): boolean {
    return this.ratio <= BALANCE.FUEL.lowWarningRatio;
  }

  addFuel(amount: number): number {
    const before = this.fuel;
    this.fuel = Math.min(this.maxFuel, this.fuel + amount);
    if (this.fuel > 0 && this.inEmergency) {
      this.inEmergency = false;
      this.emergencyRemaining = BALANCE.FUEL.emergencyGlideSec;
    }
    return this.fuel - before;
  }

  /**
   * Updates fuel consumption by deltaTime. Returns true if emergency glide timer expired (defeat).
   */
  update(dt: number, boosting: boolean): boolean {
    const cfg = BALANCE.FUEL;

    if (this.fuel > 0) {
      const drainRate = boosting ? cfg.boostDrainPerSec : cfg.cruiseDrainPerSec;
      this.fuel = Math.max(0, this.fuel - drainRate * dt);
      if (this.fuel <= 0) {
        this.inEmergency = true;
        this.emergencyRemaining = cfg.emergencyGlideSec;
      }
      return false;
    }

    // Emergency glide countdown
    this.inEmergency = true;
    this.emergencyRemaining = Math.max(0, this.emergencyRemaining - dt);
    return this.emergencyRemaining <= 0;
  }
}
