import Dexie, { type Table } from 'dexie';
import { configFromSeed, seed } from '../data/seed';
import { nowSeoulISO } from '../domain/date';
import { emptyRecord } from '../domain/history';
import type { ChangeSet } from '../domain/judgment';
import type { AppliedJudgment, Config, DayRecord, Food, Gathering, ISODate, Params, Rule, Settings } from '../domain/types';

export interface MetaRow {
  key: string;
  value: unknown;
}

export type JudgmentRow = AppliedJudgment;

class AppDB extends Dexie {
  days!: Table<DayRecord, string>;
  meta!: Table<MetaRow, string>;
  foods!: Table<Food, string>;
  judgments!: Table<JudgmentRow, string>;
  constructor() {
    super('body-recomposition');
    this.version(1).stores({ days: 'date', meta: 'key', foods: 'id', judgments: 'id, date' });
  }
}

export const db = new AppDB();

// 사용자가 바꿀 수 있는 설정 묶음. 나머지(program, sessions, bounds 등)는 seed가 기준.
export type MetaKey = 'settings' | 'params' | 'rules' | 'gatherings';

export function configFromMeta(meta: MetaRow[]): Config {
  const c = configFromSeed();
  const m = new Map(meta.map((r) => [r.key, r.value]));
  if (m.has('settings')) c.settings = { ...c.settings, ...(m.get('settings') as Settings) };
  if (m.has('params')) c.params = { ...c.params, ...(m.get('params') as Params) };
  if (m.has('rules')) c.rules = m.get('rules') as Rule[];
  if (m.has('gatherings')) c.gatherings = m.get('gatherings') as Gathering[];
  return c;
}

export async function setMeta(key: MetaKey, value: unknown): Promise<void> {
  await db.meta.put({ key, value: structuredClone(value) });
}

export async function updateDay(date: ISODate, fn: (r: DayRecord) => DayRecord | void): Promise<void> {
  await db.transaction('rw', db.days, async () => {
    const cur = (await db.days.get(date)) ?? emptyRecord(date);
    const copy = structuredClone(cur);
    const next = fn(copy) ?? copy;
    next.updatedAt = nowSeoulISO();
    await db.days.put(next);
  });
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
  if (JSON.stringify(ch.settings) !== JSON.stringify(cfg.settings)) await db.meta.put({ key: 'settings', value: structuredClone(ch.settings) });
  if (JSON.stringify(ch.params) !== JSON.stringify(cfg.params)) await db.meta.put({ key: 'params', value: structuredClone(ch.params) });
  if (JSON.stringify(ch.rules) !== JSON.stringify(cfg.rules)) await db.meta.put({ key: 'rules', value: structuredClone(ch.rules) });
  if (ch.foodsPut.length) await db.foods.bulkPut(structuredClone(ch.foodsPut));
  if (ch.foodsDelete.length) await db.foods.bulkDelete(ch.foodsDelete);
  const now = nowSeoulISO();
  if (ch.days.length) await db.days.bulkPut(ch.days.map((d) => ({ ...structuredClone(d), updatedAt: now })));
}

const ALL = () => [db.days, db.meta, db.foods, db.judgments];

/** 판단 기록 적용: 설정·규칙·음식·기록 변경과 판단 기록 저장을 한 번에 */
export async function applyJudgment(j: AppliedJudgment, ch: ChangeSet, cfg: Config): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await writeChanges(ch, cfg);
    await db.judgments.put(structuredClone(j));
  });
}

export async function revertJudgment(j: AppliedJudgment, ch: ChangeSet, cfg: Config): Promise<void> {
  await db.transaction('rw', ALL(), async () => {
    await writeChanges(ch, cfg);
    await db.judgments.put({ ...structuredClone(j), revertedAt: nowSeoulISO(), revertSkipped: ch.skipped });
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
  await db.transaction('rw', [db.days, db.meta, db.foods, db.judgments], async () => {
    await Promise.all([db.days.clear(), db.meta.clear(), db.foods.clear(), db.judgments.clear()]);
    await db.days.bulkPut(data.days);
    await db.meta.bulkPut(data.meta);
    await db.foods.bulkPut(data.foods);
    await db.judgments.bulkPut(data.judgments);
  });
}

export async function resetAll(): Promise<void> {
  await db.transaction('rw', [db.days, db.meta, db.foods, db.judgments], async () => {
    await Promise.all([db.days.clear(), db.meta.clear(), db.foods.clear(), db.judgments.clear()]);
  });
}

export { seed };
