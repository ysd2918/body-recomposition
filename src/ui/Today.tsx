import { useEffect, useMemo, useState } from 'react';
import { savePlanSnapshot, setMeta, updateDay } from '../db/db';
import { addDays, shortLabel } from '../domain/date';
import { coachMemo } from '../domain/judgment';
import { buildPlan } from '../domain/plan';
import { weekOverview } from '../domain/schedule';
import { dDay, gatheringFor, measurementDue, phaseFor, programWeekNumber, SESSION_LABEL } from '../domain/schedule';
import type { Checkin } from '../domain/types';
import { Card, NumInput, PlanCard, Seg, VerdictChip } from './components';
import type { AppData } from './store';

const MEASURE_GUIDE = {
  weightKg: '기상 직후, 화장실 다녀온 뒤, 먹기 전. 같은 체중계·같은 복장',
  waistCm: '배꼽 높이, 숨을 편히 내쉰 상태, 줄자 수평. 2번 재서 평균',
};

export function Today({ data, goClose }: { data: AppData; goClose: () => void }) {
  const { cfg, records, today, now, input } = data;
  const rec = records[today];
  const plan = useMemo(() => buildPlan(today, input), [today, input]);

  // 오늘 계획 스냅샷 저장 (재배치·과식 판정에 쓰인다)
  useEffect(() => {
    if (!data.loaded) return;
    if (JSON.stringify(rec?.plan ?? null) !== JSON.stringify(plan)) void savePlanSnapshot(today, plan);
  }, [plan, rec?.plan, today, data.loaded]);

  const phase = phaseFor(today, cfg);
  const gathering = gatheringFor(today, cfg, records);
  const y = records[addDays(today, -1)];
  const memo = coachMemo(today, data.judgments);
  const week = useMemo(() => weekOverview(today, cfg, records, today), [today, cfg, records]);
  const due = measurementDue(today, cfg, records);
  const closed = !!rec?.review;
  const late = now >= '22:00';

  return (
    <div className="screen">
      <header className="top">
        <div className="dday">D-{dDay(today, cfg)}</div>
        <div>
          <div className="date">{shortLabel(today)}</div>
          <div className="muted small">
            {phase ? `${phase.label} 단계 · ${programWeekNumber(today, cfg)}주차` : '프로그램 기간 밖'} · {SESSION_LABEL[plan.type]}
          </div>
        </div>
      </header>

      {late && !closed && (
        <button className="banner" onClick={goClose}>
          22시가 넘었어요. 오늘 마감하기 →
        </button>
      )}

      {(y?.review || memo) && (
        <Card title={memo ? '어제 평가 · 코치 메모' : '어제 평가'} tone="muted">
          {y?.review && (
            <>
              <div className="chips">
                {Object.entries(y.review.verdicts).map(([k, v]) => (
                  <span key={k} className="chip-row">
                    {k} <VerdictChip v={v} />
                  </span>
                ))}
              </div>
              {y.review.comments[0] && <p className="small">{y.review.comments[0]}</p>}
            </>
          )}
          {memo && (
            <p className="note">
              {memo.record.memo}
              <span className="muted small"> · 판단 기록 {shortLabel(memo.record.date)}</span>
            </p>
          )}
        </Card>
      )}

      <CheckinCard key={today} date={today} checkin={rec?.checkin ?? null} due={due} />

      <Card title="오늘 제안" right={!rec?.checkin ? <span className="muted small">체크인 후 확정</span> : undefined}>
        <PlanCard plan={plan} cfg={cfg} />
      </Card>

      <GatheringBox data={data} gathering={gathering} />

      <details className="card week">
        <summary>이번 주 일정 (근력 {week.strength}회)</summary>
        <ul>
          {week.lines.map((l) => (
            <li key={l.date} className={l.date === today ? 'strong' : l.date < today ? 'muted' : ''}>
              {l.text}
            </li>
          ))}
        </ul>
        {week.dropped.map((d) => (
          <p key={d} className="warn-line">
            {d}
          </p>
        ))}
      </details>

      <button className="primary wide" onClick={goClose}>
        {closed ? '마감 다시 보기' : '오늘 마감'}
      </button>
    </div>
  );
}

