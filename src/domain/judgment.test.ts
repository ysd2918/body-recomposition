import { describe, expect, it } from 'vitest';
import { coachMemo, computeChanges, extractJson, overrideFor, parseJudgment, previewJudgment, revertChanges } from './judgment';
import { buildPlan, type PlanInput } from './plan';
import { currentTarget } from './review';
import { cfg, checkin, doneEx, input, rec, recs } from './testutil';
import type { AppliedJudgment, Config, JudgmentRecord } from './types';

const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });
const base = (over: Record<string, unknown> = {}) => ({
  bodyRecomp: 1,
  date: '2026-11-30',
  summary: '하체 완수',
  tomorrow: null,
  targets: [],
  params: [],
  rules: [],
  foods: [],
  memo: '',
  ...over,
});
const wrap = (o: unknown) => `오늘 평가...\n\n\`\`\`json\n${JSON.stringify(o, null, 2)}\n\`\`\`\n끝`;
const inp = (today = '2026-11-30', c?: Config): PlanInput => input(recs(fri, rec('2026-11-30', { checkin: checkin({}) })), today, c);

function ok(text: string, i: PlanInput = inp()) {
  const r = parseJudgment(text, i);
  if (!r.ok) throw new Error(r.error);
  return r;
}

function applied(record: JudgmentRecord, i: PlanInput, at = '2026-11-30T23:00:00+09:00'): AppliedJudgment {
  const ch = computeChanges(record, { cfg: i.cfg, customFoods: [], records: i.records });
  return { id: at, date: record.date, appliedAt: at, raw: '', record, excluded: [], undo: ch.undo, revertedAt: null };
}

describe('JSON 찾기', () => {
  it('설명 사이의 ```json 블록', () => {
    expect(extractJson('앞\n```json\n{"a":1}\n```\n뒤')).toBe('{"a":1}');
  });
  it('블록이 여러 개면 bodyRecomp가 든 것', () => {
    expect(extractJson('```\nx\n```\n```json\n{"bodyRecomp":1}\n```')).toBe('{"bodyRecomp":1}');
  });
  it('블록 없이 JSON만', () => {
    expect(extractJson('  {"bodyRecomp":1} ')).toBe('{"bodyRecomp":1}');
  });
  it('없으면 null', () => {
    expect(extractJson('그냥 글')).toBeNull();
  });
});

describe('판단 기록 형식 검증', () => {
  it('정상 기록', () => {
    const r = ok(wrap(base({ memo: '첫 끼 닭가슴살' })));
    expect(r.issues).toEqual([]);
    expect(r.record.memo).toBe('첫 끼 닭가슴살');
  });
  it('JSON 오류·bodyRecomp 없음·모르는 최상위 키는 전체 거부', () => {
    expect(parseJudgment('```json\n{bad}\n```', inp()).ok).toBe(false);
    expect(parseJudgment(wrap({ ...base(), bodyRecomp: 2 }), inp()).ok).toBe(false);
    const r = parseJudgment(wrap({ ...base(), extra: 1 }), inp());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('extra');
  });
  it('미래 날짜는 거부', () => {
    expect(parseJudgment(wrap(base({ date: '2026-12-05' })), inp()).ok).toBe(false);
  });
  it('모르는 목표 키·params는 그 항목만 제외', () => {
    const r = ok(wrap(base({
      targets: [{ key: 'proteinG', value: 135, reason: '부족' }, { key: 'muscle', value: 1, reason: 'x' }],
      params: [{ key: 'nope', value: 1, reason: 'x' }],
    })));
    expect(r.record.targets).toHaveLength(1);
    expect(r.issues.map((i) => i.section)).toEqual(['targets', 'params']);
    expect(r.issues[0].message).toContain('muscle');
  });
  it('모르는 조건 필드·동작은 규칙 거부', () => {
    const r = ok(wrap(base({
      rules: [
        { op: 'add', id: 'a', stage: 'today', priority: 50, when: { mood: { eq: 1 } }, then: { note: 'x' }, reason: 'r' },
        { op: 'add', id: 'b', stage: 'today', priority: 50, when: {}, then: { run: 'eval' }, reason: 'r' },
        { op: 'add', id: 'c', stage: 'today', priority: 50, when: { session: { eq: 'upper' } }, then: { swap: { '바벨 오버헤드프레스': '덤벨 숄더프레스' } }, until: '2026-12-13', reason: '어깨' },
      ],
    })));
    expect(r.record.rules.map((x) => x.id)).toEqual(['c']);
    expect(r.issues[0].message).toContain('mood');
    expect(r.issues[1].message).toContain('run');
  });
  it('update는 있는 id만, add는 없는 id만', () => {
    const r = ok(wrap(base({
      rules: [
        { op: 'add', id: 'recovery-sleep', stage: 'today', priority: 1, when: {}, then: { note: 'x' }, reason: 'r' },
        { op: 'update', id: 'ghost', priority: 3 },
        { op: 'update', id: 'recovery-sleep', priority: 3 },
        { op: 'disable', id: 'protein-low', when: {} },
      ],
    })));
    expect(r.record.rules.map((x) => `${x.op}:${x.id}`)).toEqual(['update:recovery-sleep']);
    expect(r.issues).toHaveLength(3);
  });
  it('$params 참조는 있는 이름만', () => {
    const r = ok(wrap(base({ rules: [{ op: 'add', id: 'x', stage: 'today', priority: 5, when: { sleepH: { lt: '$nap' } }, then: { note: 'x' }, reason: 'r' }] })));
    expect(r.issues[0].message).toContain('$nap');
  });
  it('음식 필드 검증', () => {
    const r = ok(wrap(base({ foods: [{ name: '돼지국밥', serving: '1그릇', kcal: 650, protein: 35, carb: 70, fat: 25, sodiumMg: 2200 }, { name: '빵', serving: '1', kcal: -1, protein: 1, carb: 1, fat: 1, sodiumMg: 1 }] })));
    expect(r.record.foods).toHaveLength(1);
    expect(r.issues[0].label).toContain('빵');
  });
});

