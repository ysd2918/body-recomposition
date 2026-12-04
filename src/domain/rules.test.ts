import { describe, expect, it } from 'vitest';
import { checkTargetValue } from './bounds';
import { buildPlan, roundLoad } from './plan';
import { activeRules, evaluate, interpolate, matchCmp, resolveNum } from './rules';
import { cfg, checkin, doneEx, input, rec, recs } from './testutil';
import type { Rule } from './types';

const MON = '2026-11-30'; // 하체
const FRI_DONE = rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });

describe('규칙 해석', () => {
  const params = { sleepLowH: 6 };
  it('$param 참조', () => {
    expect(resolveNum('$sleepLowH', params)).toBe(6);
    expect(() => resolveNum('$nope', params)).toThrow();
    expect(matchCmp(5.5, { lt: '$sleepLowH' }, params)).toBe(true);
    expect(matchCmp(6, { lt: '$sleepLowH' }, params)).toBe(false);
  });
  it('값이 없으면 조건은 거짓', () => {
    expect(matchCmp(undefined, { lt: 6 }, params)).toBe(false);
    expect(matchCmp(null, { eq: false }, params)).toBe(false);
  });
  it('note 안의 $name 치환', () => {
    expect(interpolate('첫 끼 +$proteinBoostG g', { proteinBoostG: 15 })).toBe('첫 끼 +15 g');
  });
  it('until 지난 규칙과 꺼진 규칙은 빠진다', () => {
    const rules: Rule[] = [
      { id: 'a', source: 'judgment', stage: 'today', priority: 1, when: {}, then: { note: 'a' }, until: '2026-12-01', enabled: true, reason: '' },
      { id: 'b', source: 'judgment', stage: 'today', priority: 2, when: {}, then: { note: 'b' }, enabled: false, reason: '' },
    ];
    expect(activeRules(rules, 'today', '2026-12-01').map((r) => r.id)).toEqual(['a']);
    expect(activeRules(rules, 'today', '2026-12-02')).toEqual([]);
  });
  it('같은 group은 하루 한 번만 (먼저 걸린 것)', () => {
    const c = cfg();
    const { matched } = evaluate(activeRules(c.rules, 'today', MON), { sleepH: 5, fatigue: 5 }, c.params);
    expect(matched.map((m) => m.rule.id)).toEqual(['recovery-sleep']);
  });
});

describe('오늘 제안 (체크인)', () => {
  it('수면 부족 + 피로 높음이어도 세트는 1개만 줄인다', () => {
    const r = recs(FRI_DONE, rec(MON, { checkin: checkin({ sleepH: 5, fatigue: 5 }) }));
    const p = buildPlan(MON, input(r, MON));
    expect(p.type).toBe('lower');
    expect(p.exercises[0].sets).toBe(2); // 복귀 기본 3 − 1
    expect(p.exercises[0].rir).toEqual([4, 5]);
    expect(p.reasons.filter((x) => x.ruleId.startsWith('recovery'))).toHaveLength(1);
  });
  it('수면 부족 + 전날 과음은 따로 적용돼 −2 (안전 범위 안)', () => {
    const sun = rec('2026-11-29', { log: { ...rec('x').log, alcohol: [{ kind: '소주', count: 5 }] } });
    const r = recs(FRI_DONE, sun, rec(MON, { checkin: checkin({ sleepH: 5 }) }));
    const p = buildPlan(MON, input(r, MON));
    expect(p.exercises[0].sets).toBe(1);
    expect(p.reasons.map((x) => x.ruleId)).toContain('alcohol-next-day');
  });
  it('맥주 2잔(소주 5.4잔 환산)도 과음으로 본다', () => {
    const sun = rec('2026-11-29', { log: { ...rec('x').log, alcohol: [{ kind: '맥주(500cc)', count: 2 }] } });
    const p = buildPlan(MON, input(recs(FRI_DONE, sun), MON));
    expect(p.reasons.map((x) => x.ruleId)).toContain('alcohol-next-day');
  });
  it('근육통 ≥ 4면 근력을 미루고 유산소·모빌리티', () => {
    const r = recs(FRI_DONE, rec(MON, { checkin: checkin({ soreness: 4, sleepH: 5 }) }));
    const p = buildPlan(MON, input(r, MON));
    expect(p.type).toBe('cardio');
    expect(p.deferred).toBe(true);
    expect(p.exercises).toHaveLength(0);
    expect(p.mobilityMin).toBeGreaterThan(0);
    // 세트 감소 규칙은 근거에서 빠진다
    expect(p.reasons.map((x) => x.ruleId)).not.toContain('recovery-sleep');
  });
  it('미룬 근력은 같은 주 남은 날로 옮겨진다 (테니스 전날 하체 금지 → 화요일)', () => {
    const r = recs(FRI_DONE, rec(MON, { checkin: checkin({ soreness: 5 }) }));
    const p = buildPlan(MON, input(r, MON));
    r[MON].plan = p; // 앱은 오늘 계획을 스냅샷으로 저장한다
    const tue = buildPlan('2026-12-01', input(r, MON));
    expect(tue.type).toBe('lower');
    expect(tue.movedFrom).toContain('월요일 근력 A');
    expect(tue.cardioMin).toBe(15);
  });
  it('휴식·걷기 날에는 세트 감소 규칙이 걸리지 않는다', () => {
    const r = recs(FRI_DONE, rec('2026-11-29', { checkin: checkin({ sleepH: 4 }) }));
    const p = buildPlan('2026-11-29', input(r, '2026-11-29'));
    expect(p.reasons.map((x) => x.ruleId)).not.toContain('recovery-sleep');
  });
  it('플랜 B(홈트) 종목', () => {
    const r = recs(FRI_DONE, rec(MON, { checkin: checkin({ gym: false }) }));
    const p = buildPlan(MON, input(r, MON));
    expect(p.equipment).toBe('home');
    expect(p.exercises[0].name).toBe('바벨 백스쿼트');
  });
});

