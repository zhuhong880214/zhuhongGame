/**
 * Independent mission progress record persisted per mode storageKey.
 * Ensures Coastal AA, Beach Defense, and Aircraft modes never share progress state.
 */
export interface ModeProgressRecord {
  bestScore: number;
  highestWave: number;
  clearedCount: number;
  lastPlayedAt: number;
}

export function createEmptyProgress(): ModeProgressRecord {
  return {
    bestScore: 0,
    highestWave: 1,
    clearedCount: 0,
    lastPlayedAt: 0,
  };
}

export function loadModeProgress(storageKey: string): ModeProgressRecord {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return createEmptyProgress();
    const parsed = JSON.parse(raw) as Partial<ModeProgressRecord>;
    return {
      bestScore: typeof parsed.bestScore === 'number' && Number.isFinite(parsed.bestScore) ? parsed.bestScore : 0,
      highestWave: typeof parsed.highestWave === 'number' && Number.isFinite(parsed.highestWave) ? Math.max(1, parsed.highestWave) : 1,
      clearedCount: typeof parsed.clearedCount === 'number' && Number.isFinite(parsed.clearedCount) ? Math.max(0, parsed.clearedCount) : 0,
      lastPlayedAt: typeof parsed.lastPlayedAt === 'number' && Number.isFinite(parsed.lastPlayedAt) ? parsed.lastPlayedAt : 0,
    };
  } catch {
    return createEmptyProgress();
  }
}

export function recordModeProgress(
  storageKey: string,
  prev: ModeProgressRecord,
  waveReached: number,
  score: number,
  victory: boolean
): ModeProgressRecord {
  const next: ModeProgressRecord = {
    bestScore: Math.max(prev.bestScore, Math.round(score)),
    highestWave: Math.max(prev.highestWave, waveReached),
    clearedCount: prev.clearedCount + (victory ? 1 : 0),
    lastPlayedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
  return next;
}
