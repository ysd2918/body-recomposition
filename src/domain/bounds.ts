import { RANGE_TARGET_KEYS, STRENGTH_TYPES, type ISODate, type Range, type SafetyBounds, type SessionType, type TargetKey } from './types';

// 안전 범위. 규칙 결과·판단 기록 모두 마지막 단계에서 여기를 거친다.

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clampRange(r: Range, lo: number, hi: number): Range {
  const a = clamp(r[0], lo, hi);
  const b = clamp(r[1], lo, hi);
  return a <= b ? [a, b] : [b, a];
}

export function isStrength(t: SessionType | undefined | null): boolean {
  return !!t && STRENGTH_TYPES.includes(t);
}

export function isNoStrengthDate(date: ISODate, b: SafetyBounds): boolean {
  return b.noStrengthDates.includes(date);
}

/**
 * date에 근력을 넣었을 때 연속 근력일이 max를 넘는지.
 * strengthAt은 date 주변 날짜의 근력 여부(과거=실제 수행, 미래=계획)를 돌려준다.
 */
export function breaksConsecutive(date: ISODate, strengthAt: (d: ISODate) => boolean, max: number, addDays: (d: ISODate, n: number) => ISODate): boolean {
  let run = 1;
  for (let i = 1; i <= max; i++) {
    if (strengthAt(addDays(date, -i))) run++;
    else break;
  }
  for (let i = 1; i <= max; i++) {
    if (strengthAt(addDays(date, i))) run++;
    else break;
  }
  return run > max;
}

/** 판단 기록·주간 점검의 목표값 검사. 문제 없으면 null */
export function checkTargetValue(key: TargetKey, value: unknown, b: SafetyBounds): string | null {
  const isRange = RANGE_TARGET_KEYS.includes(key);
  if (isRange) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      return `${key}는 [최소, 최대] 숫자 두 개여야 합니다`;
    }
    const [lo, hi] = value as Range;
    if (lo > hi) return `${key}: 최소가 최대보다 큽니다`;
    if (key.startsWith('kcal') && (lo < b.kcalMin || hi > b.kcalMax)) {
      return `${key} ${lo}~${hi}kcal는 안전 범위(${b.kcalMin}~${b.kcalMax}kcal)를 벗어납니다`;
    }
    if (lo <= 0) return `${key}는 0보다 커야 합니다`;
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${key}는 숫자여야 합니다`;
  if (key === 'proteinG' && value < b.proteinMinG) return `단백질 ${value}g는 최소 ${b.proteinMinG}g보다 적습니다`;
  if (key === 'weeklyLossKg' && (value < 0 || value > b.weeklyLossMaxKg)) return `주간 감량 ${value}kg는 0~${b.weeklyLossMaxKg}kg 범위를 벗어납니다`;
  if (value <= 0) return `${key}는 0보다 커야 합니다`;
  return null;
}

export interface Clip {
  text: string;
}

/** kcal 범위를 안전 범위로 자른다 */
export function boundKcal(r: Range | null, b: SafetyBounds, clips: Clip[]): Range | null {
  if (!r) return r;
  const out = clampRange(r, b.kcalMin, b.kcalMax);
  if (out[0] !== r[0] || out[1] !== r[1]) clips.push({ text: `칼로리 ${r[0]}~${r[1]} → ${out[0]}~${out[1]}kcal (안전 범위 ${b.kcalMin}~${b.kcalMax})` });
  return out;
}

export function boundProtein(p: number, b: SafetyBounds, clips: Clip[], skip = false): number {
  if (skip || p >= b.proteinMinG) return p;
  clips.push({ text: `단백질 ${p}g → ${b.proteinMinG}g (최소 ${b.proteinMinG}g)` });
  return b.proteinMinG;
}

export function boundDelta(v: number, r: Range, label: string, clips: Clip[]): number {
  const out = clamp(v, r[0], r[1]);
  if (out !== v) clips.push({ text: `${label} ${v} → ${out} (안전 범위 ${r[0]}~${r[1]})` });
  return out;
}

export function boundSets(sets: number, b: SafetyBounds): number {
  return clamp(Math.round(sets), b.setsRange[0], b.setsRange[1]);
}
