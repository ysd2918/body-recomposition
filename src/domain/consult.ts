// 상담 메시지 생성 (SPEC §5.1). 마크다운 텍스트를 만들어 Claude 채팅에 붙여넣는다.

import { isStrength } from './bounds';
import { addDays, dayLabel, shortLabel } from './date';
import { changeSummary } from './judgment';
import { emptyRecord } from './history';
import { alcoholKcal, hasFoodLog, mealTotals, sojuGlasses, totalAlcoholGrams, type FoodIndex } from './nutrition';
import { buildPlan, type PlanInput } from './plan';
import { closeDay, currentTarget } from './review';
import { isActive } from './rules';
import { dDay, phaseFor, programWeekNumber, SESSION_LABEL } from './schedule';
import { TARGET_KEYS, type Reflection, type Config, type DayRecord, type ExerciseLog, type ISODate, type Plan, type Range } from './types';

const n = (x: number) => Math.round(x).toLocaleString('en-US');
const rng = (r: Range | null) => (r ? `${n(r[0])}~${n(r[1])}` : '—');

function header(kind: string, date: ISODate, cfg: Config): string {
  const ph = phaseFor(date, cfg);
  const phase = ph ? ` · ${ph.label} 단계 ${programWeekNumber(date, cfg)}주차` : '';
  return `[Body recomposition ${kind}] ${date} (${dayLabel(date)}) · D-${dDay(date, cfg)}${phase}`;
}

function equipText(p: Plan): string {
  if (!isStrength(p.type)) return '';
  return p.equipment === 'gym' ? ' (플랜 A 헬스장)' : p.equipment === 'home' ? ' (플랜 B 홈트)' : ' (장비 미정)';
}

export function exerciseText(e: ExerciseLog): string {
  const sets = e.sets.filter((s) => (s.reps ?? 0) > 0);
  if (e.status === 'skipped') return `${e.name} 건너뜀`;
  if (!sets.length) return `${e.name} 기록 없음`;
  const kgs = [...new Set(sets.map((s) => s.kg))];
  const body = kgs.length === 1 ? `${kgs[0] ?? '맨몸'}${kgs[0] !== null ? 'kg' : ''} ${sets.map((s) => s.reps).join('·')}` : sets.map((s) => `${s.kg ?? 0}kg×${s.reps}`).join('·');
  const rir = sets.every((s) => s.rir !== null) ? ` (RIR ${sets.map((s) => s.rir).join('·')})` : '';
  return `${e.name} ${body}${rir}${e.status === 'done' ? ' 완료' : ''}`;
}

function workoutLine(r: DayRecord | undefined): string {
  if (!r) return '기록 없음';
  const parts: string[] = [];
  const ex = r.log.exercises.filter((e) => e.status !== 'pending' || e.sets.some((s) => (s.reps ?? 0) > 0));
  if (ex.length) parts.push(ex.map(exerciseText).join(' / '));
  if (r.log.tennis) parts.push(`테니스 ${r.log.tennis.min}분 (${r.log.tennis.intensity})`);
  if (r.log.cardio.length) parts.push(r.log.cardio.map((c) => `${c.kind} ${c.min}분${c.distanceKm ? ` ${c.distanceKm}km` : ''}`).join(', '));
  return parts.length ? parts.join(' / ') : '기록 없음';
}

function foodLine(r: DayRecord | undefined, foods: FoodIndex, cfg: Config): string {
  if (!r || !hasFoodLog(r.log)) return '기록 없음';
  const meals = r.log.meals
    .filter((m) => m.items.length)
    .map((m) => `${m.slot} ${m.time} (${m.items.map((i) => `${i.name}${i.qty !== 1 ? ` ${i.qty}` : ''}${i.macros ? ` [직접 입력 ${i.macros.kcal}kcal·단 ${i.macros.protein}g]` : ''}`).join(', ')})`)
    .join(', ');
  const t = mealTotals(r.log.meals, foods);
  const ak = alcoholKcal(r.log.alcohol, cfg.settings);
  let s = `${meals} → 음식 ${n(t.kcal)}kcal${ak ? ` + 술 ${n(ak)}kcal = ${n(t.kcal + ak)}kcal` : ''}, 단백질 ${n(t.protein)}g, 탄 ${n(t.carb)}g, 지 ${n(t.fat)}g`;
  if (t.unanalyzed.length) s += ` / 미분석: ${[...new Set(t.unanalyzed)].join(', ')}`;
  return s;
}

