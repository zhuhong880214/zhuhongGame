import type { CameraLookMode } from '../aircraft/AircraftCamera';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { AlliedRadarBlip } from '../gameplay/AlliedSupportSystem';
import type { PickupItem } from '../gameplay/PickupSystem';
import type { Ship } from '../ships/Ship';
import { GUADALCANAL_LANDMARKS, GUADALCANAL_RIVER_POLY } from '../world/GuadalcanalTerrain';
import { IWO_JIMA_LANDMARKS, IWO_JIMA_RING_AA_SITES } from '../world/IwoJimaTerrain';
import { OKINAWA_AA_SITES, OKINAWA_HOP_ROUTE, OKINAWA_LANDMARKS } from '../world/OkinawaTerrain';
import type { MapId } from '../world/World';

const RADAR_RANGE = 1800; // meters
const MAX_BLIPS = 18;
const REAR_ALERT_RANGE = 680; // meters

/**
 * Heading-Up circular dynamic radar with height-difference markers,
 * rear-threat rim alert, and wrapped 3-way look buttons (看左 / 看后 / 看右).
 */
export class Radar {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lookBtns = new Map<CameraLookMode, HTMLButtonElement>();
  private readonly activePointers = new Map<number, CameraLookMode>();

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const btn = e.currentTarget as HTMLButtonElement;
    const mode = btn.dataset.look as CameraLookMode | undefined;
    if (!mode) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    this.activePointers.set(e.pointerId, mode);
    this.refreshVisuals('front');
  };

  private readonly handleWindowPointerEnd = (e: PointerEvent): void => {
    if (this.activePointers.delete(e.pointerId)) {
      this.refreshVisuals('front');
    }
  };

  private readonly handleWindowTouchEnd = (e: TouchEvent): void => {
    if (this.activePointers.size === 0) return;
    if (e.touches.length === 0) {
      this.activePointers.clear();
      this.refreshVisuals('front');
      return;
    }
    let changed = false;
    for (const [ptrId, mode] of Array.from(this.activePointers.entries())) {
      const btn = this.lookBtns.get(mode);
      let stillHeld = false;
      if (btn) {
        for (let i = 0; i < e.touches.length; i++) {
          const target = e.touches[i].target as Node | null;
          if (target && btn.contains(target)) {
            stillHeld = true;
            break;
          }
        }
      }
      if (!stillHeld) {
        this.activePointers.delete(ptrId);
        changed = true;
      }
    }
    if (changed) this.refreshVisuals('front');
  };

  private readonly onPreventContextMenu = (ev: Event): void => {
    ev.preventDefault();
  };

  private readonly handleReset = (): void => {
    this.reset();
  };

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'radar-cluster';
    this.root.innerHTML = `
      <button type="button" class="look-btn look-back" data-look="back" aria-label="看后">
        <span>看后</span><kbd class="key-hint key-hint-look">C</kbd>
      </button>
      <button type="button" class="look-btn look-left" data-look="left" aria-label="看左">
        <span>看左</span><kbd class="key-hint key-hint-look">Q</kbd>
      </button>
      <button type="button" class="look-btn look-right" data-look="right" aria-label="看右">
        <span>看右</span><kbd class="key-hint key-hint-look">E</kbd>
      </button>
      <div class="radar-ring">
        <canvas class="radar-canvas" width="160" height="160"></canvas>
      </div>
    `;
    parent.appendChild(this.root);

    this.canvas = this.root.querySelector<HTMLCanvasElement>('.radar-canvas')!;
    this.ctx = this.canvas.getContext('2d')!;

    this.root.querySelectorAll<HTMLButtonElement>('[data-look]').forEach((btn) => {
      const mode = btn.dataset.look as CameraLookMode;
      this.lookBtns.set(mode, btn);
      btn.addEventListener('pointerdown', this.handlePointerDown);
      btn.addEventListener('contextmenu', this.onPreventContextMenu);
    });

    window.addEventListener('pointerup', this.handleWindowPointerEnd);
    window.addEventListener('pointercancel', this.handleWindowPointerEnd);
    window.addEventListener('touchend', this.handleWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this.handleWindowTouchEnd, { passive: true });
    window.addEventListener('pagehide', this.handleReset);
    window.addEventListener('blur', this.handleReset);
  }

  getTouchLookMode(): CameraLookMode {
    let last: CameraLookMode = 'front';
    for (const mode of this.activePointers.values()) {
      last = mode;
    }
    return last;
  }

  syncActiveLook(effectiveMode: CameraLookMode): void {
    this.refreshVisuals(effectiveMode);
  }

  reset(): void {
    this.activePointers.clear();
    this.refreshVisuals('front');
  }

  private refreshVisuals(extMode: CameraLookMode): void {
    const held = this.getTouchLookMode();
    const active = held !== 'front' ? held : extMode;
    this.lookBtns.forEach((btn, mode) => {
      btn.classList.toggle('active', mode === active);
    });
  }

  update(
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    pickups: readonly PickupItem[],
    timeSec: number,
    allies?: readonly AlliedRadarBlip[],
    mapId: MapId = 'classic_fleet'
  ): void {
    const ctx = this.ctx;
    const size = this.canvas.width;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const r = size * 0.46;

    ctx.clearRect(0, 0, size, size);

    const pPos = player.flight.position;
    const yaw = player.flight.yaw;
    // Heading-Up rotation: player forward is -Z rotated by yaw around +Y.
    // Right vector in XZ: (cos(yaw), -sin(yaw)). Forward vector in XZ: (-sin(yaw), -cos(yaw)).
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    // Check rear threat for rim flash
    let rearAlert = false;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      const dx = e.position.x - pPos.x;
      const dz = e.position.z - pPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= REAR_ALERT_RANGE && dist > 1) {
        const dotFwd = (dx * fwdX + dz * fwdZ) / dist;
        if (dotFwd < -0.35) {
          rearAlert = true;
          break;
        }
      }
    }

    // Background disc
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    grad.addColorStop(0, 'rgba(26, 48, 70, 0.72)');
    grad.addColorStop(1, 'rgba(10, 22, 36, 0.88)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Subtle concentric range rings & crosshair
    ctx.strokeStyle = 'rgba(170, 212, 240, 0.24)';
    ctx.lineWidth = 1;
    for (const frac of [0.35, 0.68]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Forward field-of-view wedge
    ctx.fillStyle = 'rgba(130, 200, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, -Math.PI * 0.5 - 0.45, -Math.PI * 0.5 + 0.45);
    ctx.closePath();
    ctx.fill();

    // Cardinal compass letters rotated opposite to player heading
    ctx.font = 'bold 10px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cardinals: readonly { label: string; wx: number; wz: number; color: string }[] = [
      { label: 'N', wx: 0, wz: -1, color: '#ff8a80' },
      { label: 'E', wx: 1, wz: 0, color: '#c4dcf0' },
      { label: 'S', wx: 0, wz: 1, color: '#c4dcf0' },
      { label: 'W', wx: -1, wz: 0, color: '#c4dcf0' },
    ];
    for (const c of cardinals) {
      const rx = c.wx * rightX + c.wz * rightZ;
      const ry = -(c.wx * fwdX + c.wz * fwdZ);
      ctx.fillStyle = c.color;
      ctx.fillText(c.label, cx + rx * (r - 10), cy + ry * (r - 10));
    }

    let drawn = 0;
    const toRadar = (wx: number, wz: number): { x: number; y: number; dist: number } => {
      const dx = wx - pPos.x;
      const dz = wz - pPos.z;
      const dist = Math.hypot(dx, dz);
      const localRight = dx * rightX + dz * rightZ;
      const localFwd = dx * fwdX + dz * fwdZ;
      const scale = (r - 10) / RADAR_RANGE;
      let px = localRight * scale;
      let py = -localFwd * scale;
      const len = Math.hypot(px, py);
      if (len > r - 10) {
        px = (px / len) * (r - 10);
        py = (py / len) * (r - 10);
      }
      return { x: cx + px, y: cy + py, dist };
    };

    // Pearl Harbor subtle harbor landmark overlays (Ford Island, Fuel Farm, NE Radar)
    if (mapId === 'pearl_harbor') {
      const ford = toRadar(0, -40);
      if (ford.dist < RADAR_RANGE * 1.15) {
        ctx.save();
        ctx.translate(ford.x, ford.y);
        ctx.rotate(yaw);
        ctx.fillStyle = 'rgba(134, 214, 168, 0.28)';
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(6.5, 0);
        ctx.lineTo(0, 8);
        ctx.lineTo(-6.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(226, 240, 255, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-4, -5);
        ctx.lineTo(4, 5);
        ctx.moveTo(4, -4);
        ctx.lineTo(-4, 4);
        ctx.stroke();
        ctx.restore();
      }
      const fuel = toRadar(630, 455);
      if (fuel.dist < RADAR_RANGE * 1.15) {
        ctx.fillStyle = 'rgba(240, 249, 255, 0.72)';
        ctx.fillRect(fuel.x - 3, fuel.y - 3, 6, 6);
      }
      const rad = toRadar(635, -815);
      if (rad.dist < RADAR_RANGE * 1.15) {
        ctx.fillStyle = 'rgba(255, 209, 102, 0.8)';
        ctx.beginPath();
        ctx.arc(rad.x, rad.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (mapId === 'midway_atoll') {
      const shoal = toRadar(-130, -235);
      if (shoal.dist < RADAR_RANGE * 1.2) {
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.34)';
        ctx.fillStyle = 'rgba(45, 212, 191, 0.12)';
        ctx.lineWidth = 1;
        const sr = 295 * ((r - 10) / RADAR_RANGE);
        ctx.beginPath();
        ctx.arc(shoal.x, shoal.y, sr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const drawRwyBlip = (wx: number, wz: number, rwyYaw: number, halfL: number): void => {
        const pt = toRadar(wx, wz);
        if (pt.dist > RADAR_RANGE * 1.2) return;
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(yaw - rwyYaw);
        ctx.strokeStyle = 'rgba(226, 240, 255, 0.65)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, -halfL);
        ctx.lineTo(0, halfL);
        ctx.stroke();
        ctx.restore();
      };
      drawRwyBlip(-980, 465, Math.PI * 0.5, 7);
      drawRwyBlip(-1030, -275, -0.5, 6);
      for (const [rx, rz] of [[-875, -495], [-740, 285]] as const) {
        const rp = toRadar(rx, rz);
        if (rp.dist < RADAR_RANGE * 1.2) {
          ctx.fillStyle = 'rgba(255, 209, 102, 0.85)';
          ctx.beginPath();
          ctx.arc(rp.x, rp.y, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (const [sx, sz] of [[-475, 590], [-420, 445], [-365, 300]] as const) {
        const sp = toRadar(sx, sz);
        if (sp.dist < RADAR_RANGE * 1.2) {
          ctx.fillStyle = 'rgba(125, 211, 252, 0.85)';
          ctx.fillRect(sp.x - 1.8, sp.y - 1.8, 3.6, 3.6);
        }
      }
    } else if (mapId === 'guadalcanal') {
      // Winding Lunga River canyon path
      ctx.save();
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.56)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < GUADALCANAL_RIVER_POLY.length; i++) {
        const [wx, wz] = GUADALCANAL_RIVER_POLY[i];
        const pt = toRadar(wx, wz);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.restore();

      // Henderson Field runway bar
      const hf = toRadar(GUADALCANAL_LANDMARKS.hendersonField.x, GUADALCANAL_LANDMARKS.hendersonField.z);
      if (hf.dist < RADAR_RANGE * 1.2) {
        ctx.save();
        ctx.translate(hf.x, hf.y);
        ctx.rotate(yaw - GUADALCANAL_LANDMARKS.hendersonField.rwyYaw);
        ctx.strokeStyle = 'rgba(226, 240, 255, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(0, 8);
        ctx.stroke();
        ctx.restore();
      }

      // Pagoda Hill radar station (gold dot)
      const rad = toRadar(GUADALCANAL_LANDMARKS.pagodaRadar.x, GUADALCANAL_LANDMARKS.pagodaRadar.z);
      if (rad.dist < RADAR_RANGE * 1.2) {
        ctx.fillStyle = 'rgba(255, 209, 102, 0.88)';
        ctx.beginPath();
        ctx.arc(rad.x, rad.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // East Coastal Supply Depot (amber square)
      const dep = toRadar(GUADALCANAL_LANDMARKS.eastDepot.x, GUADALCANAL_LANDMARKS.eastDepot.z);
      if (dep.dist < RADAR_RANGE * 1.2) {
        ctx.fillStyle = 'rgba(252, 211, 77, 0.86)';
        ctx.fillRect(dep.x - 2.6, dep.y - 2.6, 5.2, 5.2);
      }
    } else if (mapId === 'iwo_jima') {
      // Central volcano caldera thermal danger ring
      const vc = IWO_JIMA_LANDMARKS.volcanoCenter;
      const vp = toRadar(vc.x, vc.z);
      if (vp.dist < RADAR_RANGE * 1.2) {
        const vr = 215 * ((r - 10) / RADAR_RANGE);
        ctx.fillStyle = 'rgba(249, 115, 22, 0.22)';
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.82)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(vp.x, vp.y, vr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // NE airfield runway bar
      const af = IWO_JIMA_LANDMARKS.airfield;
      const afp = toRadar(af.x, af.z);
      if (afp.dist < RADAR_RANGE * 1.2) {
        ctx.save();
        ctx.translate(afp.x, afp.y);
        ctx.rotate(yaw - af.rwyYaw);
        ctx.strokeStyle = 'rgba(226, 240, 255, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(0, 8);
        ctx.stroke();
        ctx.restore();
      }
      // 7 perimeter AA battery dots
      for (const [ax, az] of IWO_JIMA_RING_AA_SITES) {
        const ap = toRadar(ax, az);
        if (ap.dist < RADAR_RANGE * 1.2) {
          ctx.fillStyle = 'rgba(248, 113, 113, 0.85)';
          ctx.beginPath();
          ctx.arc(ap.x, ap.y, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (mapId === 'okinawa') {
      // Island-hopping progression line
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.58)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < OKINAWA_HOP_ROUTE.length; i++) {
        const [wx, wz] = OKINAWA_HOP_ROUTE[i];
        const pt = toRadar(wx, wz);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.restore();

      const drawStrip = (wx: number, wz: number, rwyYaw: number, halfL: number): void => {
        const pt = toRadar(wx, wz);
        if (pt.dist > RADAR_RANGE * 1.2) return;
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(yaw - rwyYaw);
        ctx.strokeStyle = 'rgba(226, 240, 255, 0.72)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, -halfL);
        ctx.lineTo(0, halfL);
        ctx.stroke();
        ctx.restore();
      };
      drawStrip(OKINAWA_LANDMARKS.yontan.x, OKINAWA_LANDMARKS.yontan.z, OKINAWA_LANDMARKS.yontan.rwyYaw, 7);
      drawStrip(OKINAWA_LANDMARKS.kadena.x, OKINAWA_LANDMARKS.kadena.z, OKINAWA_LANDMARKS.kadena.rwyYaw, 8);
      drawStrip(OKINAWA_LANDMARKS.ieShima.x, OKINAWA_LANDMARKS.ieShima.z, 1.32, 4.5);

      const srp = toRadar(OKINAWA_LANDMARKS.shuriRadar.x, OKINAWA_LANDMARKS.shuriRadar.z);
      if (srp.dist < RADAR_RANGE * 1.2) {
        ctx.fillStyle = 'rgba(255, 209, 102, 0.88)';
        ctx.beginPath();
        ctx.arc(srp.x, srp.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const [ax, az] of OKINAWA_AA_SITES) {
        const ap = toRadar(ax, az);
        if (ap.dist < RADAR_RANGE * 1.2) {
          ctx.fillStyle = 'rgba(248, 113, 113, 0.85)';
          ctx.beginPath();
          ctx.arc(ap.x, ap.y, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Draw parachute supply pickups (gold diamonds)
    for (let i = 0; i < pickups.length && drawn < MAX_BLIPS; i++) {
      const pk = pickups[i];
      if (!pk.active) continue;
      const pt = toRadar(pk.position.x, pk.position.z);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - 4.5);
      ctx.lineTo(pt.x + 4.5, pt.y);
      ctx.lineTo(pt.x, pt.y + 4.5);
      ctx.lineTo(pt.x - 4.5, pt.y);
      ctx.closePath();
      ctx.fill();
      drawn++;
    }

    // Draw fleet ships (orange/crimson hull rectangles)
    for (let i = 0; i < ships.length && drawn < MAX_BLIPS; i++) {
      const s = ships[i];
      if (!s.alive) continue;
      const pt = toRadar(s.position.x, s.position.z);
      const sz = s.kind === 'carrier' ? 7 : 5;
      ctx.fillStyle = s.kind === 'carrier' ? '#ff9f43' : '#ff6b6b';
      ctx.fillRect(pt.x - sz * 0.5, pt.y - sz * 0.5, sz, sz);
      ctx.strokeStyle = '#fff5';
      ctx.lineWidth = 1;
      ctx.strokeRect(pt.x - sz * 0.5, pt.y - sz * 0.5, sz, sz);
      drawn++;
    }

    // Draw enemy aircraft with height-delta icons
    for (let i = 0; i < enemies.length && drawn < MAX_BLIPS; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      const pt = toRadar(e.position.x, e.position.z);
      if (pt.dist > RADAR_RANGE * 1.45) continue;
      const dy = e.position.y - pPos.y;

      if (dy > 35) {
        // Above player: bright upward triangle
        ctx.fillStyle = '#ff6b6b';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 5);
        ctx.lineTo(pt.x + 4.5, pt.y + 3.5);
        ctx.lineTo(pt.x - 4.5, pt.y + 3.5);
        ctx.closePath();
        ctx.fill();
      } else if (dy < -35) {
        // Below player: darker downward triangle
        ctx.fillStyle = '#b93838';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y + 5);
        ctx.lineTo(pt.x + 4.5, pt.y - 3.5);
        ctx.lineTo(pt.x - 4.5, pt.y - 3.5);
        ctx.closePath();
        ctx.fill();
      } else {
        // Same altitude band: circle dot
        ctx.fillStyle = '#ff4d4d';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
      drawn++;
    }

    // Draw allied wingmen (emerald chevrons / gold Ace diamond)
    if (allies && allies.length > 0) {
      for (let i = 0; i < allies.length; i++) {
        const a = allies[i];
        const pt = toRadar(a.x, a.z);
        ctx.fillStyle = a.isAce ? '#ffd166' : '#4ade80';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - (a.isAce ? 5.5 : 4.2));
        ctx.lineTo(pt.x + (a.isAce ? 4.5 : 3.5), pt.y + (a.isAce ? 4.0 : 3.2));
        ctx.lineTo(pt.x, pt.y + (a.isAce ? 1.8 : 1.4));
        ctx.lineTo(pt.x - (a.isAce ? 4.5 : 3.5), pt.y + (a.isAce ? 4.0 : 3.2));
        ctx.closePath();
        ctx.fill();
        if (a.isAce) {
          ctx.strokeStyle = '#fff8dc';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }

    // Center player chevron (always points straight up)
    ctx.fillStyle = '#f8fbff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 7);
    ctx.lineTo(cx + 5, cy + 5);
    ctx.lineTo(cx, cy + 2.2);
    ctx.lineTo(cx - 5, cy + 5);
    ctx.closePath();
    ctx.fill();

    // Outer rim + rear-threat pulsing red alert
    this.root.classList.toggle('rear-alert', rearAlert && Math.sin(timeSec * 12) > -0.1);
    ctx.strokeStyle = rearAlert ? 'rgba(255, 76, 76, 0.92)' : 'rgba(196, 220, 240, 0.65)';
    ctx.lineWidth = rearAlert ? 3 : 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  dispose(): void {
    window.removeEventListener('pointerup', this.handleWindowPointerEnd);
    window.removeEventListener('pointercancel', this.handleWindowPointerEnd);
    window.removeEventListener('touchend', this.handleWindowTouchEnd);
    window.removeEventListener('touchcancel', this.handleWindowTouchEnd);
    window.removeEventListener('pagehide', this.handleReset);
    window.removeEventListener('blur', this.handleReset);
    this.lookBtns.forEach((btn) => {
      btn.removeEventListener('pointerdown', this.handlePointerDown);
      btn.removeEventListener('contextmenu', this.onPreventContextMenu);
    });
    this.activePointers.clear();
    this.root.remove();
  }
}
