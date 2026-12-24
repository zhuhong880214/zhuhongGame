import { BALANCE } from '../config/balance';

/**
 * Unguided rocket launcher state machine (V3 §5.3 & §14):
 * - Initial 6 rockets, 1.2s interval between shots
 * - Auto-reloads full magazine over 6.0s when empty
 * - Supply pickups restore +2 rockets (capped at max)
 */
export class RocketLauncher {
  readonly maxAmmo: number = BALANCE.WEAPONS.ROCKET.initialAmmo;
  ammo: number = BALANCE.WEAPONS.ROCKET.initialAmmo;
  reloading = false;

  private fireCooldown = 0;
  private reloadTimer = 0;
  private nextWing = 0;

  reset(): void {
    this.ammo = this.maxAmmo;
    this.reloading = false;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.nextWing = 0;
  }

  get reloadProgress(): number {
    if (!this.reloading) return this.ammo / this.maxAmmo;
    return Math.min(1, 1 - this.reloadTimer / BALANCE.WEAPONS.ROCKET.reloadTimeSec);
  }

  addAmmo(amount: number): number {
    const before = this.ammo;
    this.ammo = Math.min(this.maxAmmo, this.ammo + amount);
    if (this.ammo > 0 && this.reloading) {
      this.reloading = false;
      this.reloadTimer = 0;
    }
    return this.ammo - before;
  }

  /**
   * Returns wing index (0 = left, 1 = right) when firing a rocket this tick, else -1.
   */
  update(dt: number, triggerHeld: boolean): number {
    const cfg = BALANCE.WEAPONS.ROCKET;
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.ammo = this.maxAmmo;
        this.reloading = false;
        this.reloadTimer = 0;
      }
      return -1;
    }

    if (triggerHeld && this.ammo > 0 && this.fireCooldown <= 0) {
      this.ammo--;
      this.fireCooldown = cfg.fireIntervalSec;
      const wing = this.nextWing;
      this.nextWing = (this.nextWing + 1) % 2;

      if (this.ammo <= 0) {
        this.reloading = true;
        this.reloadTimer = cfg.reloadTimeSec;
      }
      return wing;
    }

    return -1;
  }
}
