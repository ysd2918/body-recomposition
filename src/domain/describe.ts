// 규칙을 사람이 읽는 한국어로 (설정 화면 규칙 목록)

import { SESSION_LABEL } from './schedule';
import type { Action, Cmp, ConditionField, ISODate, NumOrParam, Params, Rule } from './types';

const FIELD: Record<ConditionField, string> = {
  sleepH: '수면',
  soreness: '근육통',
  fatigue: '피로',
  gym: '헬스장 가능',
  gathering: '모임일',
  prevAlcoholDrinks: '전날 술(소주잔)',
  prevKcalDiff: '전날 kcal 초과',
  prevProteinG: '전날 단백질',
  prevMissedWorkout: '전날 근력 빠짐',
  daysWithoutWorkout: '운동 없는 날 수',
  dayOfWeek: '요일',
  session: '세션',
  equipment: '장비',
  phase: '단계',
  allSetsHitWithRir2: '모든 세트 상한+여력 2',
  missedRepsStreak: '횟수 미달 연속',
  weeklyWeightChangeKg: '주간 체중 변화',
  weeklyWaistChangeCm: '주간 복부 변화',
  strengthTrendDown: '근력 기록 하락',
};

const OP: Record<keyof Cmp, string> = { lt: '<', lte: '≤', gt: '>', gte: '≥', eq: '=' };

function val(v: unknown, params: Params): string {
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (typeof v === 'string' && v.startsWith('$')) return v.slice(1) in params ? String(params[v.slice(1)]) : v;
  if (typeof v === 'string' && v in SESSION_LABEL) return SESSION_LABEL[v as keyof typeof SESSION_LABEL];
  return String(v);
}

const signed = (v: NumOrParam, params: Params, unit = '') => {
  const s = val(v, params);
  const num = Number(s);
  return Number.isFinite(num) ? `${num > 0 ? '+' : ''}${num}${unit}` : s;
};

export function describeWhen(when: Rule['when'], params: Params): string {
  const parts = Object.entries(when).map(([f, cmp]) => {
    const c = cmp as Cmp;
    const label = FIELD[f as ConditionField] ?? f;
    if (c.eq === true && Object.keys(c).length === 1) return label;
    if (c.eq === false && Object.keys(c).length === 1) return `${label} 아님`;
    return Object.entries(c)
      .map(([op, v]) => `${label} ${OP[op as keyof Cmp]} ${val(v, params)}`)
      .join(', ');
  });
  return parts.length ? parts.join(' 그리고 ') : '항상';
}

export function describeThen(a: Action, params: Params): string {
  const out: string[] = [];
  if (a.setsDelta !== undefined) out.push(`세트 ${signed(a.setsDelta, params)}`);
  if (a.rirDelta !== undefined) out.push(`여력 ${signed(a.rirDelta, params)}`);
  if (a.loadPct !== undefined) out.push(`무게 ${signed(a.loadPct, params, '%')}`);
  if (a.swap) out.push(...Object.entries(a.swap).map(([x, y]) => `${x} → ${y}`));
  if (a.session) out.push(`세션을 ${SESSION_LABEL[a.session]}로`);
  if (a.defer) out.push('근력 미루기');
  if (a.kcalDelta !== undefined) out.push(`kcal ${signed(a.kcalDelta, params)}`);
  if (a.proteinDelta !== undefined) out.push(`단백질 ${signed(a.proteinDelta, params, 'g')}`);
  if (a.stepsDelta !== undefined) out.push(`걸음 ${signed(a.stepsDelta, params)}`);
  if (a.targetDelta) out.push(`목표 ${a.targetDelta.key} ${signed(a.targetDelta.delta, params)}`);
  if (!out.length && a.note) out.push('안내만');
  return out.join(', ');
}

export function ruleStatus(r: Rule, today: ISODate): '활성' | '꺼짐' | '만료' {
  if (!r.enabled) return '꺼짐';
  if (r.until && today > r.until) return '만료';
  return '활성';
}