function lifeLine(r: DayRecord | undefined, cfg: Config): string {
  if (!r) return '기록 없음';
  const steps = r.log.steps !== null ? `걸음 ${n(r.log.steps)}` : '걸음 기록 없음';
  const glasses = sojuGlasses(r.log.alcohol, cfg.settings);
  const alc = r.log.alcohol.length
    ? `음주 ${r.log.alcohol.map((a) => (a.ml ? `${a.kind} ${a.ml}ml ${a.abv}%` : `${a.kind} ${a.count}잔`)).join(', ')} → 순수 알코올 ${totalAlcoholGrams(r.log.alcohol, cfg.settings)}g, ${alcoholKcal(r.log.alcohol, cfg.settings)}kcal (소주 ${glasses}잔 환산)`
    : '음주 없음';
  const second = r.log.skippedSecondRound === true ? ', 2차 넘김' : r.log.skippedSecondRound === false ? ', 2차 감' : '';
  const memo = r.log.memo.trim() ? `, 메모: ${r.log.memo.trim()}` : '';
  return `${steps}, ${alc}${second}${memo}`;
}

function checkinText(r: DayRecord | undefined): string {
  const c = r?.checkin;
  if (!c || c.sleepH === null) return '체크인 없음';
  return `수면 ${c.sleepH}h, 근육통 ${c.soreness}, 피로 ${c.fatigue}, 헬스장 ${c.gym ? '가능' : '불가'}`;
}

function measureText(r: DayRecord | undefined): string | null {
  const c = r?.checkin;
  const parts: string[] = [];
  if (typeof c?.weightKg === 'number') parts.push(`체중 ${c.weightKg}kg`);
  if (typeof c?.waistCm === 'number') parts.push(`복부 ${c.waistCm}cm`);
  return parts.length ? parts.join(', ') : null;
}

export function planLines(p: Plan): string[] {
  const out: string[] = [];
  const time = p.workoutTime ? ` ${p.workoutTime}` : '';
  const extra = [p.cardioMin && `유산소 ${p.cardioMin}분`, p.walkMin && `걷기 ${p.walkMin}분`, p.mobilityMin && `모빌리티 ${p.mobilityMin}분`].filter(Boolean).join(' + ');
  out.push(`- ${SESSION_LABEL[p.type]}${time}${equipText(p)}${extra ? ` / ${extra}` : ''}${p.movedFrom ? ` / 옮겨온 세션: ${p.movedFrom}` : ''}`);
  for (const e of p.exercises) {
    const rir = e.rir[0] === e.rir[1] ? `${e.rir[0]}` : `${e.rir[0]}~${e.rir[1]}`;
    out.push(`  - ${e.name} ${e.sets}×${e.reps}${e.targetKg !== null ? ` ${e.targetKg}kg` : ' (무게 기록 없음)'} RIR ${rir}`);
  }
  const nu = p.nutrition;
  if (nu.mode === 'gathering') out.push(`- 영양: 모임일 (모임 전 단백질 ${nu.proteinG}g 이상)`);
  else if (nu.mode === 'event') out.push('- 영양: 결혼식 당일, 목표 숫자 없음');
  else {
    const macro = nu.mode === 'peakLoad' ? `탄 ${rng(nu.carbG)}g(로딩), 지 ${rng(nu.fatG)}g` : `탄·지는 칼로리 안에서 자유(지방 50g 이상${nu.mode === 'training' ? ', 운동 전후 탄수화물 60g 이상' : ''})`;
    out.push(`- 영양: ${rng(nu.kcal)}kcal(음식+술), 단백질 ${nu.proteinG}g, ${macro}${nu.sodiumMg ? `, 나트륨 권장 ${rng(nu.sodiumMg)}mg(안내만, 기록 안 함)` : ''}, 걸음 ${n(nu.stepsTarget)}`);
  }
  if (p.notes.length) out.push(`- 메모: ${p.notes.join(' / ')}`);
  const reasons = p.reasons.filter((r) => r.ruleId !== 'phase').map((r) => r.text);
  if (reasons.length) out.push(`- 근거: ${reasons.join('; ')}`);
  return out;
}