describe('내일 계획 (전날 결과)', () => {
  it('과식 다음 날: −200kcal, 걸음 +3000 (큰 식사의 단백질이 모자라 단백질은 +15)', () => {
    const sun = rec('2026-11-29', { log: { ...rec('x').log, meals: [{ slot: '저녁', time: '19:00', items: [{ foodId: 'big', name: '큰 식사', qty: 3 }] }] } });
    const p = buildPlan(MON, input(recs(FRI_DONE, sun), MON));
    expect(p.reasons.map((x) => x.ruleId)).toContain('overeat-next-day');
    expect(p.nutrition.kcal).toEqual([2000, 2100]);
    expect(p.nutrition.stepsTarget).toBe(11000);
    expect(p.nutrition.proteinG).toBe(145);
  });
  it('모임일 과식은 과식 규칙에 걸리지 않고 모임 다음 날 규칙만', () => {
    const sat = rec('2026-11-28', { log: { ...rec('x').log, meals: [{ slot: '모임', time: '17:00', items: [{ foodId: 'big', name: '큰 식사', qty: 4 }] }] } });
    const p = buildPlan('2026-11-29', input(recs(FRI_DONE, sat), '2026-11-29'));
    const ids = p.reasons.map((x) => x.ruleId);
    expect(ids).not.toContain('overeat-next-day');
    expect(ids).toContain('after-gathering');
    expect(p.nutrition.stepsTarget).toBe(10000);
  });
  it('단백질 부족 다음 날: 오늘 단백질 목표 +15g', () => {
    const sun = rec('2026-11-29', { log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }] }] } });
    const p = buildPlan(MON, input(recs(FRI_DONE, sun), MON));
    const r = p.reasons.find((x) => x.ruleId === 'protein-low');
    expect(r?.text).toContain('+15 g');
    expect(p.nutrition.proteinG).toBe(145);
  });
  it('식단 기록이 없는 날은 영양 규칙을 건너뛴다', () => {
    const p = buildPlan(MON, input(recs(FRI_DONE, rec('2026-11-29')), MON));
    expect(p.reasons.map((x) => x.ruleId)).not.toContain('protein-low');
  });
});

