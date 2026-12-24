import { BALANCE } from '../config/balance';

/**
 * Manages player machine gun cadence, alternating wing muzzles, heat & overheat lockout.
 */
export class MachineGun {
  heat = 0; // [0, 1]
  overheated = false;

  private fireTimer = 0;
  private nextMuzzle = 0;

  reset(): void {
    this.heat = 0;
    this.overheated = false;
    this.fireTimer = 0;
    this.nextMuzzle = 0;
  }

  /**
   * Updates heat/cooldown and returns muzzle index (0 or 1) if a round should fire this tick, else -1.
   */
  update(dt: number, triggerHeld: boolean): number {
    const cfg = BALANCE.WEAPONS.MACHINE_GUN;
    const heatPerSec = 1 / cfg.overheatTimeSec;
    const forcedCoolPerSec = 1 / cfg.cooldownTimeSec;

    this.fireTimer = Math.max(0, this.fireTimer - dt);

    if (this.overheated) {
      this.heat = Math.max(0, this.heat - forcedCoolPerSec * dt);
      if (this.heat <= 0) {
        this.overheated = false;
      }
      return -1;
    }

    if (triggerHeld) {
      if (this.fireTimer <= 0) {
        this.fireTimer += 1 / cfg.fireRate;
        this.heat = Math.min(1, this.heat + heatPerSec * (1 / cfg.fireRate));
        const muzzle = this.nextMuzzle;
        this.nextMuzzle = (this.nextMuzzle + 1) % 2;

        if (this.heat >= 1) {
          this.overheated = true;
        }
        return muzzle;
      }
      return -1;
    }

    // Passive cooling when trigger released
    this.heat = Math.max(0, this.heat - cfg.passiveCoolRate * dt);
    return -1;
  }
}
