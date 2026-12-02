import { describe, expect, it } from 'vitest';
import { mergeRules, parseBackup } from './db';

describe('백업 가져오기 검증', () => {
  const ok = { app: 'body-recomposition', version: 1, exportedAt: '', days: [{ date: '2026-11-27', log: {} }], meta: [{ key: 'settings', value: {} }], foods: [], judgments: [] };
  it('정상 파일', () => {
    expect(parseBackup(JSON.stringify(ok)).ok).toBe(true);
  });
  it('다른 앱·깨진 JSON·모르는 설정 키는 거부', () => {
    expect(parseBackup('{').ok).toBe(false);
    expect(parseBackup(JSON.stringify({ ...ok, app: 'x' })).ok).toBe(false);
    const r = parseBackup(JSON.stringify({ ...ok, meta: [{ key: 'gistToken', value: 'x' }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('gistToken');
  });
});

describe('저장된 규칙에 새 기본 규칙 합치기', () => {
  const b = (id: string, note: string, extra = {}) => ({ id, source: 'builtin' as const, stage: 'today' as const, priority: 1, when: {}, then: { note }, enabled: true, reason: '', ...extra });
  it('새 기본 규칙 추가, 안 건드린 기본 규칙은 새 내용(켜짐 상태 유지), 판단 규칙은 그대로', () => {
    const seed = [b('a', '새 a'), b('b', '새 b'), b('new', '새 규칙')];
    const stored = [b('a', '옛 a', { enabled: false }), b('b', '판단이 고친 b', { createdBy: '2026-11-30' }), { ...b('j', '판단 규칙'), source: 'judgment' as const }];
    const r = mergeRules(seed, stored);
    expect(r.map((x) => `${x.id}:${x.then.note}:${x.enabled}`)).toEqual(['a:새 a:false', 'b:판단이 고친 b:true', 'new:새 규칙:true', 'j:판단 규칙:true']);
  });
});
