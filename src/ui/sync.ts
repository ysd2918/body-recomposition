import { useEffect, useState } from 'react';
import { onLocalChange } from '../db/db';
import { getStatus, scheduleSync, subscribeStatus, syncNow, type SyncStatus } from '../db/gist';

/** 앱 시작·화면 복귀 때 동기화, 저장하면 20초 뒤, 마감·판단 적용은 바로. 화면을 떠날 때 밀린 동기화는 바로 보낸다 */
export function useAutoSync(): void {
  useEffect(() => {
    void syncNow();
    let pending = false;
    const off = onLocalChange((urgent) => {
      pending = !urgent;
      scheduleSync(urgent);
    });
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncNow();
      else if (pending) {
        pending = false;
        void syncNow();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
}

export function useSyncStatus(): SyncStatus {
  const [s, setS] = useState(getStatus);
  useEffect(() => subscribeStatus(setS), []);
  return s;
}
