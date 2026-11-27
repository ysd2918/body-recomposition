import { liveQuery } from 'dexie';
import { useEffect, useMemo, useState } from 'react';
import { builtinFoods } from '../data/foods';
import { configFromMeta, db, type MetaRow } from '../db/db';
import { todaySeoul, timeSeoul } from '../domain/date';
import { indexFoods } from '../domain/nutrition';
import type { PlanInput } from '../domain/plan';
import type { AppliedJudgment, Config, DayRecord, Food, RecordMap } from '../domain/types';

export interface AppData {
  loaded: boolean;
  cfg: Config;
  records: RecordMap;
  foods: Food[];
  customFoods: Food[];
  judgments: AppliedJudgment[];
  input: PlanInput;
  today: string;
  now: string; // HH:MM
}

function useLive<T>(q: () => Promise<T>, init: T): [T, boolean] {
  const [v, setV] = useState<T>(init);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const sub = liveQuery(q).subscribe({
      next: (x) => {
        setV(x);
        setDone(true);
      },
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [v, done];
}

/** 1분마다 오늘 날짜·시각 갱신 (자정 넘김 대비) */
function useClock(): { today: string; now: string } {
  const [t, setT] = useState(() => ({ today: todaySeoul(), now: timeSeoul() }));
  useEffect(() => {
    const id = setInterval(() => setT({ today: todaySeoul(), now: timeSeoul() }), 30000);
    const onVis = () => document.visibilityState === 'visible' && setT({ today: todaySeoul(), now: timeSeoul() });
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return t;
}

export function useAppData(): AppData {
  const [days, d1] = useLive<DayRecord[]>(() => db.days.toArray(), []);
  const [meta, d2] = useLive<MetaRow[]>(() => db.meta.toArray(), []);
  const [custom, d3] = useLive<Food[]>(() => db.foods.toArray(), []);
  const [judgments, d4] = useLive<AppliedJudgment[]>(() => db.judgments.toArray(), []);
  const { today, now } = useClock();
  return useMemo(() => {
    const cfg = configFromMeta(meta);
    const records: RecordMap = Object.fromEntries(days.map((d) => [d.date, d]));
    // 내 음식이 같은 id·이름이면 내장보다 우선
    const customNames = new Set(custom.map((f) => f.name));
    const foods = [...custom, ...builtinFoods.filter((f) => !customNames.has(f.name) && !custom.some((c) => c.id === f.id))];
    const input: PlanInput = { cfg, records, foods: indexFoods(foods), today, judgments };
    return { loaded: d1 && d2 && d3 && d4, cfg, records, foods, customFoods: custom, judgments, input, today, now };
  }, [days, meta, custom, judgments, today, now, d1, d2, d3, d4]);
}
