'use client';

import { Info } from 'lucide-react';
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
