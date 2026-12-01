import { describe, expect, it } from 'vitest';
import { addDays, dayKey, nowSeoulISO, todaySeoul, weekDates, weekStart } from './date';
import { buildPlan } from './plan';
import { baseDay, gatheringImpact, measurementDue, measurementNotice, phaseFor, weekOverview, weekSchedule } from './schedule';
import { cfg, checkin, doneEx, input, rec, recs } from './testutil';

describe('날짜 (Asia/Seoul)', () => {
  it('UTC 15:00 이후는 서울 기준 다음 날', () => {
    expect(todaySeoul(new Date('2026-11-27T14:59:00Z'))).toBe('2026-11-27');
    expect(todaySeoul(new Date('2026-11-27T15:00:00Z'))).toBe('2026-11-28');
  });
  it('요일과 월말·연말 넘김', () => {
    expect(dayKey('2026-11-27')).toBe('fri');
    expect(dayKey('2027-01-07')).toBe('thu');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
  });
  it('프로그램 주는 금~목', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-27');
    expect(weekStart('2026-12-04')).toBe('2026-12-04');
    expect(weekDates('2026-11-30')).toEqual(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
  });
});

describe('주간 틀·단계', () => {
  const c = cfg();
  it('단계 경계', () => {
    expect(phaseFor('2026-12-10', c)?.id).toBe('return');
    expect(phaseFor('2026-12-11', c)?.id).toBe('build');
    expect(phaseFor('2026-12-31', c)?.id).toBe('build');
    expect(phaseFor('2027-01-01', c)?.id).toBe('peak');
  });
  it('1주차는 주간 틀과 같다', () => {
    expect(baseDay('2026-11-27', c).type).toBe('full');
    expect(baseDay('2026-11-30', c).type).toBe('lower');
    expect(baseDay('2026-12-03', c).type).toBe('tennis');
  });
  it('피크위크는 날짜별 계획을 따르고 테니스를 무시한다', () => {
    expect(baseDay('2027-01-07', c).type).toBe('walk');
    expect(baseDay('2027-01-04', c).type).toBe('lower');
    expect(baseDay('2027-01-06', c).type).toBe('upper');
  });
});

describe('모임일 (11/28)', () => {
  it('seed에 등록된 11/28은 모임일: 운동 없음, 식단 목표 대신 모임 끼니', () => {
    const p = buildPlan('2026-11-28', input({}, '2026-11-28'));
    expect(p.type).toBe('gathering');
    expect(p.exercises).toHaveLength(0);
    expect(p.nutrition.mode).toBe('gathering');
    expect(p.nutrition.kcal).toBeNull();
    expect(p.nutrition.proteinG).toBe(70);
    expect(p.meals.map((m) => m.time)).toEqual(['12:00', '15:30', '17:00']);
    expect(p.reasons.some((r) => r.ruleId === 'gathering')).toBe(true);
  });
  it('11/28은 토요일(걷기)이라 금요일을 해냈으면 옮길 근력 세션이 없다', () => {
    const r = recs(rec('2026-11-27', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }));
    const ws = weekSchedule('2026-11-28', cfg(), r, '2026-11-28');
    expect(ws.dropped).toHaveLength(0);
    expect(Object.values(ws.days).filter((d) => d.movedFrom)).toHaveLength(0);
  });
  it('금요일 전신을 빠뜨리면 모임 다음 날(일)로 옮긴다', () => {
    const ws = weekSchedule('2026-11-28', cfg(), {}, '2026-11-28');
    expect(ws.days['2026-11-28'].type).toBe('gathering');
    expect(ws.days['2026-11-29'].type).toBe('full');
  });
  it('점심 모임이면 아침으로 당긴다', () => {
    const r = recs(rec('2026-12-05', { gathering: { time: '12:30', note: '' } }));
    const p = buildPlan('2026-12-05', input(r, '2026-12-05'));
    expect(p.meals[0].slot).toBe('아침');
    expect(p.meals[1].time).toBe('11:00');
  });
  it('평일 모임과 겹친 근력은 같은 주 다른 날로 옮긴다', () => {
    // 12/7(월) 하체가 모임 → 12/8(화) 유산소 자리로
    const r = recs(rec('2026-12-04', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }), rec('2026-12-07', { gathering: { time: '19:00', note: '' } }));
    const ws = weekSchedule('2026-12-05', cfg(), r, '2026-12-05');
    expect(ws.days['2026-12-07'].type).toBe('gathering');
    // 토요일이 가장 이른 자리 (금 전신 + 토 하체 = 2일 연속, 허용)
    expect(ws.days['2026-12-05'].type).toBe('lower');
    expect(ws.days['2026-12-05'].movedFrom).toContain('월요일 근력 A');
  });
});

