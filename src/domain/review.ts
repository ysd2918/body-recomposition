import { checkTargetValue, isStrength } from './bounds';
import { addDays, shortLabel, weekDates } from './date';
import { exerciseHistory, maxKg, strengthDone } from './history';
import { dayKcal, hasFoodLog, mealTotals, proteinBefore, sojuGlasses, totalAlcoholGrams, type FoodIndex } from './nutrition';
import { buildPlan, type PlanInput } from './plan';
import { activeRules, evaluate, type RuleContext } from './rules';
import { gatheringFor, measurementNotice, SESSION_LABEL, weekSchedule } from './schedule';
import { CARDIO_TYPES, type Config, type DayRecord, type ISODate, type Plan, type Range, type RecordMap, type Settings, type TargetKey, type Verdict } from './types';

export interface DayEvaluation {
  verdicts: Record<string, Verdict>;
  comments: string[];
}

function pct(a: number, b: number): number {
  return b ? Math.round((a / b) * 100) : 0;
}

/** 하루 항목별 판정 (SPEC §2.3) */
export function evaluateDay(rec: DayRecord, plan: Plan, cfg: Config, foods: FoodIndex): DayEvaluation {
  const v: Record<string, Verdict> = {};
  const comments: string[] = [];
  const log = rec.log;
  const isGathering = plan.nutrition.mode === 'gathering';

  // 운동
  if (isStrength(plan.type)) {
    const planned = plan.exercises.length;
    const done = plan.exercises.filter((e) => log.exercises.some((l) => l.name === e.name && (l.status === 'done' || l.sets.some((s) => (s.reps ?? 0) > 0)))).length;
    const extra = log.exercises.filter((l) => !plan.exercises.some((e) => e.name === l.name) && l.status !== 'skipped' && l.sets.some((s) => (s.reps ?? 0) > 0)).length;
    const total = Math.min(planned, done + extra);
    v['운동'] = total >= planned ? '달성' : total > 0 ? '부분' : '미달';
    comments.push(v['운동'] === '달성' ? `근력 ${planned}종목 모두 완료` : total > 0 ? `근력 ${total}/${planned}종목 완료` : '근력 세션을 건너뜀 → 같은 주 남은 날로 옮겨요');
  } else if (plan.type === 'tennis') {
    v['운동'] = log.tennis ? '달성' : '미달';
    comments.push(log.tennis ? `테니스 ${log.tennis.min}분 (${log.tennis.intensity})` : '테니스 기록 없음');
  } else if (CARDIO_TYPES.includes(plan.type)) {
    // HIIT·러닝·유산소: 어떤 유산소든 시간으로 본다 (테니스도 포함)
    const min = log.cardio.reduce((s, c) => s + c.min, 0) + (log.tennis?.min ?? 0);
    v['운동'] = min >= plan.cardioMin * 0.8 ? '달성' : min > 0 ? '부분' : '미달';
    comments.push(`${SESSION_LABEL[plan.type]} ${min}/${plan.cardioMin}분${log.cardio.length ? ` (${log.cardio.map((c) => `${c.kind} ${c.min}분${c.distanceKm ? ` ${c.distanceKm}km` : ''}`).join(', ')})` : ''}`);
  } else if (plan.type === 'walk') {
    const min = log.cardio.reduce((s, c) => s + c.min, 0);
    const ok = min >= plan.walkMin * 0.8 || (log.steps ?? 0) >= plan.nutrition.stepsTarget;
    v['운동'] = ok ? '달성' : min > 0 || (log.steps ?? 0) > 0 ? '부분' : '미달';
  } else {
    v['운동'] = '해당 없음';
    // 모임일·휴식일에 한 운동도 기록에 남긴다
    const did = [
      ...log.exercises.filter((e) => e.sets.some((x) => (x.reps ?? 0) > 0)).map((e) => e.name),
      ...log.cardio.map((c) => `${c.kind} ${c.min}분`),
      ...(log.tennis ? [`테니스 ${log.tennis.min}분`] : []),
    ];
    if (did.length) comments.push(`운동: ${did.join(', ')}`);
  }

  // 영양
  const tot = mealTotals(log.meals, foods);
  if (isGathering) {
    const g = rec.gathering ?? gatheringFor(rec.date, cfg, { [rec.date]: rec });
    const before = g ? proteinBefore(log.meals, foods, g.time) : 0;
    const need = cfg.settings.targets.gatheringDayProteinBeforeG;
    v['모임 전 단백질'] = before >= need ? '달성' : before >= need * 0.7 ? '부분' : '미달';
    comments.push(`모임 전 단백질 ${before}/${need}g`);
    const glasses = sojuGlasses(log.alcohol, cfg.settings);
    const limit = cfg.settings.alcoholLimitSojuGlasses;
    v['술 한도'] = glasses <= limit ? '달성' : glasses <= limit * 1.5 ? '부분' : '미달';
    comments.push(`술 소주 ${glasses}잔 환산 (한도 ${limit}잔)`);
    v['2차 넘김'] = log.skippedSecondRound === true ? '달성' : log.skippedSecondRound === false ? '미달' : '해당 없음';
    comments.push('모임일은 식단 초과를 실패로 보지 않아요. 내일은 굶지 말고 평소 식단 + 걷기');
  } else if (!hasFoodLog(log)) {
    comments.push('식단 기록이 없어 영양 평가는 건너뜀');
  } else if (plan.nutrition.kcal) {
    const [lo, hi] = plan.nutrition.kcal;
    const dk = dayKcal(log, foods, cfg.settings);
    const k = dk.total;
    v['칼로리'] = k >= lo && k <= hi ? '달성' : k >= lo - 200 && k <= hi + 200 ? '부분' : '미달';
    comments.push(`${k.toLocaleString()}kcal${dk.alcohol ? ` (음식 ${dk.food.toLocaleString()} + 술 ${dk.alcohol.toLocaleString()})` : ''} · 목표 ${lo.toLocaleString()}~${hi.toLocaleString()}${k > hi ? `, ${k - hi}kcal 초과` : k < lo ? `, ${lo - k}kcal 적음` : ''}`);
    const p = plan.nutrition.proteinG;
    v['단백질'] = tot.protein >= p ? '달성' : tot.protein >= cfg.params.proteinLowG ? '부분' : '미달';
    comments.push(`단백질 ${tot.protein}g, 목표의 ${pct(tot.protein, p)}%`);
  }
  if (tot.unanalyzed.length) comments.push(`미분석 음식: ${tot.unanalyzed.join(', ')} (합계에서 빠짐)`);

  // 음주
  if (!isGathering) {
    const glasses = sojuGlasses(log.alcohol, cfg.settings);
    const dry = rec.date >= cfg.program.alcoholFreeFrom;
    v['음주'] = glasses === 0 ? '달성' : !dry && glasses <= 2 ? '부분' : '미달';
    if (glasses > 0) comments.push(`음주 순수 알코올 ${totalAlcoholGrams(log.alcohol, cfg.settings)}g (소주 ${glasses}잔 환산)${dry ? ' · 금주 기간' : ''}`);
  }

  // 수면
  const sl = rec.checkin?.sleepH;
  if (typeof sl === 'number') {
    const target = cfg.settings.targets.sleepTargetH;
    v['수면'] = sl >= target ? '달성' : sl >= cfg.params.sleepLowH ? '부분' : '미달';
  }

  // 걸음
  if (typeof log.steps === 'number') {
    const target = plan.nutrition.stepsTarget;
    v['걸음'] = log.steps >= target ? '달성' : log.steps >= target * 0.7 ? '부분' : '미달';
    comments.push(`걸음 ${log.steps.toLocaleString()}/${target.toLocaleString()}`);
  }

  return { verdicts: v, comments };
}

