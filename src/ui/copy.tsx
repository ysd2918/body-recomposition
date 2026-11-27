import { useEffect, useRef, useState } from 'react';

/** 클립보드 복사. 막히면 textarea 선택 후 execCommand로 한 번 더 시도 */
export async function copyText(text: string, el?: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 권한이 없거나 막힌 환경: 임시 textarea를 선택해 복사
    const tmp = el ?? document.createElement('textarea');
    if (!el) {
      tmp.value = text;
      tmp.setAttribute('readonly', '');
      tmp.style.position = 'fixed';
      tmp.style.opacity = '0';
      document.body.appendChild(tmp);
    }
    tmp.focus();
    tmp.select();
    tmp.setSelectionRange(0, text.length);
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      if (!el) tmp.remove();
    }
  }
}

/**
 * 만든 메시지를 보여준다. 복사는 버튼 클릭 안에서 바로 해야 iOS Safari에서도 되므로
 * 호출한 쪽이 먼저 copyText를 부르고 결과를 copied로 넘긴다.
 */
export function CopyBox({ text, copied }: { text: string; copied?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>(copied === undefined ? 'idle' : copied ? 'ok' : 'fail');
  useEffect(() => {
    setState(copied === undefined ? 'idle' : copied ? 'ok' : 'fail');
  }, [text, copied]);
  const copy = async () => setState((await copyText(text, ref.current)) ? 'ok' : 'fail');
  return (
    <div className="copybox">
      <div className="row">
        <span className={state === 'fail' ? 'warn-line' : 'small'}>
          {state === 'ok' ? '복사했어요. Claude "Body recomposition" 프로젝트 대화에 붙여넣으세요' : state === 'fail' ? '자동 복사가 막혔어요. 아래 글을 길게 눌러 전체 선택 후 복사하세요' : ''}
        </span>
        <button className="ghost small" onClick={copy}>
          다시 복사
        </button>
      </div>
      <textarea ref={ref} readOnly rows={8} value={text} aria-label="상담 메시지" />
    </div>
  );
}
