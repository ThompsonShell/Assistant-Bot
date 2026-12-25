/**
 * SM-2 spaced repetition, a line-by-line port of backend/app/study/srs.py.
 * again -> forgot (back today), hard/good/easy -> growing intervals.
 */
import { addDays } from "./time";

export const GRADES = { again: 1, hard: 3, good: 4, easy: 5 } as const;
export type Grade = keyof typeof GRADES;
export const MIN_EASE = 1.3;

export interface SrsCard {
  ease: number;
  reps: number;
  interval_days: number;
  lapses: number;
  due_date: string;
  last_reviewed: string | null;
}

/** Python's round(): halves go to the nearest even integer (keeps parity with the Python bot). */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff < 0.5) return f;
  if (diff > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

export function schedule(card: SrsCard, grade: Grade, today: string): SrsCard {
  const q = GRADES[grade];
  const next: SrsCard = { ...card };
  if (q < 3) {
    next.reps = 0;
    next.interval_days = 0;
    next.lapses = (card.lapses || 0) + 1;
    next.due_date = today;
  } else {
    next.reps = (card.reps || 0) + 1;
    if (next.reps === 1) next.interval_days = 1;
    else if (next.reps === 2) next.interval_days = 6;
    else next.interval_days = Math.max(1, pyRound((card.interval_days || 1) * card.ease));
    next.due_date = addDays(today, next.interval_days);
  }
  next.ease = Math.max(MIN_EASE, card.ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  next.last_reviewed = today;
  return next;
}