// ---------- 누적 점검 ----------

function lastMeasurement(records: RecordMap, before: ISODate, field: 'weightKg' | 'waistCm'): { date: ISODate; value: number } | null {
  for (const d of Object.keys(records).sort().reverse()) {
    if (d >= before) continue;
    const v = records[d].checkin?.[field];
    if (typeof v === 'number') return { date: d, value: v };
  }
  return null;
}

/** 수분 체중 표시 (SPEC §4.5) */
export function waterWeightNote(date: ISODate, records: RecordMap, cfg: Config, _foods: FoodIndex): string | null {
  const w = records[date]?.checkin?.weightKg;
  if (typeof w !== 'number') return null;
  const prev = lastMeasurement(records, date, 'weightKg');
  if (!prev || w - prev.value < cfg.params.waterWeightJumpKg) return null;
  for (const d of [addDays(date, -1), addDays(date, -2)]) {
    const r = records[d];
    if (!r) continue;
    // 나트륨은 기록하지 않으므로 음주만 본다
    if (sojuGlasses(r.log.alcohol, cfg.settings) > 0) {
      return `체중 +${(w - prev.value).toFixed(1)}kg는 음주 뒤 수분 체중일 가능성이 커요. 칼로리 목표는 그대로, 2~3일 안에 빠집니다`;
    }
  }
  return null;
}

