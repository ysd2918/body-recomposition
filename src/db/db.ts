import Dexie, { type Table } from 'dexie';
import { configFromSeed, seed } from '../data/seed';
import { nowSeoulISO } from '../domain/date';
import { emptyRecord } from '../domain/history';
import type { PlanInput } from '../domain/plan';
import { closeDay } from '../domain/review';
import { buildPlan } from '../domain/plan';
import type { ChangeSet } from '../domain/judgment';
import type { AppliedJudgment, Config, DayRecord, Food, Gathering, ISODate, Params, Rule, Settings } from '../domain/types';

import { type MetaRow, type SyncData, type Tombstone } from './merge';
export type { MetaRow };

export type JudgmentRow = AppliedJudgment;

class AppDB extends Dexie {
  days!: Table<DayRecord, string>;
  meta!: Table<MetaRow, string>;
  foods!: Table<Food, string>;
  judgments!: Table<JudgmentRow, string>;
  deleted!: Table<Tombstone, string>;
  constructor() {
    super('body-recomposition');
    this.version(1).stores({ days: 'date', meta: 'key', foods: 'id', judgments: 'id, date' });
    this.version(2).stores({ days: 'date', meta: 'key', foods: 'id', judgments: 'id, date', deleted: 'key' });
  }
}

export const db = new AppDB();

// ---------- 변경 알림 (자동 동기화용) ----------

type Listener = (urgent: boolean) => void;
const listeners = new Set<Listener>();
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** 사용자가 데이터를 바꿨다. urgent면 바로 동기화 (마감·판단 적용) */
export function localChanged(urgent = false): void {
  for (const fn of listeners) fn(urgent);
}

// 사용자가 바꿀 수 있는 설정 묶음. 나머지(program, sessions, bounds 등)는 seed가 기준.
export type MetaKey = 'settings' | 'params' | 'rules' | 'gatherings';

/**
 * 저장된 규칙 목록에 앱이 새로 낸 기본 규칙을 합친다.
 * - 저장본에 없는 기본 규칙은 추가
 * - 판단 기록이 건드리지 않은 기본 규칙(createdBy 없음)은 새 내용으로 바꾸되 켜짐·꺼짐은 유지
 * - 판단 기록이 추가·수정한 규칙은 그대로
 */
export function mergeRules(seedRules: Rule[], stored: Rule[]): Rule[] {
  const byId = new Map(stored.map((r) => [r.id, r]));
  const seedIds = new Set(seedRules.map((r) => r.id));
  const out = seedRules.map((sr) => {
    const s = byId.get(sr.id);
    if (!s) return sr;
    if (s.source === 'builtin' && !s.createdBy) return { ...sr, enabled: s.enabled };
    return s;
  });
  return [...out, ...stored.filter((r) => !seedIds.has(r.id))];
}

export function configFromMeta(meta: MetaRow[]): Config {
  const c = configFromSeed();
  const m = new Map(meta.map((r) => [r.key, r.value]));
  if (m.has('settings')) c.settings = { ...c.settings, ...(m.get('settings') as Settings) };
  if (m.has('params')) c.params = { ...c.params, ...(m.get('params') as Params) };
  if (m.has('rules')) c.rules = mergeRules(c.rules, m.get('rules') as Rule[]);
  if (m.has('gatherings')) c.gatherings = m.get('gatherings') as Gathering[];
  return c;
}

export async function setMeta(key: MetaKey, value: unknown): Promise<void> {
  await db.meta.put({ key, value: structuredClone(value), updatedAt: nowSeoulISO() });
  localChanged();
}

export async function updateDay(date: ISODate, fn: (r: DayRecord) => DayRecord | void): Promise<void> {
  await db.transaction('rw', db.days, async () => {
    const cur = (await db.days.get(date)) ?? emptyRecord(date);
    const copy = structuredClone(cur);
    const next = fn(copy) ?? copy;
    next.updatedAt = nowSeoulISO();
    await db.days.put(next);
  });
  localChanged();
}

/** 계획 스냅샷은 사용자 편집이 아니라 updatedAt을 건드리지 않는다 */
export async function savePlanSnapshot(date: ISODate, plan: DayRecord['plan']): Promise<void> {
  await db.transaction('rw', db.days, async () => {
    const cur = (await db.days.get(date)) ?? emptyRecord(date);
    await db.days.put({ ...cur, plan });
  });
}

