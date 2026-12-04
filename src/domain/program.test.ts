import { describe, expect, it } from 'vitest';
import { allSetsHitWithRir2, workingSets } from './history';
import { consultMessage } from './consult';
import { buildPlan } from './plan';
import { baseDay, weekSchedule } from './schedule';
import { input, rec, recs, seedCfg } from './testutil';
import type { ExerciseLog } from './types';

const c = seedCfg();
const ex = (sets: [number, number][], rir: number | null = null, reps = '8-10'): ExerciseLog => ({ name: '벤치프레스', reps, status: 'done', sets: sets.map(([kg, r]) => ({ kg, reps: r, rir })) });
const doneA = (date: string) => rec(date, { log: { ...rec('x').log, exercises: [{ name: '바벨 백스쿼트', status: 'done', sets: [{ kg: 40, reps: 10, rir: null }] }] } });

describe('주간 틀 (근력 주 2회)', () => {
  it('금 근력 A · 토 걷기 · 일 HIIT · 월 걷기 · 화 근력 B · 수 러닝 · 목 테니스', () => {
    const types = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].map((d) => baseDay(d, c).type);
    expect(types).toEqual(['lower', 'walk', 'hiit', 'walk', 'upper', 'run', 'tennis']);
  });
  it('HIIT 날: 25분, 주말 11:00, 운동일 영양', () => {
    const p = buildPlan('2026-12-06', input(recs(doneA('2026-12-04')), '2026-12-06', c));
    expect(p.type).toBe('hiit');
    expect(p.cardioMin).toBe(25);
    expect(p.workoutTime).toBe('11:00');
    expect(p.nutrition.mode).toBe('training');
  });
  it('러닝 날: 30분 이지, 평일 20:00', () => {
    const p = buildPlan('2026-12-09', input(recs(doneA('2026-12-04')), '2026-12-09', c));
    expect(p.type).toBe('run');
    expect(p.cardioMin).toBe(30);
    expect(p.workoutTime).toBe('20:00');
  });
  it('피크위크: 근력은 1/1·1/5 두 번, 1/5가 마지막(세트 −1)', () => {
    const strength = c.program.peakWeek.filter((d) => ['lower', 'upper', 'full'].includes(d.type));
    expect(strength.map((d) => d.date)).toEqual(['2027-01-01', '2027-01-05']);
    expect(strength[1].setsDelta).toBe(-1);
  });
});

describe('날 바꾸기 (override)', () => {
  it('테니스를 월요일로: 그날 계획이 테니스, 근거에 표시', () => {
    const r = recs(doneA('2026-11-27'), rec('2026-11-30', { override: { type: 'tennis' } }));
    const p = buildPlan('2026-11-30', input(r, '2026-11-30', c));
    expect(p.type).toBe('tennis');
    expect(p.workoutTime).toBe('18:00');
    expect(p.reasons[0].text).toContain('직접 바꾼 날');
  });
  it('근력 날을 다른 운동으로 바꾸면 그 근력은 같은 주 빈 날로 옮긴다', () => {
    // 12/8(화) 근력 B → 테니스로 바꿈. 받을 수 있는 날: 12/5(토) 걷기, 12/7(월) 걷기
    const r = recs(doneA('2026-12-04'), rec('2026-12-08', { override: { type: 'tennis' } }));
    const ws = weekSchedule('2026-12-08', c, r, '2026-12-05');
    expect(ws.days['2026-12-08'].type).toBe('tennis');
    expect(ws.days['2026-12-05'].type).toBe('upper');
    expect(ws.days['2026-12-05'].movedFrom).toContain('화요일');
  });
  it('근력을 다른 날로 직접 옮기면(화→월) 따로 재배치하지 않는다', () => {
    const r = recs(doneA('2026-12-04'), rec('2026-12-07', { override: { type: 'upper' } }), rec('2026-12-08', { override: { type: 'walk' } }));
    const ws = weekSchedule('2026-12-07', c, r, '2026-12-05');
    expect(ws.days['2026-12-07'].type).toBe('upper');
    expect(ws.days['2026-12-08'].type).toBe('walk');
    expect(Object.values(ws.days).filter((d) => d.movedFrom)).toHaveLength(0);
    expect(ws.strengthPlanned).toBe(2);
  });
  it('바꾼 날은 다른 세션을 받지 않는다', () => {
    const r = recs(rec('2026-12-05', { override: { type: 'rest' } }), rec('2026-12-07', { override: { type: 'rest' } }), rec('2026-12-08', { override: { type: 'tennis' } }));
    const ws = weekSchedule('2026-12-08', c, r, '2026-12-05');
    expect(ws.days['2026-12-05'].type).toBe('rest');
    expect(ws.days['2026-12-07'].type).toBe('rest');
  });
});

describe('작업 세트·증량 판단 (RIR 없이)', () => {
  it('최고 무게 80% 미만(워밍업)은 작업 세트에서 뺀다', () => {
    expect(workingSets(ex([[15, 20], [55, 8], [60, 6], [60, 6]])).map((s) => s.kg)).toEqual([55, 60, 60]);
    expect(workingSets(ex([[0, 12], [0, 10]]))).toHaveLength(2);
  });
  it('RIR을 안 적었으면 모든 작업 세트가 상한에 닿을 때 증량', () => {
    expect(allSetsHitWithRir2(ex([[15, 20], [60, 10], [60, 10]]), '8-10')).toBe(true);
    expect(allSetsHitWithRir2(ex([[60, 10], [60, 9]]), '8-10')).toBe(false);
  });
  it('RIR을 적었으면 여력 2 이상도 필요', () => {
    expect(allSetsHitWithRir2(ex([[60, 10], [60, 10]], 1), '8-10')).toBe(false);
    expect(allSetsHitWithRir2(ex([[60, 10], [60, 10]], 2), '8-10')).toBe(true);
  });
  it('중간에 멈춘 세션(작업 세트 1개)이 다음 세트 수 기준이 되지 않는다', () => {
    const p = buildPlan('2026-12-04', input(recs(doneA('2026-11-27')), '2026-12-04', c));
    expect(p.exercises.find((e) => e.name === '바벨 백스쿼트')?.sets).toBe(2);
  });
});

