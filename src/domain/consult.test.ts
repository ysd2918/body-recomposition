import { describe, expect, it } from 'vitest';
import { consultMessage, exerciseText, questionMessage, unanalyzedFoods } from './consult';
import { computeChanges, parseJudgment } from './judgment';
import { buildPlan } from './plan';
import { checkin, doneEx, input, rec, recs } from './testutil';
import type { AppliedJudgment } from './types';

const fri = rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });
const mon = rec('2026-11-30', {
  checkin: checkin({ weightKg: 69.6, waistCm: 87.5 }),
  log: {
    ...rec('x').log,
    exercises: [doneEx('백스쿼트', 40, [10, 10, 9], 3)],
    meals: [{ slot: '점심', time: '12:10', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 2 }, { name: '돼지국밥', qty: 1, unanalyzed: true }] }],
    steps: 9200,
  },
});

describe('상담 메시지', () => {
  const i = input(recs(fri, mon), '2026-11-30');
  const msg = consultMessage('2026-11-30', i, '어깨가 불편함');

  it('머리말과 섹션 순서', () => {
    expect(msg.split('\n')[0]).toBe('[Body recomposition 상담] 2026-11-30 (월) · D-40 · 복귀 단계 1주차');
    const order = ['## 오늘 마감 결과', '## 내 상담 의견', '## 앱이 만든 내일 계획 초안 (12/1 (화))', '## 최근 7일 요약', '## 현재 목표와 규칙', '## 최근 판단 기록 요약', '---'];
    const pos = order.map((h) => msg.indexOf(h));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });
  it('기록 내용: 운동·식단 합계·미분석·측정·상담 의견', () => {
    expect(msg).toContain('백스쿼트 40kg 10·10·9 (RIR 3·3·3) 완료');
    expect(msg).toContain('240kcal, 단백질 50g');
    expect(msg).toContain('미분석: 돼지국밥');
    expect(msg).toContain('체중 69.6kg, 복부 87.5cm');
    expect(msg).toContain('걸음 9,200');
    expect(msg).toContain('어깨가 불편함');
  });
  it('목표 키·params·규칙 id를 판단 기록에 쓸 이름 그대로', () => {
    expect(msg).toContain('proteinG 130');
    expect(msg).toContain('kcalRest [');
    expect(msg).toContain('sleepLowH 6');
    expect(msg).toContain('recovery-sleep [today');
  });
  it('최근 7일에 11/27 기록', () => {
    expect(msg).toMatch(/- 11\/27 \(금\) .*음주 없음/);
  });
  it('끝에 판단 기록 요청과 date', () => {
    expect(msg.trim().endsWith('"date": "2026-11-30")을 출력해 주세요.')).toBe(true);
  });
  it('토큰 같은 비밀 값이 들어가지 않는다', () => {
    expect(msg).not.toMatch(/ghp_|token|토큰/i);
  });
  it('최근 판단 기록 요약에 바꾼 것', () => {
    const r = parseJudgment('```json\n' + JSON.stringify({ bodyRecomp: 1, date: '2026-11-30', summary: '단백질 부족', tomorrow: null, targets: [{ key: 'proteinG', value: 135, reason: 'x' }], params: [], rules: [], foods: [], memo: '' }) + '\n```', i);
    if (!r.ok) throw new Error(r.error);
    const ch = computeChanges(r.record, { cfg: i.cfg, customFoods: [], records: i.records });
    const j: AppliedJudgment = { id: 'j', date: '2026-11-30', appliedAt: '2026-11-30T23:00', raw: '', record: r.record, excluded: [], undo: ch.undo, revertedAt: null };
    const m2 = consultMessage('2026-12-01', { ...input(recs(fri, mon), '2026-12-01'), judgments: [j] }, '');
    expect(m2).toContain('- 11/30 (월): 단백질 부족 / 바꾼 것: proteinG 130→135');
    expect(m2).toContain('(없음)'); // 상담 의견 비어 있음
  });
});

describe('운동 기록 문장', () => {
  it('무게가 다르면 세트별', () => {
    expect(exerciseText({ name: '벤치', status: 'done', sets: [{ kg: 40, reps: 10, rir: 2 }, { kg: 42.5, reps: 8, rir: 1 }] })).toBe('벤치 40kg×10·42.5kg×8 (RIR 2·1) 완료');
  });
  it('건너뜀', () => {
    expect(exerciseText({ name: '벤치', status: 'skipped', sets: [] })).toBe('벤치 건너뜀');
  });
});

describe('자유 질문 메시지', () => {
  it('질문·오늘 계획·미분석 음식', () => {
    const i = input(recs(fri, mon), '2026-11-30');
    const q = questionMessage('2026-11-30', i, '오늘 왜 하체야?', buildPlan('2026-11-30', i));
    expect(q.split('\n')[0]).toContain('[Body recomposition 질문] 2026-11-30');
    expect(q).toContain('오늘 왜 하체야?');
    expect(q).toContain('## 미분석 음식 (최근 14일)');
    expect(q).toContain('- 돼지국밥 (11-30)');
    expect(q).toContain('생략해도 됩니다');
  });
  it('미분석 음식 모으기', () => {
    expect(unanalyzedFoods('2026-11-30', input(recs(fri, mon), '2026-11-30'))).toEqual([{ name: '돼지국밥', dates: ['2026-11-30'] }]);
  });
});

describe('계획 스냅샷 없는 날', () => {
  it('최근 7일 요약에 그날 계획 유형을 계산해 넣는다 ("계획 없음" 대신)', () => {
    const r = recs(rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }), rec('2026-11-30'));
    const m = consultMessage('2026-11-30', input(r, '2026-11-30'), '');
    expect(m).not.toContain('계획 없음');
    expect(m).toMatch(/- 11\/27 \(금\) 근력 \(전신\)|- 11\/27 \(금\) 전신/);
    expect(m).toContain('- 11/28 (토) 모임일');
  });
  it('식단 줄에 나트륨이 없다', () => {
    const r = recs(rec('2026-11-30', { log: { ...rec('x').log, meals: [{ slot: '점심', time: '12:00', items: [{ foodId: 'chicken', name: '닭가슴살', qty: 1 }] }] } }));
    expect(consultMessage('2026-11-30', input(r, '2026-11-30'), '')).not.toContain('나트륨');
  });
});
