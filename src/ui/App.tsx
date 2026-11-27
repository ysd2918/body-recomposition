import { useEffect, useState } from 'react';
import { Close } from './Close';
import { Consult } from './Consult';
import { Log } from './Log';
import { Settings } from './Settings';
import { useAppData } from './store';
import { Today } from './Today';
import { useAutoSync } from './sync';

type Tab = 'today' | 'log' | 'consult' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: '오늘' },
  { id: 'log', label: '기록' },
  { id: 'consult', label: '상담' },
  { id: 'settings', label: '설정' },
];

function readTab(): Tab {
  try {
    const t = localStorage.getItem('br.tab');
    if (t && TABS.some((x) => x.id === t)) return t as Tab;
  } catch {
    /* 저장소 차단 */
  }
  return 'today';
}

export function App() {
  const data = useAppData();
  useAutoSync();
  const [tab, setTab] = useState<Tab>(readTab);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('br.tab', tab);
    } catch {
      /* 무시 */
    }
    window.scrollTo(0, 0);
  }, [tab, closing]);

  if (!data.loaded) return <div className="screen muted center">불러오는 중…</div>;

  return (
    <div className="app">
      <main>
        {closing ? (
          <Close
            data={data}
            onBack={() => setClosing(false)}
            goConsult={() => {
              setClosing(false);
              setTab('consult');
            }}
          />
        ) : tab === 'today' ? (
          <Today data={data} goClose={() => setClosing(true)} />
        ) : tab === 'log' ? (
          <Log data={data} goClose={() => setClosing(true)} />
        ) : tab === 'consult' ? (
          <Consult data={data} />
        ) : (
          <Settings data={data} />
        )}
      </main>
      <nav className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={tab === t.id && !closing ? 'on' : ''}
            onClick={() => {
              setClosing(false);
              setTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
