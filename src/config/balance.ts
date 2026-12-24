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
    pitchAccel: 4.0,
    pitchDamping: 4.8,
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
} as const;
