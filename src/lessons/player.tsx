/**
 * Lesson player — drives hint text, completion, auto-advance, and navigation.
 *
 * Subscribes to solveResult via the store. On every change:
 *   1. Calls lesson.hint(...) → renders hint string.
 *   2. Checks the lesson goal → on FIRST completion (id not yet in the
 *      completed set) marks it complete and auto-advances after a dwell; on a
 *      revisit the goal state shows but navigation stays manual.
 *
 * Navigation (prev / next / selector) always reloads the target lesson's
 * fresh initial state and is gated by the store's access predicate:
 * completed lessons plus the first incomplete one are navigable, everything
 * past that is locked. "First completion" is derived from the completed set —
 * there is no separate flag.
 *
 * The player is a pure display component — it holds no circuit logic of its own.
 * All decisions go through the validator factory functions in validators.ts.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore, isLessonNavigable } from '../state/store';
import { convertToCircuit } from '../canvas/converter';

// Lesson registry — ordered; navigation follows this order
import { lesson01 } from './definitions/lesson-01-complete-loop';
import { lesson02 } from './definitions/lesson-02-resistor';
import { lesson03 } from './definitions/lesson-03-ohms-law';
import { lesson04 } from './definitions/lesson-04-series';
import { lesson05 } from './definitions/lesson-05-parallel';
import type { Lesson } from './types';
import {
  INITIAL_SLIDER_ZONES,
  trackSliderZones,
  sliderZoneGoalMet,
} from './interaction';

const LESSON_LIST: Lesson[] = [lesson01, lesson02, lesson03, lesson04, lesson05];

const LESSONS_MAP: Record<string, Lesson> = Object.fromEntries(
  LESSON_LIST.map((l) => [l.id, l]),
);

// Delay between goal-met and actual advance (ms)
const ADVANCE_DELAY = 1800;

export function LessonPlayer() {
  const solveResult        = useAppStore((s) => s.solveResult);
  const edges              = useAppStore((s) => s.edges);
  const currentLessonId    = useAppStore((s) => s.currentLessonId);
  const completedLessons   = useAppStore((s) => s.completedLessons);
  const markLessonCompleted = useAppStore((s) => s.markLessonCompleted);
  const navigateToLesson   = useAppStore((s) => s.navigateToLesson);
  const loadLesson         = useAppStore((s) => s.loadLesson);

  const lesson = LESSONS_MAP[currentLessonId];

  // One state for the goal banner: 'met-advancing' only during a pending
  // first-completion auto-advance (drives the "advancing in a moment" suffix);
  // 'met' on revisits, where navigation stays manual.
  const [goalState, setGoalState] = useState<'idle' | 'met' | 'met-advancing'>('idle');
  const goalMet = goalState !== 'idle';
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Per-lesson interaction history (lesson 3's slider zones). This is a
  // different category from the SolveResult validators: it records what the
  // user DID over time, not what the circuit IS. A ref (not state) because it
  // only matters when a commit re-solves — the solveResult change already
  // re-runs the advancement effect.
  const sliderZones = useRef(INITIAL_SLIDER_ZONES);

  // Kick off the first lesson on mount if nothing is loaded yet
  const nodes = useAppStore((s) => s.nodes);
  useEffect(() => {
    if (nodes.length === 0 && lesson) {
      loadLesson(currentLessonId);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Converted Circuit for topology-reading validators and hints (lesson 5's
  // series/parallel check reads shared terminal NodeIds, not solved values).
  const circuit = useMemo(
    () => convertToCircuit(nodes, edges),
    [nodes, edges],
  );

  // Reset interaction history whenever the lesson changes.
  useEffect(() => {
    sliderZones.current = INITIAL_SLIDER_ZONES;
  }, [currentLessonId]);

  // Check advancement on every solveResult change.
  //
  // Two goal categories, one per lesson:
  //   • sliderGoal — interaction history: fold the committed resistance into
  //     the zone record, advance once both zones have been visited.
  //   • advancement — a pure function of the current SolveResult.
  //
  // The advance timer is cleared only when the circuit breaks (below) or on
  // unmount (separate effect) — never as this effect's cleanup. Clearing on
  // cleanup would cancel the timer the moment setGoalMet(true) re-runs the
  // effect, so the lesson would never advance.
  useEffect(() => {
    if (!lesson) return;

    let met: boolean;
    if (lesson.sliderGoal) {
      // resistanceOhm only changes on slider release, so node data always
      // holds the committed value — never a mid-drag one.
      const target = nodes.find((n) => n.id === lesson.sliderGoal!.componentId);
      const committedOhm = target?.data.resistanceOhm;
      if (committedOhm !== undefined) {
        sliderZones.current = trackSliderZones(
          sliderZones.current,
          committedOhm,
          lesson.sliderGoal,
        );
      }
      met = sliderZoneGoalMet(sliderZones.current);
    } else {
      met = lesson.advancement ? lesson.advancement(solveResult, circuit) : false;
    }

    if (met && !goalMet) {
      // "First completion" is exactly "trigger fired AND id not yet in the
      // completed set" — no separate flag. Completion is sticky; auto-advance
      // fires only this once. Revisits show the success state but navigation
      // stays manual (prev / next / selector).
      const firstCompletion = !completedLessons[currentLessonId];
      if (firstCompletion) markLessonCompleted(currentLessonId);

      const idx = LESSON_LIST.findIndex((l) => l.id === currentLessonId);
      const nextId = LESSON_LIST[idx + 1]?.id;
      const willAdvance = firstCompletion && !!nextId;
      setGoalState(willAdvance ? 'met-advancing' : 'met');

      if (willAdvance && nextId) {
        advanceTimer.current = setTimeout(() => {
          advanceTimer.current = null;
          navigateToLesson(nextId);
        }, ADVANCE_DELAY);
      }
    } else if (!met && goalMet) {
      // Circuit broke after the goal, or a fresh lesson just loaded —
      // cancel any pending advance and clear the success state.
      if (advanceTimer.current) {
        clearTimeout(advanceTimer.current);
        advanceTimer.current = null;
      }
      setGoalState('idle');
    }
  }, [
    solveResult,
    nodes,
    circuit,
    lesson,
    goalMet,
    currentLessonId,
    completedLessons,
    markLessonCompleted,
    navigateToLesson,
  ]);

  // Clear any pending advance timer on unmount only.
  useEffect(() => {
    return () => {
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
    };
  }, []);

  if (!lesson) {
    return (
      <div className="flex items-center justify-center h-full text-slate-400 text-sm italic">
        No lesson loaded.
      </div>
    );
  }

  const isCompleted = completedLessons[lesson.id];
  const hint = lesson.hint(solveResult, edges, circuit);

  return (
    <div className="flex items-center gap-4 h-full px-4">
      <div className="flex flex-col justify-center gap-1 flex-1 min-w-0">
        {/* Lesson title + concept */}
        <div className="flex items-baseline gap-3">
          <span className="text-xs font-bold text-indigo-400 uppercase tracking-widest">
            Lesson {currentLessonId.match(/\d+/)?.[0] ?? '?'}
          </span>
          <h1 className="text-base font-bold text-slate-800 leading-tight">
            {lesson.title}
          </h1>
          {isCompleted && (
            <span className="text-xs bg-green-100 text-green-700 font-semibold px-2 py-0.5 rounded-full">
              ✓ done
            </span>
          )}
        </div>

        {/* Concept line */}
        <p className="text-xs text-slate-500 leading-snug">{lesson.concept}</p>

        {/* Hint / feedback */}
        <div
          className={[
            'mt-1 px-3 py-2 rounded-lg text-sm font-medium leading-snug transition-all duration-300',
            goalMet
              ? 'bg-green-50 text-green-700 border border-green-200'
              : 'bg-indigo-50 text-indigo-700 border border-indigo-100',
          ].join(' ')}
        >
          {goalMet ? '🎉 ' : '💬 '}
          {hint}
          {goalState === 'met-advancing' && (
            <span className="ml-1 text-xs opacity-60">(advancing in a moment…)</span>
          )}
        </div>
      </div>

      <LessonNav
        currentLessonId={currentLessonId}
        completedLessons={completedLessons}
        navigateToLesson={navigateToLesson}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Navigation controls — prev / next / lesson selector