describe('판단 기록 안전 범위 거부', () => {
  it('목표 kcal·단백질·주간 감량', () => {
    const r = ok(wrap(base({
      targets: [
        { key: 'kcalRest', value: [1500, 1700], reason: 'x' },
        { key: 'proteinG', value: 90, reason: 'x' },
        { key: 'weeklyLossKg', value: 1, reason: 'x' },
      ],
    })));
    expect(r.record.targets).toEqual([]);
    expect(r.issues.map((i) => i.message).join(' ')).toMatch(/1700.*100g.*0.7/s);
  });
  it('규칙 setsDelta·loadPct 범위 밖', () => {
    const r = ok(wrap(base({
      rules: [
        { op: 'add', id: 'a', stage: 'today', priority: 5, when: {}, then: { setsDelta: -3 }, reason: 'r' },
        { op: 'add', id: 'b', stage: 'tomorrow', priority: 5, when: {}, then: { loadPct: 15 }, reason: 'r' },
      ],
    })));
    expect(r.record.rules).toEqual([]);
    expect(r.issues[0].message).toContain('setsDelta');
    expect(r.issues[1].message).toContain('loadPct');
  });
  it('params 변경으로 규칙이 범위를 넘으면 거부, 부호도 지킨다', () => {
    const r = ok(wrap(base({ params: [{ key: 'progressionPct', value: 12, reason: 'x' }, { key: 'weeklyStallKg', value: 0.1, reason: 'x' }] })));
    expect(r.record.params).toEqual([]);
    expect(r.issues[0].message).toContain('progression');
    expect(r.issues[1].message).toContain('음수');
  });
  it('내일 세트 6·kcal 1600·단백질 90은 거부', () => {
    const r = ok(wrap(base({ tomorrow: { kcal: [1600, 1800], proteinG: 90, exercises: [{ name: '벤치프레스', sets: 6, reps: '8-10', rir: 2 }] } })));
    expect(r.record.tomorrow).toBeNull();
    expect(r.issues.filter((i) => i.section === 'tomorrow').length).toBeGreaterThanOrEqual(3);
  });
  it('근력 금지일(1/7)에 근력 세션 거부', () => {
    const i = input(recs(), '2027-01-06');
    const r = ok(wrap(base({ date: '2027-01-06', tomorrow: { type: 'upper' } })), i);
    expect(r.record.tomorrow).toBeNull();
    expect(r.issues[0].message).toContain('금지일');
  });
  it('근력 3일 연속이 되는 내일 계획 거부', () => {
    // 11/30 하체 완료, 12/1(화)에 근력 → 12/2(수) 상체와 3일 연속
    const mon = rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [10, 10, 10])] } });
    const i = input(recs(fri, mon), '2026-11-30');
    const r = ok(wrap(base({ tomorrow: { type: 'full' } })), i);
    expect(r.record.tomorrow).toBeNull();
    expect(r.issues[0].message).toContain('3일 연속');
  });
  it('근력 아닌 날에 exercises는 거부', () => {
    // 12/3(목) 테니스
    const i = input(recs(fri, rec('2026-11-30', { log: { ...rec('x').log, exercises: [doneEx('백스쿼트', 40, [10, 10, 10])] } })), '2026-12-02');
    const r = ok(wrap(base({ date: '2026-12-02', tomorrow: { exercises: [{ name: '벤치프레스', sets: 3, reps: '8-10', rir: 2 }] } })), i);
    expect(r.issues[0].message).toContain('테니스에는 exercises');
  });
});