describe('점진적 과부하', () => {
  it('무게 반올림: 늘릴 때 최소 한 단위, 줄일 때 내림', () => {
    expect(roundLoad(40, 2.5, 2.5)).toBe(42.5);
    expect(roundLoad(100, 2.5, 2.5)).toBe(102.5);
    expect(roundLoad(40, -5, 2.5)).toBe(37.5);
    expect(roundLoad(20, 2.5, 2)).toBe(22);
  });
  it('모든 세트 상한 + 여력 2 이상이면 다음 같은 종목 무게 증가, 세트 수는 내가 한 대로', () => {
    const prev = rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [10, 10, 10, 10], 3)] } });
    const p = buildPlan('2026-12-07', input(recs(prev), '2026-12-07'));
    const sq = p.exercises.find((e) => e.name === '백스쿼트')!;
    expect(sq.targetKg).toBe(42.5);
    expect(sq.sets).toBe(4);
    expect(sq.reasons?.[0].ruleId).toBe('progression');
  });
  it('범위 하한(8)만 채우면 무게 유지', () => {
    const prev = rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [9, 8, 8], 3)] } });
    const p = buildPlan('2026-12-07', input(recs(prev), '2026-12-07'));
    expect(p.exercises[0].targetKg).toBe(40);
  });
  it('목표 횟수 미달 2회 연속이면 −5%, 기록한 여력으로 계산한 무게가 더 낮으면 그쪽', () => {
    const a = rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 50, [7, 6, 6], 0)] } });
    const b = rec('2026-12-07', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 50, [7, 7, 6], 0)] } });
    const p = buildPlan('2026-12-14', input(recs(a, b), '2026-12-14'));
    // 여력 0으로 7회 → 추정 1RM 61.7kg → 진행 단계 10회·여력 1이면 45kg (−5% 47.5보다 낮음)
    expect(p.exercises[0].targetKg).toBe(45);
    expect(p.exercises[0].reasons?.[0].ruleId).toBe('missed-reps');
  });
  it('첫 세션은 목표 무게 비우고 60% 안내', () => {
    const p = buildPlan('2026-11-27', input({}, '2026-11-27'));
    expect(p.exercises.every((e) => e.targetKg === null)).toBe(true);
    expect(p.notes.join(' ')).toContain('60%');
  });
});

describe('안전 범위', () => {
  it('kcal 하한 1,700으로 자른다', () => {
    const c = cfg((c) => {
      c.settings.targets.kcalRest = [1600, 1800];
    });
    const p = buildPlan('2026-11-29', input(recs(FRI_DONE), '2026-11-29', c));
    expect(p.nutrition.kcal).toEqual([1700, 1800]);
    expect(p.reasons.some((r) => r.ruleId === 'safety')).toBe(true);
  });
  it('단백질 100g 미만은 100g', () => {
    const c = cfg((c) => {
      c.settings.targets.proteinG = 90;
    });
    expect(buildPlan('2026-12-01', input({}, '2026-12-01', c)).nutrition.proteinG).toBe(100);
  });
  it('setsDelta 합계는 −2~+1', () => {
    const c = cfg((c) => {
      c.rules.push({ id: 'x', source: 'judgment', stage: 'today', priority: 99, when: {}, then: { setsDelta: -3 }, enabled: true, reason: 't' });
    });
    const p = buildPlan(MON, input(recs(FRI_DONE), MON, c));
    expect(p.exercises[0].sets).toBe(1); // 3 − 2
  });
  it('규칙이 근력을 3일 연속으로 만들면 유산소로 바꾼다', () => {
    const c = cfg((c) => {
      c.rules.push({ id: 'tue-upper', source: 'judgment', stage: 'today', priority: 50, when: { dayOfWeek: { eq: 'tue' } }, then: { session: 'upper' }, enabled: true, reason: 't' });
    });
    const monDone = rec(MON, { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [10, 10, 10])] } });
    const p = buildPlan('2026-12-01', input(recs(FRI_DONE, monDone), '2026-12-01', c));
    expect(p.type).toBe('cardio');
  });
  it('1/7~1/9는 근력 금지', () => {
    const c = cfg((c) => {
      c.rules.push({ id: 'force', source: 'judgment', stage: 'today', priority: 50, when: {}, then: { session: 'full' }, enabled: true, reason: 't' });
    });
    for (const d of ['2027-01-07', '2027-01-08', '2027-01-09']) expect(buildPlan(d, input({}, d, c)).type).toBe('walk');
  });
  it('목표값 검사', () => {
    const b = cfg().bounds;
    expect(checkTargetValue('kcalRest', [1600, 1800], b)).toMatch(/안전 범위/);
    expect(checkTargetValue('kcalRest', [1800, 1900], b)).toBeNull();
    expect(checkTargetValue('proteinG', 95, b)).toMatch(/최소/);
    expect(checkTargetValue('weeklyLossKg', 0.8, b)).toMatch(/0.7/);
    expect(checkTargetValue('fatG', 70, b)).toMatch(/두 개/);
    expect(checkTargetValue('goalWaistCm', [84, 85], b)).toBeNull();
  });
});

