import { useEffect, useState, type ReactNode } from 'react';
import { isStrength } from '../domain/bounds';
import { shortLabel } from '../domain/date';
import { SESSION_LABEL } from '../domain/schedule';
import type { Config, Plan, Range, Verdict } from '../domain/types';

export function Card({ title, children, tone, right }: { title?: ReactNode; children: ReactNode; tone?: 'warn' | 'accent' | 'muted'; right?: ReactNode }) {
  return (
    <section className={`card ${tone ? `card-${tone}` : ''}`}>
      {title && (
        <div className="card-head">
          <h2>{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Seg<T extends string | number | boolean>({ value, options, onChange, label }: { value: T | null | undefined; options: { v: T; label: string }[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 입력 중에는 문자열로 두고, 벗어날 때 숫자로 넘긴다 */
export function NumInput({ value, onChange, step = 'any', placeholder, width, suffix, ariaLabel }: { value: number | null | undefined; onChange: (v: number | null) => void; step?: string; placeholder?: string; width?: number; suffix?: string; ariaLabel?: string }) {
  const [s, setS] = useState(value === null || value === undefined ? '' : String(value));
  useEffect(() => {
    setS(value === null || value === undefined ? '' : String(value));
  }, [value]);
  return (
    <span className="num">
      <input
        type="text"
        inputMode="decimal"
        step={step}
        value={s}
        placeholder={placeholder}
        aria-label={ariaLabel}
        style={width ? { width } : undefined}
        onChange={(e) => setS(e.target.value)}
        onBlur={() => {
          const t = s.trim().replace(',', '.');
          if (t === '') return onChange(null);
          const n = Number(t);
          if (Number.isFinite(n)) onChange(n);
          else setS(value === null || value === undefined ? '' : String(value));
        }}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  );
}

export function VerdictChip({ v }: { v: Verdict }) {
  // 평가는 다음 행동을 정하는 입력값이라 벌점처럼 보이지 않게 부드러운 말로 보여준다
  const cls = v === '달성' ? 'ok' : v === '부분' ? 'part' : v === '미달' ? 'bad' : 'na';
  const label = v === '달성' ? '충족' : v === '부분' ? '일부' : v === '미달' ? '못 함' : '해당 없음';
  return <span className={`chip chip-${cls}`}>{label}</span>;
}

export const fmtRange = (r: Range | null, unit = '') => (r ? `${r[0].toLocaleString()}~${r[1].toLocaleString()}${unit}` : '—');
const rirText = (r: Range) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}~${r[1]}`);

export function PlanCard({ plan, cfg, compact, intake }: { plan: Plan; cfg: Config; compact?: boolean; intake?: { kcal: number; protein: number } | null }) {
  const n = plan.nutrition;
  const strength = isStrength(plan.type);
  return (
    <div className="plan">
      <div className="plan-type">
        <strong>{SESSION_LABEL[plan.type]}</strong>
        {plan.workoutTime && <span className="muted"> · {plan.workoutTime}</span>}
        {strength && <span className="muted"> · {plan.equipment === 'home' ? '플랜 B 홈트' : plan.equipment === 'gym' ? '플랜 A 헬스장' : '헬스장 여부는 체크인 후 확정'}</span>}
      </div>
      {plan.movedFrom && <p className="note">옮겨온 세션: {plan.movedFrom}</p>}
      {plan.deferred && <p className="note">근력 세션은 미루고 오늘은 유산소·모빌리티</p>}

      {strength && (
        <>
          <table className="ex">
            <thead>
              <tr>
                <th>종목</th>
                <th>세트×횟수</th>
                <th>무게</th>
                <th>여력</th>
              </tr>
            </thead>
            <tbody>
              {plan.exercises.map((e) => (
                <tr key={e.name}>
                  <td>
                    {e.name}
                    {e.note && <div className="muted small">{e.note}</div>}
                  </td>
                  <td>
                    {e.sets}×{e.reps}
                    {e.perSide ? ' (각)' : ''}
                  </td>
                  <td>{e.targetKg !== null ? `${e.targetKg}kg` : '기록'}</td>
                  <td>{rirText(e.rir)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!compact && <p className="muted small">{cfg.sessions.common.warmup}</p>}
          {plan.equipment === 'home' && <p className="warn-line">⚠ {cfg.sessions.common.homeSafety}</p>}
        </>
      )}
      {(plan.cardioMin > 0 || plan.walkMin > 0 || plan.mobilityMin > 0) && (
        <p>
          {[plan.cardioMin > 0 && `유산소 ${plan.cardioMin}분`, plan.walkMin > 0 && `걷기 ${plan.walkMin}분`, plan.mobilityMin > 0 && `모빌리티 ${plan.mobilityMin}분`].filter(Boolean).join(' + ')}
        </p>
      )}

      <div className="nut">
        {n.mode === 'gathering' ? (
          <p>식단 목표 없음 · 모임 전까지 단백질 {n.proteinG}g 이상</p>
        ) : n.mode === 'event' ? (
          <p>오늘은 목표 숫자 없음</p>
        ) : (
          <ul className="fill">
            <li>
              <b>단백질 {n.proteinG}g</b>
              {intake && <span className="muted"> · {intake.protein >= n.proteinG ? '채움' : `${n.proteinG - intake.protein}g 남음`}</span>}
            </li>
            <li>
              <b>칼로리 {fmtRange(n.kcal, '')}</b> (음식 + 술)
              {intake && n.kcal && <span className="muted"> · 지금 {intake.kcal.toLocaleString()}{intake.kcal > n.kcal[1] ? `, ${(intake.kcal - n.kcal[1]).toLocaleString()} 넘음` : `, 상한까지 ${(n.kcal[1] - intake.kcal).toLocaleString()}`}</span>}
            </li>
            {n.mode === 'peakLoad' ? (
              <li>
                탄수화물 {fmtRange(n.carbG, 'g')} (로딩) · 지방 {fmtRange(n.fatG, 'g')}
              </li>
            ) : (
              <li>
                탄수화물·지방은 남은 칼로리 안에서 자유 · 지방 {cfg.settings.targets.fatMinG ?? 50}g 이상
                {n.mode === 'training' && ` · 운동 전후 탄수화물 ${cfg.settings.targets.carbAroundTrainingG ?? 60}g 이상`}
              </li>
            )}
            {n.sodiumMg && <li className="muted">나트륨 권장 {fmtRange(n.sodiumMg, 'mg')} (안내만, 기록 안 함)</li>}
            <li className="muted">걸음 {n.stepsTarget.toLocaleString()}</li>
          </ul>
        )}
      </div>

      {!compact && n.mode === 'event' && (
        <ul className="meals">
          {plan.meals.map((m) => (
            <li key={m.slot + m.time}>
              <b>{m.time}</b> {m.slot} — {m.guide}
            </li>
          ))}
        </ul>
      )}

      {plan.notes.length > 0 && (
        <ul className="notes">
          {plan.notes.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}

      {n.mode === 'gathering' && (
        <Card title="모임 대처 카드" tone="accent">
          <ul>
            {cfg.gatheringCard.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Card>
      )}

      <details className="why">
        <summary>왜 이 제안?</summary>
        <ul>
          {plan.reasons.map((r, i) => (
            <li key={r.ruleId + i}>
              {r.text}
              {r.detail && <div className="muted small">{r.detail}</div>}
            </li>
          ))}
          {plan.exercises.flatMap((e) =>
            (e.reasons ?? []).map((r, i) => (
              <li key={e.name + r.ruleId + i}>
                {e.name}: {r.text} {e.lastKg !== null && e.targetKg !== null && `(${e.lastKg} → ${e.targetKg}kg)`}
                {r.detail && <div className="muted small">{r.detail}</div>}
              </li>
            )),
          )}
        </ul>
        <p className="muted small">
          {shortLabel(plan.date)} · 이번 주 근력 {plan.weekStrength.done}회 완료 / {plan.weekStrength.planned}회 예정
        </p>
      </details>
    </div>
  );
}
