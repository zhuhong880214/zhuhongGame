import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import {
  disposeSharedAlliedAssets,
  getSharedAlliedAssets,
  type AlliedLiveryKind,
  type SharedAlliedVariantAssets,
} from '../core/AssetManager';
import {
  playRadioDeniedSfx,
  playRadioHoldStartSfx,
  playRadioSupportTriggerSfx,
  unlockRadioAudio,
} from '../audio/RadioSfx';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { computeLeadPoint } from '../combat/LeadCalculator';
import type { EffectsSystem } from '../combat/EffectsSystem';
import type { WeaponSystem } from '../combat/WeaponSystem';
import type { Ship } from '../ships/Ship';
import type { World } from '../world/World';
import { SupportInventory, type SupportTierId } from './SupportInventory';

export type SupportPhase = 'IDLE' | 'DIVING' | 'ESCORTING' | 'DEPARTING';

export interface SupportHudBridge {
  showToast: (text: string, duration?: number) => void;
  triggerSupportGoldenGlow: (durationSec: number) => void;
  showRadioSubtitle: (callsign: string, text: string, durationSec: number) => void;
  pulseSupportDenied: () => void;
}

export interface AlliedRadarBlip {
  x: number;
  z: number;
  isAce: boolean;
}

interface AlliedWingmanSlot {
  active: boolean;
  mode: 'DIVING' | 'ESCORTING' | 'DEPARTING';
  livery: AlliedLiveryKind;
  isAce: boolean;
  slotIndex: number;
  slotSide: -1 | 1;
  slotRank: 0 | 1;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  forward: THREE.Vector3;
  quaternion: THREE.Quaternion;
  euler: THREE.Euler;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  propAngle: number;
  burstTimer: number;
  burstCooling: boolean;
  fireCooldown: number;
  salvoFired: boolean;
  smokeTimer: number;
  departTimer: number;
}

interface LiveryRenderBatch {
  assets: SharedAlliedVariantAssets;
  bodyInst: THREE.InstancedMesh;
  propInst: THREE.InstancedMesh;
  capacity: number;
  count: number;
}

const MAX_WINGMEN = 4;
const ACE_KILL_LINES = [
  '目标命中起火！继续锁定下一架敌机！',
  '漂亮！空域威胁已清除一架！',
  '金翼一号确认击坠，长机保持航向！',
] as const;

const LIVERY_CAPACITIES: Record<AlliedLiveryKind, number> = {
  free: 2,
  silver: 4,
  gold_ace: 1,
  gold_wing: 2,
};

const UP_VEC = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * Manages the 3-tier Radio Call Allied Wingman Support system:
 * - Long-press 0.8s trigger (HUD right button or KeyT) with 0.5s slow-mo, Web Audio radio SFX & golden vignette
 * - Cloud-dive entry -> flanking escort & tier-specific AI -> climb-out departure
 * - Anti-collision & gunsight cone avoidance (never hits player or blocks center reticle)
 * - Strictly <= 10 added Draw Calls via cached 2-DC-per-livery InstancedMeshes
 */
export class AlliedSupportSystem {
  readonly inventory = new SupportInventory();

  phase: SupportPhase = 'IDLE';
  activeTier: SupportTierId | null = null;
  holdSec = 0;
  cooldownRemaining = 0;
  escortRemaining = 0;
  slowMoTimer = 0;
  callElapsed = 0;

  private readonly scene: THREE.Scene;
  private readonly slots: AlliedWingmanSlot[] = [];
  private readonly batches = new Map<AlliedLiveryKind, LiveryRenderBatch>();
  private readonly radarBlips: AlliedRadarBlip[] = [];