// ---------- 판단 기록 ----------

async function writeChanges(ch: ChangeSet, cfg: Config): Promise<void> {
  const now = nowSeoulISO();
  if (JSON.stringify(ch.settings) !== JSON.stringify(cfg.settings)) await db.meta.put({ key: 'settings', value: structuredClone(ch.settings), updatedAt: now });
  if (JSON.stringify(ch.params) !== JSON.stringify(cfg.params)) await db.meta.put({ key: 'params', value: structuredClone(ch.params), updatedAt: now });
  if (JSON.stringify(ch.rules) !== JSON.stringify(cfg.rules)) await db.meta.put({ key: 'rules', value: structuredClone(ch.rules), updatedAt: now });
  if (ch.foodsPut.length) await db.foods.bulkPut(ch.foodsPut.map((f) => ({ ...structuredClone(f), updatedAt: now })));
  if (ch.foodsDelete.length) {
    await db.foods.bulkDelete(ch.foodsDelete);
    await db.deleted.bulkPut(ch.foodsDelete.map((id) => ({ key: `food:${id}`, at: now })));
  }
  if (ch.days.length) await db.days.bulkPut(ch.days.map((d) => ({ ...structuredClone(d), updatedAt: now })));
}

const ALL = () => [db.days, db.meta, db.foods, db.judgments, db.deleted];

/** 판단 기록 적용: 설정·규칙·음식·기록 변경과 판단 기록 저장을 한 번에 */
export async function applyJudgment(j: AppliedJudgment, ch: ChangeSet, cfg: Config): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await writeChanges(ch, cfg);
    await db.judgments.put(structuredClone(j));
  });
  localChanged(true);
}

export async function revertJudgment(j: AppliedJudgment, ch: ChangeSet, cfg: Config): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await writeChanges(ch, cfg);
    await db.judgments.put({ ...structuredClone(j), revertedAt: nowSeoulISO(), revertSkipped: ch.skipped });
  });
  localChanged(true);
}

// ---------- 내 음식 ----------

/** 내 음식 저장. 같은 이름의 미분석 기록도 채운다 */
export async function saveMyFood(food: Food, fills: DayRecord[]): Promise<void> {
  const now = nowSeoulISO();
  await db.transaction('rw', [db.foods, db.days, db.deleted], async () => {
    await db.foods.put({ ...structuredClone(food), custom: true, updatedAt: now });
    await db.deleted.delete(`food:${food.id}`);
    if (fills.length) await db.days.bulkPut(fills.map((d) => ({ ...structuredClone(d), updatedAt: now })));
  });
  localChanged();
}

export async function deleteMyFood(id: string): Promise<void> {
  await db.transaction('rw', [db.foods, db.deleted], async () => {
    await db.foods.delete(id);
    await db.deleted.put({ key: `food:${id}`, at: nowSeoulISO() });
  });
  localChanged();
}

// ---------- 동기화 데이터 ----------

export async function exportSync(): Promise<SyncData> {
  const [days, meta, foods, judgments, deleted] = await Promise.all([db.days.toArray(), db.meta.toArray(), db.foods.toArray(), db.judgments.toArray(), db.deleted.toArray()]);
  return { app: 'body-recomposition', version: 1, days, meta, foods, judgments, deleted };
}

const newer = (cur: string | undefined, next: string | undefined) => (next ?? '') >= (cur ?? '');

/** 병합 결과를 이 기기에 쓴다. 동기화 중에 사용자가 더 최근에 고친 항목은 건드리지 않는다 */
export async function writeMerged(t: import('./merge').MergeResult['toLocal']): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    for (const d of t.days) {
      const cur = await db.days.get(d.date);
      if (!cur || newer(cur.updatedAt, d.updatedAt)) await db.days.put({ ...d, plan: cur?.plan ?? d.plan });
    }
    for (const m of t.meta) {
      const cur = await db.meta.get(m.key);
      if (!cur || newer(cur.updatedAt, m.updatedAt)) await db.meta.put(m);
    }
    for (const f of t.foods) {
      const cur = await db.foods.get(f.id);
      if (!cur || newer(cur.updatedAt, f.updatedAt)) await db.foods.put(f);
    }
    for (const j of t.judgments) await db.judgments.put(j);
    if (t.deleted.length) await db.deleted.bulkPut(t.deleted);
    if (t.deleteFoods.length) await db.foods.bulkDelete(t.deleteFoods);
  });
}