function recentDays(date: ISODate, input: PlanInput): string[] {
  const { cfg, records, foods } = input;
  const out: string[] = [];
  for (let i = 7; i >= 1; i--) {
    const d = addDays(date, -i);
    if (d < cfg.program.startDate) continue;
    const r = records[d];
    // 스냅샷이 없는 날(가져온 기록 등)은 그날 계획을 다시 계산
    const type = SESSION_LABEL[(r?.plan ?? buildPlan(d, input)).type];
    if (!r) {
      out.push(`- ${shortLabel(d)} ${type} · 기록 없음`);
      continue;
    }
    const v = r.review?.verdicts['운동'];
    const parts = [`${shortLabel(d)} ${type}`, `운동 ${v ?? (r.review ? '—' : '마감 안 함')}`];
    if (hasFoodLog(r.log)) {
      const t = mealTotals(r.log.meals, foods);
      parts.push(`${n(t.kcal)}kcal/단백질 ${n(t.protein)}g${t.unanalyzed.length ? ' (미분석 있음)' : ''}`);
    } else parts.push('식단 기록 없음');
    if (r.checkin?.sleepH != null) parts.push(`수면 ${r.checkin.sleepH}h`);
    const g = sojuGlasses(r.log.alcohol, cfg.settings);
    parts.push(g ? `음주 소주 ${g}잔 환산` : '음주 없음');
    const m = measureText(r);
    if (m) parts.push(m);
    out.push(`- ${parts.join(' · ')}`);
  }
  return out.length ? out : ['- (아직 기록 없음)'];
}

