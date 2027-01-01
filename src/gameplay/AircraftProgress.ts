import type { MapId } from '../config/maps';

export const AIRCRAFT_PROGRESS_STORAGE_KEY = 'pacific_skies_aircraft_progress_v1';

export interface AircraftMapProgress {
  bestScore: number;
  highestWave: number;
  clearedCount: number;
  bestAccuracyPct: number;
  lastPlayedAt: number;
}

type AircraftProgressStore = Partial<Record<MapId, AircraftMapProgress>>;

function emptyMapProgress(): AircraftMapProgress {
  return {
    bestScore: 0,
    highestWave: 1,
    clearedCount: 0,
    bestAccuracyPct: 0,
    lastPlayedAt: 0,
  };
}

function sanitizeRecord(raw: Partial<AircraftMapProgress> | undefined): AircraftMapProgress {
  if (!raw || typeof raw !== 'object') return emptyMapProgress();
  return {
    bestScore: typeof raw.bestScore === 'number' && Number.isFinite(raw.bestScore) ? Math.max(0, Math.round(raw.bestScore)) : 0,
    highestWave: typeof raw.highestWave === 'number' && Number.isFinite(raw.highestWave) ? Math.max(1, Math.round(raw.highestWave)) : 1,
    clearedCount: typeof raw.clearedCount === 'number' && Number.isFinite(raw.clearedCount) ? Math.max(0, Math.round(raw.clearedCount)) : 0,
    bestAccuracyPct:
      typeof raw.bestAccuracyPct === 'number' && Number.isFinite(raw.bestAccuracyPct)
        ? Math.max(0, Math.min(100, Math.round(raw.bestAccuracyPct)))
        : 0,
    lastPlayedAt: typeof raw.lastPlayedAt === 'number' && Number.isFinite(raw.lastPlayedAt) ? raw.lastPlayedAt : 0,
  };
}

/**
 * Independent per-map progress persistence for Air Combat mode.
 * Completely isolated from Coastal AA and Beach Defense storage keys.
 */
export function loadAircraftProgressStore(): AircraftProgressStore {
  try {
    const raw = window.localStorage.getItem(AIRCRAFT_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<AircraftMapProgress>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: AircraftProgressStore = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[k as MapId] = sanitizeRecord(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function getAircraftMapProgress(mapId: MapId): AircraftMapProgress {
  const store = loadAircraftProgressStore();
  return store[mapId] ?? emptyMapProgress();
}

export function recordAircraftSortie(
  mapId: MapId,
  waveReached: number,
  score: number,
  accuracyPct: number,
  victory: boolean
): { record: AircraftMapProgress; isNewRecord: boolean } {
  const store = loadAircraftProgressStore();
  const prev = store[mapId] ?? emptyMapProgress();
  const roundedScore = Math.max(0, Math.round(score));
  const isNewRecord = roundedScore > 0 && roundedScore > prev.bestScore;
  const next: AircraftMapProgress = {
    bestScore: Math.max(prev.bestScore, roundedScore),
    highestWave: Math.max(prev.highestWave, Math.max(1, Math.round(waveReached))),
    clearedCount: prev.clearedCount + (victory ? 1 : 0),
    bestAccuracyPct: Math.max(prev.bestAccuracyPct, Math.max(0, Math.min(100, Math.round(accuracyPct)))),
    lastPlayedAt: Date.now(),
  };
  store[mapId] = next;
  try {
    window.localStorage.setItem(AIRCRAFT_PROGRESS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
  return { record: next, isNewRecord };
}
