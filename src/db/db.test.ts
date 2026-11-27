import { describe, expect, it } from 'vitest';
import { parseBackup } from './db';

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