describe('내일 계획 덮어쓰기 (SPEC §4.1 4단계)', () => {
  it('준 필드만 바뀌고 근거에 판단 날짜가 붙는다', () => {
    const i = inp();
    const r = ok(wrap(base({ tomorrow: { kcal: [2050, 2150], note: '22시 운동', meals: [{ slot: '점심', time: '12:30', guide: '단백질 40g' }] } })), i);
    const j = applied(r.record, i);
    const before = buildPlan('2026-12-01', { ...i, today: '2026-12-01' });
    const after = buildPlan('2026-12-01', { ...i, today: '2026-12-01', judgments: [j] });
    expect(after.type).toBe(before.type);
    expect(after.nutrition.kcal).toEqual([2050, 2150]);
    expect(after.meals).toHaveLength(1);
    expect(after.notes).toContain('코치: 22시 운동');
    expect(after.reasons.some((x) => x.ruleId === 'judgment' && x.text.includes('11/30'))).toBe(true);
  });
  it('세션 유형과 종목 바꾸기', () => {
    const i = inp();
    const r = ok(wrap(base({ date: '2026-12-01', tomorrow: { type: 'upper', exercises: [{ name: '덤벨 벤치프레스', sets: 2, reps: '10-12', targetKg: 20, rir: [2, 3] }] } })), { ...i, today: '2026-12-01' });
    expect(r.issues).toEqual([]);
    const j = applied(r.record, i);
    const p = buildPlan('2026-12-02', { ...i, today: '2026-12-02', judgments: [j] });
    expect(p.type).toBe('upper');
    expect(p.exercises).toEqual([expect.objectContaining({ name: '덤벨 벤치프레스', sets: 2, targetKg: 20, rir: [2, 3] })]);
  });
  it('체크인 헬스장 여부가 판단 기록 장비보다 우선', () => {
    const i = inp();
    const r = ok(wrap(base({ date: '2026-12-01', tomorrow: { equipment: 'home' } })), { ...i, today: '2026-12-01' });
    const j = applied(r.record, i);
    const noCheckin = buildPlan('2026-12-02', { ...i, today: '2026-12-02', judgments: [j] });
    expect(noCheckin.equipment).toBe('home');
    const withGym = buildPlan('2026-12-02', { ...i, records: { ...i.records, '2026-12-02': rec('2026-12-02', { checkin: checkin({ gym: true }) }) }, today: '2026-12-02', judgments: [j] });
    expect(withGym.equipment).toBe('gym');
  });
  it('되돌린 판단·다른 날 판단은 덮어쓰지 않고, 같은 날 여럿이면 최근 것', () => {
    const i = inp();
    const r1 = ok(wrap(base({ tomorrow: { proteinG: 140 } })), i);
    const r2 = ok(wrap(base({ tomorrow: { proteinG: 150 } })), i);
    const j1 = applied(r1.record, i, '2026-11-30T22:00:00+09:00');
    const j2 = applied(r2.record, i, '2026-11-30T23:00:00+09:00');
    expect(overrideFor('2026-12-01', [j1, j2])?.record.tomorrow?.proteinG).toBe(150);
    expect(overrideFor('2026-12-01', [j1, { ...j2, revertedAt: 'x' }])?.record.tomorrow?.proteinG).toBe(140);
    expect(overrideFor('2026-12-02', [j1, j2])).toBeNull();
  });
  it('코치 메모는 어제 날짜 판단에서', () => {
    const i = inp();
    const j = applied(ok(wrap(base({ memo: '닭가슴살' })), i).record, i);
    expect(coachMemo('2026-12-01', [j])?.record.memo).toBe('닭가슴살');
    expect(coachMemo('2026-12-02', [j])).toBeNull();
  });
});

