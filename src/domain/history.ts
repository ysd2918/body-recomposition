import { addDays } from './date';
import type { DayLog, DayRecord, ExerciseLog, ISODate, RecordMap } from './types';

export function emptyLog(): DayLog {
  return { exercises: [], cardio: [], tennis: null, meals: [], steps: null, alcohol: [], memo: '', skippedSecondRound: null };
}

export function emptyRecord(date: ISODate): DayRecord {
  return { date, updatedAt: '', checkin: null, gathering: null, plan: null, log: emptyLog(), review: null };
}

function setDone(e: ExerciseLog): boolean {
  return e.sets.some((s) => (s.reps ?? 0) > 0);
}

export function strengthDone(r: DayRecord | undefined): boolean {
  if (!r) return false;
  return r.log.exercises.some((e) => e.status === 'done' || setDone(e));
}

export function workoutDone(r: DayRecord | undefined): boolean {
  if (!r) return false;
  return strengthDone(r) || !!r.log.tennis || r.log.cardio.some((c) => c.min > 0);
}

/** "8-10" → {min:8,max:10}, "12" → {12,12}, "30초" → null */
export function parseReps(reps: string | undefined): { min: number; max: number } | null {
  if (!reps) return null;
  const m = /^(\d+)\s*(?:-|~)\s*(\d+)$/.exec(reps.trim());
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  const s = /^(\d+)$/.exec(reps.trim());
  if (s) return { min: Number(s[1]), max: Number(s[1]) };
  return null;
}

export interface ExerciseSession {
  date: ISODate;
  log: ExerciseLog;
}

/** date 이전(포함 안 함)의 해당 종목 수행 기록, 최신순 */
export function exerciseHistory(records: RecordMap, name: string, before: ISODate): ExerciseSession[] {
  const out: ExerciseSession[] = [];
  for (const d of Object.keys(records).sort().reverse()) {
    if (d >= before) continue;
    const e = records[d].log.exercises.find((x) => x.name === name);
    if (e && e.status !== 'skipped' && setDone(e)) out.push({ date: d, log: e });
  }
  return out;
}

export function workingSets(e: ExerciseLog) {
  return e.sets.filter((s) => (s.reps ?? 0) > 0);
}

export function maxKg(e: ExerciseLog): number | null {
  const ks = workingSets(e).map((s) => s.kg).filter((k): k is number => typeof k === 'number' && k > 0);
  return ks.length ? Math.max(...ks) : null;
}

export function allSetsHitWithRir2(e: ExerciseLog, reps: string | undefined): boolean {
  const r = parseReps(reps ?? e.reps);
  const sets = workingSets(e);
  if (!r || sets.length === 0) return false;
  return sets.every((s) => (s.reps ?? 0) >= r.max && (s.rir ?? -1) >= 2);
}

export function missedReps(e: ExerciseLog, reps: string | undefined): boolean {
  const r = parseReps(reps ?? e.reps);
  const sets = workingSets(e);
  if (!r || sets.length === 0) return false;
  return sets.some((s) => (s.reps ?? 0) < r.min);
}

export function missedRepsStreak(hist: ExerciseSession[], reps: string | undefined): number {
  let n = 0;
  for (const h of hist) {
    if (missedReps(h.log, reps)) n++;
    else break;
  }
  return n;
}

/** date 직전까지 연속으로 운동이 없던 날 수 (시작일 이전은 세지 않음) */
export function daysWithoutWorkout(records: RecordMap, date: ISODate, startDate: ISODate): number {
  let n = 0;
  let d = addDays(date, -1);
  while (d >= startDate && n < 14) {
    if (workoutDone(records[d])) break;
    n++;
    d = addDays(d, -1);
  }
  return n;
}
