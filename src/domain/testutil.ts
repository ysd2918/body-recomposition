// 테스트 전용 도우미
import { configFromSeed } from '../data/seed';
import legacyFixture from './legacyFixture.json';
import { emptyRecord } from './history';
import { indexFoods } from './nutrition';
import type { Checkin, Config, DayRecord, ExerciseLog, Food, ISODate, RecordMap } from './types';
import type { PlanInput } from './plan';

export const testFoods: Food[] = [
  { id: 'big', name: '큰 식사', serving: '1', kcal: 1000, protein: 20, carb: 120, fat: 40, sodiumMg: 1500 },
  { id: 'chicken', name: '닭가슴살', serving: '1팩', kcal: 120, protein: 25, carb: 1, fat: 1.5, sodiumMg: 350 },
  { id: 'ramen', name: '라면', serving: '1봉', kcal: 500, protein: 10, carb: 80, fat: 16, sodiumMg: 1800 },
];

/**
 * 테스트용 설정: 스케줄러·규칙 테스트는 주 3회 근력 틀(하체 월·상체 수·전신 금, 테니스 목)로 고정해
 * seed의 주간 틀이 바뀌어도 같은 분기를 검사한다. 실제 seed는 seedCfg().
 */
export function cfg(mut?: (c: Config) => void): Config {
  const c = configFromSeed();
  const legacy = structuredClone(legacyFixture);
  c.program = { ...c.program, weekTemplate: legacy.weekTemplate as Config['program']['weekTemplate'], peakWeek: legacy.peakWeek as Config['program']['peakWeek'] };
  c.week1 = legacy.week1 as Config['week1'];
  c.sessions = legacy.sessions as Config['sessions'];
  mut?.(c);
  return c;
}

export function seedCfg(mut?: (c: Config) => void): Config {
  const c = configFromSeed();
  mut?.(c);
  return c;
}

export function rec(date: ISODate, patch: Partial<DayRecord> = {}): DayRecord {
  return { ...emptyRecord(date), ...patch, log: { ...emptyRecord(date).log, ...(patch.log ?? {}) } };
}

export function checkin(p: Partial<Checkin>): Checkin {
  return { sleepH: 7, soreness: 2, fatigue: 2, gym: true, ...p };
}

export function doneEx(name: string, kg: number, reps: number[], rir = 2, target = '8-10'): ExerciseLog {
  return { name, reps: target, status: 'done', sets: reps.map((r) => ({ kg, reps: r, rir })) };
}

export function input(records: RecordMap, today: ISODate, c: Config = cfg()): PlanInput {
  return { cfg: c, records, foods: indexFoods(testFoods), today };
}

export function recs(...rs: DayRecord[]): RecordMap {
  return Object.fromEntries(rs.map((r) => [r.date, r]));
}
