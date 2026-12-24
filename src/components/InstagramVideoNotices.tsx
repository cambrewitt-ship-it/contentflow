'use client';

import { Info, Loader2 } from 'lucide-react';
import { instagramVideoSizeNotice } from '@/lib/instagramVideoLimits';

type AttachedMedia = { size?: number | null; mediaType?: string | null; type?: string | null };

/**
 * Shown under attached media when a video is over Instagram's limit: the Instagram copy will be
 * compressed before it publishes. Information only — the upload is never blocked.
 */
export function InstagramVideoSizeNotice({ media, className = '' }: { media: AttachedMedia[]; className?: string }) {
  const message = instagramVideoSizeNotice(media);
  if (!message) return null;
  return (
    <div
      role="note"
      className={`flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-900 ${className}`}
    >
      <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-sky-600" />
      <span>{message}</span>
    </div>
  );
}

/** While a post waits for Zernio to compress its Instagram video: what's happening, and to keep the page open. */
export function MediaPreparingBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 left-1/2 z-[60] flex w-[min(92vw,30rem)] -translate-x-1/2 items-start gap-2.5 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm text-gray-800 shadow-lg"
    >
      <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin text-blue-600" />
      <span>{message}</span>
    </div>
  );
}
