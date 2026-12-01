// 판단 기록: 파싱 → 검증 → 미리보기 → 적용 → 되돌리기 (SPEC §5.2)
// eval/Function 없이 정해진 키만 읽는다. 모르는 키·잘못된 값·안전 범위 위반은 항목별로 거부한다.

import { breaksConsecutive, checkTargetValue, isNoStrengthDate, isStrength } from './bounds';
import { addDays, isISODate, shortLabel } from './date';
import { buildPlan, overrideFor, strengthAtFactory, type PlanInput } from './plan';
import { resolveNum } from './rules';
import { SESSION_LABEL } from './schedule';
import { currentTarget, setTarget } from './review';
import {
  CONDITION_FIELDS,
  DAY_KEYS,
  SESSION_TYPES,
  TARGET_KEYS,
  type Action,
  type AppliedJudgment,
  type Config,
  type DayRecord,
  type Food,
  type ISODate,
  type JudgmentExercise,
  type JudgmentFood,
  type JudgmentIssue,
  type JudgmentRecord,
  type JudgmentTomorrow,
  type MealSlot,
  type ParamChange,
  type Params,
  type Plan,
  type Range,
  type RecordMap,
  type Rule,
  type RuleChange,
  type Settings,
  type TargetChange,
  type TargetKey,
  type UndoInfo,
} from './types';

const TOP_KEYS = ['bodyRecomp', 'date', 'summary', 'tomorrow', 'targets', 'params', 'rules', 'foods', 'memo'];
const TOMORROW_KEYS = ['type', 'equipment', 'exercises', 'kcal', 'proteinG', 'meals', 'note'];
const EX_KEYS = ['name', 'sets', 'reps', 'targetKg', 'rir'];
const MEAL_KEYS = ['slot', 'time', 'guide'];
const CHANGE_KEYS = ['key', 'value', 'reason'];
const RULE_KEYS = ['op', 'id', 'stage', 'priority', 'when', 'then', 'until', 'reason'];
const DISABLE_KEYS = ['op', 'id', 'reason'];
const ACTION_KEYS = ['setsDelta', 'rirDelta', 'loadPct', 'swap', 'session', 'defer', 'kcalDelta', 'proteinDelta', 'stepsDelta', 'targetDelta', 'note'];
const NUM_ACTION_KEYS = ['setsDelta', 'rirDelta', 'loadPct', 'kcalDelta', 'proteinDelta', 'stepsDelta'] as const;
const CMP_KEYS = ['lt', 'lte', 'gt', 'gte', 'eq'];
const FOOD_KEYS = ['name', 'serving', 'kcal', 'protein', 'carb', 'fat', 'sodiumMg'];
const STAGES = ['today', 'tomorrow', 'weekly'];

