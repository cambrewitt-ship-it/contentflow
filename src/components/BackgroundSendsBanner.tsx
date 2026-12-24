'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import { getBackgroundSends, getNoBackgroundSends, subscribeBackgroundSends } from '@/lib/schedulePostClient';

/**
 * App-wide note while a post waits for Zernio to compress its Instagram video (`postToSchedule`).
 * Mounted once in the dashboard layout, so it stays on screen after the post window closes and on
 * every page. Closing or reloading Content Manager would stop the send, so the browser asks first.
 */
export function BackgroundSendsBanner() {
  const sends = useSyncExternalStore(subscribeBackgroundSends, getBackgroundSends, getNoBackgroundSends);
  const [now, setNow] = useState(() => Date.now());
  const active = sends.length > 0;

  useEffect(() => {
    if (!active) return;
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // older browsers need it set to show the prompt
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      clearInterval(tick);
      window.removeEventListener('beforeunload', warn);
    };
  }, [active]);

  if (!active) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 left-1/2 z-[60] w-[min(92vw,32rem)] -translate-x-1/2 space-y-2"
    >
      {sends.map((send) => {
        const minutes = Math.max(0, Math.floor((now - send.startedAt) / 60_000));
        return (
          <div key={send.id} className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm text-gray-800 shadow-lg">
            <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin text-blue-600" />
            <div className="min-w-0">
              <p className="font-medium text-gray-900">
                Sending {send.label} <span className="font-normal text-gray-500">· {minutes < 1 ? 'just started' : `${minutes} min so far`}</span>
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-gray-600">{send.message}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
