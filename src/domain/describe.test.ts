import { describe, expect, it } from 'vitest';
import { describeThen, describeWhen, ruleStatus } from './describe';
import { cfg } from './testutil';

const c = cfg();
const rule = (id: string) => c.rules.find((r) => r.id === id)!;

describe('규칙 설명', () => {
  it('params 참조를 값으로', () => {
    expect(describeWhen(rule('recovery-sleep').when, c.params)).toBe('수면 < 6');
    expect(describeThen(rule('recovery-sleep').then, c.params)).toBe('세트 -1, 여력 +1');
  });
  it('불리언·여러 조건', () => {
    expect(describeWhen(rule('overeat-next-day').when, c.params)).toBe('전날 kcal 초과 ≥ 500 그리고 모임일 아님');
    expect(describeThen(rule('weekly-stall').then, c.params)).toBe('목표 kcalRest -150');
  });
  it('안내만 있는 규칙', () => {
    expect(describeThen(rule('alcohol-recovery').then, c.params)).toBe('안내만');
  });
  it('상태', () => {
    expect(ruleStatus({ ...rule('protein-low'), until: '2026-12-01' }, '2026-12-02')).toBe('만료');
    expect(ruleStatus({ ...rule('protein-low'), enabled: false }, '2026-12-02')).toBe('꺼짐');
    expect(ruleStatus(rule('protein-low'), '2026-12-02')).toBe('활성');
  });
});