const BOOL_FIELDS = ['gym', 'gathering', 'prevMissedWorkout', 'allSetsHitWithRir2', 'strengthTrendDown'];
const ENUM_FIELDS: Record<string, readonly string[]> = {
  dayOfWeek: DAY_KEYS,
  session: SESSION_TYPES,
  equipment: ['gym', 'home', 'auto'],
  phase: ['return', 'build', 'peak'],
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isTime = (v: unknown): v is string => isStr(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const unknownKeys = (o: Obj, allowed: string[]) => Object.keys(o).filter((k) => !allowed.includes(k));
const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- 붙여넣기에서 JSON 찾기 ----------

/** ```json 블록을 찾는다. 여러 개면 bodyRecomp가 든 블록. 블록이 없으면 첫 { ~ 마지막 } */
export function extractJson(text: string): string | null {
  const blocks: { lang: string; body: string }[] = [];
  const re = /```([a-zA-Z]*)[^\S\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) blocks.push({ lang: m[1].toLowerCase(), body: m[2].trim() });
  if (blocks.length) {
    const withKey = blocks.filter((b) => b.body.includes('"bodyRecomp"'));
    const pick = withKey.at(-1) ?? blocks.find((b) => b.lang === 'json') ?? blocks[0];
    return pick.body;
  }
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  return a >= 0 && b > a ? text.slice(a, b + 1) : null;
}

// ---------- 검증 ----------

export type ParseResult = { ok: false; error: string } | { ok: true; record: JudgmentRecord; issues: JudgmentIssue[] };

function numOrParam(v: unknown, params: Params): string | null {
  if (isNum(v)) return null;
  if (isStr(v) && v.startsWith('$')) return v.slice(1) in params ? null : `모르는 params 참조 ${v}`;
  return `숫자 또는 "$이름"이어야 합니다 (받은 값: ${JSON.stringify(v)})`;
}

function validateWhen(when: unknown, params: Params): string[] {
  if (!isObj(when)) return ['when은 객체여야 합니다'];
  const errs: string[] = [];
  for (const [field, cmp] of Object.entries(when)) {
    if (!(CONDITION_FIELDS as readonly string[]).includes(field)) {
      errs.push(`모르는 조건 필드: ${field}`);
      continue;
    }
    if (!isObj(cmp) || !Object.keys(cmp).length) {
      errs.push(`${field}: 비교는 { "lt"|"lte"|"gt"|"gte"|"eq": 값 } 형식이어야 합니다`);
      continue;
    }
    const bad = unknownKeys(cmp, CMP_KEYS);
    if (bad.length) errs.push(`${field}: 모르는 비교 ${bad.join(', ')}`);
    for (const [op, val] of Object.entries(cmp)) {
      if (!CMP_KEYS.includes(op)) continue;
      if (BOOL_FIELDS.includes(field)) {
        if (op !== 'eq' || typeof val !== 'boolean') errs.push(`${field}는 { "eq": true|false }만 됩니다`);
      } else if (field in ENUM_FIELDS) {
        if (op !== 'eq' || !isStr(val) || !ENUM_FIELDS[field].includes(val)) errs.push(`${field}는 { "eq": ${ENUM_FIELDS[field].join('|')} }만 됩니다`);
      } else {
        const e = numOrParam(val, params);
        if (e) errs.push(`${field}.${op}: ${e}`);
      }
    }
  }
  return errs;
}

function validateThen(then: unknown, cfg: Config, params: Params): string[] {
  if (!isObj(then)) return ['then은 객체여야 합니다'];
  const errs: string[] = [];
  const bad = unknownKeys(then, ACTION_KEYS);
  if (bad.length) errs.push(`모르는 동작: ${bad.join(', ')}`);
  if (!Object.keys(then).some((k) => ACTION_KEYS.includes(k))) errs.push('then에 동작이 없습니다');
  for (const k of NUM_ACTION_KEYS) {
    if (then[k] === undefined) continue;
    const e = numOrParam(then[k], params);
    if (e) errs.push(`${k}: ${e}`);
  }
  if (then.swap !== undefined && (!isObj(then.swap) || !Object.entries(then.swap).every(([a, b]) => a.trim() && isStr(b) && b.trim()))) {
    errs.push('swap은 { "기존 종목": "새 종목" } 형식이어야 합니다');
  }
  if (then.session !== undefined && !(isStr(then.session) && (SESSION_TYPES as string[]).includes(then.session))) errs.push(`session은 ${SESSION_TYPES.join('|')} 중 하나여야 합니다`);
  if (then.defer !== undefined && then.defer !== true) errs.push('defer는 true만 됩니다');
  if (then.note !== undefined && !isStr(then.note)) errs.push('note는 문자열이어야 합니다');
  if (then.targetDelta !== undefined) {
    const td = then.targetDelta;
    if (!isObj(td) || unknownKeys(td, ['key', 'delta']).length || !(TARGET_KEYS as readonly unknown[]).includes(td.key)) errs.push('targetDelta는 { "key": 목표 키, "delta": 숫자 } 형식이어야 합니다');
    else {
      const e = numOrParam(td.delta, params);
      if (e) errs.push(`targetDelta.delta: ${e}`);
    }
  }
  if (!errs.length) errs.push(...actionBoundErrors(then as Action, cfg, params));
  return errs;
}

/** 규칙 하나의 setsDelta·loadPct가 안전 범위 안인지 */
function actionBoundErrors(a: Action, cfg: Config, params: Params): string[] {
  const errs: string[] = [];
  const b = cfg.bounds;
  try {
    if (a.setsDelta !== undefined) {
      const v = resolveNum(a.setsDelta, params);
      if (v < b.setsDelta[0] || v > b.setsDelta[1]) errs.push(`setsDelta ${v}는 안전 범위(${b.setsDelta[0]}~+${b.setsDelta[1]})를 벗어납니다`);
    }
    if (a.loadPct !== undefined) {
      const v = resolveNum(a.loadPct, params);
      if (v < b.loadPct[0] || v > b.loadPct[1]) errs.push(`loadPct ${v}는 안전 범위(${b.loadPct[0]}~+${b.loadPct[1]}%)를 벗어납니다`);
    }
  } catch (e) {
    errs.push((e as Error).message);
  }
  return errs;
}

function validateRir(v: unknown): Range | string {
  const ok = (n: unknown) => isNum(n) && n >= 0 && n <= 5;
  if (ok(v)) return [v as number, v as number];
  if (Array.isArray(v) && v.length === 2 && v.every(ok) && (v[0] as number) <= (v[1] as number)) return [v[0], v[1]] as Range;
  return 'rir는 0~5 숫자 또는 [최소, 최대]여야 합니다';
}

function validateTomorrow(t: unknown, date: ISODate, input: PlanInput): { value: JudgmentTomorrow | null; errors: string[] } {
  if (t === null || t === undefined) return { value: null, errors: [] };
  if (!isObj(t)) return { value: null, errors: ['tomorrow는 null 또는 객체여야 합니다'] };
  const { cfg } = input;
  const b = cfg.bounds;
  const errs: string[] = [];
  const bad = unknownKeys(t, TOMORROW_KEYS);
  if (bad.length) errs.push(`모르는 필드: ${bad.join(', ')}`);
  const out: JudgmentTomorrow = {};
  const day = addDays(date, 1);
  if (day < input.today) errs.push(`${shortLabel(day)}는 이미 지난 날이라 계획을 바꿀 수 없습니다`);

  if (t.type !== undefined) {
    if (isStr(t.type) && (SESSION_TYPES as string[]).includes(t.type)) out.type = t.type as JudgmentTomorrow['type'];
    else errs.push(`type은 ${SESSION_TYPES.join('|')} 중 하나여야 합니다`);
  }
  if (t.equipment !== undefined) {
    if (t.equipment === 'gym' || t.equipment === 'home' || t.equipment === 'auto') out.equipment = t.equipment;
    else errs.push('equipment는 gym|home|auto 중 하나여야 합니다');
  }
  if (t.exercises !== undefined) {
    if (!Array.isArray(t.exercises) || !t.exercises.length) errs.push('exercises는 종목 배열이어야 합니다');
    else {
      const list: JudgmentExercise[] = [];
      t.exercises.forEach((e, i) => {
        const p = `exercises[${i}]`;
        if (!isObj(e)) return errs.push(`${p}는 객체여야 합니다`);
        const bk = unknownKeys(e, EX_KEYS);
        if (bk.length) errs.push(`${p}: 모르는 필드 ${bk.join(', ')}`);
        if (!isStr(e.name) || !e.name.trim()) errs.push(`${p}: name이 없습니다`);
        if (!isNum(e.sets) || !Number.isInteger(e.sets)) errs.push(`${p}: sets는 정수여야 합니다`);
        else if (e.sets < b.setsRange[0] || e.sets > b.setsRange[1]) errs.push(`${p}: 세트 ${e.sets}는 안전 범위(${b.setsRange[0]}~${b.setsRange[1]}세트)를 벗어납니다`);
        const reps = isNum(e.reps) ? String(e.reps) : e.reps;
        if (!isStr(reps) || !reps.trim()) errs.push(`${p}: reps가 없습니다`);
        if (e.targetKg !== undefined && e.targetKg !== null && !(isNum(e.targetKg) && e.targetKg >= 0)) errs.push(`${p}: targetKg는 0 이상 숫자여야 합니다`);
        const rir = validateRir(e.rir);
        if (typeof rir === 'string') errs.push(`${p}: ${rir}`);
        if (isStr(e.name) && isNum(e.sets) && isStr(reps) && typeof rir !== 'string') {
          list.push({ name: e.name.trim(), sets: e.sets, reps: reps.trim(), targetKg: isNum(e.targetKg) ? e.targetKg : null, rir });
        }
      });
      out.exercises = list;
    }
  }
  if (t.kcal !== undefined) {
    const e = checkTargetValue('kcalTraining', t.kcal, b);
    if (e) errs.push(e.replace('kcalTraining', 'kcal'));
    else out.kcal = t.kcal as Range;
  }
  if (t.proteinG !== undefined) {
    const e = checkTargetValue('proteinG', t.proteinG, b);
    if (e) errs.push(e);
    else out.proteinG = t.proteinG as number;
  }
  if (t.meals !== undefined) {
    if (!Array.isArray(t.meals) || !t.meals.length) errs.push('meals는 끼니 배열이어야 합니다');
    else {
      const meals: MealSlot[] = [];
      t.meals.forEach((m, i) => {
        if (!isObj(m) || unknownKeys(m, MEAL_KEYS).length || !isStr(m.slot) || !isTime(m.time) || !isStr(m.guide)) {
          errs.push(`meals[${i}]는 { "slot", "time": "HH:MM", "guide" } 형식이어야 합니다`);
        } else meals.push({ slot: m.slot, time: m.time, guide: m.guide });
      });
      out.meals = meals;
    }
  }
  if (t.note !== undefined) {
    if (isStr(t.note)) out.note = t.note;
    else errs.push('note는 문자열이어야 합니다');
  }

  // 안전 범위: 근력 금지일·연속 3일
  if (!errs.length) {
    const ctx: PlanInput = { ...input, today: day > input.today ? day : input.today, judgments: (input.judgments ?? []).filter((j) => j.record.date !== date) };
    const appType = buildPlan(day, ctx).type;
    const type = out.type ?? appType;
    if (isStrength(type)) {
      if (isNoStrengthDate(day, b) || day > cfg.program.lastStrengthDate) errs.push(`${shortLabel(day)}는 근력운동 금지일입니다`);
      else if (breaksConsecutive(day, strengthAtFactory(day, ctx), b.maxConsecutiveStrengthDays, addDays)) errs.push(`${shortLabel(day)}에 근력을 넣으면 ${b.maxConsecutiveStrengthDays + 1}일 연속 근력이 됩니다`);
    } else if (out.exercises) errs.push(`${SESSION_LABEL[type]}에는 exercises를 줄 수 없습니다`);
  }
  if (!Object.keys(out).length && !errs.length) errs.push('tomorrow에 바꿀 필드가 없습니다 (그대로 두려면 null)');
  return errs.length ? { value: null, errors: errs } : { value: out, errors: [] };
}

function validateTarget(x: unknown, cfg: Config): TargetChange | string {
  if (!isObj(x)) return '{ "key", "value", "reason" } 형식이어야 합니다';
  const bad = unknownKeys(x, CHANGE_KEYS);
  if (bad.length) return `모르는 필드: ${bad.join(', ')}`;
  if (!(TARGET_KEYS as readonly unknown[]).includes(x.key)) return `모르는 목표 키: ${String(x.key)}`;
  const e = checkTargetValue(x.key as TargetKey, x.value, cfg.bounds);
  if (e) return e;
  if (!isStr(x.reason) || !x.reason.trim()) return 'reason이 없습니다';
  return { key: x.key as TargetKey, value: x.value as number | Range, reason: x.reason };
}

function validateParam(x: unknown, params: Params, cfg: Config): ParamChange | string {
  if (!isObj(x)) return '{ "key", "value", "reason" } 형식이어야 합니다';
  const bad = unknownKeys(x, CHANGE_KEYS);
  if (bad.length) return `모르는 필드: ${bad.join(', ')}`;
  if (!isStr(x.key) || !(x.key in params)) return `모르는 params 이름: ${String(x.key)}`;
  if (!isNum(x.value)) return `${x.key}는 숫자여야 합니다`;
  const cur = params[x.key];
  if (cur < 0 && x.value >= 0) return `${x.key}는 감소를 뜻해 음수여야 합니다`;
  if (cur > 0 && x.value <= 0) return `${x.key}는 0보다 커야 합니다`;
  if (!isStr(x.reason) || !x.reason.trim()) return 'reason이 없습니다';
  // 이 값을 쓰는 규칙이 안전 범위를 넘지 않는지
  const next = { ...params, [x.key]: x.value };
  for (const r of cfg.rules) {
    const errs = actionBoundErrors(r.then, cfg, next);
    if (errs.length) return `${r.id} 규칙에서 ${errs[0]}`;
  }
  return { key: x.key, value: x.value, reason: x.reason };
}

/** 규칙 변경 하나를 검증하고 적용한 규칙 목록을 돌려준다 */
function validateRule(x: unknown, rules: Rule[], date: ISODate, cfg: Config, params: Params): { change: RuleChange; rules: Rule[] } | string {
  if (!isObj(x)) return '규칙 변경은 객체여야 합니다';
  const op = x.op;
  if (op !== 'add' && op !== 'update' && op !== 'disable') return `op는 add|update|disable 중 하나여야 합니다 (받은 값: ${JSON.stringify(op)})`;
  if (!isStr(x.id) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(x.id)) return 'id는 영문·숫자·-·_ 48자 이내여야 합니다';
  const id = x.id;
  const bad = unknownKeys(x, op === 'disable' ? DISABLE_KEYS : RULE_KEYS);
  if (bad.length) return `모르는 필드: ${bad.join(', ')}`;
  const idx = rules.findIndex((r) => r.id === id);
  if (op === 'add' && idx >= 0) return `이미 있는 규칙 id ${id} (바꾸려면 update)`;
  if (op !== 'add' && idx < 0) return `없는 규칙 id ${id}`;
  if (x.reason !== undefined && !isStr(x.reason)) return 'reason은 문자열이어야 합니다';

  if (op === 'disable') {
    const next = rules.map((r, i) => (i === idx ? { ...r, enabled: false } : r));
    return { change: { op, id, ...(isStr(x.reason) ? { reason: x.reason } : {}) }, rules: next };
  }
  const errs: string[] = [];
  if (op === 'add') {
    for (const k of ['stage', 'priority', 'when', 'then', 'reason']) if (x[k] === undefined) errs.push(`${k}가 없습니다`);
  } else if (!['stage', 'priority', 'when', 'then', 'until', 'reason'].some((k) => x[k] !== undefined)) errs.push('바꿀 필드가 없습니다');
  if (x.stage !== undefined && !(isStr(x.stage) && STAGES.includes(x.stage))) errs.push('stage는 today|tomorrow|weekly 중 하나여야 합니다');
  if (x.priority !== undefined && !isNum(x.priority)) errs.push('priority는 숫자여야 합니다');
  if (x.when !== undefined) errs.push(...validateWhen(x.when, params));
  if (x.then !== undefined) errs.push(...validateThen(x.then, cfg, params));
  if (x.until !== undefined && x.until !== null) {
    if (!isISODate(x.until)) errs.push('until은 YYYY-MM-DD여야 합니다');
    else if (x.until < date) errs.push(`until ${x.until}가 이미 지났습니다`);
  }
  if (op === 'add' && x.until === null) errs.push('until은 날짜이거나 빼야 합니다');
  if (errs.length) return errs.join(' / ');

  const change: RuleChange = { op, id };
  for (const k of ['stage', 'priority', 'when', 'then', 'until', 'reason'] as const) if (x[k] !== undefined) (change as unknown as Obj)[k] = structuredClone(x[k]);

  let rule: Rule;
  if (op === 'add') {
    rule = { id, source: 'judgment', stage: change.stage!, priority: change.priority!, when: change.when!, then: change.then!, enabled: true, reason: change.reason!, createdBy: date };
    if (change.until) rule.until = change.until;
    if (rule.stage === 'weekly' && !rule.then.targetDelta && !rule.then.note) return 'weekly 규칙은 targetDelta나 note가 있어야 합니다';
    return { change, rules: [...rules, rule] };
  }
  rule = { ...rules[idx], createdBy: date };
  if (change.stage) rule.stage = change.stage;
  if (change.priority !== undefined) rule.priority = change.priority;
  if (change.when) rule.when = change.when;
  if (change.then) rule.then = change.then;
  if (change.reason !== undefined) rule.reason = change.reason;
  if (change.until === null) delete rule.until;
  else if (change.until) rule.until = change.until;
  return { change, rules: rules.map((r, i) => (i === idx ? rule : r)) };
}

export function validateFood(x: unknown): JudgmentFood | string {
  if (!isObj(x)) return '음식은 객체여야 합니다';
  const bad = unknownKeys(x, FOOD_KEYS);
  if (bad.length) return `모르는 필드: ${bad.join(', ')}`;
  if (!isStr(x.name) || !x.name.trim()) return 'name이 없습니다';
  if (!isStr(x.serving) || !x.serving.trim()) return 'serving이 없습니다';
  const limits: Record<string, number> = { kcal: 3000, protein: 200, carb: 400, fat: 200 };
  for (const [k, max] of Object.entries(limits)) {
    const v = x[k];
    if (!isNum(v) || v < 0 || v > max) return `${k}는 0~${max} 숫자여야 합니다`;
  }
  // 나트륨은 기록하지 않는다. 주면 받아만 두고 쓰지 않음
  if (x.sodiumMg !== undefined && !(isNum(x.sodiumMg) && x.sodiumMg >= 0)) return 'sodiumMg는 0 이상 숫자여야 합니다 (생략 가능)';
  return { name: x.name.trim(), serving: x.serving.trim(), kcal: x.kcal as number, protein: x.protein as number, carb: x.carb as number, fat: x.fat as number };
}

/**
 * 붙여넣은 텍스트를 판단 기록으로 읽는다.
 * 형식 자체가 틀리면 ok:false. 항목별 문제는 issues로 돌려주고 그 항목은 record에서 뺀다.
 */
export function parseJudgment(text: string, input: PlanInput): ParseResult {
  const json = extractJson(text);
  if (!json) return { ok: false, error: '판단 기록 JSON(```json 코드블록)을 찾지 못했어요' };
  let j: unknown;
  try {
    j = JSON.parse(json);
  } catch (e) {
    return { ok: false, error: `JSON 형식 오류: ${(e as Error).message}` };
  }
  if (!isObj(j)) return { ok: false, error: '판단 기록은 { } 객체여야 합니다' };
  if (j.bodyRecomp !== 1) return { ok: false, error: `"bodyRecomp": 1 이 없습니다 (받은 값: ${JSON.stringify(j.bodyRecomp)})` };
  const bad = unknownKeys(j, TOP_KEYS);
  if (bad.length) return { ok: false, error: `모르는 키: ${bad.join(', ')}` };
  if (!isISODate(j.date)) return { ok: false, error: 'date는 YYYY-MM-DD 날짜여야 합니다' };
  if (j.date > input.today) return { ok: false, error: `date ${j.date}가 오늘(${input.today})보다 뒤입니다` };
  if (!isStr(j.summary) || !j.summary.trim()) return { ok: false, error: 'summary가 없습니다' };
  for (const k of ['targets', 'params', 'rules', 'foods'] as const) {
    if (j[k] !== undefined && !Array.isArray(j[k])) return { ok: false, error: `${k}는 배열이어야 합니다 (없으면 [])` };
  }
  const date = j.date;
  const { cfg } = input;
  const issues: JudgmentIssue[] = [];
  const record: JudgmentRecord = { date, summary: j.summary.trim(), tomorrow: null, targets: [], params: [], rules: [], foods: [], memo: '' };

  const tm = validateTomorrow(j.tomorrow, date, input);
  record.tomorrow = tm.value;
  for (const m of tm.errors) issues.push({ section: 'tomorrow', index: null, label: `내일 계획 (${shortLabel(addDays(date, 1))})`, message: m });

  ((j.targets as unknown[]) ?? []).forEach((x, i) => {
    const r = validateTarget(x, cfg);
    const label = `목표 ${isObj(x) && isStr(x.key) ? x.key : `#${i + 1}`}`;
    if (typeof r === 'string') issues.push({ section: 'targets', index: i, label, message: r });
    else if (record.targets.some((t) => t.key === r.key)) issues.push({ section: 'targets', index: i, label, message: '같은 키가 두 번 나옵니다' });
    else record.targets.push(r);
  });

  let params = { ...cfg.params };
  ((j.params as unknown[]) ?? []).forEach((x, i) => {
    const r = validateParam(x, params, cfg);
    const label = `params ${isObj(x) && isStr(x.key) ? x.key : `#${i + 1}`}`;
    if (typeof r === 'string') issues.push({ section: 'params', index: i, label, message: r });
    else {
      record.params.push(r);
      params = { ...params, [r.key]: r.value };
    }
  });

  let rules = cfg.rules;
  ((j.rules as unknown[]) ?? []).forEach((x, i) => {
    const r = validateRule(x, rules, date, cfg, params);
    const label = `규칙 ${isObj(x) && isStr(x.op) ? x.op : '?'} ${isObj(x) && isStr(x.id) ? x.id : `#${i + 1}`}`;
    if (typeof r === 'string') issues.push({ section: 'rules', index: i, label, message: r });
    else {
      record.rules.push(r.change);
      rules = r.rules;
    }
  });

  ((j.foods as unknown[]) ?? []).forEach((x, i) => {
    const r = validateFood(x);
    const label = `음식 ${isObj(x) && isStr(x.name) ? x.name : `#${i + 1}`}`;
    if (typeof r === 'string') issues.push({ section: 'foods', index: i, label, message: r });
    else record.foods.push(r);
  });

  if (j.memo !== undefined && j.memo !== null) {
    if (isStr(j.memo)) record.memo = j.memo.trim();
    else issues.push({ section: 'memo', index: null, label: '코치 메모', message: 'memo는 문자열이어야 합니다' });
  }
  return { ok: true, record, issues };
}

// ---------- 적용할 변경 계산 ----------

export interface JudgmentState {
  cfg: Config;
  customFoods: Food[];
  records: RecordMap;
}

export interface ChangeLine {
  section: '목표' | 'params' | '규칙' | '음식' | '미분석 채움' | '내일 계획' | '코치 메모';
  label: string;
  before: string;
  after: string;
}

export interface ChangeSet {
  settings: Settings;
  params: Params;
  rules: Rule[];
  foodsPut: Food[];
  foodsDelete: string[];
  days: DayRecord[];
  undo: UndoInfo;
  lines: ChangeLine[];
  skipped: string[];
}

const fmtVal = (v: number | Range | null | undefined) => (v === null || v === undefined ? '—' : Array.isArray(v) ? `${v[0]}~${v[1]}` : String(v));
const normName = (s: string) => s.replace(/\s+/g, '');

export function describeRule(r: Rule | null): string {
  if (!r) return '없음';
  const parts = [`${r.stage}`, `p${r.priority}`, `조건 ${JSON.stringify(r.when)}`, `동작 ${JSON.stringify(r.then)}`];
  if (r.until) parts.push(`~${r.until}`);
  if (!r.enabled) parts.push('꺼짐');
  return parts.join(' · ');
}

export function foodIdFor(name: string): string {
  return `my-${normName(name)}`;
}

/** 검증된 판단 기록을 지금 상태에 적용했을 때의 새 상태와 되돌리기 정보 */
export function computeChanges(record: JudgmentRecord, state: JudgmentState): ChangeSet {
  const { cfg } = state;
  const undo: UndoInfo = { targets: [], params: [], rules: [], foods: [], fills: [] };
  const lines: ChangeLine[] = [];

  let settings = cfg.settings;
  for (const t of record.targets) {
    const before = currentTarget(settings, t.key);
    if (sameJSON(before, t.value)) continue;
    settings = setTarget(settings, t.key, t.value);
    undo.targets.push({ key: t.key, before, after: t.value });
    lines.push({ section: '목표', label: t.key, before: fmtVal(before), after: `${fmtVal(t.value)} (${t.reason})` });
  }

  const params = { ...cfg.params };
  for (const p of record.params) {
    const before = params[p.key];
    if (before === p.value) continue;
    params[p.key] = p.value;
    undo.params.push({ key: p.key, before, after: p.value });
    lines.push({ section: 'params', label: p.key, before: String(before), after: `${p.value} (${p.reason})` });
  }

  let rules = cfg.rules;
  for (const c of record.rules) {
    const r = validateRule(c, rules, record.date, { ...cfg, params }, params);
    if (typeof r === 'string') continue; // 이미 검증됨
    const before = rules.find((x) => x.id === c.id) ?? null;
    const after = r.rules.find((x) => x.id === c.id) ?? null;
    rules = r.rules;
    undo.rules.push({ id: c.id, before, after });
    const label = `${c.op === 'add' ? '추가' : c.op === 'update' ? '수정' : '끄기'} ${c.id}`;
    lines.push({ section: '규칙', label, before: describeRule(before), after: describeRule(after) + (c.reason ? ` (${c.reason})` : '') });
  }

  const foodsPut: Food[] = [];
  for (const f of record.foods) {
    const before = state.customFoods.find((x) => normName(x.name) === normName(f.name)) ?? null;
    const after: Food = { id: before?.id ?? foodIdFor(f.name), ...f, sodiumMg: 0, category: '내 음식', custom: true };
    if (before && sameJSON(before, after)) continue;
    foodsPut.push(after);
    undo.foods.push({ name: f.name, before, after });
    lines.push({
      section: '음식',
      label: f.name,
      before: before ? `${before.kcal}kcal` : '없음',
      after: `${f.serving} ${f.kcal}kcal · 단백질 ${f.protein}g · 탄 ${f.carb}g · 지 ${f.fat}g`,
    });
  }

  // 같은 이름의 미분석 항목 채우기
  const filled = fillUnanalyzed(state.records, foodsPut);
  const days = filled.days;
  undo.fills.push(...filled.fills);
  lines.push(...filled.lines);

  if (record.memo) lines.push({ section: '코치 메모', label: shortLabel(addDays(record.date, 1)), before: '', after: record.memo });

  return { settings, params, rules, foodsPut, foodsDelete: [], days, undo, lines, skipped: [] };
}

/** foods와 이름이 같은(공백 무시) 미분석 항목을 모든 날짜에서 채운다 */
export function fillUnanalyzed(records: RecordMap, foods: Food[]): { days: DayRecord[]; fills: UndoInfo['fills']; lines: ChangeLine[] } {
  const days: DayRecord[] = [];
  const fills: UndoInfo['fills'] = [];
  const lines: ChangeLine[] = [];
  if (!foods.length) return { days, fills, lines };
  const byName = new Map(foods.map((f) => [normName(f.name), f]));
  for (const d of Object.keys(records).sort()) {
    const rec = records[d];
    let changed: DayRecord | null = null;
    rec.log.meals.forEach((m, mi) =>
      m.items.forEach((it, ii) => {
        const f = it.unanalyzed ? byName.get(normName(it.name)) : undefined;
        if (!f) return;
        changed ??= structuredClone(rec);
        const after = { ...it, foodId: f.id, unanalyzed: false };
        changed.log.meals[mi].items[ii] = after;
        fills.push({ date: d, meal: mi, item: ii, before: it, after });
        lines.push({ section: '미분석 채움', label: `${shortLabel(d)} ${m.slot}`, before: `${it.name} (미분석)`, after: `${f.name} ${it.qty}인분` });
      }),
    );
    if (changed) days.push(changed);
  }
  return { days, fills, lines };
}

// ---------- 내일 계획 비교 ----------

function exLine(e: Plan['exercises'][number]): string {
  const rir = e.rir[0] === e.rir[1] ? `${e.rir[0]}` : `${e.rir[0]}~${e.rir[1]}`;
  return `${e.sets}×${e.reps}${e.targetKg !== null ? ` ${e.targetKg}kg` : ''} RIR ${rir}`;
}

export function planDiff(before: Plan, after: Plan): ChangeLine[] {
  const out: ChangeLine[] = [];
  const push = (label: string, b: string, a: string) => b !== a && out.push({ section: '내일 계획', label, before: b, after: a });
  push('유형', SESSION_LABEL[before.type], SESSION_LABEL[after.type]);
  push('장비', before.equipment, after.equipment);
  push('운동 시각', before.workoutTime ?? '—', after.workoutTime ?? '—');
  const names = [...new Set([...before.exercises.map((e) => e.name), ...after.exercises.map((e) => e.name)])];
  for (const n of names) {
    const b = before.exercises.find((e) => e.name === n);
    const a = after.exercises.find((e) => e.name === n);
    push(n, b ? exLine(b) : '없음', a ? exLine(a) : '없음');
  }
  push('칼로리', fmtVal(before.nutrition.kcal), fmtVal(after.nutrition.kcal));
  push('단백질', `${before.nutrition.proteinG}g`, `${after.nutrition.proteinG}g`);
  push('식사', before.meals.map((m) => `${m.time} ${m.slot}`).join(', '), after.meals.map((m) => `${m.time} ${m.slot}`).join(', '));
  const newNotes = after.notes.filter((n) => !before.notes.includes(n));
  if (newNotes.length) out.push({ section: '내일 계획', label: '메모', before: '', after: newNotes.join(' / ') });
  return out;
}

/** 이 판단 기록이 적용된 것처럼 만든 임시 기록 */
export function draftApplied(record: JudgmentRecord, raw: string, excluded: JudgmentIssue[], undo: UndoInfo, appliedAt: string): AppliedJudgment {
  return { id: `${record.date}-${appliedAt}`, date: record.date, appliedAt, raw, record, excluded, undo, revertedAt: null };
}

export interface Preview {
  changes: ChangeSet;
  planBefore: Plan;
  planAfter: Plan;
  lines: ChangeLine[];
  applied: AppliedJudgment;
}

/** 미리보기: 상태 변경 + 내일 계획 전·후 */
export function previewJudgment(record: JudgmentRecord, raw: string, excluded: JudgmentIssue[], input: PlanInput, customFoods: Food[], appliedAt: string): Preview {
  const changes = computeChanges(record, { cfg: input.cfg, customFoods, records: input.records });
  const applied = draftApplied(record, raw, excluded, changes.undo, appliedAt);
  const day = addDays(record.date, 1);
  const today = day > input.today ? day : input.today;
  const planBefore = buildPlan(day, { ...input, today });
  const cfgAfter: Config = { ...input.cfg, settings: changes.settings, params: changes.params, rules: changes.rules };
  const records = { ...input.records };
  for (const d of changes.days) records[d.date] = d;
  const planAfter = buildPlan(day, { ...input, cfg: cfgAfter, records, today, judgments: [...(input.judgments ?? []), applied] });
  return { changes, planBefore, planAfter, lines: [...changes.lines, ...planDiff(planBefore, planAfter)], applied };
}

// ---------- 되돌리기 ----------

/**
 * 판단 기록 하나를 되돌린다. 그 뒤에 다른 판단·설정 변경으로 값이 바뀐 항목은 덮어쓰지 않고 skipped에 적는다.
 * 내일 계획 덮어쓰기와 코치 메모는 revertedAt 표시로 꺼진다.
 */
export function revertChanges(j: AppliedJudgment, state: JudgmentState): ChangeSet {
  const { cfg } = state;
  const skipped: string[] = [];
  const lines: ChangeLine[] = [];
  let settings = cfg.settings;
  for (const t of [...j.undo.targets].reverse()) {
    const cur = currentTarget(settings, t.key);
    if (!sameJSON(cur, t.after)) {
      skipped.push(`목표 ${t.key}는 이후 ${fmtVal(cur)}로 바뀌어 그대로 둠`);
      continue;
    }
    settings = setTarget(settings, t.key, t.before);
    lines.push({ section: '목표', label: t.key, before: fmtVal(t.after), after: fmtVal(t.before) });
  }
  const params = { ...cfg.params };
  for (const p of [...j.undo.params].reverse()) {
    if (params[p.key] !== p.after) {
      skipped.push(`params ${p.key}는 이후 ${params[p.key]}로 바뀌어 그대로 둠`);
      continue;
    }
    params[p.key] = p.before;
    lines.push({ section: 'params', label: p.key, before: String(p.after), after: String(p.before) });
  }
  let rules = [...cfg.rules];
  for (const r of [...j.undo.rules].reverse()) {
    const idx = rules.findIndex((x) => x.id === r.id);
    const cur = idx >= 0 ? rules[idx] : null;
    if (!sameJSON(cur, r.after)) {
      skipped.push(`규칙 ${r.id}는 이후 바뀌어 그대로 둠`);
      continue;
    }
    if (r.before === null) rules = rules.filter((x) => x.id !== r.id);
    else if (idx >= 0) rules[idx] = r.before;
    else rules.push(r.before);
    lines.push({ section: '규칙', label: r.id, before: describeRule(r.after), after: describeRule(r.before) });
  }
  const foodsPut: Food[] = [];
  const foodsDelete: string[] = [];
  for (const f of [...j.undo.foods].reverse()) {
    const cur = state.customFoods.find((x) => x.id === f.after.id) ?? null;
    if (!sameJSON(cur, f.after)) {
      skipped.push(`음식 ${f.name}은 이후 바뀌어 그대로 둠`);
      continue;
    }
    if (f.before) foodsPut.push(f.before);
    else foodsDelete.push(f.after.id);
    lines.push({ section: '음식', label: f.name, before: '추가됨', after: f.before ? '이전 값' : '삭제' });
  }
  const changed = new Map<ISODate, DayRecord>();
  for (const f of [...j.undo.fills].reverse()) {
    const rec = changed.get(f.date) ?? (state.records[f.date] ? structuredClone(state.records[f.date]) : null);
    const cur = rec?.log.meals[f.meal]?.items[f.item];
    if (!rec || !sameJSON(cur, f.after)) {
      skipped.push(`${shortLabel(f.date)} ${f.before.name} 항목은 이후 바뀌어 그대로 둠`);
      continue;
    }
    rec.log.meals[f.meal].items[f.item] = f.before;
    changed.set(f.date, rec);
    lines.push({ section: '미분석 채움', label: `${shortLabel(f.date)} ${f.before.name}`, before: '채움', after: '미분석' });
  }
  return { settings, params, rules, foodsPut, foodsDelete, days: [...changed.values()], undo: j.undo, lines, skipped };
}

// ---------- 조회 ----------

const live = (js: AppliedJudgment[] | undefined) => (js ?? []).filter((j) => !j.revertedAt).sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));

