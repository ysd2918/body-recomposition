// Gist 동기화 병합 (순수 함수, Dexie 의존 없음)
// - 날짜 기록: 날짜 단위로 updatedAt이 최신인 쪽 (SPEC §7)
// - 설정 묶음(meta): 키별 최신, 내 음식·판단 기록: 하나씩 최신
// - 삭제: 삭제 표시(tombstone)를 남겨 다른 기기에 전파
// 같은 시각이면 내용 문자열이 큰 쪽을 골라 두 기기가 같은 결과로 모인다.

import type { AppliedJudgment, DayRecord, Food } from '../domain/types';

export const SYNC_FILE = 'body-recomposition-data.json';

export interface MetaRow {
  key: string;
  value: unknown;
  updatedAt?: string;
}

export interface Tombstone {
  key: string; // 'food:<id>'
  at: string;
}

export interface SyncData {
  app: 'body-recomposition';
  version: 1;
  days: DayRecord[];
  meta: MetaRow[];
  foods: Food[];
  judgments: AppliedJudgment[];
  deleted: Tombstone[];
}

export const judgmentStamp = (j: AppliedJudgment) => j.revertedAt ?? j.appliedAt;

/** 계획 스냅샷은 기록에서 계산되는 값이라 비교에서 뺀다 (기기마다 저장 시점이 달라 핑퐁을 막음) */
const dayContent = (d: DayRecord) => JSON.stringify({ ...d, plan: null });

interface Kind<T> {
  key: (x: T) => string;
  stamp: (x: T) => string;
  content: (x: T) => string;
}

const KINDS = {
  days: { key: (d: DayRecord) => d.date, stamp: (d: DayRecord) => d.updatedAt ?? '', content: dayContent } satisfies Kind<DayRecord>,
  meta: { key: (m: MetaRow) => m.key, stamp: (m: MetaRow) => m.updatedAt ?? '', content: (m: MetaRow) => JSON.stringify(m) } satisfies Kind<MetaRow>,
  foods: { key: (f: Food) => f.id, stamp: (f: Food) => f.updatedAt ?? '', content: (f: Food) => JSON.stringify(f) } satisfies Kind<Food>,
  judgments: { key: (j: AppliedJudgment) => j.id, stamp: judgmentStamp, content: (j: AppliedJudgment) => JSON.stringify(j) } satisfies Kind<AppliedJudgment>,
};

function pick<T>(a: T, b: T, k: Kind<T>): T {
  const sa = k.stamp(a);
  const sb = k.stamp(b);
  if (sa !== sb) return sa > sb ? a : b;
  const ca = k.content(a);
  const cb = k.content(b);
  return ca >= cb ? a : b;
}

function mergeList<T>(local: T[], remote: T[], k: Kind<T>): T[] {
  const m = new Map<string, T>();
  for (const x of local) m.set(k.key(x), x);
  for (const x of remote) {
    const cur = m.get(k.key(x));
    m.set(k.key(x), cur === undefined ? x : pick(cur, x, k));
  }
  return [...m.values()].sort((a, b) => k.key(a).localeCompare(k.key(b)));
}

/** 두 목록이 (키·내용 기준으로) 같은지 */
function sameList<T>(a: T[], b: T[], k: Kind<T>): boolean {
  if (a.length !== b.length) return false;
  const m = new Map(a.map((x) => [k.key(x), k.content(x)]));
  return b.every((x) => m.get(k.key(x)) === k.content(x));
}

/** 바꿔야 할 것만: merged에 있는데 base에 없거나 내용이 다른 항목 */
function diffList<T>(merged: T[], base: T[], k: Kind<T>): T[] {
  const m = new Map(base.map((x) => [k.key(x), k.content(x)]));
  return merged.filter((x) => m.get(k.key(x)) !== k.content(x));
}

export interface MergeResult {
  merged: SyncData;
  /** 이 기기에 써야 할 것 */
  toLocal: { days: DayRecord[]; meta: MetaRow[]; foods: Food[]; judgments: AppliedJudgment[]; deleted: Tombstone[]; deleteFoods: string[] };
  localChanged: boolean;
  remoteChanged: boolean;
}

export function emptySync(): SyncData {
  return { app: 'body-recomposition', version: 1, days: [], meta: [], foods: [], judgments: [], deleted: [] };
}

export function mergeSync(local: SyncData, remote: SyncData | null): MergeResult {
  const r = remote ?? emptySync();
  const deleted = mergeList(local.deleted, r.deleted, { key: (t) => t.key, stamp: (t) => t.at, content: (t) => t.at });
  const tomb = new Map(deleted.map((t) => [t.key, t.at]));
  const alive = (f: Food) => {
    const at = tomb.get(`food:${f.id}`);
    return at === undefined || (f.updatedAt ?? '') > at;
  };
  const merged: SyncData = {
    app: 'body-recomposition',
    version: 1,
    days: mergeList(local.days, r.days, KINDS.days),
    meta: mergeList(local.meta, r.meta, KINDS.meta),
    foods: mergeList(local.foods, r.foods, KINDS.foods).filter(alive),
    judgments: mergeList(local.judgments, r.judgments, KINDS.judgments),
    deleted,
  };
  const tk: Kind<Tombstone> = { key: (t) => t.key, stamp: (t) => t.at, content: (t) => t.at };
  const same = (a: SyncData, b: SyncData) =>
    sameList(a.days, b.days, KINDS.days) &&
    sameList(a.meta, b.meta, KINDS.meta) &&
    sameList(a.foods, b.foods, KINDS.foods) &&
    sameList(a.judgments, b.judgments, KINDS.judgments) &&
    sameList(a.deleted, b.deleted, tk);
  const liveIds = new Set(merged.foods.map((f) => f.id));
  return {
    merged,
    toLocal: {
      days: diffList(merged.days, local.days, KINDS.days),
      meta: diffList(merged.meta, local.meta, KINDS.meta),
      foods: diffList(merged.foods, local.foods, KINDS.foods),
      judgments: diffList(merged.judgments, local.judgments, KINDS.judgments),
      deleted: diffList(merged.deleted, local.deleted, tk),
      deleteFoods: local.foods.filter((f) => !liveIds.has(f.id)).map((f) => f.id),
    },
    localChanged: !same(merged, local),
    remoteChanged: remote === null || !same(merged, r),
  };
}

/** Gist에서 읽은 텍스트 검사. 토큰 같은 모르는 내용은 받지 않는다 */
export function parseSync(text: string): { ok: true; data: SyncData } | { ok: false; error: string } {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Gist 파일이 JSON 형식이 아닙니다' };
  }
  const o = j as Partial<SyncData>;
  if (!o || o.app !== 'body-recomposition' || o.version !== 1) return { ok: false, error: 'Gist 파일이 이 앱의 동기화 파일이 아닙니다' };
  for (const k of ['days', 'meta', 'foods', 'judgments'] as const) if (!Array.isArray(o[k])) return { ok: false, error: `Gist 파일에 ${k}가 없습니다` };
  const allowedMeta = new Set(['settings', 'params', 'rules', 'gatherings']);
  if (!o.meta!.every((m) => allowedMeta.has(m?.key))) return { ok: false, error: 'Gist 파일에 모르는 설정 키가 있습니다' };
  if (!o.days!.every((d) => typeof d?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.log)) return { ok: false, error: 'Gist 파일의 날짜 기록 형식이 다릅니다' };
  return { ok: true, data: { app: 'body-recomposition', version: 1, days: o.days!, meta: o.meta!, foods: o.foods!, judgments: o.judgments!, deleted: Array.isArray(o.deleted) ? o.deleted : [] } };
}
