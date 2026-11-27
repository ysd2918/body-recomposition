// GitHub Gist 동기화. 네트워크 요청은 api.github.com(Gist API)뿐.
// 토큰은 이 기기 localStorage에만 두고, 로그·오류 문구·내보내기·Gist 파일에 넣지 않는다.

import { nowSeoulISO } from '../domain/date';
import { exportSync, writeMerged } from './db';
import { mergeSync, parseSync, SYNC_FILE, type SyncData } from './merge';

const API = 'https://api.github.com';
const K = { token: 'br.gistToken', id: 'br.gistId', last: 'br.lastSync' };

function ls(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, v: string | null): void {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* 저장소 차단 */
  }
}

export const getToken = () => ls(K.token);
export const getGistId = () => ls(K.id);
export const getLastSync = () => ls(K.last);

export class SyncError extends Error {}

async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = getToken();
  if (!token) throw new SyncError('토큰이 없어요');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw new SyncError('인터넷에 연결되지 않았어요');
  }
  if (res.status === 401) throw new SyncError('토큰이 맞지 않거나 만료됐어요');
  if (res.status === 403 || res.status === 429) throw new SyncError('GitHub 요청 제한이나 권한 문제예요. 토큰에 gist 권한이 있는지 확인하세요');
  if (res.status === 404) throw new SyncError('NOT_FOUND');
  if (!res.ok) throw new SyncError(`GitHub 오류 (${res.status})`);
  return res.json();
}

interface GistFile {
  filename: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}
interface Gist {
  id: string;
  files: Record<string, GistFile>;
}

/** 내 gist 중 동기화 파일이 든 것을 찾고, 없으면 비공개 gist를 만든다 */
async function findOrCreate(): Promise<string> {
  for (let page = 1; page <= 5; page++) {
    const list = (await api(`/gists?per_page=100&page=${page}`)) as Gist[];
    const hit = list.find((g) => g.files && SYNC_FILE in g.files);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  const empty: SyncData = { app: 'body-recomposition', version: 1, days: [], meta: [], foods: [], judgments: [], deleted: [] };
  const g = (await api('/gists', {
    method: 'POST',
    body: JSON.stringify({ description: 'Body recomposition 동기화 (앱이 관리)', public: false, files: { [SYNC_FILE]: { content: JSON.stringify(empty) } } }),
  })) as Gist;
  return g.id;
}

async function readRemote(id: string): Promise<SyncData | null> {
  const g = (await api(`/gists/${id}`)) as Gist;
  const f = g.files?.[SYNC_FILE];
  if (!f) return null;
  let text = f.content ?? '';
  if (f.truncated && f.raw_url) {
    const r = await fetch(f.raw_url, { cache: 'no-store' });
    if (!r.ok) throw new SyncError(`Gist 파일을 읽지 못했어요 (${r.status})`);
    text = await r.text();
  }
  if (!text.trim()) return null;
  const p = parseSync(text);
  if (!p.ok) throw new SyncError(p.error);
  return p.data;
}

async function writeRemote(id: string, data: SyncData): Promise<void> {
  await api(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files: { [SYNC_FILE]: { content: JSON.stringify(data) } } }) });
}

// ---------- 상태 ----------

export interface SyncStatus {
  connected: boolean;
  running: boolean;
  lastSync: string | null;
  error: string | null;
  lastResult: string | null;
}

let status: SyncStatus = { connected: !!getToken(), running: false, lastSync: getLastSync(), error: null, lastResult: null };
const subs = new Set<(s: SyncStatus) => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  for (const f of subs) f(status);
}
export const getStatus = () => status;
export function subscribeStatus(fn: (s: SyncStatus) => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

let running: Promise<void> | null = null;
let again = false;

/** 지금 동기화. 이미 도는 중이면 끝난 뒤 한 번 더 */
export function syncNow(): Promise<void> {
  if (!getToken()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    setStatus({ running: true });
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
      setStatus({ error: null });
    } catch (e) {
      setStatus({ error: e instanceof SyncError ? e.message : '동기화 중 알 수 없는 오류' });
    } finally {
      running = null;
      setStatus({ running: false });
    }
  })();
  return running;
}

async function syncOnce(): Promise<void> {
  let id = getGistId();
  if (!id) {
    id = await findOrCreate();
    lsSet(K.id, id);
  }
  let remote: SyncData | null;
  try {
    remote = await readRemote(id);
  } catch (e) {
    if (e instanceof SyncError && e.message === 'NOT_FOUND') {
      // gist가 지워졌으면 다시 찾거나 만든다
      lsSet(K.id, null);
      id = await findOrCreate();
      lsSet(K.id, id);
      remote = await readRemote(id);
    } else throw e;
  }
  const local = await exportSync();
  const r = mergeSync(local, remote);
  if (r.localChanged) await writeMerged(r.toLocal);
  if (r.remoteChanged) await writeRemote(id, r.merged);
  const at = nowSeoulISO();
  lsSet(K.last, at);
  const parts = [r.localChanged && '받음', r.remoteChanged && '올림'].filter(Boolean);
  setStatus({ lastSync: at, lastResult: parts.length ? parts.join('·') : '변경 없음' });
}

export async function connect(token: string): Promise<void> {
  lsSet(K.token, token.trim());
  lsSet(K.id, null);
  setStatus({ connected: true, error: null });
  await syncNow();
}

export function disconnect(): void {
  lsSet(K.token, null);
  lsSet(K.id, null);
  lsSet(K.last, null);
  setStatus({ connected: false, error: null, lastSync: null, lastResult: null });
}

// ---------- 자동 동기화 ----------

let timer: ReturnType<typeof setTimeout> | null = null;
/** 저장 후 20초 뒤 한 번 (계속 고치면 미뤄짐). urgent면 바로 */
export function scheduleSync(urgent = false): void {
  if (!getToken()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(
    () => {
      timer = null;
      void syncNow();
    },
    urgent ? 0 : 20000,
  );
}