export function cumulativeNotes(date: ISODate, records: RecordMap, cfg: Config, foods: FoodIndex, plan: Plan): string[] {
  const out: string[] = [];
  // 최근 3일 단백질 (기록 있는 날만, 모임일 제외)
  const prot: number[] = [];
  const kcalDiffs: number[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(date, -i);
    const r = records[d];
    if (!r || !hasFoodLog(r.log) || r.plan?.nutrition.mode === 'gathering' || gatheringFor(d, cfg, records)) continue;
    const t = mealTotals(r.log.meals, foods);
    if (i < 3) prot.push(t.protein);
    const k = r.plan?.nutrition.kcal;
    if (k) kcalDiffs.push(dayKcal(r.log, foods, cfg.settings).total - (k[0] + k[1]) / 2);
  }
  if (prot.length >= 2) {
    const avg = Math.round(prot.reduce((a, b) => a + b, 0) / prot.length);
    out.push(`최근 ${prot.length}일 단백질 평균 ${avg}g, 목표의 ${pct(avg, cfg.settings.targets.proteinG)}%`);
  }
  if (kcalDiffs.length >= 3) {
    const avg = Math.round(kcalDiffs.reduce((a, b) => a + b, 0) / kcalDiffs.length);
    out.push(`최근 ${kcalDiffs.length}일 칼로리는 목표 중간값보다 평균 ${avg >= 0 ? '+' : ''}${avg}kcal (모임일 제외)`);
  }
  // 수면
  const sleeps = [0, 1, 2, 3, 4, 5, 6].map((i) => records[addDays(date, -i)]?.checkin?.sleepH).filter((x): x is number => typeof x === 'number');
  if (sleeps.length >= 3) {
    const avg = sleeps.reduce((a, b) => a + b, 0) / sleeps.length;
    out.push(`최근 ${sleeps.length}일 수면 평균 ${avg.toFixed(1)}시간${avg < cfg.settings.targets.sleepTargetH ? ' — 목표보다 부족' : ''}`);
  }
  // 정체 종목: 최근 3회 같은 무게, 증량 없음
  const names = new Set<string>();
  for (let i = 0; i < 21; i++) for (const e of records[addDays(date, -i)]?.log.exercises ?? []) names.add(e.name);
  for (const n of names) {
    const h = exerciseHistory(records, n, addDays(date, 1)).slice(0, 3);
    if (h.length < 3) continue;
    const ks = h.map((x) => maxKg(x.log));
    if (ks.every((k) => k !== null && k === ks[0]) && h[0].date > addDays(date, -21)) {
      out.push(`${n} ${ks[0]}kg에서 3회 연속 정체`);
    }
  }
  // 이번 주 근력 횟수
  out.push(`이번 주 근력 ${plan.weekStrength.done}회 완료 / 주 ${plan.weekStrength.planned}회 예정`);
  const ww = waterWeightNote(date, records, cfg, foods);
  if (ww) out.push(ww);
  return out;
}

// ---------- 주간 점검 (목요일 마감) ----------

export interface WeeklyStats {
  weightAvg: number | null;
  prevWeightAvg: number | null;
  weightChangeKg: number | null;
  waist: number | null;
  prevWaist: number | null;
  waistChangeCm: number | null;
  strengthTrendDown: boolean;
  firstWeek: boolean;
  /** 이번 주 평가에 쓴 체중 측정 수 (음주 직후 측정 제외) */
  weightCount: number;
  /** 2일 안에 과음이 있어 뺀 측정일 */
  excluded: ISODate[];
}

