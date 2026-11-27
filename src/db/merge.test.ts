import { describe, expect, it } from 'vitest';
import { rec } from '../domain/testutil';
import type { AppliedJudgment, Food } from '../domain/types';
import { emptySync, mergeSync, parseSync, type SyncData } from './merge';

const day = (date: string, at: string, steps: number) => ({ ...rec(date, { log: { ...rec(date).log, steps } }), updatedAt: at });
const food = (id: string, at: string, kcal = 100): Food => ({ id, name: id, serving: '1', kcal, protein: 1, carb: 1, fat: 1, sodiumMg: 1, custom: true, updatedAt: at });
const data = (p: Partial<SyncData>): SyncData => ({ ...emptySync(), ...p });

describe('Gist 병합', () => {
  it('날짜 단위로 updatedAt이 최신인 쪽', () => {
    const local = data({ days: [day('2026-11-27', '2026-11-27T21:00', 5000), day('2026-11-28', '2026-11-28T09:00', 1)] });
    const remote = data({ days: [day('2026-11-27', '2026-11-27T22:00', 9000), day('2026-11-29', '2026-11-29T09:00', 2)] });
    const r = mergeSync(local, remote);
    expect(r.merged.days.map((d) => d.log.steps)).toEqual([9000, 1, 2]);
    expect(r.toLocal.days.map((d) => d.date)).toEqual(['2026-11-27', '2026-11-29']);
    expect(r.localChanged).toBe(true);
    expect(r.remoteChanged).toBe(true);
  });
  it('계획 스냅샷만 다르면 바뀐 것으로 보지 않는다', () => {
    const a = day('2026-11-27', 't', 1);
    const b = { ...a, plan: { date: 'x' } as never };
    const r = mergeSync(data({ days: [a] }), data({ days: [b] }));
    expect(r.localChanged).toBe(false);
    expect(r.remoteChanged).toBe(false);
  });
  it('같은 시각 충돌은 두 기기에서 같은 결과', () => {
    const a = day('2026-11-27', 't', 1);
    const b = day('2026-11-27', 't', 2);
    expect(mergeSync(data({ days: [a] }), data({ days: [b] })).merged.days[0]).toEqual(mergeSync(data({ days: [b] }), data({ days: [a] })).merged.days[0]);
  });
  it('설정은 키별 최신', () => {
    const local = data({ meta: [{ key: 'settings', value: 'L', updatedAt: '2' }, { key: 'rules', value: 'L', updatedAt: '1' }] });
    const remote = data({ meta: [{ key: 'settings', value: 'R', updatedAt: '1' }, { key: 'rules', value: 'R', updatedAt: '3' }] });
    const m = mergeSync(local, remote).merged.meta;
    expect(Object.fromEntries(m.map((x) => [x.key, x.value]))).toEqual({ settings: 'L', rules: 'R' });
  });
  it('내 음식 삭제는 다른 기기에 전파, 삭제 뒤 다시 고친 음식은 살린다', () => {
    const local = data({ foods: [food('a', '1'), food('b', '1')], deleted: [] });
    const remote = data({ foods: [food('b', '5')], deleted: [{ key: 'food:a', at: '2' }, { key: 'food:b', at: '3' }] });
    const r = mergeSync(local, remote);
    expect(r.merged.foods.map((f) => f.id)).toEqual(['b']);
    expect(r.toLocal.deleteFoods).toEqual(['a']);
    expect(r.toLocal.foods.map((f) => f.updatedAt)).toEqual(['5']);
  });
  it('판단 기록은 되돌린 쪽이 최신', () => {
    const j = { id: 'j1', appliedAt: '2026-11-30T23:00', revertedAt: null } as AppliedJudgment;
    const reverted = { ...j, revertedAt: '2026-12-01T08:00' };
    const r = mergeSync(data({ judgments: [j] }), data({ judgments: [reverted] }));
    expect(r.merged.judgments[0].revertedAt).toBe('2026-12-01T08:00');
  });
  it('Gist가 비어 있으면 올린다', () => {
    const r = mergeSync(data({ days: [day('2026-11-27', 't', 1)] }), null);
    expect(r.remoteChanged).toBe(true);
    expect(r.localChanged).toBe(false);
  });
  it('같으면 아무것도 안 한다', () => {
    const d = data({ days: [day('2026-11-27', 't', 1)], foods: [food('a', '1')] });
    const r = mergeSync(d, structuredClone(d));
    expect(r.localChanged || r.remoteChanged).toBe(false);
  });
});

describe('Gist 파일 검사', () => {
  it('이 앱 파일만', () => {
    expect(parseSync('{').ok).toBe(false);
    expect(parseSync(JSON.stringify({ app: 'x' })).ok).toBe(false);
    expect(parseSync(JSON.stringify({ ...emptySync(), meta: [{ key: 'gistToken', value: 'x' }] })).ok).toBe(false);
    expect(parseSync(JSON.stringify(emptySync())).ok).toBe(true);
  });
});