  private prevHeld = false;
  private holdBlockedThisPress = false;
  private killSubtitleCooldown = 0;
  private killLineIdx = 0;
  private departureSubtitleShown = false;

  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpToTarget = new THREE.Vector3();
  private readonly tmpRel = new THREE.Vector3();
  private readonly tmpPerp = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();
  private readonly tmpFireDir = new THREE.Vector3();
  private readonly tmpLead = new THREE.Vector3();
  private readonly tmpPropPos = new THREE.Vector3();
  private readonly tmpPropQuat = new THREE.Quaternion();
  private readonly tmpSpinQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpAliveEnemies: EnemyAircraft[] = [];
  private readonly tmpAliveShips: Ship[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < MAX_WINGMEN; i++) {
      this.slots.push({
        active: false,
        mode: 'DIVING',
        livery: 'free',
        isAce: false,
        slotIndex: i,
        slotSide: i % 2 === 0 ? -1 : 1,
        slotRank: i < 2 ? 0 : 1,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        forward: new THREE.Vector3(0, 0, -1),
        quaternion: new THREE.Quaternion(),
        euler: new THREE.Euler(0, 0, 0, 'YXZ'),
        yaw: 0,
        pitch: 0,
        roll: 0,
        speed: BALANCE.SUPPORT.cruiseSpeed,
        propAngle: i * 1.1,
        burstTimer: 0,
        burstCooling: false,
        fireCooldown: 0.25 + i * 0.14,
        salvoFired: false,
        smokeTimer: 0,
        departTimer: 0,
      });
    }
  }

  get activePlaneCount(): number {
    let n = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].active) n++;
    }
    return n;
  }

  get holdProgress(): number {
    return Math.max(0, Math.min(1, this.holdSec / BALANCE.SUPPORT.holdDurationSec));
  }

  getTimeScale(): number {
    if (this.slowMoTimer <= 0) return 1.0;
    const minScale = BALANCE.SUPPORT.slowMoTimeScale;
    const easeWindow = 0.18;
    if (this.slowMoTimer >= easeWindow) return minScale;
    const t = 1 - this.slowMoTimer / easeWindow;
    return minScale + (1 - minScale) * t;
  }

  getRadarBlips(): readonly AlliedRadarBlip[] {
    this.radarBlips.length = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      this.radarBlips.push({
        x: s.position.x,
        z: s.position.z,
        isAce: s.isAce,
      });
    }
    return this.radarBlips;
  }

  updateInputAndTimers(
    realDt: number,
    supportHeld: boolean,
    player: PlayerAircraft,
    hud: SupportHudBridge
  ): void {
    if (this.cooldownRemaining > 0) {
      this.cooldownRemaining = Math.max(0, this.cooldownRemaining - realDt);
    }
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - realDt);
    }
    if (this.killSubtitleCooldown > 0) {
      this.killSubtitleCooldown = Math.max(0, this.killSubtitleCooldown - realDt);
    }

    const tierId = this.inventory.selectedTier;
    const tierCfg = BALANCE.SUPPORT.TIERS[tierId];

    if (supportHeld && !this.prevHeld) {
      unlockRadioAudio();
      this.holdBlockedThisPress = false;
      this.holdSec = 0;

      if (!player.alive) {
        this.holdBlockedThisPress = true;
      } else if (this.phase === 'DIVING' || this.phase === 'ESCORTING') {
        playRadioDeniedSfx();
        hud.pulseSupportDenied();
        hud.showToast('友军编队正在空域护航中', 1.5);
        this.holdBlockedThisPress = true;
      } else if (!this.inventory.hasStock(tierId)) {
        playRadioDeniedSfx();
        hud.pulseSupportDenied();
        hud.showToast(`「${tierCfg.name}」数量为 0，请在标题页切换档位或模拟补给`, 2.4);
        this.holdBlockedThisPress = true;
      } else if (this.cooldownRemaining > 0) {
        playRadioDeniedSfx();
        hud.pulseSupportDenied();
        hud.showToast(`无线电冷却中（还需 ${Math.ceil(this.cooldownRemaining)}s）`, 1.5);
        this.holdBlockedThisPress = true;
      } else {
        playRadioHoldStartSfx();
      }
    }

    if (supportHeld && !this.holdBlockedThisPress && player.alive) {
      this.holdSec += realDt;
      if (this.holdSec >= BALANCE.SUPPORT.holdDurationSec) {
        this.holdSec = 0;
        this.holdBlockedThisPress = true;
        this.triggerSupportCall(tierId, player, hud);
      }
    } else if (!supportHeld) {
      this.holdSec = 0;
      this.holdBlockedThisPress = false;
    }

    this.prevHeld = supportHeld;
  }

  private triggerSupportCall(tierId: SupportTierId, player: PlayerAircraft, hud: SupportHudBridge): void {
    const cfg = BALANCE.SUPPORT;
    const tierCfg = cfg.TIERS[tierId];

    if (!this.inventory.consumeOne(tierId)) {
      playRadioDeniedSfx();
      hud.pulseSupportDenied();
      hud.showToast(`「${tierCfg.name}」数量为 0，请在标题页切换档位或模拟补给`, 2.4);
      return;
    }

    this.activeTier = tierId;
    this.phase = 'DIVING';
    this.callElapsed = 0;
    this.escortRemaining = tierCfg.escortSec;
    this.cooldownRemaining = tierCfg.cooldownSec;
    this.slowMoTimer = cfg.slowMoDurationSec;
    this.departureSubtitleShown = false;

    playRadioSupportTriggerSfx(tierId);
    hud.triggerSupportGoldenGlow(cfg.goldenGlowDurationSec);
    hud.showToast(`✈️ ${tierCfg.name}已响应呼叫，俯冲入场！`, 2.2);

    if (tierCfg.hasSubtitles) {
      hud.showRadioSubtitle(
        '🎙️ 金翼王牌 · 一号机',
        '「金翼一号抵达战区！长机稳住航向，最近敌机交给我锁定清扫！」',
        3.8
      );
    }

    this.spawnSquadron(tierId, player);
  }

  private spawnSquadron(tierId: SupportTierId, player: PlayerAircraft): void {
    const cfg = BALANCE.SUPPORT;
    const tierCfg = cfg.TIERS[tierId];
    const pPos = player.flight.position;
    const pFwd = player.flight.forward;
    const pRight = player.flight.right;

    // Deactivate all slots first
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
    }

    // Spawn layouts flanking player high in the cloud deck, diving smoothly into formation
    const count = tierCfg.totalPlanes;
    for (let i = 0; i < count; i++) {
      const slot = this.slots[i];
      let livery: AlliedLiveryKind = 'free';
      let isAce = false;
      let side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      let rank: 0 | 1 = i < 2 ? 0 : 1;
      let latSpread = side * (rank === 0 ? 34 : 58);
      let backDist = cfg.diveBehindOffsetM + rank * 22;
      let altExtra = cfg.diveAltitudeOffsetM + rank * 16;

      if (tierId === 'silver') {
        livery = 'silver';
      } else if (tierId === 'gold') {
        if (i === 0) {
          livery = 'gold_ace';
          isAce = true;
          side = 1;
          rank = 0;
          latSpread = 28;
          backDist = cfg.diveBehindOffsetM - 10;
          altExtra = cfg.diveAltitudeOffsetM + 10;
        } else {
          livery = 'gold_wing';
          side = i === 1 ? -1 : 1;
          rank = i === 1 ? 0 : 1;
          latSpread = i === 1 ? -34 : 54;
          backDist = cfg.diveBehindOffsetM + 16;
          altExtra = cfg.diveAltitudeOffsetM + 26;
        }
      }

      this.ensureBatch(livery);

      slot.active = true;
      slot.mode = 'DIVING';
      slot.livery = livery;
      slot.isAce = isAce;
      slot.slotSide = side;
      slot.slotRank = rank;
      slot.position.set(
        pPos.x - pFwd.x * backDist + pRight.x * latSpread,
        Math.max(185, Math.min(cfg.maxAltitude - 8, pPos.y + altExtra)),
        pPos.z - pFwd.z * backDist + pRight.z * latSpread
      );
      slot.yaw = player.flight.yaw;
      slot.pitch = -0.52;
      slot.roll = -side * 0.25;
      slot.speed = cfg.pursuitSpeed * 1.45;
      slot.burstTimer = 0;
      slot.burstCooling = false;
      slot.fireCooldown = 0.2 + i * 0.12;
      slot.salvoFired = false;
      slot.smokeTimer = 0;
      slot.departTimer = 0;
      this.syncSlotBasis(slot);
      slot.velocity.copy(slot.forward).multiplyScalar(slot.speed);
    }

    this.syncInstancedMeshes();
  }

  private ensureBatch(kind: AlliedLiveryKind): LiveryRenderBatch {
    const existing = this.batches.get(kind);
    if (existing) return existing;

    const assets = getSharedAlliedAssets(kind);
    const capacity = LIVERY_CAPACITIES[kind];
    const bodyInst = new THREE.InstancedMesh(assets.bodyGeo, assets.bodyMat, capacity);
    const propInst = new THREE.InstancedMesh(assets.propGeo, assets.propMat, capacity);

    bodyInst.count = 0;
    bodyInst.frustumCulled = false;
    bodyInst.visible = false;
    bodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    propInst.count = 0;
    propInst.frustumCulled = false;
    propInst.visible = false;
    propInst.renderOrder = 3;
    propInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.scene.add(bodyInst);
    this.scene.add(propInst);

    const batch: LiveryRenderBatch = {
      assets,
      bodyInst,
      propInst,
      capacity,
      count: 0,
    };
    this.batches.set(kind, batch);
    return batch;
  }

  notifyAllyKill(hud: SupportHudBridge): void {
    if (!this.activeTier) return;
    if (!BALANCE.SUPPORT.TIERS[this.activeTier].hasSubtitles) return;
    if (this.killSubtitleCooldown > 0) return;

    this.killSubtitleCooldown = 4.5;
    const line = ACE_KILL_LINES[this.killLineIdx % ACE_KILL_LINES.length];
    this.killLineIdx++;
    hud.showRadioSubtitle('🎙️ 金翼王牌 · 一号机', `「${line}」`, 2.8);
  }

  updateSim(
    simDt: number,
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    world: World,
    weapons: WeaponSystem,
    effects: EffectsSystem,
    hud: SupportHudBridge
  ): void {
    if (this.phase === 'IDLE' || !this.activeTier) {
      return;
    }

    const cfg = BALANCE.SUPPORT;
    const tierCfg = cfg.TIERS[this.activeTier];
    this.callElapsed += simDt;

    if (this.phase === 'DIVING' && this.callElapsed >= cfg.diveDurationSec) {
      this.phase = 'ESCORTING';
      for (let i = 0; i < this.slots.length; i++) {
        if (this.slots[i].active) this.slots[i].mode = 'ESCORTING';
      }
    }

    if (this.phase === 'DIVING' || this.phase === 'ESCORTING') {
      this.escortRemaining = Math.max(0, this.escortRemaining - simDt);
      if (this.escortRemaining <= 0) {
        this.phase = 'DEPARTING';
        for (let i = 0; i < this.slots.length; i++) {
          if (this.slots[i].active) {
            this.slots[i].mode = 'DEPARTING';
            this.slots[i].departTimer = 0;
          }
        }
        if (tierCfg.hasSubtitles && !this.departureSubtitleShown) {
          this.departureSubtitleShown = true;
          hud.showRadioSubtitle(
            '🎙️ 金翼王牌 · 一号机',
            '「护航时间结束，金翼编队拉起返航——祝武运昌隆，长机！」',
            3.2
          );
        }
      }
    }

    // Collect alive targets once per frame
    this.tmpAliveEnemies.length = 0;
    for (let i = 0; i < enemies.length; i++) {
      if (enemies[i].alive) this.tmpAliveEnemies.push(enemies[i]);
    }
    this.tmpAliveShips.length = 0;
    for (let i = 0; i < ships.length; i++) {
      if (ships[i].alive) this.tmpAliveShips.push(ships[i]);
    }

    const pPos = player.flight.position;
    const pFwd = player.flight.forward;
    const pRight = player.flight.right;
    const sightCosAvoidTan = Math.tan((cfg.sightlineAvoidConeDeg * Math.PI) / 180);

    let stillActive = 0;

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;

      slot.fireCooldown = Math.max(0, slot.fireCooldown - simDt);

      // Compute flanking formation anchor ahead-left / ahead-right of player
      const latM = slot.slotSide * (slot.slotRank === 0 ? cfg.formationInnerLateralM : cfg.formationOuterLateralM);
      const fwdM = slot.slotRank === 0 ? cfg.formationInnerForwardM : cfg.formationOuterForwardM;
      const upM = slot.slotRank === 0 ? cfg.formationInnerUpM : cfg.formationOuterUpM;
      const formX = pPos.x + pRight.x * latM + pFwd.x * fwdM;
      const formY = Math.max(cfg.minAltitude + 10, Math.min(cfg.maxAltitude - 30, pPos.y + upM));
      const formZ = pPos.z + pRight.z * latM + pFwd.z * fwdM;

      let targetEnemy: EnemyAircraft | null = null;
      let targetShip: Ship | null = null;
      let desiredSpeed: number = cfg.cruiseSpeed;

      if (slot.mode === 'DIVING') {
        this.tmpTarget.set(formX, formY, formZ);
        desiredSpeed = cfg.pursuitSpeed * 1.28;

        // Cloud-entry wake trail puffs during initial dive
        if (this.callElapsed < 1.1) {
          slot.smokeTimer -= simDt;
          if (slot.smokeTimer <= 0) {
            slot.smokeTimer = 0.085;
            effects.spawnSmoke(slot.position, false, 1.35);
          }
        }

        // Silver Wing entry rocket salvo (1 rocket per P-51 = 4 rockets total)
        if (
          tierCfg.entryRocketsPerPlane > 0 &&
          !slot.salvoFired &&
          this.callElapsed >= cfg.entrySalvoTriggerSec
        ) {
          slot.salvoFired = true;
          this.fireEntryRocket(slot, this.tmpAliveEnemies, this.tmpAliveShips, weapons, effects);
        }
      } else if (slot.mode === 'ESCORTING') {
        const picked = this.selectTargetForSlot(slot, tierCfg.targetMode, pPos, pFwd);
        targetEnemy = picked.enemy;
        targetShip = picked.ship;

        if (targetEnemy) {
          const dist = slot.position.distanceTo(targetEnemy.position);
          if (dist <= cfg.engageRangeM) {
            const hasLead = computeLeadPoint(
              slot.position,
              slot.velocity,
              targetEnemy.position,
              targetEnemy.velocity,
              cfg.bulletSpeed,
              cfg.fireRangeM + 120,
              this.tmpLead
            );
            this.tmpTarget.copy(hasLead ? this.tmpLead : targetEnemy.position);
            desiredSpeed = dist > 260 ? cfg.pursuitSpeed : Math.max(cfg.cruiseSpeed, player.flight.speed + 8);
          } else {
            this.tmpTarget.set(formX, formY, formZ);
            desiredSpeed = Math.max(cfg.cruiseSpeed, player.flight.speed + 6);
          }
        } else if (targetShip) {
          const dist = slot.position.distanceTo(targetShip.position);
          if (dist <= cfg.engageRangeM * 1.1) {
            this.tmpTarget.copy(targetShip.position);
            this.tmpTarget.y += targetShip.hullHeight + 24;
            desiredSpeed = cfg.cruiseSpeed + 6;
          } else {
            this.tmpTarget.set(formX, formY, formZ);
            desiredSpeed = Math.max(cfg.cruiseSpeed, player.flight.speed + 4);
          }
        } else {
          this.tmpTarget.set(formX, formY, formZ);
          desiredSpeed = Math.max(cfg.cruiseSpeed * 0.9, player.flight.speed);
        }
      } else {
        // DEPARTING: climb steeply back into high cloud deck
        slot.departTimer += simDt;
        this.tmpTarget.set(
          slot.position.x + slot.forward.x * 260 + pRight.x * slot.slotSide * 85,
          slot.position.y + 220,
          slot.position.z + slot.forward.z * 260 + pRight.z * slot.slotSide * 85
        );
        desiredSpeed = cfg.pursuitSpeed * 1.35;
        if (slot.departTimer >= cfg.departDurationSec || slot.position.y >= 620) {
          slot.active = false;
          continue;
        }
      }

      // Clamp target altitude during dive/escort (unbounded climb on depart)
      if (slot.mode !== 'DEPARTING') {
        this.tmpTarget.y = Math.max(cfg.minAltitude, Math.min(cfg.maxAltitude, this.tmpTarget.y));
      }

      // Apply bounded yaw/pitch tracking toward tmpTarget
      const agility = slot.isAce ? 1.25 : 1.0;
      this.tmpToTarget.subVectors(this.tmpTarget, slot.position);
      const flatDist = Math.hypot(this.tmpToTarget.x, this.tmpToTarget.z) || 1;
      const desiredYaw = Math.atan2(-this.tmpToTarget.x, -this.tmpToTarget.z);
      let yawDiff = desiredYaw - slot.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      const maxYawStep = cfg.maxTurnRate * agility * simDt;
      const yawStep = Math.max(-maxYawStep, Math.min(maxYawStep, yawDiff));
      slot.yaw += yawStep;

      const rawDesiredPitch =
        slot.mode === 'DEPARTING'
          ? cfg.departClimbPitchRad
          : Math.max(-0.78, Math.min(0.68, Math.atan2(this.tmpToTarget.y, flatDist)));
      const maxPitchStep = cfg.maxPitchRate * agility * simDt;
      const pitchDiff = rawDesiredPitch - slot.pitch;
      slot.pitch += Math.max(-maxPitchStep, Math.min(maxPitchStep, pitchDiff));

      const targetRoll = Math.max(-0.98, Math.min(0.98, (yawStep / Math.max(simDt, 0.001)) * 0.56));
      slot.roll += (targetRoll - slot.roll) * (1 - Math.exp(-6.0 * simDt));

      slot.speed += (desiredSpeed - slot.speed) * (1 - Math.exp(-2.8 * simDt));
      this.syncSlotBasis(slot);
      slot.velocity.copy(slot.forward).multiplyScalar(slot.speed);
      slot.position.addScaledVector(slot.velocity, simDt);

      // Strict anti-collision & gunsight cone avoidance (never collides with player or blocks center sight)
      if (slot.mode !== 'DEPARTING') {
        this.enforceSafetySeparation(slot, i, pPos, pFwd, pRight, sightCosAvoidTan, world, simDt);
      }

      slot.propAngle += 46 * simDt;

      // Allied burst firing during escorting
      if (slot.mode === 'ESCORTING') {
        this.updateSlotFiring(slot, targetEnemy, targetShip, tierCfg.firepowerScale, tierCfg.spreadRad, simDt, weapons);
      }

      stillActive++;
    }

    if (stillActive === 0) {
      this.phase = 'IDLE';
      this.activeTier = null;
    }

    this.syncInstancedMeshes();
  }

  private enforceSafetySeparation(
    slot: AlliedWingmanSlot,
    index: number,
    pPos: THREE.Vector3,
    pFwd: THREE.Vector3,
    pRight: THREE.Vector3,
    sightConeTan: number,
    world: World,
    simDt: number
  ): void {
    const cfg = BALANCE.SUPPORT;

    // 1. Player clearance sphere (never collide with player)
    this.tmpRel.subVectors(slot.position, pPos);
    const distToPlayer = this.tmpRel.length();
    if (distToPlayer < cfg.minPlayerClearanceM) {
      if (distToPlayer < 0.1) {
        this.tmpRel.copy(pRight).multiplyScalar(slot.slotSide);
      } else {
        this.tmpRel.multiplyScalar(1 / distToPlayer);
      }
      const push = cfg.minPlayerClearanceM - distToPlayer;
      slot.position.addScaledVector(this.tmpRel, push);
    }

    // 2. Player forward gunsight cone avoidance (never block center reticle)
    this.tmpRel.subVectors(slot.position, pPos);
    const fwdDist = this.tmpRel.dot(pFwd);
    if (fwdDist > -4 && fwdDist < cfg.sightlineAvoidRangeM) {
      this.tmpPerp.copy(this.tmpRel).addScaledVector(pFwd, -fwdDist);
      const latDist = this.tmpPerp.length();
      const coneRadius = Math.max(11, fwdDist * sightConeTan);
      if (latDist < coneRadius) {
        const rightProj = this.tmpRel.dot(pRight);
        const escapeSign = rightProj === 0 ? slot.slotSide : rightProj > 0 ? 1 : -1;
        const needed = coneRadius - latDist;
        slot.position.addScaledVector(pRight, escapeSign * Math.min(needed, 42 * simDt + needed * 0.45));
      }
    }

    // 3. Peer separation among wingmen
    for (let j = 0; j < this.slots.length; j++) {
      if (j === index) continue;
      const other = this.slots[j];
      if (!other.active) continue;
      this.tmpRel.subVectors(slot.position, other.position);
      const d = this.tmpRel.length();
      if (d < cfg.minPeerClearanceM && d > 0.01) {
        const push = (cfg.minPeerClearanceM - d) * 0.5;
        slot.position.addScaledVector(this.tmpRel, push / d);
      }
    }

    // 4. Sea floor & island clearance
    if (slot.position.y < cfg.minAltitude) {
      slot.position.y = cfg.minAltitude;
      slot.pitch = Math.max(slot.pitch, 0.18);
    }
    const groundY = world.getTerrainHeightAt(slot.position.x, slot.position.z);
    if (groundY > 0 && slot.position.y < groundY + 24) {
      slot.position.y = groundY + 24;
      slot.pitch = Math.max(slot.pitch, 0.24);
    }
    const islandHit = world.checkIslandCollision(slot.position, 14);
    if (islandHit) {
      slot.position.y += 28 * simDt;
      slot.pitch = Math.max(slot.pitch, 0.3);
    }
  }

  private selectTargetForSlot(
    slot: AlliedWingmanSlot,
    mode: 'tailing' | 'distributed' | 'nearest_lock',
    pPos: THREE.Vector3,
    pFwd: THREE.Vector3
  ): { enemy: EnemyAircraft | null; ship: Ship | null } {
    const aliveE = this.tmpAliveEnemies;
    const aliveS = this.tmpAliveShips;

    if (aliveE.length > 0) {
      if (mode === 'tailing') {
        // Free wingmen prioritize enemies behind the player and aiming toward the player
        let best: EnemyAircraft | null = null;
        let bestScore = -Infinity;
        for (let i = 0; i < aliveE.length; i++) {
          const e = aliveE[i];
          this.tmpRel.subVectors(e.position, pPos);
          const dist = this.tmpRel.length() || 1;
          this.tmpRel.multiplyScalar(1 / dist);
          const behindPlayer = -pFwd.dot(this.tmpRel); // +1 directly behind
          const aimingAtPlayer = -e.forward.dot(this.tmpRel); // +1 enemy nose pointing at player
          let score = 1000 - dist * 0.6;
          if (dist < 760 && behindPlayer > 0.05 && aimingAtPlayer > 0.2) {
            score += 2000 + behindPlayer * 500 + aimingAtPlayer * 600;
          }
          if (score > bestScore) {
            bestScore = score;
            best = e;
          }
        }
        return { enemy: best, ship: null };
      }

      if (mode === 'distributed') {
        // Silver P-51 squadron distributes evenly across alive fighters
        return { enemy: aliveE[slot.slotIndex % aliveE.length], ship: null };
      }

      // Gold Ace: auto-locks nearest alive enemy fighter
      let nearest: EnemyAircraft | null = null;
      let nearestDistSq = Infinity;
      for (let i = 0; i < aliveE.length; i++) {
        const e = aliveE[i];
        const dSq = slot.isAce ? e.position.distanceToSquared(pPos) : e.position.distanceToSquared(slot.position);
        if (dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearest = e;
        }
      }
      return { enemy: nearest, ship: null };
    }

    if (aliveS.length > 0) {
      let nearestShip: Ship | null = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < aliveS.length; i++) {
        const s = aliveS[i];
        const dSq = s.position.distanceToSquared(slot.position);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          nearestShip = s;
        }
      }
      return { enemy: null, ship: nearestShip };
    }

    return { enemy: null, ship: null };
  }

  private fireEntryRocket(
    slot: AlliedWingmanSlot,
    aliveEnemies: readonly EnemyAircraft[],
    aliveShips: readonly Ship[],
    weapons: WeaponSystem,
    effects: EffectsSystem
  ): void {
    const cfg = BALANCE.SUPPORT;
    let aimed = false;

    if (aliveEnemies.length > 0) {
      const target = aliveEnemies[slot.slotIndex % aliveEnemies.length];
      aimed = true;
      const hasLead = computeLeadPoint(
        slot.position,
        slot.velocity,
        target.position,
        target.velocity,
        240,
        BALANCE.WEAPONS.ROCKET.range,
        this.tmpLead
      );
      this.tmpFireDir.subVectors(hasLead ? this.tmpLead : target.position, slot.position).normalize();
    } else if (aliveShips.length > 0) {
      const ship = aliveShips[slot.slotIndex % aliveShips.length];
      aimed = true;
      this.tmpTarget.copy(ship.position);
      this.tmpTarget.y += ship.hullHeight * 0.6;
      this.tmpFireDir.subVectors(this.tmpTarget, slot.position).normalize();
    }

    if (!aimed) {
      this.tmpFireDir.copy(slot.forward);
    }

    this.tmpMuzzle.copy(slot.position).addScaledVector(slot.forward, 1.8);
    this.tmpMuzzle.y -= 0.8;
    weapons.fireAllyRocket(this.tmpMuzzle, this.tmpFireDir, slot.velocity, cfg.entryRocketDamageScale);
    effects.spawnSmoke(this.tmpMuzzle, false, 1.15);
  }

  private updateSlotFiring(
    slot: AlliedWingmanSlot,
    enemy: EnemyAircraft | null,
    ship: Ship | null,
    firepowerScale: number,
    spreadRad: number,
    simDt: number,
    weapons: WeaponSystem
  ): void {
    const cfg = BALANCE.SUPPORT;
    slot.burstTimer += simDt;
    if (slot.burstCooling) {
      if (slot.burstTimer >= cfg.burstPauseSec) {
        slot.burstCooling = false;
        slot.burstTimer = 0;
      }
      return;
    }
    if (slot.burstTimer >= cfg.burstDurationSec) {
      slot.burstCooling = true;
      slot.burstTimer = 0;
      return;
    }
    if (slot.fireCooldown > 0) return;

    const targetPos = enemy ? enemy.position : ship ? ship.position : null;
    if (!targetPos) return;

    this.tmpToTarget.subVectors(targetPos, slot.position);
    const dist = this.tmpToTarget.length();
    if (dist > cfg.fireRangeM || dist < 12) return;

    this.tmpToTarget.multiplyScalar(1 / dist);
    const minCos = Math.cos((cfg.fireConeDeg * Math.PI) / 180);
    if (slot.forward.dot(this.tmpToTarget) < minCos) return;

    slot.fireCooldown = 1 / (cfg.baseFireRate * (0.78 + firepowerScale * 0.45));
    const damage = BALANCE.WEAPONS.MACHINE_GUN.damage * firepowerScale;

    this.tmpFireDir.copy(this.tmpToTarget);
    this.tmpFireDir.x += (Math.random() - 0.5) * spreadRad * 2;
    this.tmpFireDir.y += (Math.random() - 0.5) * spreadRad * 2;
    this.tmpFireDir.z += (Math.random() - 0.5) * spreadRad * 2;
    this.tmpFireDir.normalize();

    const batch = this.batches.get(slot.livery);
    const muzzleOffset = batch ? batch.assets.muzzleOffsets[slot.slotIndex % 2] : undefined;
    if (muzzleOffset) {
      this.tmpMuzzle.copy(muzzleOffset).applyQuaternion(slot.quaternion).add(slot.position);
    } else {
      this.tmpMuzzle.copy(slot.position).addScaledVector(slot.forward, 2.2);
    }
    weapons.fireAllyBullet(this.tmpMuzzle, this.tmpFireDir, slot.velocity, damage);
  }

  private syncSlotBasis(slot: AlliedWingmanSlot): void {
    slot.euler.set(slot.pitch, slot.yaw, slot.roll, 'YXZ');
    slot.quaternion.setFromEuler(slot.euler);
    slot.forward.set(0, 0, -1).applyQuaternion(slot.quaternion).normalize();
  }

  private syncInstancedMeshes(): void {
    for (const batch of this.batches.values()) {
      batch.count = 0;
    }

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      const batch = this.batches.get(slot.livery);
      if (!batch || batch.count >= batch.capacity) continue;

      const idx = batch.count++;
      this.tmpMat.compose(slot.position, slot.quaternion, this.tmpScale);
      batch.bodyInst.setMatrixAt(idx, this.tmpMat);

      this.tmpPropPos.set(0, 0, batch.assets.propLocalZ).applyQuaternion(slot.quaternion).add(slot.position);
      this.tmpSpinQuat.setFromAxisAngle(Z_AXIS, slot.propAngle);
      this.tmpPropQuat.copy(slot.quaternion).multiply(this.tmpSpinQuat);
      this.tmpMat.compose(this.tmpPropPos, this.tmpPropQuat, this.tmpScale);
      batch.propInst.setMatrixAt(idx, this.tmpMat);
    }

    for (const batch of this.batches.values()) {
      batch.bodyInst.count = batch.count;
      batch.propInst.count = batch.count;
      const vis = batch.count > 0;
      batch.bodyInst.visible = vis;
      batch.propInst.visible = vis;
      if (vis) {
        batch.bodyInst.instanceMatrix.needsUpdate = true;
        batch.propInst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  reset(): void {
    this.phase = 'IDLE';
    this.activeTier = null;
    this.holdSec = 0;
    this.cooldownRemaining = 0;
    this.escortRemaining = 0;
    this.slowMoTimer = 0;
    this.callElapsed = 0;
    this.prevHeld = false;
    this.holdBlockedThisPress = false;
    this.killSubtitleCooldown = 0;
    this.departureSubtitleShown = false;

    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].salvoFired = false;
    }
    for (const batch of this.batches.values()) {
      batch.count = 0;
      batch.bodyInst.count = 0;
      batch.propInst.count = 0;
      batch.bodyInst.visible = false;
      batch.propInst.visible = false;
    }
  }

  dispose(): void {
    for (const batch of this.batches.values()) {
      this.scene.remove(batch.bodyInst);
      this.scene.remove(batch.propInst);
      batch.bodyInst.dispose();
      batch.propInst.dispose();
    }
    this.batches.clear();
    disposeSharedAlliedAssets();
  }
}

// Keep unused reference tree-shakable note: UP_VEC reserved if banking offsets evolve.
void UP_VEC;