describe('미리보기·적용·되돌리기', () => {
  it('목표·params·규칙·음식·미분석 채움을 diff로 보여준다', () => {
    const mon = rec('2026-11-30', { log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ name: '돼지국밥', qty: 1, unanalyzed: true }] }] } });
    const i = input(recs(fri, mon), '2026-11-30');
    const r = ok(wrap(base({
      targets: [{ key: 'proteinG', value: 135, reason: '부족' }],
      params: [{ key: 'sleepLowH', value: 6.5, reason: '6시간대 수행 저하' }],
      rules: [{ op: 'add', id: 'shoulder-care', stage: 'today', priority: 50, when: { session: { eq: 'upper' } }, then: { swap: { '바벨 오버헤드프레스': '덤벨 숄더프레스' } }, until: '2026-12-13', reason: '어깨' }],
      foods: [{ name: '돼지국밥', serving: '1그릇', kcal: 650, protein: 35, carb: 70, fat: 25, sodiumMg: 2200 }],
      tomorrow: { proteinG: 140 },
    })), i);
    const p = previewJudgment(r.record, 'raw', r.issues, i, [], '2026-11-30T23:00:00+09:00');
    const sections = p.lines.map((l) => l.section);
    expect(sections).toEqual(expect.arrayContaining(['목표', 'params', '규칙', '음식', '미분석 채움', '내일 계획']));
    expect(p.changes.days[0].log.meals[0].items[0]).toMatchObject({ foodId: 'my-돼지국밥', unanalyzed: false });
    expect(p.planAfter.nutrition.proteinG).toBe(140);
    expect(p.planBefore.nutrition.proteinG).toBe(145); // 전날 단백질 0g(미분석) → +15
    expect(currentTarget(p.changes.settings, 'proteinG')).toBe(135);
    expect(p.changes.rules.find((x) => x.id === 'shoulder-care')).toMatchObject({ source: 'judgment', createdBy: '2026-11-30', enabled: true });
  });
  it('되돌리면 원래 값, 이후에 바뀐 값은 건너뛴다', () => {
    const i = inp();
    const r = ok(wrap(base({
      targets: [{ key: 'proteinG', value: 135, reason: 'x' }, { key: 'kcalRest', value: [1900, 2000], reason: 'x' }],
      rules: [{ op: 'disable', id: 'protein-low' }],
    })), i);
    const ch = computeChanges(r.record, { cfg: i.cfg, customFoods: [], records: i.records });
    const j: AppliedJudgment = { id: 'j', date: r.record.date, appliedAt: 't', raw: '', record: r.record, excluded: [], undo: ch.undo, revertedAt: null };
    // 적용 뒤 kcalRest를 사용자가 다시 바꿈
    const now = cfg((c) => {
      c.settings = { ...ch.settings, targets: { ...ch.settings.targets, kcalRest: [1950, 2050] } };
      c.rules = ch.rules;
    });
    const rv = revertChanges(j, { cfg: now, customFoods: [], records: i.records });
    expect(currentTarget(rv.settings, 'proteinG')).toBe(130);
    expect(currentTarget(rv.settings, 'kcalRest')).toEqual([1950, 2050]);
    expect(rv.skipped.join()).toContain('kcalRest');
    expect(rv.rules.find((x) => x.id === 'protein-low')?.enabled).toBe(true);
  });
  it('추가한 규칙·음식은 되돌리면 사라지고 미분석으로 돌아간다', () => {
    const mon = rec('2026-11-30', { log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ name: '돼지 국밥', qty: 1, unanalyzed: true }] }] } });
    const i = input(recs(fri, mon), '2026-11-30');
    const r = ok(wrap(base({
      rules: [{ op: 'add', id: 'x1', stage: 'today', priority: 5, when: {}, then: { note: 'n' }, reason: 'r' }, { op: 'update', id: 'x1', priority: 9 }],
      foods: [{ name: '돼지국밥', serving: '1그릇', kcal: 650, protein: 35, carb: 70, fat: 25, sodiumMg: 2200 }],
    })), i);
    const ch = computeChanges(r.record, { cfg: i.cfg, customFoods: [], records: i.records });
    expect(ch.rules.find((x) => x.id === 'x1')?.priority).toBe(9);
    const j: AppliedJudgment = { id: 'j', date: r.record.date, appliedAt: 't', raw: '', record: r.record, excluded: [], undo: ch.undo, revertedAt: null };
    const after = cfg((c) => (c.rules = ch.rules));
    const records = { ...i.records, '2026-11-30': ch.days[0] };
    const rv = revertChanges(j, { cfg: after, customFoods: ch.foodsPut, records });
    expect(rv.skipped).toEqual([]);
    expect(rv.rules.some((x) => x.id === 'x1')).toBe(false);
    expect(rv.foodsDelete).toEqual(['my-돼지국밥']);
    expect(rv.days[0].log.meals[0].items[0]).toEqual({ name: '돼지 국밥', qty: 1, unanalyzed: true });
  });
});
