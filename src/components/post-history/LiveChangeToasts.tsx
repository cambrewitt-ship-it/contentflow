'use client';

import { useEffect } from 'react';
import { AlertTriangle, Pencil, X } from 'lucide-react';

export interface LiveChangeToast {
  id: string;
  title: string;
  body?: string;
  tone: 'info' | 'warning';
  postId?: string;
}

interface Props {
  toasts: LiveChangeToast[];
  onDismiss: (id: string) => void;
  onOpenPost?: (postId: string) => void;
}

/** Bottom-right stack of "someone changed a post" notices from the live changes feed. */
export function LiveChangeToasts({ toasts, onDismiss, onOpenPost }: Props) {
  // Info notices fade after 12s; warnings stay until dismissed
  useEffect(() => {
    const timers = toasts
      .filter((t) => t.tone === 'info')
      .map((t) => window.setTimeout(() => onDismiss(t.id), 12_000));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [toasts, onDismiss]);

  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {toasts.slice(-4).map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-lg border bg-white p-3 shadow-lg ${
            t.tone === 'warning' ? 'border-amber-300' : 'border-blue-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {t.tone === 'warning' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
            ) : (
              <Pencil className="mt-0.5 h-4 w-4 flex-shrink-0 text-blue-600" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-900">{t.title}</p>
              {t.body && <p className="mt-0.5 line-clamp-3 text-xs text-gray-600">{t.body}</p>}
              {t.postId && onOpenPost && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPost(t.postId!);
                    onDismiss(t.id);
                  }}
                  className="mt-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                >
                  Open post & history
                </button>
              )}
            </div>
            <button type="button" onClick={() => onDismiss(t.id)} className="text-gray-400 hover:text-gray-600" aria-label="Dismiss">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
