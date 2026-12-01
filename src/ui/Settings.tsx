import { useRef, useState } from 'react';
import { deleteMyFood, exportAll, importAll, mergeRecords, parseBackup, resetAll, saveMyFood, setMeta } from '../db/db';
import { connect, disconnect, getGistId, syncNow } from '../db/gist';
import { fillUnanalyzed, foodIdFor, validateFood } from '../domain/judgment';
import type { Food } from '../domain/types';
import { useSyncStatus } from './sync';
import { checkTargetValue } from '../domain/bounds';
import { shortLabel, todaySeoul } from '../domain/date';
import { gatheringImpact } from '../domain/schedule';
import { describeThen, describeWhen, ruleStatus } from '../domain/describe';
import { setTarget } from '../domain/review';
import { interpolate } from '../domain/rules';
import type { DayKey, Range, Settings as S, TargetKey } from '../domain/types';
import { Card, NumInput } from './components';
import type { AppData } from './store';

const DAYS: { v: DayKey; label: string }[] = [
  { v: 'mon', label: '월' },
  { v: 'tue', label: '화' },
  { v: 'wed', label: '수' },
  { v: 'thu', label: '목' },
  { v: 'fri', label: '금' },
  { v: 'sat', label: '토' },
  { v: 'sun', label: '일' },
];

const TARGET_ROWS: { key: TargetKey; label: string; unit: string }[] = [
  { key: 'kcalTraining', label: '운동일 칼로리', unit: 'kcal' },
  { key: 'kcalRest', label: '쉬는 날 칼로리', unit: 'kcal' },
  { key: 'proteinG', label: '단백질', unit: 'g' },
  { key: 'carbTraining', label: '운동일 탄수화물', unit: 'g' },
  { key: 'carbRest', label: '쉬는 날 탄수화물', unit: 'g' },
  { key: 'fatG', label: '지방', unit: 'g' },
  { key: 'stepsTarget', label: '걸음', unit: '보' },
  { key: 'sleepTargetH', label: '수면', unit: '시간' },
  { key: 'goalWeightKg', label: '목표 체중', unit: 'kg' },
  { key: 'goalWaistCm', label: '목표 복부 둘레', unit: 'cm' },
  { key: 'weeklyLossKg', label: '주간 감량 목표', unit: 'kg' },
];

function getTarget(s: S, key: TargetKey): number | Range {
  if (key === 'goalWeightKg' || key === 'weeklyLossKg') return s.goals[key];
  if (key === 'goalWaistCm') return s.goals.goalWaistCm;
  return s.targets[key];
}

