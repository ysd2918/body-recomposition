import { useRef, useState } from 'react';
import { exportAll, importAll, parseBackup, resetAll, setMeta } from '../db/db';
import { checkTargetValue } from '../domain/bounds';
import { shortLabel, todaySeoul } from '../domain/date';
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
          <button className="ghost" onClick={() => fileRef.current?.click()}>
            가져오기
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
            if (!confirm('이 기기의 모든 기록과 설정을 지울까요? 먼저 내보내기를 권해요.')) return;
            if (!confirm('정말 지울까요? 되돌릴 수 없어요.')) return;
            await resetAll();
            setMsg('초기화했어요');
          }}
        >
          이 기기 데이터 초기화
        </button>
      </Card>
      <p className="muted small center">Gist 동기화는 3단계에서 추가됩니다.</p>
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
              {g.date < today && <span className="muted small"> (지남)</span>}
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
      <p className="muted small">등록한 날은 운동이 빠지고, 그 주 근력 세션은 다른 날로 옮겨요.</p>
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