describe('재배치 제약', () => {
  it('테니스 전날에는 하체·전신을 옮기지 않는다', () => {
    // 수요일을 걷기로 바꾼 틀에서, 월·화가 모임이면 하체가 갈 곳은 테니스 전날(수)뿐 → 버림
    const c = cfg((c) => {
      c.program.weekTemplate.wed = { type: 'walk', minutes: 30 };
    });
    const r = recs(
      rec('2026-12-11', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }),
      rec('2026-12-14', { gathering: { time: '19:00', note: '' } }),
      rec('2026-12-15', { gathering: { time: '19:00', note: '' } }),
    );
    const ws = weekSchedule('2026-12-14', c, r, '2026-12-14');
    expect(ws.days['2026-12-16'].type).toBe('walk');
    expect(ws.dropped.map((d) => d.type)).toEqual(['lower']);
  });
  it('상체는 테니스 전날로 옮길 수 있다', () => {
    const c = cfg((c) => {
      c.program.weekTemplate.wed = { type: 'walk', minutes: 30 };
      c.program.weekTemplate.mon = { type: 'upper' };
    });
    const r = recs(
      rec('2026-12-11', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } }),
      rec('2026-12-14', { gathering: { time: '19:00', note: '' } }),
      rec('2026-12-15', { gathering: { time: '19:00', note: '' } }),
    );
    const ws = weekSchedule('2026-12-14', c, r, '2026-12-14');
    expect(ws.days['2026-12-16'].type).toBe('upper');
  });
  it('근력 3일 연속이 되는 자리는 쓰지 않는다', () => {
    // 금 전신을 빠뜨리고 토·일 모임 → 월(하체)·수(상체) 사이 화요일에 넣으면 3일 연속 → 버림
    const r = recs(
      rec('2026-12-04'),
      rec('2026-12-05', { gathering: { time: '18:00', note: '' } }),
      rec('2026-12-06', { gathering: { time: '18:00', note: '' } }),
    );
    const ws = weekSchedule('2026-12-07', cfg(), r, '2026-12-07');
    expect(ws.days['2026-12-08'].type).toBe('cardio');
    expect(ws.dropped.map((d) => d.type)).toEqual(['full']);
  });
  it('빠진 금 전신은 토요일로 옮겨진다', () => {
    const r = recs(rec('2026-12-04'));
    const ws = weekSchedule('2026-12-05', cfg(), r, '2026-12-05');
    expect(ws.days['2026-12-05'].type).toBe('full');
    expect(ws.days['2026-12-05'].movedFrom).toContain('금요일');
  });
  it('세션 둘에 자리가 하나면 전신 하나로 합친다', () => {
    // 금 전신 빠짐, 월 하체 모임, 토·일 모임, 오늘 월 → 자리는 화 하나 (월 모임이라 화 전신 + 수 상체 = 2일)
    const r = recs(
      rec('2026-12-04'),
      rec('2026-12-05', { gathering: { time: '18:00', note: '' } }),
      rec('2026-12-06', { gathering: { time: '18:00', note: '' } }),
      rec('2026-12-07', { gathering: { time: '18:00', note: '' } }),
    );
    const ws = weekSchedule('2026-12-07', cfg(), r, '2026-12-07');
    expect(ws.days['2026-12-08'].type).toBe('full');
    expect(ws.days['2026-12-08'].movedFrom).toContain('금요일 근력 (전신) + 월요일 근력 A');
    expect(ws.dropped).toHaveLength(0);
  });
  it('마지막 근력일(1/6) 이후·근력 금지일에는 옮기지 않는다', () => {
    const c = cfg();
    expect(c.program.lastStrengthDate).toBe('2027-01-06');
    expect(c.bounds.noStrengthDates).toContain('2027-01-07');
    const p = buildPlan('2027-01-08', input({}, '2027-01-08'));
    expect(p.type).toBe('walk');
  });
});