export function Settings({ data }: { data: AppData }) {
  const { cfg } = data;
  const [msg, setMsg] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<'merge' | 'replace'>('merge');
  const s = cfg.settings;

  const saveTarget = async (key: TargetKey, value: number | Range) => {
    const err = checkTargetValue(key, value, cfg.bounds);
    setErrors((e) => ({ ...e, [key]: err ?? '' }));
    if (err) return;
    await setMeta('settings', setTarget(s, key, value));
  };
  const saveSchedule = (p: Partial<S['schedule']>) => setMeta('settings', { ...s, schedule: { ...s.schedule, ...p } });

  return (
    <div className="screen">
      <header className="top">
        <h1>설정</h1>
      </header>

      <Card title="목표·영양">
        {TARGET_ROWS.map(({ key, label, unit }) => {
          const v = getTarget(s, key);
          return (
            <div key={key}>
              <div className="row">
                <span>{label}</span>
                {Array.isArray(v) ? (
                  <span className="row">
                    <NumInput value={v[0]} width={64} ariaLabel={`${label} 최소`} onChange={(x) => x !== null && saveTarget(key, [x, v[1]])} />~
                    <NumInput value={v[1]} width={64} suffix={unit} ariaLabel={`${label} 최대`} onChange={(x) => x !== null && saveTarget(key, [v[0], x])} />
                  </span>
                ) : (
                  <NumInput value={v} width={72} suffix={unit} ariaLabel={label} onChange={(x) => x !== null && saveTarget(key, x)} />
                )}
              </div>
              {errors[key] && <p className="warn-line">{errors[key]}</p>}
            </div>
          );
        })}
        <p className="muted small">
          안전 범위: 하루 {cfg.bounds.kcalMin.toLocaleString()}~{cfg.bounds.kcalMax.toLocaleString()}kcal, 단백질 {cfg.bounds.proteinMinG}g 이상, 주간 감량 {cfg.bounds.weeklyLossMaxKg}kg 이하
        </p>
      </Card>

      <Card title="운동 시간">
        <label className="row">
          <span>평일 운동</span>
          <input type="time" value={s.schedule.workoutTime} onChange={(e) => saveSchedule({ workoutTime: e.target.value })} />
        </label>
        <label className="row">
          <span>주말 운동</span>
          <input type="time" value={s.schedule.weekendWorkoutTime} onChange={(e) => saveSchedule({ weekendWorkoutTime: e.target.value })} />
        </label>
        <label className="row">
          <span>테니스</span>
          <span className="row">
            <select value={s.schedule.tennisDay} onChange={(e) => saveSchedule({ tennisDay: e.target.value as DayKey })} aria-label="테니스 요일">
              {DAYS.map((d) => (
                <option key={d.v} value={d.v}>
                  {d.label}요일
                </option>
              ))}
            </select>
            <input type="time" value={s.schedule.tennisTime} onChange={(e) => saveSchedule({ tennisTime: e.target.value })} aria-label="테니스 시각" />
          </span>
        </label>
        <p className="muted small">끼니 시간은 운동 종류에 따라 자동으로 바뀝니다 (평일 20:00, 테니스 18:00, 주말 11:00 기준).</p>
      </Card>

      <GatheringList data={data} />

      <Card title="홈트 장비">
        <input
          defaultValue={s.homeEquipment.join(', ')}
          onBlur={(e) =>
            setMeta('settings', {
              ...s,
              homeEquipment: e.target.value
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
          aria-label="홈트 장비"
        />
      </Card>

      <RulesCard data={data} />

      <MyFoodsCard data={data} />

      <SyncCard />

      <Card title="백업">
        <div className="row gap">
          <button
            className="primary"
            onClick={async () => {
              const data = await exportAll();
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `body-recomposition-backup-${todaySeoul()}.json`;
              a.click();
              URL.revokeObjectURL(a.href);
              setMsg('내보냈어요. 파일은 이 기기에만 저장됩니다');
            }}
          >
            JSON 내보내기
          </button>
          <button className="ghost" onClick={() => ((modeRef.current = 'merge'), fileRef.current?.click())}>
            기록 합치기
          </button>
          <button className="ghost" onClick={() => ((modeRef.current = 'replace'), fileRef.current?.click())}>
            전체 바꾸기
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const r = parseBackup(await f.text());
              if (!r.ok) return setMsg(`가져오기 실패: ${r.error}`);
              if (modeRef.current === 'merge') {
                const dates = r.data.days.map((d) => d.date).sort();
                if (!confirm(`${dates[0]} ~ ${dates.at(-1)} ${dates.length}일 기록을 합칠까요? 같은 날짜는 파일 내용으로 바뀌고, 설정과 다른 날 기록은 그대로예요.`)) return;
                await mergeRecords(r.data, data.input);
                return setMsg(`합쳤어요 (${dates.length}일). 마감한 날은 평가도 다시 계산했어요`);
              }
              if (!confirm(`${r.data.days.length}일치 기록으로 지금 데이터를 바꿀까요? 되돌릴 수 없어요.`)) return;
              await importAll(r.data);
              setMsg(`가져왔어요 (${r.data.days.length}일)`);
            }}
          />
        </div>
        {msg && <p className="small">{msg}</p>}
        <button
          className="link danger"
          onClick={async () => {
            if (!confirm('이 기기의 모든 기록과 설정을 지울까요? 먼저 내보내기를 권해요. Gist가 연결돼 있으면 다음 동기화 때 Gist 내용이 다시 받아져요.')) return;
            if (!confirm('정말 지울까요? 되돌릴 수 없어요.')) return;
            await resetAll();
            setMsg('초기화했어요');
          }}
        >
          이 기기 데이터 초기화
        </button>
      </Card>
    </div>
  );
}

function GatheringList({ data }: { data: AppData }) {
  const { cfg, today } = data;
  const [date, setDate] = useState('');
  const [time, setTime] = useState('18:00');
  const list = [...cfg.gatherings].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Card title="모임일 미리 등록">
      <ul>
        {list.map((g) => (
          <li key={g.date} className="row">
            <span>
              {shortLabel(g.date)} {g.time} {g.note}
              {g.date < today ? <span className="muted small"> (지남)</span> : <div className="muted small">{gatheringImpact(g.date, cfg, data.records, today)}</div>}
            </span>
            <button className="link" onClick={() => setMeta('gatherings', cfg.gatherings.filter((x) => x.date !== g.date))}>
              삭제
            </button>
          </li>
        ))}
      </ul>
      <div className="row">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="모임 날짜" />
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="모임 시각" />
        <button
          className="primary"
          disabled={!date}
          onClick={async () => {
            await setMeta('gatherings', [...cfg.gatherings.filter((x) => x.date !== date), { date, time, note: '청첩장 모임' }]);
            setDate('');
          }}
        >
          등록
        </button>
      </div>
      {date && date >= today && (
        <p className="note small">미리보기: {gatheringImpact(date, { ...cfg, gatherings: [...cfg.gatherings.filter((x) => x.date !== date), { date, time, note: '청첩장 모임' }] }, data.records, today)}</p>
      )}
      <p className="muted small">등록한 날은 운동이 빠지고, 그 주 근력 세션은 같은 주 빈 날로 옮겨요.</p>
    </Card>
  );
}