describe('종목 교체 규칙은 그 종목이 있는 날에만', () => {
  const withSwap = seedCfg((x) => {
    x.rules = [...x.rules, { id: 'no-deadlift', source: 'judgment', stage: 'today', priority: 50, when: {}, then: { swap: { '트랩바 데드리프트': '레그프레스' }, note: '데드리프트 대신 레그프레스' }, enabled: true, reason: '햄스트링' }];
  });
  const r = recs(doneA('2026-12-04'));
  it('근력 B(데드리프트 있음): 바뀌고 근거에 나온다', () => {
    const p = buildPlan('2026-12-08', input(r, '2026-12-08', withSwap));
    expect(p.exercises.map((e) => e.name)).toContain('레그프레스');
    expect(p.reasons.some((x) => x.ruleId === 'no-deadlift')).toBe(true);
  });
  it('근력 A(데드리프트 없음)·러닝 날: 근거에 나오지 않는다', () => {
    const a = buildPlan('2026-12-11', input(r, '2026-12-11', withSwap));
    expect(a.type).toBe('lower');
    expect(a.reasons.some((x) => x.ruleId === 'no-deadlift')).toBe(false);
    const run = buildPlan('2026-12-09', input(r, '2026-12-09', withSwap));
    expect(run.reasons.some((x) => x.ruleId === 'no-deadlift')).toBe(false);
  });
  it('상담 메시지에 세션 구성', () => {
    expect(consultMessage('2026-12-08', input(r, '2026-12-08', withSwap), '')).toContain('- upper = 근력 B: 헬스장 트랩바 데드리프트');
  });
});

describe('직접 바꾼 날이 가장 우선', () => {
  const thuRule = seedCfg((x) => {
    x.rules = [...x.rules, { id: 'thu-to-a', source: 'judgment', stage: 'today', priority: 1, when: { dayOfWeek: { eq: 'thu' } }, then: { session: 'lower', note: '목요일은 근력 A' }, enabled: true, reason: 'r', createdBy: '2026-12-01' }];
  });
  it('세션을 바꾸는 규칙보다 사용자가 바꾼 휴식이 우선', () => {
    const r = recs(doneA('2026-11-27'), rec('2026-12-03', { override: { type: 'rest' } }));
    const p = buildPlan('2026-12-03', input(r, '2026-12-03', thuRule));
    expect(p.type).toBe('rest');
    expect(p.reasons.some((x) => x.text.includes('thu-to-a') && x.text.includes('적용하지 않음'))).toBe(true);
  });
  it('바꾸지 않은 날에는 규칙이 그대로 적용', () => {
    const p = buildPlan('2026-12-03', input(recs(doneA('2026-11-27')), '2026-12-03', thuRule));
    expect(p.type).toBe('lower');
  });
});

describe('여력이 늘면 무게도 낮춘다', () => {
  it('수면 부족(여력 +1)이면 지난 무게에서 2.5% 내림', () => {
    const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [{ name: '벤치프레스', status: 'done', sets: [{ kg: 60, reps: 6, rir: null }, { kg: 60, reps: 6, rir: null }] }] } });
    const base = buildPlan('2026-12-04', input(recs(fri), '2026-12-04', c));
    const tired = buildPlan('2026-12-04', input(recs(fri, rec('2026-12-04', { checkin: { sleepH: 5, soreness: 2, fatigue: 2, gym: true } })), '2026-12-04', c));
    const b = (p: typeof base) => p.exercises.find((e) => e.name === '벤치프레스')!;
    expect(b(base).targetKg).toBe(60);
    expect(b(tired).targetKg).toBe(57.5);
    expect(b(tired).reasons?.some((r) => r.ruleId === 'rir-load')).toBe(true);
  });
});

describe('기록한 여력(RIR)으로 무게 계산', () => {
  it('벤치 60kg×6 여력 1 → 추정 1RM 74kg → 오늘 8회·여력 3 남기는 무게 55kg', () => {
    const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [{ name: '벤치프레스', status: 'done', sets: [{ kg: 15, reps: 20, rir: 5 }, { kg: 60, reps: 6, rir: 1 }, { kg: 60, reps: 6, rir: 1 }] }] } });
    const p = buildPlan('2026-12-04', input(recs(fri), '2026-12-04', c));
    const b = p.exercises.find((e) => e.name === '벤치프레스')!;
    expect(b.targetKg).toBe(55);
    expect(b.reasons?.find((r) => r.ruleId === 'rir-1rm')?.text).toContain('추정 1RM 74kg');
  });
  it('여력을 넉넉히 남겼으면 무게가 오른다 (지난 무게 +10%까지)', () => {
    const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [{ name: '벤치프레스', status: 'done', sets: [{ kg: 50, reps: 8, rir: 5 }] }] } });
    const p = buildPlan('2026-12-04', input(recs(fri), '2026-12-04', c));
    expect(p.exercises.find((e) => e.name === '벤치프레스')!.targetKg).toBe(52.5);
  });
});
