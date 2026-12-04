import { describe, expect, it } from 'vitest';
import { alcoholKcal, indexFoods, mealTotals, proteinBefore, remainingHint, sojuGlasses, totalAlcoholGrams } from './nutrition';
import { buildPlan } from './plan';
import { closeDay, evaluateDay, waterWeightNote, weeklyCheck } from './review';
import { cfg, checkin, doneEx, input, rec, recs, testFoods } from './testutil';

const foods = indexFoods(testFoods);

describe('영양 합계', () => {
  it('양 배수와 미분석 항목', () => {
    const t = mealTotals([{ slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 1.5 }, { name: '돼지국밥', qty: 1, unanalyzed: true }] }], foods);
    expect(t.protein).toBe(38);
    expect(t.kcal).toBe(180);
    expect(t.unanalyzed).toEqual(['돼지국밥']);
  });
  it('모임 전 단백질은 모임 시각 이전 끼니만', () => {
    const meals = [
      { slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }] },
      { slot: '모임', time: '17:30', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }] },
    ];
    expect(proteinBefore(meals, foods, '17:00')).toBe(50);
  });
  it('소주잔 환산', () => {
    expect(sojuGlasses([{ kind: '소주', count: 2 }, { kind: '하이볼', count: 2 }], cfg().settings)).toBe(5);
  });
  it('남은 단백질 안내에 다음 끼니 시각', () => {
    const r = recs(rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }));
    const p = buildPlan('2026-11-30', input(r, '2026-11-30'));
    const t = mealTotals([{ slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }] }], foods);
    const hint = remainingHint(t, p, '18:00');
    expect(hint[0]).toBe('단백질 80g 남음 (한 번에 30~40g씩 나눠서)');
  });
});

describe('하루 마감 평가', () => {
  it('모임일은 식단 초과를 실패로 보지 않고 모임 규칙만 본다', () => {
    const r = rec('2026-11-28', {
      checkin: checkin({}),
      log: {
        ...rec('x').log,
        meals: [
          { slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }] },
          { slot: '모임 전', time: '15:30', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 1 }] },
          { slot: '모임', time: '17:00', items: [{ foodId: 'big', name: '큰 식사', qty: 3 }] },
        ],
        alcohol: [{ kind: '소주', count: 4 }],
        skippedSecondRound: true,
      },
    });
    const plan = buildPlan('2026-11-28', input(recs(r), '2026-11-28'));
    const e = evaluateDay(r, plan, cfg(), foods);
    expect(e.verdicts['칼로리']).toBeUndefined();
    expect(e.verdicts['모임 전 단백질']).toBe('달성');
    expect(e.verdicts['술 한도']).toBe('달성');
    expect(e.verdicts['2차 넘김']).toBe('달성');
  });
  it('근력 일부만 하면 부분', () => {
    const r = rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [10, 10, 10])] } });
    const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });
    const all = recs(fri, r);
    const plan = buildPlan('2026-11-30', input(all, '2026-11-30'));
    expect(evaluateDay(r, plan, cfg(), foods).verdicts['운동']).toBe('부분');
  });
  it('금주 기간 음주는 미달', () => {
    const r = rec('2027-01-02', { log: { ...rec('x').log, alcohol: [{ kind: '맥주(500cc)', count: 1 }] } });
    const plan = buildPlan('2027-01-02', input(recs(r), '2027-01-02'));
    expect(evaluateDay(r, plan, cfg(), foods).verdicts['음주']).toBe('미달');
  });
  it('근력을 건너뛰고 마감하면 내일 계획에 옮겨진다', () => {
    const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });
    const mon = rec('2026-11-30', { checkin: checkin({}) });
    const res = closeDay('2026-11-30', input(recs(fri, mon), '2026-11-30'));
    expect(res.missedStrength).toBe(true);
    expect(res.tomorrow.type).toBe('lower');
    expect(res.notice).toBeNull();
    expect(res.evaluation.comments.join(' ')).toContain('12/1 (화)');
  });
  it('일요일 마감은 측정 예고', () => {
    const res = closeDay('2026-11-29', input(recs(rec('2026-11-29')), '2026-11-29'));
    expect(res.notice).toContain('줄자');
  });
});

describe('수분 체중', () => {
  it('음주 다음 측정에서 +0.5kg 이상이면 표시', () => {
    const r = recs(
      rec('2026-11-30', { checkin: checkin({ weightKg: 69.6 }) }),
      rec('2026-12-03', { log: { ...rec('x').log, alcohol: [{ kind: '소주', count: 6 }] } }),
      rec('2026-12-04', { checkin: checkin({ weightKg: 70.3 }) }),
    );
    expect(waterWeightNote('2026-12-04', r, cfg(), foods)).toContain('수분');
  });
  it('음주·짠 음식 없으면 표시 안 함', () => {
    const r = recs(rec('2026-11-30', { checkin: checkin({ weightKg: 69.6 }) }), rec('2026-12-04', { checkin: checkin({ weightKg: 70.3 }) }));
    expect(waterWeightNote('2026-12-04', r, cfg(), foods)).toBeNull();
  });
});

