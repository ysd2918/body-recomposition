import { breaksConsecutive, isNoStrengthDate, isStrength } from './bounds';
import { addDays, dayKey, dayLabel, diffDays, shortLabel, weekDates } from './date';
import { strengthDone } from './history';
import type { Config, DayKey, ISODate, PeakDay, Phase, RecordMap, SessionType, TemplateDay } from './types';

export const SESSION_LABEL: Record<SessionType, string> = {
  lower: '근력 A',
  upper: '근력 B',
  full: '근력 (전신)',
  tennis: '테니스',
  hiit: 'HIIT',
  run: '러닝',
  cardio: '유산소',
  rest: '휴식',
  walk: '걷기',
  gathering: '모임일',
};

export function phaseFor(date: ISODate, cfg: Config): Phase | null {
  return cfg.program.phases.find((p) => date >= p.from && date <= p.to) ?? null;
}

export function peakDay(date: ISODate, cfg: Config): PeakDay | null {
  return cfg.program.peakWeek.find((p) => p.date === date) ?? null;
}

/** 테니스 요일 설정을 반영한 주간 틀 */
export function templateFor(date: ISODate, cfg: Config): TemplateDay {
  const t = cfg.program.weekTemplate;
  const k = dayKey(date);
  const tennis = cfg.settings.schedule.tennisDay;
  if (tennis === 'thu') return t[k];
  // 목요일 테니스 칸과 설정된 요일 칸을 맞바꾼다
  if (k === tennis) return t.thu;
  if (k === 'thu') return t[tennis];
  return t[k];
}

export interface BaseDay {
  type: SessionType;
  template: TemplateDay | null;
  peak: PeakDay | null;
  note?: string;
  source: 'template' | 'peak' | 'week1' | 'none' | 'override';
}

/** 그 유형이 들어 있는 주간 틀 칸 (바꾼 날의 시간·분 기본값용) */
function templateOfType(type: SessionType, cfg: Config): TemplateDay {
  return Object.values(cfg.program.weekTemplate).find((t) => t.type === type) ?? { type };
}

/**
 * 그날의 기본 세션. records를 주면 사용자가 바꾼 날(override)을 반영한다.
 */
export function baseDay(date: ISODate, cfg: Config, records?: RecordMap): BaseDay {
  if (date < cfg.program.startDate || date > cfg.program.weddingDate) return { type: 'rest', template: null, peak: null, source: 'none' };
  const ov = records?.[date]?.override;
  if (ov) {
    const peak = peakDay(date, cfg);
    return { type: ov.type, template: templateOfType(ov.type, cfg), peak: peak && peak.type === ov.type ? peak : null, note: '직접 바꾼 날', source: 'override' };
  }
  const peak = peakDay(date, cfg);
  if (peak) return { type: peak.type, template: null, peak, note: peak.note, source: 'peak' };
  const tpl = templateFor(date, cfg);
  const w1 = cfg.week1.find((w) => w.date === date);
  if (w1) {
    // 1주차 계획은 모임일이 아닌 한 주간 틀과 같다. 모임일 표시는 gathering 처리에 맡긴다.
    const type = w1.type === 'gathering' ? tpl.type : w1.type;
    return { type, template: tpl, peak: null, note: w1.note ?? tpl.note, source: 'week1' };
  }
  return { type: tpl.type, template: tpl, peak: null, note: tpl.note, source: 'template' };
}

export function gatheringFor(date: ISODate, cfg: Config, records: RecordMap): { time: string; note: string } | null {
  const r = records[date];
  if (r?.gathering) return r.gathering;
  const g = cfg.gatherings.find((x) => x.date === date);
  return g ? { time: g.time, note: g.note } : null;
}

export interface ScheduledDay {
  date: ISODate;
  type: SessionType;
  baseType: SessionType;
  movedFrom?: string;
  cardioAfterMin?: number; // 옮겨 간 날의 짧은 유산소
  deferred?: boolean;
}

export interface WeekSchedule {
  days: Record<ISODate, ScheduledDay>;
  dropped: { type: SessionType; from: ISODate[] }[];
  strengthPlanned: number;
  strengthDone: number;
}

const RECEIVING: SessionType[] = ['cardio', 'walk', 'rest'];

/**
 * 프로그램 주(금~목)의 실제 일정.
 * - 모임일과 겹친 근력, 지난날 빠진 근력, 미룬 근력을 같은 주 남은 날로 옮긴다.
 * - 테니스 전날 하체·전신 금지, 근력 연속 한도, 근력 금지일, 마지막 근력일 이후 금지를 지킨다.
 * - 자리가 모자라면 두 세션을 전신 하나로 합치고, 그래도 없으면 버린다(다음 주로 넘기지 않음).
 * ignoreDeferralOn: 그날의 '미룸'은 스냅샷 대신 규칙 계산 결과를 쓰기 위해 무시한다.
 */
