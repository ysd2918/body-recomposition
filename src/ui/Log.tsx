import { useMemo, useState } from 'react';
import { searchFoods } from '../data/foods';
import { updateDay } from '../db/db';
import { isStrength } from '../domain/bounds';
import { addDays, shortLabel } from '../domain/date';
import { emptyRecord } from '../domain/history';
import { alcoholGrams, alcoholKcal, mealTotals, remainingHint, sojuGlasses, totalAlcoholGrams } from '../domain/nutrition';
import { buildPlan } from '../domain/plan';
import { parseWorkoutText } from '../domain/workoutText';
import type { AlcoholLog, DayLog, DayRecord, ExerciseLog, FoodItemLog, MealLog, Plan } from '../domain/types';
import { Card, NumInput, Seg } from './components';
import type { AppData } from './store';

type Tab = '운동' | '식단' | '생활';

export function Log({ data, goClose }: { data: AppData; goClose: () => void }) {
  const [date, setDate] = useState(data.today);
  const [tab, setTab] = useState<Tab>('식단');
  const rec = data.records[date] ?? emptyRecord(date);
  const plan = useMemo(() => rec.plan ?? buildPlan(date, data.input), [rec.plan, date, data.input]);
  const save = (fn: (l: DayLog) => void) =>
    updateDay(date, (r) => {
      fn(r.log);
    });

  return (
    <div className="screen">
      <header className="top">
        <div className="date-nav">
          <button className="link" onClick={() => setDate(addDays(date, -1))} aria-label="전날">
            ◀
          </button>
          <span className="date">{shortLabel(date)}</span>
          <button className="link" disabled={date >= data.today} onClick={() => setDate(addDays(date, 1))} aria-label="다음날">
            ▶
          </button>
        </div>
        <Seg value={tab} onChange={setTab} options={(['운동', '식단', '생활'] as Tab[]).map((v) => ({ v, label: v }))} />
      </header>
      <Totals data={data} rec={rec} plan={plan} />
      {tab === '운동' && <WorkoutLog rec={rec} plan={plan} save={save} />}
      {tab === '식단' && <FoodLog data={data} rec={rec} plan={plan} save={save} />}
      {tab === '생활' && <LifeLog data={data} rec={rec} plan={plan} save={save} />}
      {date === data.today && (
        <button className="primary wide" onClick={goClose}>
          오늘 마감으로
        </button>
      )}
    </div>
  );
}

function Totals({ data, rec, plan }: { data: AppData; rec: DayRecord; plan: Plan }) {
  const food = mealTotals(rec.log.meals, data.input.foods);
  const alc = alcoholKcal(rec.log.alcohol, data.cfg.settings);
  const t = { ...food, kcal: food.kcal + alc };
  const hints = remainingHint(t, plan, rec.date === data.today ? data.now : '23:59');
  const n = plan.nutrition;
  return (
    <div className="totals">
      <div className="tot-row">
        <span>
          <b>{t.kcal.toLocaleString()}</b>
          {n.kcal ? `/${n.kcal[1].toLocaleString()}` : ''} kcal{alc ? ` (술 ${alc})` : ''}
        </span>
        <span>
          단 <b>{t.protein}</b>/{n.proteinG}g
        </span>
        <span>탄 {t.carb}g</span>
        <span>지 {t.fat}g</span>
        <span>Na {t.sodiumMg.toLocaleString()}</span>
      </div>
      {hints.map((h) => (
        <div key={h} className="small">
          {h}
        </div>
      ))}
    </div>
  );
}

type Save = (fn: (l: DayLog) => void) => Promise<void>;

function fromPlan(plan: Plan): ExerciseLog[] {
  return plan.exercises.map((e) => ({
    name: e.name,
    reps: e.reps,
    status: 'pending',
    sets: Array.from({ length: e.sets }, () => ({ kg: e.targetKg, reps: null, rir: null })),
  }));
}