//
// All three decide reachability by asking the store's access predicate
// (isLessonNavigable): completed lessons plus the first incomplete one.
// Navigation always reloads the target lesson fresh.
// ---------------------------------------------------------------------------

interface LessonNavProps {
  currentLessonId: string;
  completedLessons: Record<string, boolean>;
  navigateToLesson: (lessonId: string) => void;
}

function LessonNav({ currentLessonId, completedLessons, navigateToLesson }: LessonNavProps) {
  const [selectorOpen, setSelectorOpen] = useState(false);

  const idx = LESSON_LIST.findIndex((l) => l.id === currentLessonId);
  const prevId = LESSON_LIST[idx - 1]?.id;
  const nextId = LESSON_LIST[idx + 1]?.id;

  // Prev is always allowed when it exists — the user has necessarily already
  // reached any earlier lesson. Next is the manual twin of auto-advance:
  // locked until the current lesson is in the completed set.
  const prevEnabled = idx > 0;
  const nextEnabled = !!nextId && !!completedLessons[currentLessonId];

  const go = (lessonId: string) => {
    navigateToLesson(lessonId);
    setSelectorOpen(false);
  };

  const buttonBase =
    'px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors select-none';
  const enabledStyle =
    'bg-white border-slate-200 text-slate-600 hover:bg-indigo-50 hover:border-indigo-200 cursor-pointer';
  const disabledStyle =
    'bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed';

  return (
    <nav className="relative flex items-center gap-1.5 shrink-0" aria-label="Lesson navigation">
      <button
        type="button"
        onClick={() => prevEnabled && prevId && go(prevId)}
        disabled={!prevEnabled}
        title="Previous lesson"
        className={`${buttonBase} ${prevEnabled ? enabledStyle : disabledStyle}`}
      >
        ‹ prev
      </button>

      <button
        type="button"
        onClick={() => setSelectorOpen((o) => !o)}
        title="Choose a lesson"
        className={`${buttonBase} ${enabledStyle}`}
      >
        lessons ▾
      </button>

      <button
        type="button"
        onClick={() => nextEnabled && nextId && go(nextId)}
        disabled={!nextEnabled}
        title={nextEnabled ? 'Next lesson' : 'Complete this lesson to unlock the next one'}
        className={`${buttonBase} ${nextEnabled ? enabledStyle : disabledStyle}`}
      >
        next ›
      </button>

      {/* Selector — shows the whole path, permits only unlocked lessons */}
      {selectorOpen && (
        <div className="absolute right-0 top-full mt-2 z-50 w-64 p-1.5 bg-white border border-slate-200 rounded-xl shadow-lg">
          {LESSON_LIST.map((l, i) => {
            const navigable = isLessonNavigable(completedLessons, l.id);
            const done = !!completedLessons[l.id];
            const isCurrent = l.id === currentLessonId;
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => navigable && go(l.id)}
                disabled={!navigable}
                className={[
                  'flex items-center gap-2 w-full px-2.5 py-2 rounded-lg text-left text-xs font-medium',
                  isCurrent ? 'bg-indigo-50' : '',
                  navigable
                    ? 'text-slate-700 hover:bg-indigo-50 cursor-pointer'
                    : 'text-slate-300 cursor-not-allowed',
                ].join(' ')}
              >
                <span className="w-4 text-center">
                  {done ? '✓' : navigable ? '→' : '🔒'}
                </span>
                <span className="truncate">
                  {i + 1}. {l.title}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </nav>
  );
}