export function weekSchedule(date: ISODate, cfg: Config, records: RecordMap, today: ISODate, ignoreDeferralOn?: ISODate): WeekSchedule {
  const dates = weekDates(date, cfg.program.weekStartsOn);
  const days: Record<ISODate, ScheduledDay> = {};
  const peakFixed = new Set<ISODate>();
  const displaced: { type: SessionType; from: ISODate[] }[] = [];

  const fixed = new Set<ISODate>(); // 사용자가 바꾼 날은 다른 세션을 받지 않는다
  let absorbed = 0; // 근력이 아니던 날을 근력으로 바꾼 수 (옮겨야 할 세션을 대신함)
  for (const d of dates) {
    const orig = baseDay(d, cfg);
    const b = baseDay(d, cfg, records);
    if (b.source === 'override') {
      fixed.add(d);
      if (isStrength(b.type) && !isStrength(orig.type)) absorbed++;
    }
    const sd: ScheduledDay = { date: d, type: b.type, baseType: b.type };
    if (b.peak) peakFixed.add(d);
    if (gatheringFor(d, cfg, records)) sd.type = 'gathering';
    const deferred = d !== ignoreDeferralOn && d <= today && !!records[d]?.plan?.deferred;
    if (deferred && isStrength(b.type)) {
      sd.type = records[d]?.plan?.type ?? 'cardio';
      sd.deferred = true;
    }
    days[d] = sd;
    if (b.source === 'override' && isStrength(orig.type) && !isStrength(b.type) && !orig.peak) {
      // 근력 날을 다른 운동으로 바꿨으면 그 근력은 옮길 대상
      displaced.push({ type: orig.type, from: [d] });
      continue;
    }
    if (!isStrength(b.type) || b.peak) continue;
    if (sd.type === 'gathering' || deferred || (d < today && !strengthDone(records[d]))) {
      displaced.push({ type: b.type, from: [d] });
      if (d < today && sd.type !== 'gathering' && !deferred) sd.type = 'rest';
    }
  }

  displaced.splice(0, Math.min(absorbed, displaced.length));
  const typeAt = (d: ISODate): SessionType => days[d]?.type ?? (gatheringFor(d, cfg, records) ? 'gathering' : baseDay(d, cfg, records).type);
  const strengthAt = (d: ISODate): boolean => {
    if (d < today || (d === today && strengthDone(records[d]))) return strengthDone(records[d]);
    return isStrength(typeAt(d));
  };

  const assigned = new Set<ISODate>();
  const candidates = dates.filter((d) => {
    if (d < today || peakFixed.has(d) || fixed.has(d)) return false;
    if (d === today && (records[d]?.review || days[d].deferred)) return false;
    if (!RECEIVING.includes(days[d].type)) return false;
    if (isNoStrengthDate(d, cfg.bounds) || d > cfg.program.lastStrengthDate || d < cfg.program.startDate) return false;
    return true;
  });

  const valid = (d: ISODate, t: SessionType): boolean => {
    if (assigned.has(d)) return false;
    if ((t === 'lower' || t === 'full') && typeAt(addDays(d, 1)) === 'tennis') return false;
    return !breaksConsecutive(d, strengthAt, cfg.bounds.maxConsecutiveStrengthDays, addDays);
  };

  const dropped: WeekSchedule['dropped'] = [];
  const pending = [...displaced];
  while (pending.length) {
    const open = candidates.filter((d) => valid(d, 'upper'));
    if (pending.length > open.length && pending.length >= 2) {
      const a = pending.shift()!;
      const b = pending.shift()!;
      pending.unshift({ type: 'full', from: [...a.from, ...b.from] });
      continue;
    }
    const s = pending.shift()!;
    const d = candidates.find((c) => valid(c, s.type));
    if (!d) {
      dropped.push(s);
      continue;
    }
    assigned.add(d);
    const day = days[d];
    day.cardioAfterMin = day.type === 'rest' ? 0 : 15;
    day.type = s.type;
    day.movedFrom = s.from.map((f) => `${dayLabel(f)}요일 ${SESSION_LABEL[baseDay(f, cfg).type]}`).join(' + ');
  }

  let planned = 0;
  let done = 0;
  for (const d of dates) {
    if (d > cfg.program.weddingDate || d < cfg.program.startDate) continue;
    if (d < today || strengthDone(records[d])) {
      if (strengthDone(records[d])) {
        planned++;
        done++;
      }
    } else if (isStrength(days[d].type)) planned++;
  }

  return { days, dropped, strengthPlanned: planned, strengthDone: done };
}

