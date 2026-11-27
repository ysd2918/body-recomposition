import type { Action, Cmp, CmpValue, ConditionField, ISODate, NumOrParam, Params, Rule, RuleStage, SessionType, TargetKey } from './types';

export type RuleContext = Partial<Record<ConditionField, number | string | boolean | null | undefined>>;

export interface ResolvedAction {
  setsDelta?: number;
  rirDelta?: number;
  loadPct?: number;
  swap?: Record<string, string>;
  session?: SessionType;
  defer?: boolean;
  kcalDelta?: number;
  proteinDelta?: number;
  stepsDelta?: number;
  targetDelta?: { key: TargetKey; delta: number };
  note?: string;
}

export interface Matched {
  rule: Rule;
  action: ResolvedAction;
}

export class ParamError extends Error {}

/** "$name" → params[name]. 숫자면 그대로 */
export function resolveNum(v: NumOrParam, params: Params): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.startsWith('$')) {
    const key = v.slice(1);
    if (!(key in params)) throw new ParamError(`모르는 params 참조: ${v}`);
    return params[key];
  }
  throw new ParamError(`숫자가 아닌 값: ${String(v)}`);
}

function resolveCmpValue(v: CmpValue, params: Params): CmpValue {
  if (typeof v === 'string' && v.startsWith('$')) return resolveNum(v, params);
  return v;
}

/** note 문구 안의 $name을 params 값으로 바꾼다 */
export function interpolate(text: string, params: Params): string {
  return text.replace(/\$([A-Za-z][A-Za-z0-9]*)/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

export function matchCmp(value: unknown, cmp: Cmp, params: Params): boolean {
  if (value === undefined || value === null) return false;
  for (const [op, raw] of Object.entries(cmp) as [keyof Cmp, CmpValue][]) {
    const target = resolveCmpValue(raw, params);
    if (op === 'eq') {
      if (value !== target) return false;
      continue;
    }
    if (typeof value !== 'number' || typeof target !== 'number') return false;
    if (op === 'lt' && !(value < target)) return false;
    if (op === 'lte' && !(value <= target)) return false;
    if (op === 'gt' && !(value > target)) return false;
    if (op === 'gte' && !(value >= target)) return false;
  }
  return true;
}

export function matchWhen(when: Rule['when'], ctx: RuleContext, params: Params): boolean {
  for (const [field, cmp] of Object.entries(when) as [ConditionField, Cmp][]) {
    if (!matchCmp(ctx[field], cmp, params)) return false;
  }
  return true;
}

export function isActive(rule: Rule, date: ISODate): boolean {
  return rule.enabled && (!rule.until || date <= rule.until);
}

export function activeRules(rules: Rule[], stage: RuleStage, date: ISODate, perExercise = false): Rule[] {
  return rules
    .filter((r) => r.stage === stage && isActive(r, date) && !!r.perExercise === perExercise)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

export function resolveAction(a: Action, params: Params): ResolvedAction {
  const out: ResolvedAction = {};
  if (a.setsDelta !== undefined) out.setsDelta = resolveNum(a.setsDelta, params);
  if (a.rirDelta !== undefined) out.rirDelta = resolveNum(a.rirDelta, params);
  if (a.loadPct !== undefined) out.loadPct = resolveNum(a.loadPct, params);
  if (a.kcalDelta !== undefined) out.kcalDelta = resolveNum(a.kcalDelta, params);
  if (a.proteinDelta !== undefined) out.proteinDelta = resolveNum(a.proteinDelta, params);
  if (a.stepsDelta !== undefined) out.stepsDelta = resolveNum(a.stepsDelta, params);
  if (a.targetDelta) out.targetDelta = { key: a.targetDelta.key, delta: resolveNum(a.targetDelta.delta, params) };
  if (a.swap) out.swap = { ...a.swap };
  if (a.session) out.session = a.session;
  if (a.defer) out.defer = true;
  if (a.note) out.note = interpolate(a.note, params);
  return out;
}

/** 근력 종목에만 의미 있는 동작인지 */
export function isExerciseOnly(a: ResolvedAction): boolean {
  const keys = Object.keys(a).filter((k) => k !== 'note');
  return keys.length > 0 && keys.every((k) => ['setsDelta', 'rirDelta', 'loadPct', 'swap', 'defer'].includes(k));
}

/**
 * priority 순으로 평가. 같은 group은 먼저 걸린 하나만.
 * relevant가 false인 동작(예: 휴식일의 세트 감소)은 적용하지 않고 group도 소모하지 않는다.
 */
export function evaluate(
  rules: Rule[],
  ctx: RuleContext,
  params: Params,
  relevant: (a: ResolvedAction) => boolean = () => true,
): { matched: Matched[]; errors: string[] } {
  const usedGroups = new Set<string>();
  const matched: Matched[] = [];
  const errors: string[] = [];
  for (const rule of rules) {
    if (rule.group && usedGroups.has(rule.group)) continue;
    try {
      if (!matchWhen(rule.when, ctx, params)) continue;
      const action = resolveAction(rule.then, params);
      if (!relevant(action)) continue;
      if (rule.group) usedGroups.add(rule.group);
      matched.push({ rule, action });
    } catch (e) {
      errors.push(`${rule.id}: ${(e as Error).message}`);
    }
  }
  return { matched, errors };
}