function WorkoutLog({ rec, plan, save }: { rec: DayRecord; plan: Plan; save: Save }) {
  const log = rec.log;
  const shown = log.exercises.length ? log.exercises : isStrength(plan.type) ? fromPlan(plan) : [];
  const [newName, setNewName] = useState('');
  const edit = (i: number, fn: (e: ExerciseLog) => void) =>
    save((l) => {
      if (!l.exercises.length) l.exercises = structuredClone(shown);
      fn(l.exercises[i]);
    });
  const rirDefault = plan.exercises[0]?.rir[0] ?? 3;

  return (
    <>
      <PasteWorkout save={save} hasLog={log.exercises.length > 0} />
      {shown.map((e, i) => (
        <Card
          key={e.name + i}
          title={
            <RenameName
              name={e.name}
              onRename={(n) =>
                edit(i, (x) => {
                  x.name = n;
                })
              }
            />
          }
          tone={e.status === 'skipped' ? 'muted' : undefined}
          right={<span className="muted small">목표 {e.reps ?? '—'}</span>}
        >
          {e.sets.map((s, j) => (
            <div className="set-row" key={j}>
              <span className="muted">{j + 1}</span>
              <NumInput value={s.kg} width={60} suffix="kg" ariaLabel={`${e.name} ${j + 1}세트 무게`} onChange={(v) => edit(i, (x) => void (x.sets[j].kg = v))} />
              <NumInput value={s.reps} width={44} suffix="회" ariaLabel={`${e.name} ${j + 1}세트 횟수`} onChange={(v) => edit(i, (x) => void ((x.sets[j].reps = v), x.sets[j].rir === null && (x.sets[j].rir = rirDefault)))} />
              <span className="muted small">여력</span>
              <Seg label="여력" value={s.rir} onChange={(v) => edit(i, (x) => void (x.sets[j].rir = v))} options={[0, 1, 2, 3, 4].map((v) => ({ v, label: String(v) }))} />
            </div>
          ))}
          <div className="row gap">
            <button className="link" onClick={() => edit(i, (x) => void x.sets.push({ ...(x.sets.at(-1) ?? { kg: null, reps: null, rir: null }), reps: null }))}>
              + 세트
            </button>
            <button className="link" disabled={e.sets.length <= 1} onClick={() => edit(i, (x) => void x.sets.pop())}>
              − 세트
            </button>
            <span className="spacer" />
            <Seg
              label="상태"
              value={e.status}
              onChange={(v) => edit(i, (x) => void (x.status = v))}
              options={[
                { v: 'done', label: '완료' },
                { v: 'skipped', label: '건너뜀' },
              ]}
            />
          </div>
        </Card>
      ))}
      <Card title="종목 추가">
        <div className="row">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="종목 이름" />
          <button
            className="primary"
            disabled={!newName.trim()}
            onClick={async () => {
              await save((l) => {
                if (!l.exercises.length) l.exercises = structuredClone(shown);
                l.exercises.push({ name: newName.trim(), status: 'pending', sets: [{ kg: null, reps: null, rir: null }] });
              });
              setNewName('');
            }}
          >
            추가
          </button>
        </div>
      </Card>
      <Card title="테니스">
        <div className="row">
          <NumInput value={log.tennis?.min ?? null} width={60} suffix="분" ariaLabel="테니스 시간" onChange={(v) => save((l) => void (l.tennis = v ? { min: v, intensity: l.tennis?.intensity ?? '보통' } : null))} />
          <Seg value={log.tennis?.intensity ?? null} onChange={(v) => save((l) => void (l.tennis = { min: l.tennis?.min ?? 60, intensity: v }))} options={(['가벼움', '보통', '강함'] as const).map((v) => ({ v, label: v }))} />
        </div>
      </Card>
      <Card title="HIIT·러닝·걷기">
        {log.cardio.map((c, i) => (
          <div className="row" key={i}>
            <input value={c.kind} onChange={(e) => save((l) => void (l.cardio[i].kind = e.target.value))} aria-label="종류" style={{ width: 110 }} />
            <NumInput value={c.min} width={50} suffix="분" ariaLabel="시간" onChange={(v) => save((l) => void (l.cardio[i].min = v ?? 0))} />
            {(c.kind === '러닝' || c.distanceKm != null) && <NumInput value={c.distanceKm ?? null} width={50} suffix="km" ariaLabel="거리" onChange={(v) => save((l) => void (l.cardio[i].distanceKm = v))} />}
            <button className="link" onClick={() => save((l) => void l.cardio.splice(i, 1))}>
              삭제
            </button>
          </div>
        ))}
        <div className="row gap">
          {CARDIO_PRESETS.map(([k, min]) => (
            <button key={k} className="ghost small" onClick={() => save((l) => void l.cardio.push({ kind: k, min: k === '모빌리티' ? plan.mobilityMin || min : k === 'HIIT' ? min : plan.cardioMin || plan.walkMin || min }))}>
              + {k}
            </button>
          ))}
        </div>
        <p className="muted small">HIIT는 고강도 유산소 1회로 따로 세고 근력 횟수에는 넣지 않아요.</p>
      </Card>
    </>
  );
}

