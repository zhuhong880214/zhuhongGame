/**
 * Player aircraft selection (F4F / F4U / F6F).
 *
 * Pure configuration + persistence module: no THREE / DOM dependencies so it can be
 * imported by the core asset factory, the flight model, the UI and the app shell alike.
 *
 * `f4f` is the untouched baseline: every multiplier is exactly 1.0, maxHp matches
 * BALANCE.PLAYER.maxHp and the livery reproduces the original Wildcat paint verbatim.
 */

export type PlayerAircraftId = 'f4f' | 'f4u' | 'f6f';

export const AIRCRAFT_ORDER: readonly PlayerAircraftId[] = ['f4f', 'f4u', 'f6f'];

/** Dedicated storage key. Never read/write aircraft-progress or coastal-progress keys here. */
export const AIRCRAFT_STORAGE_KEY = 'pacific_skies_aircraft_v1';

export type RGB = readonly [number, number, number];

export interface AircraftLivery {
  /** Canvas gradient stops for the fuselage (createLinearGradient(0, 10, 0, 225)). */
  readonly fuseStops: readonly (readonly [number, string])[];
  /** Canvas gradient stops for the wings (createLinearGradient(0, 245, 0, 378)). */
  readonly wingStops: readonly (readonly [number, string])[];
  readonly belly: string;
  readonly bellyShade: string;
  /** Anti-glare / nose recognition panel (null keeps the baseline paint). */
  readonly antiGlare: string | null;
  /** Vertical identification band on the aft fuselage. */
  readonly idStripe: string | null;
  /** Wing recognition stripes drawn into the canvas. */
  readonly wingStripe: string | null;
  readonly propTip: string;
  /** Vertex colors used by the merged airframe geometry. */
  readonly frameRgb: RGB;
  readonly roundelRgb: RGB;
  readonly whiteStripeRgb: RGB;
  readonly redStripeRgb: RGB;
  readonly glassHex: number;
  /** Light geometry tweaks (all merged into the existing single airframe Draw Call). */
  readonly noseExtend: number;
  readonly wingChordMul: number;
  readonly wingThicknessMul: number;
  readonly whiteWingStripes: boolean;
  readonly thickCowl: boolean;
}

export interface AircraftFlightMultipliers {
  readonly cruiseSpeedMul: number;
  readonly boostSpeedMul: number;
  readonly rollRateMul: number;
  readonly pitchRateMul: number;
}

export interface AircraftPreset {
  readonly id: PlayerAircraftId;
  readonly name: string;
  readonly shortLabel: string;
  readonly role: string;
  readonly stats: { readonly speed: number; readonly agility: number; readonly armor: number };
  readonly maxHp: number;
  readonly flight: AircraftFlightMultipliers;
  readonly mgOverheatTimeMul: number;
  readonly livery: AircraftLivery;
}

const BASELINE_LIVERY: AircraftLivery = {
  fuseStops: [
    [0.0, '#dce5ee'],
    [0.28, '#cbd7e4'],
    [0.42, '#4c79a4'],
    [0.68, '#295079'],
    [0.84, '#1b385c'],
    [1.0, '#142a48'],
  ],
  wingStops: [
    [0, '#173253'],
    [0.5, '#1f4169'],
    [1, '#264f7d'],
  ],
  belly: '#dde6ef',
  bellyShade: 'rgba(40,68,98,0.12)',
  antiGlare: null,
  idStripe: null,
  wingStripe: null,
  propTip: 'rgba(245,204,48,0.38)',
  frameRgb: [0.12, 0.24, 0.39],
  roundelRgb: [0.09, 0.2, 0.38],
  whiteStripeRgb: [0.92, 0.94, 0.97],
  redStripeRgb: [0.76, 0.15, 0.14],
  glassHex: 0x8ec8f2,
  noseExtend: 0,
  wingChordMul: 1,
  wingThicknessMul: 1,
  whiteWingStripes: false,
  thickCowl: false,
};

const CORSAIR_LIVERY: AircraftLivery = {
  // Deep midnight-blue upper surfaces, near-black spine, sea-blue flanks.
  fuseStops: [
    [0.0, '#5d7fa6'],
    [0.24, '#33547f'],
    [0.44, '#1e3a63'],
    [0.7, '#142b50'],
    [0.88, '#0e2042'],
    [1.0, '#0a1834'],
  ],
  wingStops: [
    [0, '#0d1e3e'],
    [0.5, '#162f5a'],
    [1, '#22477b'],
  ],
  belly: '#cfd9e4',
  bellyShade: 'rgba(28,52,86,0.18)',
  antiGlare: 'rgba(238,244,252,0.86)',
  idStripe: '#f2f6ff',
  wingStripe: '#f4f8ff',
  propTip: 'rgba(238,246,255,0.42)',
  frameRgb: [0.09, 0.16, 0.3],
  roundelRgb: [0.14, 0.32, 0.62],
  whiteStripeRgb: [0.95, 0.97, 1.0],
  redStripeRgb: [0.72, 0.16, 0.15],
  glassHex: 0x9fcbef,
  noseExtend: 0.12,
  wingChordMul: 1,
  wingThicknessMul: 1,
  whiteWingStripes: true,
  thickCowl: false,
};