export { overrideFor };

/** 오늘 화면 코치 메모: 어제 날짜 판단 기록의 memo */
export function coachMemo(today: ISODate, judgments: AppliedJudgment[] | undefined): AppliedJudgment | null {
  const prev = addDays(today, -1);
  return live(judgments).find((j) => j.record.date === prev && j.record.memo) ?? null;
}

/** 판단이 바꾼 것 한 줄 요약 (상담 메시지·이력용) */
export function changeSummary(j: AppliedJudgment): string[] {
  const out: string[] = [];
  for (const t of j.undo.targets) out.push(`${t.key} ${fmtVal(t.before)}→${fmtVal(t.after)}`);
  for (const p of j.undo.params) out.push(`${p.key} ${p.before}→${p.after}`);
  for (const r of j.undo.rules) out.push(`규칙 ${r.before === null ? '추가' : r.after?.enabled === false && r.before.enabled ? '끄기' : '수정'} ${r.id}`);
  if (j.undo.foods.length) out.push(`음식 ${j.undo.foods.map((f) => f.name).join(', ')}`);
  if (j.record.tomorrow) out.push(`${shortLabel(addDays(j.record.date, 1))} 계획 덮어씀 (${Object.keys(j.record.tomorrow).join(', ')})`);
  return out;
}
