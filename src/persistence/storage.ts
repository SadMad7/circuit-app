/**
 * localStorage adapter — lesson progress only.
 * No accounts, no circuit state, no cross-device sync (see CLAUDE.md guardrails).
 */

const STORAGE_KEY = 'circuitlingo-progress-v1';

/**
 * The completed set is the ONLY progression state persisted. Everything else
 * (unlocked lessons, next-enabled, sandbox unlock, first-completion) is
 * derived from it on read — persisting any derived value would create a
 * second source of truth that can drift from the set.
 *
 * currentLessonId is a UI convenience (where to resume), not progression
 * truth. Older stored blobs may carry a sandboxUnlocked key; it is ignored.
 */
export interface PersistedProgress {
  currentLessonId: string;
  completedLessons: Record<string, boolean>;
}

const DEFAULTS: PersistedProgress = {
  currentLessonId: 'lesson-01-complete-loop',
  completedLessons: {},
};

export function loadProgress(): PersistedProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) } as PersistedProgress;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveProgress(progress: PersistedProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Storage quota exceeded or private browsing — fail silently
  }
}

export function clearProgress(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