const HELLCAT_LIVERY: AircraftLivery = {
  // Tri-tone: dark navy spine, sea-blue sides, pale grey belly.
  fuseStops: [
    [0.0, '#9fb4c8'],
    [0.26, '#6f8ca8'],
    [0.44, '#3b6285'],
    [0.66, '#274c72'],
    [0.86, '#1b3b5e'],
    [1.0, '#16304d'],
  ],
  wingStops: [
    [0, '#183656'],
    [0.5, '#2b557c'],
    [1, '#3d6c94'],
  ],
  belly: '#e4e9ec',
  bellyShade: 'rgba(52,78,102,0.14)',
  antiGlare: 'rgba(28,48,72,0.42)',
  idStripe: '#e8eef2',
  wingStripe: null,
  propTip: 'rgba(226,238,248,0.4)',
  frameRgb: [0.16, 0.28, 0.4],
  roundelRgb: [0.12, 0.26, 0.46],
  whiteStripeRgb: [0.92, 0.95, 0.97],
  redStripeRgb: [0.7, 0.16, 0.14],
  glassHex: 0x93c6ea,
  noseExtend: 0,
  wingChordMul: 1.1,
  wingThicknessMul: 1.07,
  whiteWingStripes: false,
  thickCowl: true,
};

const ALL_ONES: AircraftFlightMultipliers = {
  cruiseSpeedMul: 1,
  boostSpeedMul: 1,
  rollRateMul: 1,
  pitchRateMul: 1,
};

export const AIRCRAFT_PRESETS: Record<PlayerAircraftId, AircraftPreset> = {
  f4f: {
    id: 'f4f',
    name: 'F4F-4 野猫',
    shortLabel: '野猫 F4F',
    role: '均衡',
    stats: { speed: 78, agility: 78, armor: 80 },
    maxHp: 100,
    flight: ALL_ONES,
    mgOverheatTimeMul: 1,
    livery: BASELINE_LIVERY,
  },
  f4u: {
    id: 'f4u',
    name: 'F4U-1 海盗',
    shortLabel: '海盗 F4U',
    role: '高速截击',
    stats: { speed: 94, agility: 88, armor: 68 },
    maxHp: 90,
    flight: {
      cruiseSpeedMul: 1.12,
      boostSpeedMul: 1.14,
      rollRateMul: 1.15,
      pitchRateMul: 1.08,
    },
    mgOverheatTimeMul: 0.95,
    livery: CORSAIR_LIVERY,
  },
  f6f: {
    id: 'f6f',
    name: 'F6F-3 地狱猫',
    shortLabel: '地狱猫 F6F',
    role: '重装护航',
    stats: { speed: 80, agility: 70, armor: 96 },
    maxHp: 125,
    flight: {
      cruiseSpeedMul: 1.02,
      boostSpeedMul: 1.04,
      rollRateMul: 0.94,
      pitchRateMul: 0.96,
    },
    mgOverheatTimeMul: 1.18,
    livery: HELLCAT_LIVERY,
  },
};

export function isPlayerAircraftId(value: unknown): value is PlayerAircraftId {
  return value === 'f4f' || value === 'f4u' || value === 'f6f';
}

/** Read persisted selection; any failure / invalid value falls back to 'f4f'. */
export function loadSelectedAircraft(): PlayerAircraftId {
  try {
    const raw = window.localStorage.getItem(AIRCRAFT_STORAGE_KEY);
    return isPlayerAircraftId(raw) ? raw : 'f4f';
  } catch {
    return 'f4f';
  }
}

/** Persist selection under the dedicated key. Returns false when storage is unavailable. */
export function saveSelectedAircraft(id: PlayerAircraftId): boolean {
  if (!isPlayerAircraftId(id)) return false;
  try {
    window.localStorage.setItem(AIRCRAFT_STORAGE_KEY, id);
    return true;
  } catch {
    return false;
  }
}

export function getAircraftSummary(id: PlayerAircraftId): string {
  const p = AIRCRAFT_PRESETS[id];
  return `${p.name} · ${p.role}　速度 ${p.stats.speed} / 机动 ${p.stats.agility} / 护甲 ${p.stats.armor}`;
}