function RulesCard({ data }: { data: AppData }) {
  const { cfg, today } = data;
  const [show, setShow] = useState<'active' | 'all'>('active');
  const list = cfg.rules
    .map((r) => ({ r, status: ruleStatus(r, today) }))
    .filter((x) => show === 'all' || x.status === '활성')
    .sort((a, b) => a.r.stage.localeCompare(b.r.stage) || a.r.priority - b.r.priority);
  const toggle = async (id: string) => {
    await setMeta('rules', cfg.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)));
  };
  const STAGE = { today: '오늘 제안', tomorrow: '내일 계획', weekly: '주간 점검' } as const;
  return (
    <Card
      title={`규칙 (${cfg.rules.filter((r) => ruleStatus(r, today) === '활성').length}개 활성)`}
      right={
        <button className="link" onClick={() => setShow(show === 'all' ? 'active' : 'all')}>
          {show === 'all' ? '활성만' : '전체 보기'}
        </button>
      }
    >
      <ul className="rules">
        {list.map(({ r, status }) => (
          <li key={r.id} className={status !== '활성' ? 'muted' : ''}>
            <div className="row">
              <span>
                <b>{r.id}</b> <span className="muted small">{STAGE[r.stage]} · {r.source === 'judgment' ? `판단 ${r.createdBy?.slice(5) ?? ''}` : r.createdBy ? `기본 (판단 ${r.createdBy.slice(5)} 수정)` : '기본'}{r.until ? ` · ~${r.until.slice(5)}` : ''}{status !== '활성' ? ` · ${status}` : ''}</span>
              </span>
              <button className="ghost small" onClick={() => toggle(r.id)}>
                {r.enabled ? '끄기' : '켜기'}
              </button>
            </div>
            <div className="small">
              {describeWhen(r.when, cfg.params)} → {describeThen(r.then, cfg.params)}
            </div>
            {r.then.note && <div className="muted small">{interpolate(r.then.note, cfg.params)}</div>}
          </li>
        ))}
      </ul>
      <p className="muted small">규칙 추가·수정은 Claude 판단 기록으로 해요(상담 탭). 여기서는 켜고 끄기만 됩니다.</p>
    </Card>
  );
}

function SyncCard() {
  const st = useSyncStatus();
  const [token, setToken] = useState('');
  const gist = getGistId();
  return (
    <Card title="Gist 동기화">
      {st.connected ? (
        <>
          <p className="small">
            연결됨{gist ? ` · gist ${gist.slice(0, 7)}` : ''}
            {st.running ? ' · 동기화 중…' : st.lastSync ? ` · 마지막 ${st.lastSync.slice(5, 16).replace('T', ' ')}${st.lastResult ? ` (${st.lastResult})` : ''}` : ''}
          </p>
          {st.error && <p className="warn-line">{st.error}</p>}
          <div className="row gap">
            <button className="primary" disabled={st.running} onClick={() => void syncNow()}>
              지금 동기화
            </button>
            <button
              className="ghost"
              onClick={() => {
                if (confirm('이 기기에서 토큰을 지우고 동기화를 끌까요? 기록은 그대로 남아요.')) disconnect();
              }}
            >
              연결 해제
            </button>
          </div>
          <p className="muted small">앱을 열 때·다시 볼 때, 기록 저장 20초 뒤, 마감·판단 적용 때 자동으로 동기화해요. 같은 날 기록은 나중에 고친 기기 것이 남아요.</p>
        </>
      ) : (
        <>
          <p className="small">
            GitHub에서 <b>gist 권한만</b> 있는 토큰(classic, scope: gist)을 만들어 넣으세요. 토큰은 이 기기에만 저장되고 내보내기 파일에도 들어가지 않아요.
          </p>
          <input type="password" className="search" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ghp_…" autoComplete="off" aria-label="Gist 토큰" />
          <button
            className="primary wide"
            disabled={!token.trim() || st.running}
            onClick={async () => {
              await connect(token);
              setToken('');
            }}
          >
            연결하고 동기화
          </button>
          {st.error && <p className="warn-line">{st.error}</p>}
          <p className="muted small">두 번째 기기도 같은 토큰을 넣으면 같은 비공개 gist를 찾아 이어 써요.</p>
        </>
      )}
    </Card>
  );
}