// ---------- 백업 ----------

export interface BackupFile {
  app: 'body-recomposition';
  version: 1;
  exportedAt: string;
  days: DayRecord[];
  meta: MetaRow[];
  foods: Food[];
  judgments: JudgmentRow[];
}

export async function exportAll(): Promise<BackupFile> {
  const [days, meta, foods, judgments] = await Promise.all([db.days.toArray(), db.meta.toArray(), db.foods.toArray(), db.judgments.toArray()]);
  // 토큰은 localStorage에만 있고 여기에는 들어가지 않는다
  return { app: 'body-recomposition', version: 1, exportedAt: nowSeoulISO(), days, meta, foods, judgments };
}

export function parseBackup(text: string): { ok: true; data: BackupFile } | { ok: false; error: string } {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 형식이 아닙니다' };
  }
  const o = j as Partial<BackupFile>;
  if (!o || o.app !== 'body-recomposition') return { ok: false, error: '이 앱의 백업 파일이 아닙니다' };
  if (o.version !== 1) return { ok: false, error: `모르는 백업 버전: ${String(o.version)}` };
  for (const k of ['days', 'meta', 'foods', 'judgments'] as const) {
    if (!Array.isArray(o[k])) return { ok: false, error: `${k} 항목이 없습니다` };
  }
  if (!o.days!.every((d) => typeof d?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.log)) return { ok: false, error: 'days에 날짜·기록이 없는 항목이 있습니다' };
  if (!o.judgments!.every((j) => typeof j?.id === 'string' && j.record && j.undo)) return { ok: false, error: 'judgments에 형식이 맞지 않는 항목이 있습니다' };
  const allowedMeta = new Set(['settings', 'params', 'rules', 'gatherings']);
  const bad = o.meta!.find((m) => !allowedMeta.has(m?.key));
  if (bad) return { ok: false, error: `모르는 설정 키: ${String(bad?.key)}` };
  return { ok: true, data: o as BackupFile };
}

export async function importAll(data: BackupFile): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await Promise.all([db.days.clear(), db.meta.clear(), db.foods.clear(), db.judgments.clear(), db.deleted.clear()]);
    await db.days.bulkPut(data.days);
    await db.meta.bulkPut(data.meta);
    await db.foods.bulkPut(data.foods);
    await db.judgments.bulkPut(data.judgments);
  });
}

/**
 * 기록 합치기: 파일의 날짜 기록·음식·판단 기록을 더한다 (같은 날짜·id는 파일 것으로). 설정은 건드리지 않는다.
 * 마감 기록이 있는 날은 이 앱 기준으로 평가·누적 점검·내일 계획을 다시 계산한다.
 */
export async function mergeRecords(data: BackupFile, input: PlanInput): Promise<void> {
  const now = nowSeoulISO();
  const records = { ...input.records };
  for (const d of data.days) records[d.date] = { ...emptyRecord(d.date), ...structuredClone(d), updatedAt: now };
  const fresh: PlanInput = { ...input, records };
  for (const d of data.days.map((x) => x.date).sort()) {
    const r = records[d];
    // 계획 스냅샷이 없으면 그날 계획을 계산해 둔다 (재배치·과식 판정·상담 요약에 쓰임)
    if (!r.plan) r.plan = buildPlan(d, fresh);
  }
  for (const d of data.days) {
    const r = records[d.date];
    if (!r.review) continue;
    const res = closeDay(d.date, fresh);
    r.review = { ...r.review, verdicts: res.evaluation.verdicts, comments: res.evaluation.comments, cumulative: res.cumulative, tomorrowDraft: res.tomorrow };
  }
  await db.transaction('rw', ALL(), async () => {
    await db.days.bulkPut(data.days.map((d) => records[d.date]));
    if (data.foods.length) await db.foods.bulkPut(data.foods.map((f) => ({ ...f, updatedAt: now })));
    if (data.judgments.length) await db.judgments.bulkPut(data.judgments);
  });
  localChanged(true);
}

export async function resetAll(): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await Promise.all([db.days.clear(), db.meta.clear(), db.foods.clear(), db.judgments.clear(), db.deleted.clear()]);
  });
}

export { seed };