describe('피크위크', () => {
  it('1/4 마지막 하체는 세트 −1, RIR 3', () => {
    const prev = rec('2026-12-28', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 60, [8, 8, 8, 8], 2)] } });
    const p = buildPlan('2027-01-04', input(recs(prev), '2027-01-04'));
    expect(p.type).toBe('lower');
    expect(p.exercises[0].sets).toBe(3);
    expect(p.exercises[0].rir).toEqual([3, 3]);
  });
  it('1/7 탄수화물 늘리기, 나트륨 목표, 테니스 없음', () => {
    const p = buildPlan('2027-01-07', input({}, '2027-01-07'));
    expect(p.type).toBe('walk');
    expect(p.nutrition.mode).toBe('peakLoad');
    expect(p.nutrition.kcal).toEqual([2400, 2500]);
    expect(p.nutrition.carbG).toEqual([320, 350]);
    expect(p.nutrition.sodiumMg).toEqual([2500, 3500]);
  });
  it('1/1은 11:00 운동 끼니, 금주', () => {
    const p = buildPlan('2027-01-01', input({}, '2027-01-01'));
    expect(p.workoutTime).toBe('11:00');
    expect(p.meals[0].time).toBe('08:30');
    expect(p.notes).toContain('금주 기간');
  });
  it('1/9 결혼식', () => {
    const p = buildPlan('2027-01-09', input({}, '2027-01-09'));
    expect(p.nutrition.kcal).toBeNull();
    expect(p.meals[0].slot).toBe('아침');
  });
});

describe('운동 시각별 끼니', () => {
  it('테니스(목 18:00)는 15:30 운동 전, 20:00 운동 후', () => {
    const p = buildPlan('2026-12-03', input({}, '2026-12-03'));
    expect(p.workoutTime).toBe('18:00');
    expect(p.meals.map((m) => m.time)).toEqual(['12:00', '15:30', '20:00']);
  });
  it('주말로 옮겨진 근력은 11:00', () => {
    const p = buildPlan('2026-12-05', input(recs(rec('2026-12-04')), '2026-12-05'));
    expect(p.type).toBe('full');
    expect(p.workoutTime).toBe('11:00');
    expect(p.meals[0].slot).toBe('운동 전');
  });
});

describe('전날 섭취·음주에 따라 바뀌는 영양 제안', () => {
  it('어제 많이 적게 먹으면(음식+술, 상한보다 500 이상 적음) 오늘 +100kcal', () => {
    const sun = rec('2026-11-29', { log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ name: '식사', qty: 1, macros: { kcal: 1400, protein: 120, carb: 150, fat: 40 } }] }] } });
    const p = buildPlan(MON, input(recs(FRI_DONE, sun), MON));
    expect(p.reasons.map((x) => x.ruleId)).toContain('undereat-next-day');
    expect(p.nutrition.kcal).toEqual([2300, 2400]);
  });
  it('술 kcal까지 더하면 적게 먹은 날이 아니다', () => {
    const sun = rec('2026-11-29', {
      log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ name: '식사', qty: 1, macros: { kcal: 1400, protein: 120, carb: 150, fat: 40 } }] }], alcohol: [{ kind: '소주', count: 1, ml: 360, abv: 16.5 }] },
    });
    const p = buildPlan(MON, input(recs(FRI_DONE, sun), MON));
    expect(p.reasons.map((x) => x.ruleId)).not.toContain('undereat-next-day');
    expect(p.reasons.map((x) => x.ruleId)).toContain('alcohol-recovery');
  });
});
