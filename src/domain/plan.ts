import { boundDelta, boundKcal, boundProtein, boundSets, breaksConsecutive, isNoStrengthDate, isStrength, type Clip } from './bounds';
import { addDays, dayKey, dayLabel, isWeekend, minToTime, shortLabel, timeToMin } from './date';
import { allSetsHitWithRir2, daysWithoutWorkout, estimate1RM, exerciseHistory, loadFor, maxKg, missedRepsStreak, parseReps, strengthDone, workingSets } from './history';
import { dayKcal, hasFoodLog, mealTotals, sojuGlasses, type FoodIndex } from './nutrition';
import { activeRules, evaluate, isExerciseOnly, type Matched, type RuleContext } from './rules';
import { baseDay, gatheringFor, peakDay, phaseFor, SESSION_LABEL, weekSchedule } from './schedule';
import type { AppliedJudgment, Config, Equipment, EquipmentChoice, ISODate, MealSlot, NutritionMode, Plan, PlanExercise, Range, Reason, RecordMap, SessionType } from './types';

export interface PlanInput {
  cfg: Config;
  records: RecordMap;
  foods: FoodIndex;
  today: ISODate; // 실제 오늘 (지난날·앞날 구분용)
  judgments?: AppliedJudgment[]; // 적용된 판단 기록 (되돌린 것 포함)
}

/** date의 계획을 덮어쓸 판단 기록: 전날 날짜로 기록된 것 중 가장 최근에 적용한 것 */
export function overrideFor(date: ISODate, judgments: AppliedJudgment[] | undefined): AppliedJudgment | null {
  const prev = addDays(date, -1);
  return (
    (judgments ?? [])
      .filter((j) => !j.revertedAt && j.record.date === prev && j.record.tomorrow)
      .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))[0] ?? null
  );
}

function nutritionModeFor(type: SessionType): NutritionMode {
  return isStrength(type) || type === 'tennis' || type === 'hiit' || type === 'run' ? 'training' : 'rest';
}

/** 규칙 없이 정한 그날 kcal 목표 (전날 과식 판정용) */
function baseKcalFor(date: ISODate, input: PlanInput): Range | null {
  const snap = input.records[date]?.plan;
  if (snap) return snap.nutrition.kcal;
  const { cfg } = input;
  if (gatheringFor(date, cfg, input.records)) return null;
  const peak = peakDay(date, cfg);
  if (peak?.nutrition.kcal) return peak.nutrition.kcal;
  if (peak?.nutrition.mode === 'event') return null;
  const mode = peak?.nutrition.mode ?? nutritionModeFor(baseDay(date, cfg, input.records).type);
  return mode === 'training' ? cfg.settings.targets.kcalTraining : cfg.settings.targets.kcalRest;
}

/**
 * 최근 3일 안에 잰 체중을 직전 측정(없으면 시작값)과 비교한 한 줄.
 * 하루 체중은 물·음식·음주로 흔들리므로 목표는 바꾸지 않고 주간 점검(목요일)에서 조정한다.
 */
export function weightLine(date: ISODate, input: PlanInput): string | null {
  const { records, cfg } = input;
  const ms = Object.keys(records)
    .filter((d) => d <= date && typeof records[d].checkin?.weightKg === 'number')
    .sort();
  const last = ms.at(-1);
  if (!last || last < addDays(date, -3)) return null;
  const w = records[last].checkin!.weightKg!;
  const prevDate = ms.at(-2);
  const prev = prevDate ? records[prevDate].checkin!.weightKg! : cfg.settings.profile.startWeightKg;
  const diff = Math.round((w - prev) * 10) / 10;
  const drank = [1, 2].some((i) => sojuGlasses(records[addDays(last, -i)]?.log.alcohol ?? [], cfg.settings) > 0);
  const sign = diff > 0 ? '+' : '';
  let s = `체중 ${w}kg (${shortLabel(last)}), ${prevDate ? '직전 측정' : '시작'}보다 ${sign}${diff}kg`;
  if (diff >= cfg.params.waterWeightJumpKg && drank) s += ' — 음주 뒤라 수분일 가능성이 커요';
  return `${s}. 하루 체중으로는 목표를 바꾸지 않고 목요일 주간 점검에서 조정해요`;
}