function CheckinCard({ date, checkin, due }: { date: string; checkin: Checkin | null; due: ReturnType<typeof measurementDue> }) {
  const [c, setC] = useState<Checkin>(checkin ?? { sleepH: null, soreness: null, fatigue: null, gym: null });
  const [open, setOpen] = useState(!checkin);
  useEffect(() => {
    if (checkin) setC(checkin);
  }, [checkin]);
  const set = (p: Partial<Checkin>) => setC((x) => ({ ...x, ...p }));
  const complete = c.sleepH !== null && c.soreness !== null && c.fatigue !== null && c.gym !== null;

  const save = async () => {
    await updateDay(date, (r) => {
      r.checkin = c;
      // 어제 놓친 측정은 어제 기록에 넣는다
    });
    if (due.missedFrom) {
      const m: Partial<Checkin> = {};
      if (c.weightKg != null) m.weightKg = c.weightKg;
      if (c.waistCm != null) m.waistCm = c.waistCm;
      if (Object.keys(m).length) {
        await updateDay(due.missedFrom, (r) => {
          r.checkin = { ...(r.checkin ?? { sleepH: null, soreness: null, fatigue: null, gym: null }), ...m };
        });
        await updateDay(date, (r) => {
          if (r.checkin) {
            delete r.checkin.weightKg;
            delete r.checkin.waistCm;
          }
        });
      }
    }
    setOpen(false);
  };

  if (!open && checkin) {
    return (
      <Card title="아침 체크인" right={<button className="link" onClick={() => setOpen(true)}>고치기</button>}>
        <p className="small">
          수면 {checkin.sleepH}h · 근육통 {checkin.soreness} · 피로 {checkin.fatigue} · {checkin.gym ? '헬스장' : '홈트'}
          {checkin.weightKg != null && ` · 체중 ${checkin.weightKg}kg`}
          {checkin.waistCm != null && ` · 복부 ${checkin.waistCm}cm`}
        </p>
      </Card>
    );
  }

  return (
    <Card title="아침 체크인 (30초)">
      {due.fields.length > 0 && (
        <div className="measure">
          <p className="strong">{due.missedFrom ? `${shortLabel(due.missedFrom)} 측정을 놓쳤어요. 지금 재도 괜찮아요` : '오늘은 측정일'}</p>
          {due.fields.includes('weightKg') && (
            <label className="row">
              <span>공복 체중</span>
              <NumInput value={c.weightKg} onChange={(v) => set({ weightKg: v })} suffix="kg" width={80} ariaLabel="공복 체중" />
            </label>
          )}
          {due.fields.includes('waistCm') && (
            <label className="row">
              <span>복부 둘레</span>
              <NumInput value={c.waistCm} onChange={(v) => set({ waistCm: v })} suffix="cm" width={80} ariaLabel="복부 둘레" />
            </label>
          )}
          <p className="muted small">{due.fields.map((f) => MEASURE_GUIDE[f]).join(' / ')}</p>
        </div>
      )}
      <label className="row">
        <span>수면</span>
        <NumInput value={c.sleepH} onChange={(v) => set({ sleepH: v })} suffix="시간" width={64} ariaLabel="수면 시간" />
      </label>
      <div className="row">
        <span>근육통</span>
        <Seg label="근육통" value={c.soreness} onChange={(v) => set({ soreness: v })} options={[1, 2, 3, 4, 5].map((v) => ({ v, label: String(v) }))} />
      </div>
      <div className="row">
        <span>피로</span>
        <Seg label="피로" value={c.fatigue} onChange={(v) => set({ fatigue: v })} options={[1, 2, 3, 4, 5].map((v) => ({ v, label: String(v) }))} />
      </div>
      <div className="row">
        <span>헬스장 갈 수 있나</span>
        <Seg label="헬스장" value={c.gym} onChange={(v) => set({ gym: v })} options={[{ v: true, label: '예' }, { v: false, label: '아니오' }]} />
      </div>
      <button className="primary wide" disabled={!complete} onClick={save}>
        체크인 저장
      </button>
    </Card>
  );
}

function GatheringBox({ data, gathering }: { data: AppData; gathering: { time: string; note: string } | null }) {
  const { today, cfg } = data;
  const [asking, setAsking] = useState(false);
  const [time, setTime] = useState('18:00');
  const registered = cfg.gatherings.some((g) => g.date === today);

  if (gathering) {
    return (
      <button
        className="ghost wide"
        onClick={async () => {
          if (!confirm('오늘 모임을 취소할까요? 오늘 계획이 원래대로 돌아갑니다.')) return;
          await updateDay(today, (r) => {
            r.gathering = null;
          });
          if (registered) await setMeta('gatherings', cfg.gatherings.filter((g) => g.date !== today));
        }}
      >
        모임 취소 ({gathering.time})
      </button>
    );
  }
  if (!asking) {
    return (
      <button className="ghost wide" onClick={() => setAsking(true)}>
        오늘은 청첩장 모임일
      </button>
    );
  }
  return (
    <Card title="모임 시각">
      <div className="row">
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="모임 시각" />
        <button
          className="primary"
          onClick={async () => {
            await updateDay(today, (r) => {
              r.gathering = { time, note: '청첩장 모임' };
            });
            setAsking(false);
          }}
        >
          확인
        </button>
        <button className="link" onClick={() => setAsking(false)}>
          닫기
        </button>
      </div>
      <p className="muted small">오늘 운동은 빠지고, 그 주 근력 세션은 다른 날로 옮겨요.</p>
    </Card>
  );
}