const ALCOHOL_PRESETS: (Pick<AlcoholLog, 'kind'> & { label: string; ml: number; abv: number })[] = [
  { label: '소주 1잔', kind: '소주', ml: 50, abv: 16.5 },
  { label: '소주 1병', kind: '소주', ml: 360, abv: 16.5 },
  { label: '맥주 500', kind: '맥주', ml: 500, abv: 5 },
  { label: '레몬진 500', kind: '레몬진', ml: 500, abv: 9 },
  { label: '하이볼', kind: '하이볼', ml: 350, abv: 7 },
  { label: '와인 1잔', kind: '와인', ml: 150, abv: 13 },
  { label: '막걸리 1병', kind: '막걸리', ml: 750, abv: 6 },
];

const CARDIO_PRESETS: [string, number][] = [
  ['HIIT', 25],
  ['러닝', 30],
  ['걷기', 30],
  ['언덕 걷기', 30],
  ['자전거', 30],
  ['모빌리티', 15],
];

const PASTE_EXAMPLE = ['1. 하체 | 바벨 백스쿼트', '1세트: 40kg × 10회', '2세트: 40kg × 10회'].join(String.fromCharCode(10));

function PasteWorkout({ save, hasLog }: { save: Save; hasLog: boolean }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    const r = parseWorkoutText(text);
    if (!r.exercises.length) return setMsg('읽은 종목이 없어요. "1. 부위 | 종목" 줄과 "1세트: 40kg × 10회" 줄 형식인지 확인하세요');
    await save((l) => {
      // 아직 아무것도 안 적은 계획 종목은 지우고, 같은 이름은 붙여넣은 기록으로 바꾼다
      l.exercises = l.exercises.filter((e) => e.sets.some((s) => (s.reps ?? 0) > 0) && !r.exercises.some((x) => x.name === e.name));
      l.exercises.push(...r.exercises.map(({ category: _c, ...e }) => e));
    });
    setText('');
    setMsg(`${r.exercises.length}종목 ${r.exercises.reduce((n, e) => n + e.sets.length, 0)}세트를 넣었어요${r.unread.length ? ` · 못 읽은 줄: ${r.unread.join(' / ')}` : ''}`);
  };
  const [open, setOpen] = useState(!hasLog);
  return (
    <details className="card paste" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>운동 기록 붙여넣기</summary>
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={PASTE_EXAMPLE} aria-label="운동 기록 텍스트" />
      <button className="primary wide" disabled={!text.trim()} onClick={run}>
        읽어서 넣기
      </button>
      {msg && <p className="small">{msg}</p>}
      <p className="muted small">여력(RIR)은 안 적어도 돼요. 워밍업 세트는 같이 붙여도 작업 세트(최고 무게의 80% 이상)만 평가해요.</p>
    </details>
  );
}