export function roundLoad(kg: number, pct: number, increment: number): number {
  const raw = kg * (1 + pct / 100);
  if (pct > 0) return Math.max(Math.ceil(raw / increment - 1e-9) * increment, kg + increment);
  if (pct < 0) return Math.floor(raw / increment + 1e-9) * increment;
  return kg;
}

export function incrementFor(name: string, cfg: Config): number {
  return name.includes('덤벨') ? cfg.settings.loadIncrementKg.dumbbell : cfg.settings.loadIncrementKg.default;
}

export function gatheringMeals(time: string, cfg: Config): MealSlot[] {
  const base = cfg.settings.mealTimes.gathering;
  const t = timeToMin(time) ?? 17 * 60;
  const lunch = base[0];
  const pre = base[1];
  const out: MealSlot[] = [];
  if (t >= 14 * 60) out.push({ ...lunch, time: '12:00' });
  else out.push({ slot: '아침', time: minToTime(Math.max(7 * 60, t - 4 * 60)), guide: lunch.guide });
  out.push({ ...pre, time: minToTime(t - 90) });
  out.push({ slot: '모임', time, guide: base[2].guide });
  return out;
}

function mealsFor(type: SessionType, workoutTime: string | null, mode: NutritionMode, cfg: Config): MealSlot[] {
  const mt = cfg.settings.mealTimes;
  if (mode === 'rest' || mode === 'event') return mt.rest;
  if (type === 'tennis') return mt.tennis;
  if (workoutTime && (timeToMin(workoutTime) ?? 0) < 15 * 60) return mt.weekendTraining;
  return mt.training;
}

/** 주변 날짜의 근력 여부: 과거는 실제 수행, 앞날은 일정 */
export function strengthAtFactory(date: ISODate, input: PlanInput) {
  const { cfg, records, today } = input;
  const cache = new Map<ISODate, ReturnType<typeof weekSchedule>>();
  return (d: ISODate): boolean => {
    if (d < today) return strengthDone(records[d]);
    if (d === date) return false;
    const key = d;
    let ws = [...cache.values()].find((w) => w.days[key]);
    if (!ws) {
      ws = weekSchedule(d, cfg, records, today);
      cache.set(d, ws);
    }
    return isStrength(ws.days[d]?.type);
  };
}

/**
 * 하루 계획 계산 (SPEC §4.1).
 * 1 주간 틀+단계 → 2 모임일·재배치 → 3 규칙(전날 결과 → tomorrow 단계, 체크인 → today 단계) → 4 판단 기록(2단계) → 5 안전 범위
 */
