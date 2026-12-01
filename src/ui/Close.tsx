import { useEffect, useMemo, useState } from 'react';
import { localChanged, setMeta, updateDay } from '../db/db';
import { addDays, nowSeoulISO, shortLabel } from '../domain/date';
import { emptyRecord } from '../domain/history';
import { closeDay, setTarget, type WeeklySuggestion } from '../domain/review';
import { Card, fmtRange, PlanCard, Seg, VerdictChip } from './components';
import type { Reflection } from '../domain/types';

const EMPTY_REFLECTION: Reflection = { win: '', hard: '', tomorrow: '', hunger: null, stress: null, motivation: null };
import { copyText, CopyBox } from './copy';
import { consultMessage } from '../domain/consult';
import type { AppData } from './store';

export function Close({ data, onBack, goConsult }: { data: AppData; onBack: () => void; goConsult: () => void }) {
  const { today, cfg } = data;
  const [date, setDate] = useState(today);
  const rec = data.records[date] ?? emptyRecord(date);
  const res = useMemo(() => closeDay(date, { ...data.input, records: { ...data.records, [date]: rec } }), [date, data.input, data.records, rec]);
  const [note, setNote] = useState(rec.review?.consultNote ?? '');
  const [refl, setRefl] = useState<Reflection>(rec.review?.reflection ?? EMPTY_REFLECTION);
  const [applied, setApplied] = useState<string[]>([]);
  useEffect(() => {
    setNote(data.records[date]?.review?.consultNote ?? '');
    setRefl(data.records[date]?.review?.reflection ?? EMPTY_REFLECTION);
    // 날짜를 바꿀 때만 다시 채운다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const [consult, setConsult] = useState<{ text: string; copied: boolean } | null>(null);
  useEffect(() => setConsult(null), [date]);

  const save = async () => {
    await updateDay(date, (r) => {
      r.review = {
        closedAt: nowSeoulISO(),
        verdicts: res.evaluation.verdicts,
        comments: res.evaluation.comments,
        cumulative: res.cumulative,
        consultNote: note,
        reflection: refl,
        tomorrowDraft: res.tomorrow,
      };
    });
    localChanged(true); // 마감은 바로 동기화
  };
  const close = async () => {
    await save();
    onBack();
  };
  const askClaude = async () => {
    const text = consultMessage(date, { ...data.input, records: { ...data.records, [date]: rec } }, note, refl);
    const copied = await copyText(text); // 클릭 직후에 복사해야 iOS에서도 된다
    setConsult({ text, copied });
    await save();
  };

  const applyWeekly = async (s: WeeklySuggestion) => {
    if (s.error) return;
    await setMeta('settings', setTarget(cfg.settings, s.key, s.to));
    setApplied((a) => [...a, s.ruleId]);
  };

  return (
    <div className="screen">
      <header className="top">
        <button className="link" onClick={onBack}>
          ← 뒤로
        </button>
        <div className="date-nav">
          <button className="link" onClick={() => setDate(addDays(date, -1))} aria-label="전날">
            ◀
          </button>
          <span className="date">{shortLabel(date)} 마감</span>
          <button className="link" disabled={date >= today} onClick={() => setDate(addDays(date, 1))} aria-label="다음날">
            ▶
          </button>
        </div>
      </header>

      {res.notice && (
        <Card tone="warn">
          <p className="strong">{res.notice}</p>
        </Card>
      )}

      <Card title="오늘 평가">
        <div className="chips">
          {Object.entries(res.evaluation.verdicts).map(([k, v]) => (
            <span key={k} className="chip-row">
              {k} <VerdictChip v={v} />
            </span>
          ))}
        </div>
        <ul>
          {res.evaluation.comments.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </Card>

      {res.cumulative.length > 0 && (
        <Card title="누적 점검">
          <ul>
            {res.cumulative.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Card>
      )}

      {res.weekly && (
        <Card title="주간 점검 (목요일)" tone="accent">
          <p>{res.weekly.summary}</p>
          {res.weekly.suggestions.map((s) => (
            <div key={s.ruleId} className="suggest">
              <p>{s.note}</p>
              <p className="muted small">
                {s.key}: {Array.isArray(s.from) ? fmtRange(s.from) : s.from} → {Array.isArray(s.to) ? fmtRange(s.to) : s.to} · {s.reason}
              </p>
              {s.error ? (
                <p className="warn-line">적용 불가: {s.error}</p>
              ) : applied.includes(s.ruleId) ? (
                <p className="small">적용함</p>
              ) : (
                <button className="ghost small" onClick={() => applyWeekly(s)}>
                  목표에 적용
                </button>
              )}
            </div>
          ))}
        </Card>
      )}

      <Card title={`내일 계획 (앱 규칙안) · ${shortLabel(res.tomorrow.date)}`}>
        <PlanCard plan={res.tomorrow} cfg={cfg} compact />
      </Card>

      <Card title="오늘 돌아보기" right={<span className="muted small">아는 것만</span>}>
        <label className="field">
          잘된 점
          <textarea rows={2} value={refl.win} onChange={(e) => setRefl({ ...refl, win: e.target.value })} placeholder="예: 계획한 운동을 끝냄" />
        </label>
        <label className="field">
          어려웠던 점
          <textarea rows={2} value={refl.hard} onChange={(e) => setRefl({ ...refl, hard: e.target.value })} placeholder="예: 오후에 허기가 심했음" />
        </label>
        <label className="field">
          내일 일정·제약
          <textarea rows={2} value={refl.tomorrow} onChange={(e) => setRefl({ ...refl, tomorrow: e.target.value })} placeholder="예: 저녁 약속, 오전에만 운동 가능" />
        </label>
        {(['hunger', 'stress', 'motivation'] as const).map((k) => (
          <div className="row" key={k}>
            <span>{{ hunger: '허기', stress: '스트레스', motivation: '운동 의욕' }[k]}</span>
            <Seg label={k} value={refl[k]} onChange={(v) => setRefl({ ...refl, [k]: v })} options={[1, 2, 3, 4, 5].map((v) => ({ v, label: String(v) }))} />
          </div>
        ))}
      </Card>

      <Card title="코치에게 묻고 싶은 것">
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 내일 운동 강도를 올려도 될까?" />
      </Card>

      <button className="primary wide" onClick={close}>
        {rec.review ? '마감 다시 저장' : '오늘 마감'}
      </button>
      <button className="ghost wide" onClick={askClaude}>
        Claude와 상담 (마감 저장 + 메시지 복사)
      </button>
      {consult && (
        <Card title="상담 메시지">
          <CopyBox text={consult.text} copied={consult.copied} />
          <p className="muted small">Claude 답변을 받으면 상담 탭에 붙여넣어 미리보기 후 적용하세요. 상담을 건너뛰면 앱 규칙안이 그대로 내일 계획이 됩니다.</p>
          <button className="primary wide" onClick={goConsult}>
            판단 기록 붙여넣으러 가기
          </button>
        </Card>
      )}
      {rec.review && <p className="muted small center">마감: {rec.review.closedAt.slice(11, 16)}</p>}
    </div>
  );
}
