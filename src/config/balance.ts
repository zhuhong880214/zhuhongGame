/**
 * Unified game balance baseline (V3 §14).
 * All tunable gameplay numbers live here as the single source of truth.
 * Stage 2+ sections are pre-declared for continuity and unused in Stage 1.
 */
export const BALANCE = {
  PLAYER: {
    maxHp: 100,
    cruiseSpeed: 24, // m/s (reduced further for easier play)
    boostSpeed: 42, // m/s
    minSpeed: 15, // m/s
    maxDiveSpeed: 52, // m/s
    maxRollDeg: 55,
    maxPitchDeg: 62,
    rollAccel: 5.0, // rad/s²-ish blend toward target roll
    rollReturnRate: 3.8, // auto-leveling rate when turn input is neutral
    yawFromRollRate: 0.95, // rad/s at full bank * sin(roll) scaling
    directYawRate: 0.36, // mild rudder authority
    pitchAccel: 6.2,
    pitchDamping: 4.8, // used only during collision bounce recovery
    pitchBrakeDamping: 22.0, // instant pitch-rate arrest on input release
    horizonSnapDeg: 7.0, // directional magnetic capture band when returning toward horizon
    horizonOvershootDeg: 4.5, // slight overshoot capture across 0° when leveling off
    horizonIdleSnapDeg: 1.8, // flat-cruise micro-deadband around 0°
    horizonSnapRate: 4.8, // smooth magnetic glide rate to 0°
    autoLevelRate: 6.5, // one-tap autopilot level-off rate (F / double-tap joystick)
    bounceTrimHoldSec: 0.65, // brief nose-up hold after collision bounce recovery
    maxPitchRate: 1.15, // rad/s
    speedResponse: 2.2,
    diveAccel: 8,
    climbDecel: 7,
    maxAltitude: 600, // m
    softCeilingStart: 520, // m
    seaCollisionAltitude: 6, // m
    collisionBounceAltitude: 28, // m
    collisionDamage: 35,
    collisionInvulnSec: 1.5,
    damagedSmokeThreshold: 0.4,
    hitRadius: 4.2,
    spawnPosition: [0, 145, 580] as readonly [number, number, number],
    spawnYaw: 0, // facing -Z toward incoming enemy squadron
  },

  WORLD: {
    battlefieldRadius: 3000, // m
    boundaryGraceSec: 5,
    boundarySteerStrength: 0.85,
    oceanSize: 9000, // m
    oceanTileSize: 180, // m per repeated texture tile
    fogNear: 950,
    fogFar: 3900,
    fogColor: 0x99c4e0,
  },

  CAMERA: {
    // Frames aircraft cleanly in lower-center third matching storyboard layout
    followDistance: 13.5,
    followHeight: 3.9,
    lookAheadDistance: 46,
    lookHeightOffset: 2.2,
    posDampingTau: 0.13, // seconds (exponential damping time constant)
    lookDampingTau: 0.09,
    rollFollowFactor: 0.22,
    baseFov: 62,
    boostFov: 72,
    fovDampingTau: 0.18,
  },

  WEAPONS: {
    MACHINE_GUN: {
      damage: 8,
      fireRate: 12, // rounds / sec
      range: 600, // m
      projectileSpeed: 420, // m/s relative to shooter
      spreadRad: 0.011,
      overheatTimeSec: 3.5,
      cooldownTimeSec: 1.8, // forced cooldown duration after hitting overheat
      passiveCoolRate: 0.45, // heat/sec cooled when not firing & not locked out
      hitRadiusBonus: 3.8, // generous arcade hitbox assist
      poolSize: 160,
    },
    // Stage 2 baseline (V3 §14) — not instantiated in Stage 1
    ROCKET: {
      damage: 120,
      blastRadius: 25,
      initialAmmo: 6,
      range: 900,
      fireIntervalSec: 1.2,
      reloadTimeSec: 6.0,
      pickupAmmoRestore: 2,
    },
  },

  ENEMIES: {
    FIGHTER: {
      maxHp: 80,
      score: 100,
      stage1Count: 5,
      cruiseSpeed: 18,
      combatSpeed: 22,
      minSpeed: 13,
      maxTurnRate: 0.62, // rad/s
      maxPitchRate: 0.55, // rad/s
      detectRange: 1600,
      attackRange: 540,
      attackConeDeg: 18,
      disengageDistance: 175,
      disengageDurationSec: 3.0,
      dogfightSwitchSec: 4.0,
      fireRate: 3.8, // bursts spaced naturally
      bulletSpeed: 100,
      bulletDamage: 5,
      bulletRange: 560,
      accuracySpreadRad: 0.085,
      damagedHpRatio: 0.4,
      damagedSpeedFactor: 0.78,
      damagedTurnFactor: 0.78,
      hitRadius: 5.5,
      minAltitude: 38,
      maxAltitude: 520,
      patrolRadius: 2400,
    },
  },

  EFFECTS: {
    maxSparks: 90,
    maxSmoke: 140,
    maxExplosions: 28,
    maxDebris: 70,
  },

  // Stage 2+ baseline (V3 §14) — retained here as single source of truth
  FUEL: {
    max: 100,
    cruiseDrainPerSec: 0.35,
    boostDrainPerSec: 1.2,
    lowWarningRatio: 0.2,
    emergencyGlideSec: 15,
  },

  PICKUPS: {
    fuelRestore: 35,
    hpRestore: 10,
    rocketRestore: 2,
    magnetRadius: 40,
    enemyDropChance: 0.25,
    guaranteedDropIntervalSec: 45,
  },

  SHIPS: {
    DESTROYER: { maxHp: 400, score: 500 },
    CRUISER: { maxHp: 700, score: 1000 },
    CARRIER_BOSS: { maxHp: 1200, score: 2000 },
  },

  FLAK: {
    intervalMinSec: 1.8,
    intervalMaxSec: 2.5,
    warningSec: 0.8,
    blastRadius: 22,
    damage: 10,
  },

  // Radio Call Allied Wingman Support (local simulation & future monetization stub)
  SUPPORT: {
    holdDurationSec: 0.8,
    slowMoDurationSec: 0.5,
    slowMoTimeScale: 0.35,
    goldenGlowDurationSec: 1.4,
    allyKillScoreMultiplier: 0.5,
    diveAltitudeOffsetM: 64,
    diveBehindOffsetM: 28,
    diveDurationSec: 2.0,
    departDurationSec: 3.2,
    departClimbPitchRad: 0.56,
    formationInnerLateralM: 19,
    formationInnerForwardM: 22,
    formationInnerUpM: 2.5,
    formationOuterLateralM: 32,
    formationOuterForwardM: 14,
    formationOuterUpM: 5.5,
    minPlayerClearanceM: 24,
    minPeerClearanceM: 16,
    sightlineAvoidConeDeg: 16,
    sightlineAvoidRangeM: 210,
    cruiseSpeed: 30,
    pursuitSpeed: 40,
    maxTurnRate: 1.55,
    maxPitchRate: 1.25,
    minAltitude: 34,
    maxAltitude: 540,
    engageRangeM: 980,
    fireRangeM: 580,
    fireConeDeg: 20,
    baseFireRate: 5.2,
    burstDurationSec: 1.15,
    burstPauseSec: 0.42,
    bulletSpeed: 420,
    entrySalvoTriggerSec: 1.05,
    entryRocketDamageScale: 0.75,
    initialSimStock: {
      silver: 2,
      gold: 1,
    },
    simRefillPackSize: {
      silver: 3,
      gold: 2,
    },
    TIERS: {
      free: {
        id: 'free',
        name: '免费僚机',
        shortLabel: '僚机',
        totalPlanes: 2,
        acePlanes: 0,
        cooldownSec: 90,
        escortSec: 20,
        firepowerScale: 0.4,
        entryRocketsPerPlane: 0,
        spreadRad: 0.032,
        targetMode: 'tailing',
        consumesItem: false,
        hasSubtitles: false,
      },
      silver: {
        id: 'silver',
        name: '银翼编队',
        shortLabel: '银翼',
        totalPlanes: 4,
        acePlanes: 0,
        cooldownSec: 60,
        escortSec: 25,
        firepowerScale: 0.7,
        entryRocketsPerPlane: 1,
        spreadRad: 0.022,
        targetMode: 'distributed',
        consumesItem: true,
        hasSubtitles: false,
      },
      gold: {
        id: 'gold',
        name: '金翼王牌',
        shortLabel: '金翼',
        totalPlanes: 3,
        acePlanes: 1,
        cooldownSec: 45,
        escortSec: 30,
        firepowerScale: 1.0,
        entryRocketsPerPlane: 0,
        spreadRad: 0.012,
        targetMode: 'nearest_lock',
        consumesItem: true,
        hasSubtitles: true,
      },
    },
  },

  // Campaign / Stage configurations (Batch M1: Pearl Harbor, M2: Midway Atoll, Classic Fleet)
  STAGES: {
    PEARL_HARBOR: {
      id: 'pearl_harbor' as const,
      name: 'M1 珍珠港',
      fullTitle: '珍珠港环礁保卫战',
      spawnPosition: [0, 145, 1080] as readonly [number, number, number],
      spawnYaw: 0,
      baseMaxHp: 100,
      baseAttackCenter: [120, 60] as readonly [number, number],
      baseAttackRadiusM: 760,
      baseAttackGraceSec: 8,
      baseDamagePerEnemyPerSec: 0.45,
      baseMaxDamagePerSec: 1.35,
      shoreAaRangeM: 480,
      shoreAaFireIntervalSec: 2.2,
      waveTransitionSec: 2.2,
      totalWaves: 3,
      totalEnemies: 12,
      totalShips: 4,
    },
    MIDWAY_ATOLL: {
      id: 'midway_atoll' as const,
      name: 'M2 中途岛',
      fullTitle: '中途岛双岛航母决战',
      spawnPosition: [-480, 145, 980] as readonly [number, number, number],
      spawnYaw: -0.28,
      baseMaxHp: 100,
      baseAttackCenter: [-720, 220] as readonly [number, number],
      baseAttackRadiusM: 820,
      baseAttackGraceSec: 8,
      baseDamagePerEnemyPerSec: 0.45,
      baseMaxDamagePerSec: 1.35,
      shoreAaRangeM: 500,
      shoreAaFireIntervalSec: 2.0,
      waveTransitionSec: 2.4,
      totalWaves: 3,
      totalEnemies: 14,
      totalShips: 6,
    },
    GUADALCANAL: {
      id: 'guadalcanal' as const,
      name: 'M3 瓜岛',
      fullTitle: '瓜岛丛林峡谷低空穿梭',
      spawnPosition: [-1180, 120, 860] as readonly [number, number, number],
      spawnYaw: -0.82,
      lowAltCeilingM: 240,
      ceilingZoneCenter: [-120, -20] as readonly [number, number],
      ceilingZoneRadiusM: 1260,
      ceilingGraceSec: 1.4,
      baseMaxHp: 100,
      baseAttackCenter: [-65, 465] as readonly [number, number],
      baseAttackRadiusM: 780,
      baseAttackGraceSec: 8,
      baseDamagePerEnemyPerSec: 0.45,
      baseMaxDamagePerSec: 1.35,
      shoreAaRangeM: 520,
      shoreAaFireIntervalSec: 2.0,
      waveTransitionSec: 2.4,
      totalWaves: 3,
      totalEnemies: 14,
      totalShips: 5,
    },
    IWO_JIMA: {
      id: 'iwo_jima' as const,
      name: 'M4 硫磺岛',
      fullTitle: '硫磺岛火山环形炮台',
      spawnPosition: [0, 155, 1180] as readonly [number, number, number],
      spawnYaw: 0,
      volcanoCenter: [-35, 35] as readonly [number, number],
      volcanoHazardRadiusM: 215,
      volcanoHazardCeilingM: 255,
      volcanoGraceSec: 1.0,
      baseMaxHp: 100,
      baseAttackCenter: [-365, 580] as readonly [number, number],
      baseAttackRadiusM: 820,
      baseAttackGraceSec: 8,
      baseDamagePerEnemyPerSec: 0.45,
      baseMaxDamagePerSec: 1.35,
      shoreAaRangeM: 540,
      shoreAaFireIntervalSec: 1.9,
      waveTransitionSec: 2.4,
      totalWaves: 3,
      totalEnemies: 14,
      totalShips: 5,
    },
    OKINAWA: {
      id: 'okinawa' as const,
      name: 'M5 冲绳',
      fullTitle: '冲绳群岛跳岛进攻',
      spawnPosition: [-1160, 155, 960] as readonly [number, number, number],
      spawnYaw: -0.78,
      baseMaxHp: 100,
      baseAttackCenter: [-920, 650] as readonly [number, number],
      baseAttackRadiusM: 860,
      baseAttackGraceSec: 9,
      baseDamagePerEnemyPerSec: 0.42,
      baseMaxDamagePerSec: 1.30,
      shoreAaRangeM: 540,
      shoreAaFireIntervalSec: 1.9,
      waveTransitionSec: 2.4,
      totalWaves: 3,
      totalEnemies: 15,
      totalShips: 6,
    },
    CLASSIC_FLEET: {
      id: 'classic_fleet' as const,
      name: '经典海战',
      fullTitle: '太平洋舰队决战',
      spawnPosition: [0, 145, 580] as readonly [number, number, number],
      spawnYaw: 0,
      totalWaves: 1,
      totalEnemies: 5,
      totalShips: 4,
    },
  },
} as const;