export function buildPlan(date: ISODate, input: PlanInput): Plan {
  const { cfg, records, foods } = input;
  const params = cfg.params;
  const reasons: Reason[] = [];
  const notes: string[] = [];
  const clips: Clip[] = [];

  // 1·2. 일정
  const week = weekSchedule(date, cfg, records, input.today, date);
  const sd = week.days[date];
  const base = baseDay(date, cfg, records);
  const phase = phaseFor(date, cfg);
  const peak = base.peak;
  const gathering = gatheringFor(date, cfg, records);
  const rec = records[date];
  let type: SessionType = sd.type;

  if (base.source === 'none') {
    reasons.push({ ruleId: 'base-week', text: '프로그램 기간 밖' });
  } else if (base.source === 'override') {
    reasons.push({ ruleId: 'override', text: `직접 바꾼 날: ${SESSION_LABEL[base.type]}` });
  } else if (peak) {
    reasons.push({ ruleId: 'peak-week', text: `피크위크 날짜별 계획: ${SESSION_LABEL[peak.type]}` });
  } else {
    reasons.push({ ruleId: 'base-week', text: `${dayLabel(date)}요일 ${SESSION_LABEL[base.type]} (주간 기본 틀)` });
  }
  if (phase) reasons.push({ ruleId: 'phase', text: `${phase.label} 단계 (${phase.from.slice(5)}~${phase.to.slice(5)}): 여력 ${phase.rir[0]}~${phase.rir[1]}회` });
  if (gathering) {
    type = 'gathering';
    reasons.push({ ruleId: 'gathering', text: `청첩장 모임 ${gathering.time}: 운동 제거, 식단 목표 대신 모임 대처 카드` });
  }
  if (sd.movedFrom) reasons.push({ ruleId: 'reschedule', text: `옮겨온 세션: ${sd.movedFrom}`, detail: '주 3회 근력 확보 (Schoenfeld 2016/2019: 주간 총 볼륨이 중요)' });
  if (base.note) notes.push(base.note);

  // 3. 규칙 문맥
  const prevDate = addDays(date, -1);
  const prev = records[prevDate];
  const prevGathering = !!gatheringFor(prevDate, cfg, records);
  const prevKcal = baseKcalFor(prevDate, input);
  const prevTotals = prev && hasFoodLog(prev.log) ? mealTotals(prev.log.meals, foods) : null;
  const prevBase = baseDay(prevDate, cfg, records);
  const common: RuleContext = {
    prevAlcoholDrinks: prev ? sojuGlasses(prev.log.alcohol, cfg.settings) : undefined,
    prevKcalDiff: prevTotals && prevKcal ? dayKcal(prev.log, foods, cfg.settings).total - prevKcal[1] : undefined, // 술 kcal 포함
    prevProteinG: prevTotals ? prevTotals.protein : undefined,
    prevMissedWorkout: prevDate >= cfg.program.startDate && prevDate < input.today ? isStrength(prevBase.type) && !strengthDone(prev) : undefined,
    daysWithoutWorkout: daysWithoutWorkout(records, date, cfg.program.startDate),
    dayOfWeek: dayKey(date),
    session: type,
    phase: phase?.id,
  };
  const c = rec?.checkin;
  const ov = overrideFor(date, input.judgments);
  const ot = ov?.record.tomorrow ?? null;
  // 체크인(그날 아침 사정)이 판단 기록의 장비보다 우선
  const equipment: EquipmentChoice = c?.gym === true ? 'gym' : c?.gym === false ? 'home' : ot?.equipment ?? 'auto';
  const tomorrowCtx: RuleContext = {
    ...common,
    equipment: 'auto',
    sleepH: prev?.checkin?.sleepH,
    soreness: prev?.checkin?.soreness,
    fatigue: prev?.checkin?.fatigue,
    gym: prev?.checkin?.gym,
    gathering: prevGathering,
  };
  const todayCtx: RuleContext = {
    ...common,
    equipment,
    sleepH: c?.sleepH,
    soreness: c?.soreness,
    fatigue: c?.fatigue,
    gym: c?.gym,
    gathering: !!gathering,
  };
  const strengthDay = isStrength(type);
  const relevant = (a: Matched['action']) => !isExerciseOnly(a) || strengthDay;
  const tm = evaluate(activeRules(cfg.rules, 'tomorrow', date), tomorrowCtx, params, relevant);
  const td = evaluate(activeRules(cfg.rules, 'today', date), todayCtx, params, relevant);
  let matched = [...tm.matched, ...td.matched];
  for (const e of [...tm.errors, ...td.errors]) notes.push(`규칙 오류: ${e}`);

  // 세션 변경·미루기
  // 사용자가 직접 바꾼 날은 세션을 바꾸는 규칙을 적용하지 않는다 (사용자 선택이 가장 우선)
  if (base.source === 'override') {
    const skipped = matched.filter((m) => m.action.session && m.action.session !== type);
    if (skipped.length) {
      matched = matched.filter((m) => !skipped.includes(m));
      reasons.push({ ruleId: 'override', text: `직접 바꾼 날이라 세션을 바꾸는 규칙(${skipped.map((m) => m.rule.id).join(', ')})은 적용하지 않음` });
    }
  }
  let deferred = false;
  if (type !== 'gathering') {
    for (const m of matched) {
      if (m.action.session && m.action.session !== type) type = m.action.session;
    }
    if (isStrength(type) && matched.some((m) => m.action.defer)) {
      deferred = true;
      type = 'cardio';
      matched = matched.filter((m) => m.action.defer || !isExerciseOnly(m.action));
    }
  }
  for (const m of matched) {
    reasons.push({ ruleId: m.rule.id, text: m.action.note ?? m.rule.id, detail: m.rule.reason + (m.rule.createdBy ? ` (판단 기록 ${m.rule.createdBy})` : '') });
  }

  let setsDelta = 0;
  let rirDelta = 0;
  let loadPct = 0;
  let kcalDelta = 0;
  let proteinDelta = 0;
  let stepsDelta = 0;
  const swap: Record<string, string> = {};
  for (const { action: a } of matched) {
    setsDelta += a.setsDelta ?? 0;
    rirDelta += a.rirDelta ?? 0;
    loadPct += a.loadPct ?? 0;
    kcalDelta += a.kcalDelta ?? 0;
    proteinDelta += a.proteinDelta ?? 0;
    stepsDelta += a.stepsDelta ?? 0;
    Object.assign(swap, a.swap ?? {});
  }
  setsDelta = boundDelta(setsDelta, cfg.bounds.setsDelta, '세트 조정', clips);
  loadPct = boundDelta(loadPct, cfg.bounds.loadPct, '무게 조정(%)', clips);

  // 4. 판단 기록의 tomorrow 덮어쓰기
  if (ov && ot) {
    if (ot.type && ot.type !== type && base.source !== 'override') {
      type = ot.type;
      deferred = false;
    }
    reasons.push({ ruleId: 'judgment', text: `판단 기록 ${shortLabel(ov.record.date)}: ${Object.keys(ot).join(', ')} 덮어씀`, detail: ov.record.summary });
    if (ot.note) notes.push(`코치: ${ot.note}`);
  }

  // 5. 근력 금지일·연속 한도
  if (isStrength(type) && (isNoStrengthDate(date, cfg.bounds) || date > cfg.program.lastStrengthDate)) {
    clips.push({ text: `${date}는 근력운동 금지일이라 걷기로 바꿈` });
    type = 'walk';
  }
  if (isStrength(type) && breaksConsecutive(date, strengthAtFactory(date, input), cfg.bounds.maxConsecutiveStrengthDays, addDays)) {
    clips.push({ text: `근력 ${cfg.bounds.maxConsecutiveStrengthDays + 1}일 연속이 되어 유산소로 바꿈` });
    type = 'cardio';
  }

  // 운동 시각
  const sch = cfg.settings.schedule;
  let workoutTime: string | null = null;
  if (type === 'tennis') workoutTime = sch.tennisTime;
  else if (isStrength(type)) workoutTime = peak?.workoutTime ?? (isWeekend(date) ? sch.weekendWorkoutTime : sch.workoutTime);
  else if (type === 'cardio' || type === 'hiit' || type === 'run') workoutTime = peak?.workoutTime ?? (isWeekend(date) ? sch.weekendWorkoutTime : sch.workoutTime);

  // 종목
  const exercises: PlanExercise[] = [];
  const equip: Equipment = equipment === 'home' ? 'home' : 'gym';
  if (isStrength(type) && phase) {
    const def = cfg.sessions[type as 'lower' | 'upper' | 'full'];
    const exRules = activeRules(cfg.rules, 'tomorrow', date, true);
    for (const ex of def[equip]) {
      const name = swap[ex.name] ?? ex.name;
      const hist = exerciseHistory(records, name, date);
      const last = hist[0];
      const recentSets = hist.slice(0, 3).map((h) => workingSets(h.log).length);
      // 최근 3회 중 가장 많이 한 작업 세트 수. 중간에 멈춘 세션(1세트 등)이 기준이 되지 않게 단계 기본값 −1을 바닥으로
      const baseSets = recentSets.length ? Math.max(phase.defaultSets - 1, ...recentSets) : phase.defaultSets;
      const rir: Range = peak?.rir ?? phase.rir;
      const lastKg = last ? maxKg(last.log) : null;
      const exReasons: Reason[] = [];
      let pct = 0;
      let progressed = false;
      let deloaded = false;
      if (last) {
        const ctx: RuleContext = {
          ...common,
          session: type,
          allSetsHitWithRir2: allSetsHitWithRir2(last.log, ex.reps),
          missedRepsStreak: missedRepsStreak(hist, ex.reps),
        };
        const r = evaluate(exRules, ctx, params);
        for (const m of r.matched) {
          pct += m.action.loadPct ?? 0;
          if ((m.action.loadPct ?? 0) > 0) progressed = true;
          if ((m.action.loadPct ?? 0) < 0) deloaded = true;
          exReasons.push({ ruleId: m.rule.id, text: m.action.note ?? m.rule.id, detail: `${m.rule.reason} (지난 ${last.date.slice(5)})` });
        }
      }
      const targetRir: Range = [rir[0] + rirDelta, rir[1] + rirDelta];
      const e1 = last ? estimate1RM(last.log) : null;
      const range = parseReps(ex.reps);
      let rirTarget: number | null = null;
      if (e1 && range && lastKg) {
        // 지난번에 적은 여력으로 1RM을 추정하고, 오늘 목표(반복 상한 + 여력 하한)에 맞는 무게를 계산.
        // 증량 규칙이 걸렸으면 최소 한 단위는 올리고, 미달 규칙이 걸렸으면 그 무게를 넘지 않는다.
        const inc = incrementFor(name, cfg);
        let kg = loadFor(e1.e1rm, range.max, targetRir[0]) * (1 + loadPct / 100);
        kg = Math.round(kg / inc) * inc;
        const ruleKg = roundLoad(lastKg, pct, inc);
        if (progressed) kg = Math.max(kg, ruleKg);
        if (deloaded) kg = Math.min(kg, ruleKg);
        const cap = Math.floor((lastKg * (1 + cfg.bounds.loadPct[1] / 100)) / inc + 1e-9) * inc;
        if (kg > cap) {
          clips.push({ text: `${name} 증량은 지난 무게의 +${cfg.bounds.loadPct[1]}%까지` });
          kg = cap;
        }
        rirTarget = Math.max(inc, kg);
        exReasons.push({
          ruleId: 'rir-1rm',
          text: `지난 ${shortLabel(last!.date)} ${e1.kg}kg×${e1.reps} 여력 ${e1.rir} → 추정 1RM ${Math.round(e1.e1rm)}kg → ${range.max}회·여력 ${targetRir[0]} 남기는 무게 ${rirTarget}kg`,
          detail: '기록한 여력(RIR)으로 1RM을 추정 (Epley). 증량은 지난 무게의 +10%까지',
        });
      }
      // 여력을 안 적은 기록: 규칙으로 여력이 늘면(수면 부족·햄스트링 보호 등) 무게도 여력 1회당 rirStepLoadPct(%) 낮춘다
      if (rirTarget === null && rirDelta > 0 && last) {
        const step = params.rirStepLoadPct ?? -2.5;
        pct += step * rirDelta;
        exReasons.push({ ruleId: 'rir-load', text: `여력 +${rirDelta}회 → 무게 ${step * rirDelta}%`, detail: '남길 여력이 늘면 같은 무게로는 목표 횟수를 채우기 어렵다. 여력 1회 ≈ 무게 2.5%' });
      }
      pct = boundDelta(pct + loadPct, cfg.bounds.loadPct, `${name} 무게 조정(%)`, clips);
      const targetKg = rirTarget ?? (lastKg ? roundLoad(lastKg, pct, incrementFor(name, cfg)) : null);
      exercises.push({
        name,
        sets: boundSets(baseSets + (peak?.setsDelta ?? 0) + setsDelta, cfg.bounds),
        reps: ex.reps,
        targetKg,
        rir: targetRir,
        perSide: ex.perSide,
        note: ex.note,
        lastKg,
        reasons: exReasons,
      });
    }
    if (exercises.every((e) => e.lastKg === null) && phase.id === 'return' && !ot?.exercises) notes.push(cfg.sessions.common.firstWeekLoad);
  }
  if (ot?.exercises && isStrength(type)) {
    const list = ot.exercises.map((e) => {
      const sets = boundSets(e.sets, cfg.bounds);
      if (sets !== e.sets) clips.push({ text: `${e.name} 세트 ${e.sets} → ${sets}` });
      const prevEx = exercises.find((x) => x.name === e.name);
      const hist = exerciseHistory(records, e.name, date)[0];
      return { name: e.name, sets, reps: e.reps, targetKg: e.targetKg, rir: e.rir, perSide: prevEx?.perSide, note: prevEx?.note, lastKg: hist ? maxKg(hist.log) : null, reasons: [] } satisfies PlanExercise;
    });
    exercises.splice(0, exercises.length, ...list);
  }

  // 유산소·걷기
  let cardioMin = 0;
  let walkMin = 0;
  let mobilityMin = 0;
  const tpl = base.template;
  if (deferred) {
    cardioMin = 20;
    mobilityMin = 20;
  } else if (sd.movedFrom && isStrength(type)) {
    cardioMin = sd.cardioAfterMin ?? 0;
  } else if (type === 'cardio' || type === 'run') cardioMin = peak?.minutes ?? tpl?.minutes ?? 30;
  else if (type === 'hiit') cardioMin = tpl?.minutes ?? 25;
  else if (type === 'walk') {
    walkMin = peak?.minutes ?? tpl?.minutes ?? 30;
    mobilityMin = peak?.mobilityMin ?? tpl?.mobilityMin ?? 0;
  } else if (type === base.type && isStrength(type)) cardioMin = tpl?.extraCardioMin ?? 0;

  // 영양
  const t = cfg.settings.targets;
  let mode: NutritionMode = gathering ? 'gathering' : peak && type === peak.type ? peak.nutrition.mode : nutritionModeFor(type);
  if (deferred) mode = 'rest';
  let kcal: Range | null = null;
  let carbG: Range | null = null;
  let fatG: Range | null = t.fatG;
  let sodiumMg: Range | null = peak?.nutrition.sodiumMg ?? null;
  if (mode === 'training') {
    kcal = t.kcalTraining;
    carbG = t.carbTraining;
  } else if (mode === 'rest') {
    kcal = t.kcalRest;
    carbG = t.carbRest;
  } else if (mode === 'peakLoad') {
    kcal = peak?.nutrition.kcal ?? t.kcalTraining;
    carbG = peak?.nutrition.carbG ?? t.carbTraining;
    fatG = peak?.nutrition.fatG ?? t.fatG;
  } else {
    fatG = null;
    sodiumMg = mode === 'event' ? null : sodiumMg;
  }
  if (kcal && kcalDelta) kcal = [kcal[0] + kcalDelta, kcal[1] + kcalDelta];
  if (ot?.kcal && mode !== 'gathering' && mode !== 'event') kcal = ot.kcal;
  kcal = boundKcal(kcal, cfg.bounds, clips);
  const isGathering = mode === 'gathering';
  const proteinG = isGathering ? t.gatheringDayProteinBeforeG : boundProtein(ot?.proteinG ?? t.proteinG + proteinDelta, cfg.bounds, clips, mode === 'event');

  const meals = ot?.meals ?? (gathering ? gatheringMeals(gathering.time, cfg) : peak?.meals ?? mealsFor(type, workoutTime, mode, cfg));

  if (date >= cfg.program.alcoholFreeFrom && date <= cfg.program.weddingDate) notes.push('금주 기간');
  const wl = weightLine(date, input);
  if (wl) notes.push(wl);
  if (week.dropped.length) {
    for (const d of week.dropped) notes.push(`이번 주 ${d.from.map((f) => dayLabel(f)).join('·')}요일 근력은 자리가 없어 빠짐 → 이번 주 근력 ${week.strengthPlanned}회`);
  }
  // 종목 교체만 하는 규칙은 그날 세션에 그 종목이 있을 때만 근거에 남긴다
  if (isStrength(type)) {
    const def = cfg.sessions[type as 'lower' | 'upper' | 'full'];
    const names = new Set(def[equipment === 'home' ? 'home' : 'gym'].map((e) => e.name));
    for (const m of matched) {
      const keys = Object.keys(m.action).filter((k) => k !== 'note');
      if (keys.length === 1 && keys[0] === 'swap' && !Object.keys(m.action.swap!).some((n) => names.has(n))) {
        const i = reasons.findIndex((r) => r.ruleId === m.rule.id);
        if (i >= 0) reasons.splice(i, 1);
      }
    }
  } else {
    // 근력이 아닌 날에는 교체 규칙 근거를 보여주지 않는다
    for (const m of matched) if (m.action.swap) {
      const i = reasons.findIndex((r) => r.ruleId === m.rule.id);
      if (i >= 0 && Object.keys(m.action).every((k) => k === 'swap' || k === 'note')) reasons.splice(i, 1);
    }
  }
  for (const cl of clips) reasons.push({ ruleId: 'safety', text: `안전 범위: ${cl.text}` });

  return {
    date,
    type,
    baseType: base.type,
    equipment,
    phase: phase?.id ?? null,
    workoutTime,
    exercises,
    cardioMin,
    walkMin,
    mobilityMin,
    deferred,
    movedFrom: sd.movedFrom,
    nutrition: { mode, kcal, proteinG, carbG, fatG, sodiumMg, stepsTarget: t.stepsTarget + stepsDelta },
    meals,
    notes,
    reasons,
    weekStrength: { planned: week.strengthPlanned, done: week.strengthDone },
  };
}
