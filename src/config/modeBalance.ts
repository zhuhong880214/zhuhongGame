/**
 * Independent per-mode mission balance & NPC HP configurations.
 * Each mode owns its own enemy HP, scores, weapon stats, drain rules, wave scripts,
 * and progress storage key — nothing is shared with AircraftMode (`balance.ts`)
 * or between Coastal AA and Beach Defense.
 */

export interface CoastalAAPlaneSpawn {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly patrolX: number;
  readonly patrolZ: number;
  readonly patrolRadius: number;
  readonly maxHp?: number;
}

export interface CoastalAAWaveSpec {
  readonly toastOnStart?: string;
  readonly planes: readonly CoastalAAPlaneSpawn[];
}

export const COASTAL_AA_BALANCE = {
  storageKey: 'pacific_skies_coastal_aa_progress_v1',
  baseMaxHp: 100,
  raidGraceSec: 4.0,
  raidCloseRadiusM: 420,
  raidDrainPerPlaneSec: 0.35,
  waveTransitionSec: 2.4,
  enemyFighter: {
    maxHp: 72, // Independent from AircraftMode's BALANCE.ENEMIES.FIGHTER.maxHp (80)
    score: 180,
    hitRadius: 5.5,
    hitRadiusBonus: 9.5,
  },
  weapon: {
    fireIntervalSec: 0.11,
    projectileSpeed: 390,
    damage: 18,
    maxRange: 1750,
    spreadRad: 0.016,
    heatPerShot: 0.055,
    coolRate: 0.36,
  },
  waves: [
    {
      planes: [
        { x: -260, y: 145, z: 580, yaw: Math.PI + 0.35, patrolX: -30, patrolZ: 440, patrolRadius: 260 },
        { x: 240, y: 165, z: 620, yaw: Math.PI - 0.35, patrolX: 30, patrolZ: 460, patrolRadius: 270 },
        { x: -60, y: 190, z: 740, yaw: Math.PI + 0.1, patrolX: 0, patrolZ: 520, patrolRadius: 300 },
        { x: 90, y: 130, z: 680, yaw: Math.PI - 0.15, patrolX: 0, patrolZ: 490, patrolRadius: 250 },
      ],
    },
    {
      toastOnStart: '第 2 波敌机大编队俯冲来袭！全力防空！',
      planes: [
        { x: -300, y: 150, z: 620, yaw: Math.PI + 0.4, patrolX: -60, patrolZ: 460, patrolRadius: 290 },
        { x: 280, y: 175, z: 620, yaw: Math.PI - 0.4, patrolX: 60, patrolZ: 460, patrolRadius: 290 },
        { x: -130, y: 205, z: 760, yaw: Math.PI + 0.1, patrolX: 0, patrolZ: 520, patrolRadius: 320 },
        { x: 130, y: 135, z: 700, yaw: Math.PI - 0.1, patrolX: 0, patrolZ: 500, patrolRadius: 260 },
        { x: 0, y: 175, z: 820, yaw: Math.PI, patrolX: 0, patrolZ: 540, patrolRadius: 310, maxHp: 90 },
      ],
    },
  ] as readonly CoastalAAWaveSpec[],
} as const;

export interface BeachCraftSpawn {
  readonly x: number;
  readonly z: number;
  readonly targetX: number;
  readonly speed: number;
  readonly maxHp: number;
  readonly troopCount: number;
}

export interface BeachShipSpawn {
  readonly slotIndex: 0 | 1;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

export interface BeachWaveSpec {
  readonly toastOnStart?: string;
  readonly ships: readonly BeachShipSpawn[];
  readonly craft: readonly BeachCraftSpawn[];
}

export const BEACH_DEFENSE_BALANCE = {
  storageKey: 'pacific_skies_beach_defense_progress_v1',
  baseMaxHp: 100,
  shipGraceSec: 6.0,
  shipDrainPerShipSec: 0.3,
  troopBreachDrainPerSec: 1.4,
  waveTransitionSec: 2.4,
  destroyer: {
    maxHp: 220, // Independent from AircraftMode's BALANCE.SHIPS.DESTROYER.maxHp (400)
    score: 350,
    speed: 4.5,
    aaRange: 900,
    aaIntervalSec: 3.2,
  },
  cruiser: {
    maxHp: 340, // Independent from AircraftMode's BALANCE.SHIPS.CRUISER.maxHp (700)
    score: 550,
    speed: 3.2,
    aaRange: 1000,
    aaIntervalSec: 3.0,
  },
  landingCraft: {
    score: 220,
    hitRadius: 10.5,
  },
  troop: {
    maxHp: 26,
    speed: 6.2,
    score: 50,
    hitRadius: 5.2,
  },
  mg: {
    fireIntervalSec: 0.072,
    projectileSpeed: 280,
    damage: 15,
    maxRange: 950,
    spreadRad: 0.022,
    heatPerShot: 0.038,
    coolRate: 0.42,
  },
  artillery: {
    fireIntervalSec: 1.35,
    projectileSpeed: 215,
    gravity: 38,
    damage: 120,
    blastRadius: 48,
    maxRange: 1600,
    spreadRad: 0.008,
  },
  waves: [
    {
      ships: [{ slotIndex: 0, x: -150, z: 620, yaw: -Math.PI * 0.5 }],
      craft: [
        { x: -55, z: 540, targetX: -55, speed: 13.5, maxHp: 70, troopCount: 4 },
        { x: 0, z: 590, targetX: 0, speed: 12.5, maxHp: 70, troopCount: 4 },
        { x: 58, z: 560, targetX: 58, speed: 13.5, maxHp: 70, troopCount: 4 },
      ],
    },
    {
      toastOnStart: '第 2 波抢滩强攻！敌巡洋舰与 4 艘登陆艇逼近滩头',
      ships: [
        { slotIndex: 0, x: -180, z: 580, yaw: -Math.PI * 0.5 },
        { slotIndex: 1, x: 175, z: 690, yaw: Math.PI * 0.5 },
      ],
      craft: [
        { x: -75, z: 560, targetX: -65, speed: 15.0, maxHp: 80, troopCount: 4 },
        { x: -20, z: 620, targetX: -18, speed: 14.5, maxHp: 80, troopCount: 4 },
        { x: 28, z: 600, targetX: 24, speed: 14.5, maxHp: 80, troopCount: 4 },
        { x: 78, z: 570, targetX: 65, speed: 15.0, maxHp: 80, troopCount: 4 },
      ],
    },
  ] as readonly BeachWaveSpec[],
} as const;