describe('측정', () => {
  const c = cfg();
  it('월요일은 체중+둘레, 금요일은 체중, 첫 측정 11/30', () => {
    expect(measurementDue('2026-11-27', c, {}).fields).toEqual([]);
    expect(measurementDue('2026-11-30', c, {}).fields).toEqual(['weightKg', 'waistCm']);
    expect(measurementDue('2026-12-04', c, {}).fields).toEqual(['weightKg']);
  });
  it('놓치면 다음 날 한 번 더', () => {
    const r = recs(rec('2026-11-30', { checkin: checkin({ weightKg: 69.6 }) }));
    expect(measurementDue('2026-12-01', c, r)).toEqual({ fields: ['waistCm'], missedFrom: '2026-11-30' });
    expect(measurementDue('2026-12-02', c, r).fields).toEqual([]);
  });
  it('측정 예고: 일요일 마감은 줄자까지', () => {
    expect(measurementNotice('2026-11-29', c)).toContain('줄자');
    expect(measurementNotice('2026-12-03', c)).not.toContain('줄자');
    expect(measurementNotice('2026-12-01', c)).toBeNull();
    expect(measurementNotice('2027-01-08', c)).toBeNull();
  });
});

describe('모임일 미리 등록 (설정 gatherings)', () => {
  const fri = rec('2026-12-04', { log: { ...rec('x').log, exercises: [doneEx('트랩바 데드리프트', 60, [8, 8, 8])] } });
  const withG = (date: string, time = '19:00') =>
    cfg((c) => {
      c.gatherings = [...c.gatherings, { date, time, note: '청첩장 모임' }];
    });
  it('미리 등록한 평일 모임은 그날 근력을 같은 주 다른 날로 옮긴다', () => {
    const c = withG('2026-12-07');
    const ws = weekSchedule('2026-12-07', c, recs(fri), '2026-12-05');
    expect(ws.days['2026-12-07'].type).toBe('gathering');
    // 같은 주 가장 이른 빈자리(토 휴식)로
    expect(ws.days['2026-12-05'].type).toBe('lower');
    expect(ws.days['2026-12-05'].movedFrom).toContain('월요일');
    const p = buildPlan('2026-12-07', input(recs(fri), '2026-12-05', c));
    expect(p.type).toBe('gathering');
  });
  it('등록 영향 문장', () => {
    const c = withG('2026-12-07');
    expect(gatheringImpact('2026-12-07', c, recs(fri), '2026-12-05')).toContain('12/5 (토) 근력 A ← 월요일 근력 A');
  });
  it('주간 일정 보기에 모임 시각과 옮긴 세션', () => {
    const c = withG('2026-12-07');
    const ov = weekOverview('2026-12-07', c, recs(fri), '2026-12-05');
    expect(ov.lines.map((l) => l.text)).toContain('12/7 (월) 모임일 19:00');
    expect(ov.strength).toBe(3);
  });
  it('피크위크 모임은 옮기지 않는다', () => {
    const c = withG('2027-01-03');
    expect(gatheringImpact('2027-01-03', c, recs(), '2027-01-01')).toContain('피크위크');
    expect(weekSchedule('2027-01-03', c, recs(), '2027-01-01').days['2027-01-03'].type).toBe('gathering');
  });
  it('기록의 모임 취소(gathering=null)는 등록된 모임을 지우지 않는다 → 설정에서 지워야 함', () => {
    const c = withG('2026-12-07');
    const r = recs(fri, rec('2026-12-07', { gathering: null }));
    expect(weekSchedule('2026-12-07', c, r, '2026-12-05').days['2026-12-07'].type).toBe('gathering');
  });
});

describe('시각 문자열', () => {
  it('서울 기준 밀리초까지, 순서 비교가 된다', () => {
    expect(nowSeoulISO(new Date('2026-11-27T14:59:30.123Z'))).toBe('2026-11-27T23:59:30.123+09:00');
    expect(nowSeoulISO(new Date('2026-11-27T15:00:00.000Z'))).toBe('2026-11-28T00:00:00.000+09:00');
    expect(nowSeoulISO(new Date('2026-11-27T06:20:00.001Z')) > '2026-11-27T15:20:00+09:00').toBe(true);
  });
});