function targetsAndRules(date: ISODate, cfg: Config): string[] {
  const out: string[] = [];
  out.push(`- targets: ${TARGET_KEYS.map((k) => {
    const v = currentTarget(cfg.settings, k);
    return `${k} ${Array.isArray(v) ? `[${v[0]}, ${v[1]}]` : v}`;
  }).join(', ')}`);
  out.push(`- params: ${Object.entries(cfg.params).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const active = cfg.rules.filter((r) => isActive(r, date));
  const inactive = cfg.rules.filter((r) => !isActive(r, date));
  out.push('- 활성 규칙:');
  for (const r of active) {
    const extra = [r.group && `group ${r.group}`, r.perExercise && '종목별', r.until && `until ${r.until}`, r.source === 'judgment' && `판단 ${r.createdBy}`].filter(Boolean).join(', ');
    out.push(`  - ${r.id} [${r.stage}, p${r.priority}${extra ? `, ${extra}` : ''}] when ${JSON.stringify(r.when)} → then ${JSON.stringify(r.then)}`);
  }
  if (inactive.length) out.push(`- 꺼졌거나 만료된 규칙: ${inactive.map((r) => r.id).join(', ')}`);
  return out;
}

/** 규칙의 session 값이 실제로 어떤 종목인지 (lower·upper는 이름과 달리 둘 다 전신) */
export function sessionLines(cfg: Config): string[] {
  return (['lower', 'upper', 'full'] as const).map((k) => {
    const d = cfg.sessions[k];
    return `- ${k} = ${SESSION_LABEL[k]}: 헬스장 ${d.gym.map((e) => e.name).join(', ')} / 홈트 ${d.home.map((e) => e.name).join(', ')}`;
  });
}

function recentJudgments(date: ISODate, input: PlanInput): string[] {
  const js = (input.judgments ?? [])
    .filter((j) => !j.revertedAt && j.record.date <= date)
    .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
    .slice(0, 5);
  if (!js.length) return ['- (없음)'];
  return js.map((j) => {
    const ch = changeSummary(j);
    return `- ${shortLabel(j.record.date)}: ${j.record.summary}${ch.length ? ` / 바꾼 것: ${ch.join(', ')}` : ''}`;
  });
}

/** 하루 마감 상담 메시지 */
export function consultMessage(date: ISODate, input: PlanInput, note: string, refl?: Reflection | null): string {
  const { cfg, records, foods } = input;
  // 내일 초안은 이 날짜의 판단 기록을 빼고 앱 규칙만으로
  const base: PlanInput = { ...input, records: records[date] ? records : { ...records, [date]: emptyRecord(date) }, judgments: (input.judgments ?? []).filter((j) => j.record.date !== date) };
  const res = closeDay(date, base);
  const r = records[date];
  const todayPlan = r?.plan ?? buildPlan(date, base);
  const verdicts = Object.entries(res.evaluation.verdicts).map(([k, v]) => `${k} ${v}`).join(', ');

  const lines: string[] = [header('상담', date, cfg), '', '## 오늘 마감 결과'];
  lines.push(`- 유형: ${`${SESSION_LABEL[todayPlan.type]}${equipText(todayPlan)}`} / 체크인: ${checkinText(r)}`);
  if (r?.gathering) lines.push(`- 모임: ${r.gathering.time} ${r.gathering.note}`);
  lines.push(`- 운동: ${workoutLine(r)}`);
  lines.push(`- 식단: ${foodLine(r, foods, cfg)}`);
  lines.push(`- 생활: ${lifeLine(r, cfg)}`);
  const m = measureText(r);
  if (m) lines.push(`- 측정: ${m}`);
  lines.push(`- 앱 평가: ${verdicts || '없음'}`);
  if (res.evaluation.comments.length) lines.push(`- 앱 코멘트: ${res.evaluation.comments.join(' / ')}`);
  if (res.cumulative.length) lines.push(`- 누적 점검: ${res.cumulative.join(' / ')}`);
  if (res.weekly) {
    lines.push(`- 주간 점검: ${res.weekly.summary}`);
    for (const s of res.weekly.suggestions) lines.push(`  - 제안: ${s.note} (${s.key} ${JSON.stringify(s.from)} → ${JSON.stringify(s.to)})${s.error ? ` — 적용 불가: ${s.error}` : ''}`);
  }

  const reflection = refl ?? records[date]?.review?.reflection ?? null;
  if (reflection) {
    const rl: string[] = [];
    if (reflection.win.trim()) rl.push(`- 잘된 점: ${reflection.win.trim()}`);
    if (reflection.hard.trim()) rl.push(`- 어려웠던 점: ${reflection.hard.trim()}`);
    if (reflection.tomorrow.trim()) rl.push(`- 내일 일정·제약: ${reflection.tomorrow.trim()}`);
    const sc = [reflection.hunger != null && `허기 ${reflection.hunger}`, reflection.stress != null && `스트레스 ${reflection.stress}`, reflection.motivation != null && `운동 의욕 ${reflection.motivation}`].filter(Boolean);
    if (sc.length) rl.push(`- ${sc.join(', ')} (1~5)`);
    if (rl.length) lines.push('', '## 오늘 돌아보기', ...rl);
  }
  lines.push('', '## 내 상담 의견', note.trim() || '(없음)');
  lines.push('', `## 앱이 만든 내일 계획 초안 (${shortLabel(res.tomorrow.date)})`, ...planLines(res.tomorrow));
  lines.push('', '## 최근 7일 요약', ...recentDays(date, input));
  lines.push('', '## 현재 목표와 규칙', ...targetsAndRules(date, cfg));
  lines.push('', '## 세션 구성 (규칙 session 값 → 종목)', ...sessionLines(cfg));
  lines.push('', '## 최근 판단 기록 요약', ...recentJudgments(date, input));
  lines.push('', '---', `위 내용을 검토해 판단을 설명하고, 마지막에 Body recomposition 판단 기록(JSON 코드블록 하나, "date": "${date}")을 출력해 주세요.`);
  return lines.join('\n');
}

/** 마감과 별개의 자유 질문 메시지 */
export function questionMessage(date: ISODate, input: PlanInput, question: string, plan: Plan): string {
  const { cfg, records, foods } = input;
  const r = records[date];
  const lines: string[] = [header('질문', date, cfg), '', '## 질문', question.trim() || '(질문 없음)'];
  lines.push('', `## 오늘 계획 (${shortLabel(date)})`, ...planLines(plan));
  lines.push('', '## 오늘 기록 (지금까지)');
  lines.push(`- 체크인: ${checkinText(r)}`);
  lines.push(`- 운동: ${workoutLine(r)}`);
  lines.push(`- 식단: ${foodLine(r, foods, cfg)}`);
  lines.push(`- 생활: ${lifeLine(r, cfg)}`);
  const un = unanalyzedFoods(date, input);
  if (un.length) lines.push('', '## 미분석 음식 (최근 14일)', ...un.map((u) => `- ${u.name} (${u.dates.map((d) => d.slice(5)).join(', ')})`));
  lines.push('', '## 최근 7일 요약', ...recentDays(date, input));
  lines.push('', '## 현재 목표와 규칙', ...targetsAndRules(date, cfg));
  lines.push('', '## 최근 판단 기록 요약', ...recentJudgments(date, input));
  lines.push(
    '',
    '---',
    `질문에 먼저 답해 주세요. 내일 계획·규칙·목표를 바꾸거나 미분석 음식을 채울 게 있으면 마지막에 판단 기록(JSON 코드블록 하나, "date": "${date}")을 출력해 주세요. 바꿀 게 없으면 판단 기록은 생략해도 됩니다.`,
  );
  return lines.join('\n');
}

export function unanalyzedFoods(date: ISODate, input: PlanInput): { name: string; dates: ISODate[] }[] {
  const map = new Map<string, ISODate[]>();
  for (let i = 13; i >= 0; i--) {
    const d = addDays(date, -i);
    const r = input.records[d];
    if (!r) continue;
    for (const name of mealTotals(r.log.meals, input.foods).unanalyzed) {
      const list = map.get(name) ?? [];
      if (!list.includes(d)) list.push(d);
      map.set(name, list);
    }
  }
  return [...map].map(([name, dates]) => ({ name, dates }));
}
