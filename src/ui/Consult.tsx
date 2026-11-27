import { useMemo, useState } from 'react';
import { applyJudgment, revertJudgment } from '../db/db';
import { questionMessage } from '../domain/consult';
import { nowSeoulISO, shortLabel } from '../domain/date';
import { changeSummary, parseJudgment, previewJudgment, revertChanges, type ChangeLine, type ParseResult, type Preview } from '../domain/judgment';
import { buildPlan } from '../domain/plan';
import type { AppliedJudgment } from '../domain/types';
import { Card } from './components';
import { copyText, CopyBox } from './copy';
import type { AppData } from './store';

export function Consult({ data }: { data: AppData }) {
  return (
    <div className="screen">
      <header className="top">
        <h1>상담</h1>
      </header>
      <PasteCard data={data} />
      <QuestionCard data={data} />
      <HistoryCard data={data} />
    </div>
  );
}

function Lines({ lines }: { lines: ChangeLine[] }) {
  if (!lines.length) return <p className="muted small">바뀌는 것 없음</p>;
  const groups = [...new Set(lines.map((l) => l.section))];
  return (
    <div className="diff">
      {groups.map((g) => (
        <div key={g}>
          <h3>{g}</h3>
          <ul>
            {lines
              .filter((l) => l.section === g)
              .map((l, i) => (
                <li key={l.label + i}>
                  <b>{l.label}</b>
                  {l.before && <div className="before">전: {l.before}</div>}
                  <div className="after">후: {l.after}</div>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function PasteCard({ data }: { data: AppData }) {
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const check = (t = text) => {
    setDone(null);
    const r = parseJudgment(t, data.input);
    setParsed(r);
    setPreview(r.ok ? previewJudgment(r.record, t, r.issues, data.input, data.customFoods, nowSeoulISO()) : null);
  };

  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      setText(t);
      check(t);
    } catch {
      setDone('클립보드를 읽지 못했어요. 칸을 길게 눌러 붙여넣어 주세요');
    }
  };

  const apply = async () => {
    if (!preview || !parsed?.ok) return;
    const j = { ...preview.applied, appliedAt: nowSeoulISO() };
    j.id = `${j.date}-${j.appliedAt}`;
    await applyJudgment(j, preview.changes, data.cfg);
    setDone(`${shortLabel(j.date)} 판단 기록을 적용했어요`);
    setText('');
    setParsed(null);
    setPreview(null);
  };

  const issues = parsed?.ok ? parsed.issues : [];
  return (
    <Card title="판단 기록 붙여넣기">
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Claude 답변 전체나 ```json 블록을 붙여넣으세요" aria-label="판단 기록" />
      <div className="row gap">
        <button className="primary" disabled={!text.trim()} onClick={() => check()}>
          검증·미리보기
        </button>
        <button className="ghost" onClick={paste}>
          클립보드에서 붙여넣기
        </button>
      </div>
      {done && <p className="note">{done}</p>}
      {parsed && !parsed.ok && <p className="warn-line">적용할 수 없어요: {parsed.error}</p>}
      {parsed?.ok && preview && (
        <div className="preview">
          <p>
            <b>{shortLabel(parsed.record.date)}</b> {parsed.record.summary}
          </p>
          {issues.length > 0 && (
            <div className="issues">
              <p className="strong warn-line">아래 {issues.length}개 항목은 적용하지 않아요</p>
              <ul>
                {issues.map((i, k) => (
                  <li key={k}>
                    <b>{i.label}</b>: {i.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h3>변경 전·후</h3>
          <Lines lines={preview.lines} />
          <div className="row gap">
            <button className="primary" onClick={apply}>
              {issues.length ? `문제 항목 ${issues.length}개 빼고 적용` : '적용'}
            </button>
            <button
              className="ghost"
              onClick={() => {
                setParsed(null);
                setPreview(null);
              }}
            >
              취소
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

function QuestionCard({ data }: { data: AppData }) {
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ text: string; copied: boolean } | null>(null);
  const plan = useMemo(() => buildPlan(data.today, data.input), [data.today, data.input]);
  return (
    <Card title="자유 질문">
      <textarea rows={3} value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 오늘 왜 휴식이야? / 미분석 음식 분석해줘" aria-label="질문" />
      <button className="ghost wide" disabled={!q.trim()} onClick={async () => {
          const text = questionMessage(data.today, data.input, q, plan);
          setMsg({ text, copied: await copyText(text) });
        }}
      >
        질문 메시지 복사
      </button>
      {msg && <CopyBox text={msg.text} copied={msg.copied} />}
    </Card>
  );
}

function HistoryCard({ data }: { data: AppData }) {
  const list = [...data.judgments].sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
  const [msg, setMsg] = useState<Record<string, string[]>>({});

  const undo = async (j: AppliedJudgment) => {
    if (!confirm(`${shortLabel(j.date)} 판단 기록을 되돌릴까요?`)) return;
    const ch = revertChanges(j, { cfg: data.cfg, customFoods: data.customFoods, records: data.records });
    await revertJudgment(j, ch, data.cfg);
    setMsg((m) => ({ ...m, [j.id]: ch.skipped }));
  };

  return (
    <Card title="판단 기록 이력">
      {!list.length && <p className="muted small">아직 적용한 판단 기록이 없어요.</p>}
      <ul className="history">
        {list.map((j) => {
          const ch = changeSummary(j);
          return (
            <li key={j.id} className={j.revertedAt ? 'reverted' : ''}>
              <div className="row">
                <b>{shortLabel(j.date)}</b>
                <span className="muted small">
                  {j.revertedAt ? `되돌림 ${j.revertedAt.slice(5, 16).replace('T', ' ')}` : `적용 ${j.appliedAt.slice(5, 16).replace('T', ' ')}`}
                </span>
              </div>
              <p>{j.record.summary}</p>
              {ch.length > 0 && <p className="small">바꾼 것: {ch.join(', ')}</p>}
              {j.record.memo && <p className="small">코치 메모: {j.record.memo}</p>}
              {j.excluded.length > 0 && <p className="muted small">제외한 항목 {j.excluded.length}개: {j.excluded.map((i) => i.label).join(', ')}</p>}
              {(msg[j.id] ?? j.revertSkipped ?? []).map((s) => (
                <p key={s} className="warn-line">
                  {s}
                </p>
              ))}
              <div className="row gap">
                {!j.revertedAt && (
                  <button className="ghost small" onClick={() => undo(j)}>
                    되돌리기
                  </button>
                )}
                <details>
                  <summary className="small">원문</summary>
                  <pre className="raw">{j.raw}</pre>
                </details>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