/** 측정 전 2일 안에 과음(소주 alcoholHeavyDrinks잔 환산 이상)이 있으면 수분 영향이 커 주간 평균에서 뺀다 */
function confounded(d: ISODate, records: RecordMap, cfg: Config): boolean {
  return [1, 2].some((i) => sojuGlasses(records[addDays(d, -i)]?.log.alcohol ?? [], cfg.settings) >= cfg.params.alcoholHeavyDrinks);
}

function weekValues(dates: ISODate[], records: RecordMap, field: 'weightKg' | 'waistCm', cfg: Config, excluded: Set<ISODate>): number[] {
  const out: number[] = [];
  for (const d of dates) {
    const v = records[d]?.checkin?.[field];
    if (typeof v !== 'number') continue;
    if (confounded(d, records, cfg)) {
      excluded.add(d);
      continue;
    }
    out.push(v);
  }
  return out;
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

export function weeklyStats(date: ISODate, records: RecordMap, cfg: Config): WeeklyStats {
  const ws = cfg.program.weekStartsOn;
  const cur = weekDates(date, ws);
  const prev = weekDates(addDays(cur[0], -1), ws);
  const firstWeek = prev[6] < cfg.program.startDate;
  const ex = new Set<ISODate>();
  const curW = weekValues(cur, records, 'weightKg', cfg, ex);
  const weightAvg = avg(curW);
  const prevWeightAvg = firstWeek ? cfg.settings.profile.startWeightKg : avg(weekValues(prev, records, 'weightKg', cfg, ex));
  const waist = weekValues(cur, records, 'waistCm', cfg, ex).at(-1) ?? null;
  const prevWaist = firstWeek ? cfg.settings.profile.startWaistCm : weekValues(prev, records, 'waistCm', cfg, ex).at(-1) ?? null;

  // 근력 추세: 두 주 모두 한 종목의 최고 무게 비교
  let down = 0;
  let up = 0;
  const best = (dates: ISODate[]) => {
    const m = new Map<string, number>();
    for (const d of dates) for (const e of records[d]?.log.exercises ?? []) {
      const k = maxKg(e);
      if (k !== null) m.set(e.name, Math.max(m.get(e.name) ?? 0, k));
    }
    return m;
  };
  const a = best(prev);
  const b = best(cur);
  for (const [n, k] of b) {
    const p = a.get(n);
    if (p === undefined) continue;
    if (k < p) down++;
    else if (k > p) up++;
  }
  return {
    weightAvg,
    prevWeightAvg,
    weightChangeKg: weightAvg !== null && prevWeightAvg !== null ? Math.round((weightAvg - prevWeightAvg) * 100) / 100 : null,
    waist,
    prevWaist,
    waistChangeCm: waist !== null && prevWaist !== null ? Math.round((waist - prevWaist) * 10) / 10 : null,
    strengthTrendDown: down > up,
    firstWeek,
    weightCount: curW.length,
    excluded: [...ex].sort(),
  };
}

export interface WeeklySuggestion {
  ruleId: string;
  note: string;
  reason: string;
  key: TargetKey;
  delta: number;
  from: number | Range;
  to: number | Range;
  error: string | null;
}

export function weeklyCheck(date: ISODate, records: RecordMap, cfg: Config): { stats: WeeklyStats; suggestions: WeeklySuggestion[]; summary: string } {
  const stats = weeklyStats(date, records, cfg);
  const exNote = stats.excluded.length ? ` (음주 직후 측정 ${stats.excluded.map((d) => d.slice(5)).join(', ')}은 뺌)` : '';
  // 판단할 만한 데이터가 없으면 목표를 바꾸지 않는다
  const hold = stats.firstWeek
    ? '첫 주는 기준을 잡는 주라 목표를 바꾸지 않아요'
    : stats.weightCount < 2
      ? `이번 주 믿을 만한 체중 측정이 ${stats.weightCount}번뿐이라 판단을 미뤄요 (금·월 측정 2번 필요)`
      : stats.prevWeightAvg === null
        ? '지난주 믿을 만한 체중 측정이 없어 판단을 미뤄요'
        : null;
  if (hold) {
    const now = stats.weightAvg !== null ? `이번 주 체중 ${stats.weightAvg}kg${stats.waist !== null ? `, 복부 ${stats.waist}cm` : ''}. ` : '';
    return { stats, suggestions: [], summary: `${now}${hold}${exNote}` };
  }
  const ctx: RuleContext = {
    weeklyWeightChangeKg: stats.weightChangeKg,
    weeklyWaistChangeCm: stats.waistChangeCm,
    strengthTrendDown: stats.strengthTrendDown,
  };
  const { matched } = evaluate(activeRules(cfg.rules, 'weekly', date), ctx, cfg.params);
  const suggestions: WeeklySuggestion[] = [];
  for (const m of matched) {
    const td = m.action.targetDelta;
    if (!td) continue;
    const from = currentTarget(cfg.settings, td.key);
    const to = Array.isArray(from) ? ([from[0] + td.delta, from[1] + td.delta] as Range) : from + td.delta;
    suggestions.push({ ruleId: m.rule.id, note: m.action.note ?? '', reason: m.rule.reason, key: td.key, delta: td.delta, from, to, error: checkTargetValue(td.key, to, cfg.bounds) });
  }
  let summary: string;
  if (stats.weightChangeKg === null) summary = '이번 주 측정값이 없어 주간 점검을 못 했어요';
  else {
    summary = `주간 체중 ${stats.weightAvg}kg (${stats.weightChangeKg >= 0 ? '+' : ''}${stats.weightChangeKg}kg)`;
    if (stats.waistChangeCm !== null) summary += `, 복부 ${stats.waist}cm (${stats.waistChangeCm >= 0 ? '+' : ''}${stats.waistChangeCm}cm)`;
    if (!suggestions.length) summary += ' → 목표 유지';
    summary += exNote;
  }
  return { stats, suggestions, summary };
}

export function currentTarget(s: Settings, key: TargetKey): number | Range {
  switch (key) {
    case 'goalWeightKg':
      return s.goals.goalWeightKg;
    case 'goalWaistCm':
      return s.goals.goalWaistCm;
    case 'weeklyLossKg':
      return s.goals.weeklyLossKg;
    default:
      return s.targets[key];
  }
}

export function setTarget(s: Settings, key: TargetKey, value: number | Range): Settings {
  const next: Settings = { ...s, goals: { ...s.goals }, targets: { ...s.targets } };
  if (key === 'goalWeightKg' || key === 'weeklyLossKg') next.goals[key] = value as number;
  else if (key === 'goalWaistCm') next.goals.goalWaistCm = value as Range;
  else (next.targets as unknown as Record<string, number | Range>)[key] = value;
  return next;
}

// ---------- 마감 ----------

export interface CloseResult {
  notice: string | null;
  evaluation: DayEvaluation;
  cumulative: string[];
  tomorrow: Plan;
  weekly: ReturnType<typeof weeklyCheck> | null;
  missedStrength: boolean;
}

export function closeDay(date: ISODate, input: PlanInput): CloseResult {
  const { cfg, records, foods } = input;
  const rec = records[date];
  const plan = rec.plan ?? buildPlan(date, input);
  const evaluation = evaluateDay(rec, plan, cfg, foods);
  const cumulative = cumulativeNotes(date, records, cfg, foods, plan);
  // 내일 계획은 오늘을 '지난날'로 보고 계산 (빠진 세션 재배치 반영)
  const tomorrowInput: PlanInput = { ...input, today: addDays(date, 1) };
  const tomorrow = buildPlan(addDays(date, 1), tomorrowInput);
  const missedStrength = isStrength(plan.type) && !strengthDone(rec);
  if (missedStrength) {
    const ws = weekSchedule(addDays(date, 1), cfg, records, addDays(date, 1));
    const moved = Object.values(ws.days).find((d) => d.movedFrom && d.date > date);
    evaluation.comments.push(moved ? `빠진 세션은 ${shortLabel(moved.date)}로 옮겨요` : '이번 주 안에 옮길 자리가 없어요');
  }
  const weekly = weekDates(date, cfg.program.weekStartsOn)[6] === date ? weeklyCheck(date, records, cfg) : null;
  return { notice: measurementNotice(date, cfg), evaluation, cumulative, tomorrow, weekly, missedStrength };
}