function RenameName({ name, onRename }: { name: string; onRename: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(name);
  if (!editing)
    return (
      <span>
        {name}{' '}
        <button className="link small" onClick={() => (setV(name), setEditing(true))}>
          교체
        </button>
      </span>
    );
  return (
    <span className="row">
      <input value={v} onChange={(e) => setV(e.target.value)} aria-label="새 종목 이름" />
      <button
        className="link small"
        onClick={() => {
          if (v.trim()) onRename(v.trim());
          setEditing(false);
        }}
      >
        확인
      </button>
    </span>
  );
}

const QTYS = [0.5, 1, 1.5, 2];

function FoodLog({ data, rec, plan, save }: { data: AppData; rec: DayRecord; plan: Plan; save: Save }) {
  const slots = [...plan.meals.map((m) => m.slot).filter((s) => s !== '물'), '기타'];
  const [slot, setSlot] = useState(slots[0]);
  const [q, setQ] = useState('');
  const [direct, setDirect] = useState<string | null>(null);
  const results = useMemo(() => searchFoods(data.foods, q, 20), [data.foods, q]);
  const meal = rec.log.meals.find((m) => m.slot === slot);
  const defaultTime = plan.meals.find((m) => m.slot === slot)?.time;
  const nowOrPlan = /^\d{2}:\d{2}$/.test(defaultTime ?? '') ? defaultTime! : data.now;

  const withMeal = (fn: (m: MealLog) => void) =>
    save((l) => {
      let m = l.meals.find((x) => x.slot === slot);
      if (!m) {
        m = { slot, time: rec.date === data.today ? data.now : nowOrPlan, items: [] };
        l.meals.push(m);
      }
      fn(m);
    });

  return (
    <>
      <div className="slot-tabs">
        <Seg value={slot} onChange={setSlot} options={slots.map((s) => ({ v: s, label: s }))} />
      </div>
      <Card
        title={`${slot}${plan.meals.find((m) => m.slot === slot) ? ` · 계획 ${plan.meals.find((m) => m.slot === slot)!.time}` : ''}`}
        right={
          meal && (
            <input type="time" value={meal.time} aria-label="먹은 시간" onChange={(e) => withMeal((m) => void (m.time = e.target.value))} />
          )
        }
      >
        {plan.meals.find((m) => m.slot === slot) && <p className="muted small">{plan.meals.find((m) => m.slot === slot)!.guide}</p>}
        {meal?.items.length ? (
          <ul className="items">
            {meal.items.map((it, i) => {
              const f = it.macros ? { kcal: it.macros.kcal, protein: it.macros.protein } : it.foodId ? data.input.foods.get(it.foodId) : data.foods.find((x) => x.name === it.name);
              return (
                <li key={i}>
                  <div>
                    {it.name} {f ? <span className="muted small">{Math.round(f.kcal * it.qty)}kcal · 단 {Math.round(f.protein * it.qty)}g{it.macros ? ' · 직접 입력' : ''}</span> : <span className="chip chip-part">미분석</span>}
                  </div>
                  <div className="row">
                    <Seg value={it.qty} onChange={(v) => withMeal((m) => void (m.items[i].qty = v))} options={QTYS.map((v) => ({ v, label: `${v}` }))} />
                    <button className="link" onClick={() => withMeal((m) => void m.items.splice(i, 1))}>
                      삭제
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted small">아직 기록 없음</p>
        )}
        <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="음식 검색 (예: 닭가슴살, 국밥, 편의점)" />
        {q && (
          <ul className="results">
            {results.map((f) => (
              <li key={f.id}>
                <button
                  className="result"
                  onClick={async () => {
                    await withMeal((m) => void m.items.push({ foodId: f.id, name: f.name, qty: 1 }));
                    setQ('');
                  }}
                >
                  <span>{f.name}</span>
                  <span className="muted small">
                    {f.serving} · {f.kcal}kcal · 단 {f.protein}g
                  </span>
                </button>
              </li>
            ))}
            <li>
              <button className="result" onClick={() => setDirect(q.trim())}>
                <span>"{q.trim()}" 영양값 직접 입력</span>
                <span className="muted small">kcal·단백질만 알아도 됨</span>
              </button>
            </li>
            <li>
              <button
                className="result"
                onClick={async () => {
                  await withMeal((m) => void m.items.push({ name: q.trim(), qty: 1, unanalyzed: true }));
                  setQ('');
                }}
              >
                <span>"{q.trim()}" 이름만 저장</span>
                <span className="muted small">미분석 → 상담에서 채움</span>
              </button>
            </li>
          </ul>
        )}
        {!q && direct === null && (
          <button className="link" onClick={() => setDirect('')}>
            + 영양값 직접 입력 (여러 음식을 한 줄로)
          </button>
        )}
        {direct !== null && (
          <DirectFood
            initial={direct}
            onCancel={() => setDirect(null)}
            onSave={async (item) => {
              await withMeal((m) => void m.items.push(item));
              setDirect(null);
              setQ('');
            }}
          />
        )}
      </Card>
    </>
  );
}

function DirectFood({ initial, onSave, onCancel }: { initial: string; onSave: (item: FoodItemLog) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const [m, setM] = useState<{ kcal: number | null; protein: number | null; carb: number | null; fat: number | null }>({ kcal: null, protein: null, carb: null, fat: null });
  const ok = name.trim() && m.kcal !== null && m.kcal >= 0 && m.protein !== null && m.protein >= 0;
  return (
    <div className="food-form">
      <input className="search" value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 김치찌개, 밥 반공기, 계란말이" aria-label="먹은 음식" />
      <div className="row gap">
        <NumInput value={m.kcal} width={64} suffix="kcal" ariaLabel="칼로리" onChange={(v) => setM((x) => ({ ...x, kcal: v }))} />
        <NumInput value={m.protein} width={48} suffix="단g" ariaLabel="단백질" onChange={(v) => setM((x) => ({ ...x, protein: v }))} />
        <NumInput value={m.carb} width={48} suffix="탄g" ariaLabel="탄수화물" onChange={(v) => setM((x) => ({ ...x, carb: v }))} />
        <NumInput value={m.fat} width={48} suffix="지g" ariaLabel="지방" onChange={(v) => setM((x) => ({ ...x, fat: v }))} />
      </div>
      <div className="row gap">
        <button className="primary" disabled={!ok} onClick={() => onSave({ name: name.trim(), qty: 1, macros: { kcal: m.kcal ?? 0, protein: m.protein ?? 0, carb: m.carb ?? 0, fat: m.fat ?? 0 } })}>
          추가
        </button>
        <button className="ghost" onClick={onCancel}>
          취소
        </button>
      </div>
      <p className="muted small">칼로리·단백질은 꼭, 탄수화물·지방은 알면 넣어요. 모르면 "이름만 저장" 후 상담에서 채워요.</p>
    </div>
  );
}

function LifeLog({ data, rec, plan, save }: { data: AppData; rec: DayRecord; plan: Plan; save: Save }) {
  const log = rec.log;
  return (
    <>
      <Card title="걸음 수">
        <NumInput value={log.steps} width={100} suffix={`/ ${plan.nutrition.stepsTarget.toLocaleString()}보`} ariaLabel="걸음 수" onChange={(v) => save((l) => void (l.steps = v))} />
      </Card>
      <Card title="음주" right={log.alcohol.length > 0 && <span className="small">알코올 {totalAlcoholGrams(log.alcohol, data.cfg.settings)}g · {alcoholKcal(log.alcohol, data.cfg.settings)}kcal · 소주 {sojuGlasses(log.alcohol, data.cfg.settings)}잔</span>}>
        {log.alcohol.map((a, i) => (
          <div className="row" key={i}>
            <input value={a.kind} onChange={(e) => save((l) => void (l.alcohol[i].kind = e.target.value))} aria-label="술 이름" style={{ width: 90 }} />
            {a.ml != null ? (
              <>
                <NumInput value={a.ml} width={56} suffix="ml" ariaLabel="마신 양" onChange={(v) => save((l) => void (l.alcohol[i].ml = v))} />
                <NumInput value={a.abv ?? null} width={40} suffix="%" ariaLabel="도수" onChange={(v) => save((l) => void (l.alcohol[i].abv = v))} />
              </>
            ) : (
              <NumInput value={a.count} width={50} suffix="잔" ariaLabel="잔 수" onChange={(v) => save((l) => void (l.alcohol[i].count = v ?? 0))} />
            )}
            <span className="muted small">{Math.round(alcoholGrams(a, data.cfg.settings))}g</span>
            <button className="link" onClick={() => save((l) => void l.alcohol.splice(i, 1))}>
              삭제
            </button>
          </div>
        ))}
        <div className="row gap">
          {ALCOHOL_PRESETS.map((p) => (
            <button key={p.label} className="ghost small" onClick={() => save((l) => void l.alcohol.push({ kind: p.kind, count: 1, ml: p.ml, abv: p.abv }))}>
              + {p.label}
            </button>
          ))}
        </div>
        <p className="muted small">양(ml)과 도수를 고치면 순수 알코올(ml × 도수 × 0.789)과 kcal(× 7)이 다시 계산돼요. 술 kcal은 하루 칼로리에 더해요.</p>
        {plan.nutrition.mode === 'gathering' && (
          <div className="row">
            <span>2차 넘김</span>
            <Seg value={log.skippedSecondRound ?? null} onChange={(v) => save((l) => void (l.skippedSecondRound = v))} options={[{ v: true, label: '넘겼다' }, { v: false, label: '갔다' }]} />
          </div>
        )}
      </Card>
      <Card title="메모">
        <textarea key={rec.date} defaultValue={log.memo} rows={3} onBlur={(e) => save((l) => void (l.memo = e.target.value))} placeholder="컨디션, 특이사항" />
      </Card>
    </>
  );
}
