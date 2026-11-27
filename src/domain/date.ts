import { DAY_KEYS, type DayKey, type ISODate } from './types';

// 모든 날짜는 Asia/Seoul 기준 YYYY-MM-DD 문자열. 날짜 계산은 UTC 자정으로만 해서 시간대 밀림을 막는다.

function parts(d: ISODate): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error(`잘못된 날짜: ${d}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isISODate(d: unknown): d is ISODate {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, mo, da] = parts(d);
  const t = new Date(Date.UTC(y, mo - 1, da));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === da;
}

function toUTC(d: ISODate): number {
  const [y, m, da] = parts(d);
  return Date.UTC(y, m - 1, da);
}

function fromUTC(ms: number): ISODate {
  const t = new Date(ms);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const d = String(t.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromUTC(toUTC(d) + n * 86400000);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(a) - toUTC(b)) / 86400000);
}

export function dayKey(d: ISODate): DayKey {
  return DAY_KEYS[new Date(toUTC(d)).getUTCDay()];
}

const DAY_LABEL: Record<DayKey, string> = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
export function dayLabel(d: ISODate | DayKey): string {
  return d.length === 3 ? DAY_LABEL[d as DayKey] : DAY_LABEL[dayKey(d)];
}

export function isWeekend(d: ISODate): boolean {
  const k = dayKey(d);
  return k === 'sat' || k === 'sun';
}

/** 12/1 (화) */
export function shortLabel(d: ISODate): string {
  const [, m, da] = parts(d);
  return `${m}/${da} (${dayLabel(d)})`;
}

const seoulDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const seoulTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

export function todaySeoul(now: Date = new Date()): ISODate {
  return seoulDate.format(now);
}

/** "HH:MM" (Asia/Seoul) */
export function timeSeoul(now: Date = new Date()): string {
  return seoulTime.format(now).replace(/^24/, '00');
}

/** +09:00 오프셋 ISO 문자열 (밀리초까지: 동기화 순서 비교용) */
export function nowSeoulISO(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600000).toISOString().replace('Z', '+09:00');
}

/** 프로그램 주 시작일 (weekStartsOn 이전 같은 요일) */
export function weekStart(d: ISODate, startsOn: DayKey = 'fri'): ISODate {
  const target = DAY_KEYS.indexOf(startsOn);
  const cur = DAY_KEYS.indexOf(dayKey(d));
  return addDays(d, -((cur - target + 7) % 7));
}

export function weekDates(d: ISODate, startsOn: DayKey = 'fri'): ISODate[] {
  const s = weekStart(d, startsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

export function timeToMin(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minToTime(min: number): string {
  const v = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