// ---------- 주간 일정 보기 ----------

export interface WeekLine {
  date: ISODate;
  type: SessionType;
  text: string; // "12/8 (화) 하체 데이 ← 월요일 하체 데이"
}

/** 프로그램 주 일정을 한 줄씩 (오늘 화면·모임일 등록 확인용) */
export function weekOverview(date: ISODate, cfg: Config, records: RecordMap, today: ISODate): { lines: WeekLine[]; dropped: string[]; strength: number } {
  const ws = weekSchedule(date, cfg, records, today);
  const lines = weekDates(date, cfg.program.weekStartsOn)
    .filter((d) => d >= cfg.program.startDate && d <= cfg.program.weddingDate)
    .map((d) => {
      const sd = ws.days[d];
      const g = sd.type === 'gathering' ? gatheringFor(d, cfg, records) : null;
      let text = `${shortLabel(d)} ${SESSION_LABEL[sd.type]}`;
      if (g) text += ` ${g.time}`;
      if (sd.movedFrom) text += ` ← ${sd.movedFrom}`;
      if (d < today && isStrength(sd.baseType) && !sd.movedFrom && !strengthDone(records[d]) && sd.type !== 'gathering') text += ' (빠짐)';
      return { date: d, type: sd.type, text };
    });
  const dropped = ws.dropped.map((x) => `${x.from.map((f) => `${dayLabel(f)}요일`).join('·')} ${SESSION_LABEL[x.type]}는 이번 주에 옮길 자리가 없어 빠짐`);
  return { lines, dropped, strength: ws.strengthPlanned };
}

/** 모임일을 등록하면 그 주 근력이 어떻게 바뀌는지 한 줄 */
export function gatheringImpact(date: ISODate, cfg: Config, records: RecordMap, today: ISODate): string {
  const ov = weekOverview(date, cfg, records, today);
  if (peakDay(date, cfg)) return '피크위크: 그날 계획만 모임으로 바뀌고 다른 날로 옮기지 않아요';
  const moved = ov.lines.filter((l) => l.text.includes('←')).map((l) => l.text);
  const parts = [...moved, ...ov.dropped];
  return parts.length ? `${parts.join(' / ')} · 이번 주 근력 ${ov.strength}회` : `그 주 근력 일정은 그대로 · 이번 주 근력 ${ov.strength}회`;
}

// ---------- 측정 ----------

const FIRST_MEASURE = '2026-11-30';
const LAST_MEASURE = '2027-01-08';

export function measurementFields(date: ISODate, cfg: Config): ('weightKg' | 'waistCm')[] {
  if (date < FIRST_MEASURE || date > LAST_MEASURE) return [];
  return cfg.program.measurementDays[dayKey(date) as DayKey] ?? [];
}

/** 오늘 체크인에 띄울 측정 칸: 오늘이 측정일이거나, 어제 측정을 놓쳤으면 */
export function measurementDue(date: ISODate, cfg: Config, records: RecordMap): { fields: ('weightKg' | 'waistCm')[]; missedFrom: ISODate | null } {
  const today = measurementFields(date, cfg);
  if (today.length) return { fields: today, missedFrom: null };
  const y = addDays(date, -1);
  const yf = measurementFields(y, cfg);
  if (!yf.length) return { fields: [], missedFrom: null };
  const c = records[y]?.checkin;
  const missing = yf.filter((f) => c?.[f] === undefined || c?.[f] === null);
  return missing.length ? { fields: missing, missedFrom: y } : { fields: [], missedFrom: null };
}

/** 마감 화면의 측정 예고 문구 */
export function measurementNotice(date: ISODate, cfg: Config): string | null {
  const t = addDays(date, 1);
  const f = measurementFields(t, cfg);
  if (!f.length) return null;
  let s = '내일은 측정일이에요. 아침에 일어나서 화장실 다녀온 뒤 공복으로 측정하는 것 잊지 마세요';
  if (f.includes('waistCm')) s += '. 줄자도 준비하세요';
  return s;
}

export function dDay(date: ISODate, cfg: Config): number {
  return diffDays(cfg.program.weddingDate, date);
}

export function programWeekNumber(date: ISODate, cfg: Config): number {
  return Math.floor(diffDays(date, cfg.program.startDate) / 7) + 1;
}