describe('주간 점검 (목요일)', () => {
  it('첫 주는 기준 주라 판단 보류', () => {
    const r = recs(rec('2026-11-27', { checkin: checkin({ weightKg: 69.85 }) }), rec('2026-11-30', { checkin: checkin({ weightKg: 69.8, waistCm: 88 }) }));
    const w = weeklyCheck('2026-12-03', r, cfg());
    expect(w.suggestions).toHaveLength(0);
    expect(w.summary).toContain('첫 주는 기준');
  });
  it('정체면 쉬는 날 −150kcal 제안 (측정 2번 이상)', () => {
    const r = recs(
      rec('2026-11-30', { checkin: checkin({ weightKg: 69.8, waistCm: 88 }) }),
      rec('2026-12-04', { checkin: checkin({ weightKg: 69.8 }) }),
      rec('2026-12-07', { checkin: checkin({ weightKg: 69.8, waistCm: 88 }) }),
    );
    const w = weeklyCheck('2026-12-10', r, cfg());
    expect(w.suggestions).toHaveLength(1);
    expect(w.suggestions[0]).toMatchObject({ key: 'kcalRest', to: [1850, 1950], error: null });
  });
  it('이번 주 측정이 1번뿐이면 판단 보류', () => {
    const r = recs(rec('2026-11-30', { checkin: checkin({ weightKg: 69.8 }) }), rec('2026-12-07', { checkin: checkin({ weightKg: 70.2, waistCm: 89 }) }));
    const w = weeklyCheck('2026-12-10', r, cfg());
    expect(w.suggestions).toHaveLength(0);
    expect(w.summary).toContain('1번뿐');
  });
  it('과음 2일 안의 측정은 평균에서 뺀다', () => {
    const r = recs(
      rec('2026-11-30', { checkin: checkin({ weightKg: 69.8 }) }),
      rec('2026-12-04', { checkin: checkin({ weightKg: 69.6 }) }),
      rec('2026-12-05', { log: { ...rec('x').log, alcohol: [{ kind: '소주', count: 1, ml: 720, abv: 16.5 }] } }),
      rec('2026-12-07', { checkin: checkin({ weightKg: 70.6 }) }),
      rec('2026-12-08', { checkin: checkin({ weightKg: 69.5 }) }),
    );
    const w = weeklyCheck('2026-12-10', r, cfg());
    expect(w.stats.excluded).toEqual(['2026-12-07']);
    expect(w.stats.weightAvg).toBe(69.55);
    expect(w.summary).toContain('음주 직후 측정 12-07은 뺌');
  });
  it('주간 감소 0.3kg + 둘레 감소면 유지', () => {
    const r = recs(
      rec('2026-11-30', { checkin: checkin({ weightKg: 69.6, waistCm: 87.5 }) }),
      rec('2026-12-04', { checkin: checkin({ weightKg: 69.4 }) }),
      rec('2026-12-07', { checkin: checkin({ weightKg: 69.2, waistCm: 87 }) }),
    );
    const w = weeklyCheck('2026-12-10', r, cfg());
    expect(w.stats.weightChangeKg).toBe(-0.3);
    expect(w.suggestions).toHaveLength(0);
    expect(w.summary).toContain('목표 유지');
  });
  it('목요일이 아니면 마감에 주간 점검이 없다', () => {
    expect(closeDay('2026-12-02', input(recs(rec('2026-12-02')), '2026-12-02')).weekly).toBeNull();
    expect(closeDay('2026-12-03', input(recs(rec('2026-12-03')), '2026-12-03')).weekly).not.toBeNull();
  });
});

describe('술 kcal·직접 입력 영양', () => {
  it('ml·도수로 순수 알코올, 소주잔 환산, kcal(×7)', () => {
    const s = cfg().settings;
    const lemon = [{ kind: '레몬진', count: 1, ml: 500, abv: 9 }];
    expect(totalAlcoholGrams(lemon, s)).toBe(35.5);
    expect(alcoholKcal(lemon, s)).toBe(249);
    expect(sojuGlasses(lemon, s)).toBe(5.5);
  });
  it('직접 입력한 영양값은 음식 목록 없이 합계에 들어간다', () => {
    const t = mealTotals([{ slot: '점심', time: '12:00', items: [{ name: '국밥 한 그릇', qty: 1, macros: { kcal: 600, protein: 40, carb: 60, fat: 20 } }] }], foods);
    expect(t).toMatchObject({ kcal: 600, protein: 40, unanalyzed: [] });
  });
  it('칼로리 평가는 음식 + 술', () => {
    const r = rec('2026-12-01', {
      log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ name: '식사', qty: 1, macros: { kcal: 1800, protein: 130, carb: 200, fat: 60 } }] }], alcohol: [{ kind: '레몬진', count: 1, ml: 500, abv: 9 }] },
    });
    const plan = buildPlan('2026-12-01', input(recs(r), '2026-12-01'));
    const e = evaluateDay(r, plan, cfg(), foods);
    expect(e.comments.join(' ')).toContain('2,049kcal (음식 1,800 + 술 249)');
  });
  it('식단 기록이 없으면 영양 판정을 하지 않는다', () => {
    const r = rec('2026-12-01');
    const plan = buildPlan('2026-12-01', input(recs(r), '2026-12-01'));
    const e = evaluateDay(r, plan, cfg(), foods);
    expect(e.verdicts['영양']).toBeUndefined();
    expect(e.verdicts['칼로리']).toBeUndefined();
  });
});

describe('계획에 없던 운동', () => {
  it('모임일 오전 HIIT도 코멘트에 남는다', () => {
    const r = rec('2026-11-28', { log: { ...rec('x').log, cardio: [{ kind: 'HIIT', min: 25 }] } });
    const plan = buildPlan('2026-11-28', input(recs(r), '2026-11-28'));
    expect(evaluateDay(r, plan, cfg(), foods).comments).toContain('운동: HIIT 25분');
  });
});