const EMPTY_FOOD = { name: '', serving: '1인분', kcal: null, protein: null, carb: null, fat: null, sodiumMg: null } as const;
type FoodDraft = { id?: string; name: string; serving: string; kcal: number | null; protein: number | null; carb: number | null; fat: number | null; sodiumMg: number | null };

function MyFoodsCard({ data }: { data: AppData }) {
  const [draft, setDraft] = useState<FoodDraft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = [...data.customFoods].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const set = (p: Partial<FoodDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  const save = async () => {
    if (!draft) return;
    const { id, ...rest } = draft;
    const v = validateFood(rest);
    if (typeof v === 'string') return setErr(v);
    const same = data.customFoods.find((f) => f.name.replace(/\s+/g, '') === v.name.replace(/\s+/g, '') && f.id !== id);
    if (same && !confirm(`"${same.name}"이 이미 있어요. 덮어쓸까요?`)) return;
    const food: Food = { id: id ?? same?.id ?? foodIdFor(v.name), ...v, category: '내 음식', custom: true };
    const fill = fillUnanalyzed(data.records, [food]);
    await saveMyFood(food, fill.days);
    setErr(null);
    setDraft(null);
    if (fill.fills.length) alert(`미분석 기록 ${fill.fills.length}건을 이 음식으로 채웠어요`);
  };

  const remove = async (f: Food) => {
    const used = Object.values(data.records).reduce((n, r) => n + r.log.meals.reduce((m, x) => m + x.items.filter((i) => i.foodId === f.id).length, 0), 0);
    if (!confirm(`${f.name}을 지울까요?${used ? ` 이 음식을 쓴 기록 ${used}건은 이름이 같은 내장 음식이 없으면 미분석으로 보여요.` : ''}`)) return;
    await deleteMyFood(f.id);
  };

  return (
    <Card
      title={`내 음식 (${list.length})`}
      right={
        !draft && (
          <button className="link" onClick={() => { setErr(null); setDraft({ ...EMPTY_FOOD }); }}>
            + 추가
          </button>
        )
      }
    >
      {draft && (
        <div className="food-form">
          <label className="row">
            <span>이름</span>
            <input value={draft.name} onChange={(e) => set({ name: e.target.value })} aria-label="음식 이름" />
          </label>
          <label className="row">
            <span>1회 양</span>
            <input value={draft.serving} onChange={(e) => set({ serving: e.target.value })} aria-label="1회 양" />
          </label>
          {(
            [
              ['kcal', '칼로리', 'kcal'],
              ['protein', '단백질', 'g'],
              ['carb', '탄수화물', 'g'],
              ['fat', '지방', 'g'],
              ['sodiumMg', '나트륨', 'mg'],
            ] as const
          ).map(([k, label, unit]) => (
            <label key={k} className="row">
              <span>{label}</span>
              <NumInput value={draft[k]} onChange={(v) => set({ [k]: v })} suffix={unit} width={80} ariaLabel={label} />
            </label>
          ))}
          {err && <p className="warn-line">{err}</p>}
          <div className="row gap">
            <button className="primary" onClick={save}>
              저장
            </button>
            <button className="ghost" onClick={() => setDraft(null)}>
              취소
            </button>
          </div>
          <p className="muted small">같은 이름의 미분석 기록이 있으면 이 값으로 채워요.</p>
        </div>
      )}
      {!list.length && !draft && <p className="muted small">아직 없어요. 판단 기록의 foods나 여기서 추가한 음식이 모여요.</p>}
      <ul className="items">
        {list.map((f) => (
          <li key={f.id} className="row">
            <span>
              {f.name} <span className="muted small">{f.serving} · {f.kcal}kcal · 단 {f.protein}g · 탄 {f.carb}g · 지 {f.fat}g · 나 {f.sodiumMg}mg</span>
            </span>
            <span>
              <button className="link" onClick={() => { setErr(null); setDraft({ id: f.id, name: f.name, serving: f.serving, kcal: f.kcal, protein: f.protein, carb: f.carb, fat: f.fat, sodiumMg: f.sodiumMg }); }}>
                고치기
              </button>
              <button className="link danger" onClick={() => remove(f)}>
                삭제
              </button>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
