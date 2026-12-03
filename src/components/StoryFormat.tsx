'use client';

import { useState } from 'react';
import { CircleDashed, ImageIcon, LayoutGrid, Loader2 } from 'lucide-react';
import { FacebookIcon, InstagramIcon } from '@/components/social-icons';
import { isVideoUrl, playableVideoSrc } from '@/lib/videoUtils';
import { normalizeTargetPlatforms } from '@/lib/targetPlatforms';
import type { PostFormat } from '@/lib/postFormat';

// UI for calendar posts marked as Stories (see src/lib/postFormat.ts).

/** Left edge that marks a Story card in every calendar view. */
export const STORY_CARD_EDGE = 'border-l-4 !border-l-sky-500';

/** "Story" pill for calendar cards and modal headers. `solid` is the loud version used on cards. */
export function StoryBadge({ size = 'sm', solid = false }: { size?: 'xs' | 'sm'; solid?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full font-semibold uppercase tracking-wide flex-shrink-0 ${
        solid ? 'bg-sky-600 text-white' : 'bg-sky-100 text-sky-800'
      } ${size === 'xs' ? 'px-1.5 py-px text-[9px]' : 'px-2 py-0.5 text-[10px]'}`}
      title="Posts as a Story (Instagram / Facebook)"
    >
      <CircleDashed className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
      Story
    </span>
  );
}

/** Feed post / Story switch. onChange may be async; it resolves false when the save failed. */
export function PostFormatToggle({
  value,
  onChange,
  disabled = false,
  disabledReason,
}: {
  value: PostFormat;
  onChange?: (format: PostFormat) => Promise<boolean> | boolean | void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [saving, setSaving] = useState<PostFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = disabled || !onChange;

  const pick = async (format: PostFormat) => {
    if (locked || format === value || saving) return;
    setError(null);
    setSaving(format);
    try {
      const ok = await onChange?.(format);
      if (ok === false) setError("Couldn't change this. Please try again.");
    } finally {
      setSaving(null);
    }
  };

  const options: Array<{ id: PostFormat; label: string; Icon: typeof LayoutGrid }> = [
    { id: 'post', label: 'Feed post', Icon: LayoutGrid },
    { id: 'story', label: 'Story', Icon: CircleDashed },
  ];

  return (
    <div>
      <div
        role="radiogroup"
        aria-label="Post format"
        className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5"
        title={locked ? disabledReason : undefined}
      >
        {options.map(({ id, label, Icon }) => {
          const active = value === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pick(id)}
              disabled={locked || !!saving}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:cursor-default ${
                active ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {saving === id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
              {label}
            </button>
          );
        })}
      </div>
      {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
    </div>
  );
}

/** What changes when a post is a Story — shown under the toggle. */
export function StoryRulesNote({
  mediaCount,
  targetPlatforms,
}: {
  mediaCount: number;
  targetPlatforms?: string[] | null;
}) {
  const nonStoryTargets = normalizeTargetPlatforms(targetPlatforms).filter((p) => p !== 'instagram' && p !== 'facebook');
  return (
    <ul className="mt-1.5 space-y-0.5 text-[11px] text-gray-500">
      <li>Posts to Instagram and Facebook Stories. Stories don&apos;t show a caption, so put any text on the image.</li>
      <li>One photo or video, ideally 9:16 (1080×1920). Videos: up to 60s on Instagram.</li>
      {mediaCount === 0 && <li className="text-amber-700">Add a photo or video — a Story can&apos;t be text-only.</li>}
      {mediaCount > 1 && <li className="text-amber-700">Only the first of the {mediaCount} photos will be posted.</li>}
      {nonStoryTargets.length > 0 && (
        <li className="text-amber-700">Stories can&apos;t be posted to {nonStoryTargets.map(labelFor).join(', ')}.</li>
      )}
    </ul>
  );
}

function labelFor(p: string): string {
  return p === 'twitter' ? 'X' : p === 'linkedin' ? 'LinkedIn' : p === 'tiktok' ? 'TikTok' : p;
}

type StoryPlatform = 'instagram' | 'facebook';

/** 9:16 Story mock-up with an Instagram / Facebook switch. Stories show no caption. */
export function StoryPreview({
  mediaUrls,
  accountName,
  accountAvatarUrl,
  targetPlatforms,
}: {
  mediaUrls: Array<string | null | undefined>;
  accountName?: string;
  accountAvatarUrl?: string | null;
  targetPlatforms?: string[] | null;
}) {
  const targets = normalizeTargetPlatforms(targetPlatforms).filter(
    (p): p is StoryPlatform => p === 'instagram' || p === 'facebook'
  );
  const offered: StoryPlatform[] = targets.length > 0 ? targets : ['instagram', 'facebook'];
  const [picked, setPicked] = useState<StoryPlatform>(offered[0]);
  const platform = offered.includes(picked) ? picked : offered[0];

  const media = mediaUrls.find((u): u is string => !!u) ?? null;
  const [failedAsImage, setFailedAsImage] = useState<string | null>(null);
  const isVideo = !!media && (isVideoUrl(media) || failedAsImage === media);
  const name = accountName || (platform === 'instagram' ? 'your_instagram' : 'Your Facebook Page');

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        {offered.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPicked(p)}
            className={`flex-1 py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all ${
              platform === p ? 'bg-white shadow-sm text-gray-900 ring-1 ring-gray-200' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {p === 'instagram' ? 'Instagram Story' : 'Facebook Story'}
          </button>
        ))}
      </div>

      <div className="relative w-full max-w-[260px] mx-auto rounded-2xl overflow-hidden bg-black" style={{ aspectRatio: '9/16' }}>
        {media ? (
          isVideo ? (
            <video
              src={playableVideoSrc(media.includes('#') ? media : `${media}#t=0.1`)}
              controls
              preload="metadata"
              playsInline
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={media}
              alt="Story"
              onError={() => setFailedAsImage(media)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          )
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-blue-950 via-blue-700 to-sky-400 flex items-center justify-center">
            <div className="text-center text-white/60 px-6">
              <ImageIcon className="w-10 h-10 mx-auto mb-2 opacity-60" />
              <p className="text-xs">Add a photo or video for this Story</p>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />
        <div className="pointer-events-none absolute top-3 left-3 right-3">
          <div className="h-0.5 rounded-full bg-white/90" />
        </div>
        <div className="pointer-events-none absolute top-6 left-3 right-3 flex items-center gap-2">
          <span
            className={`w-8 h-8 rounded-full flex items-center justify-center overflow-hidden flex-shrink-0 ring-2 ${
              platform === 'instagram' ? 'ring-[#DD2A7B]' : 'ring-[#1877F2]'
            } bg-white`}
          >
            {accountAvatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={accountAvatarUrl} alt="" className="w-full h-full object-cover" />
            ) : platform === 'instagram' ? (
              <InstagramIcon size={14} className="text-gray-700" />
            ) : (
              <FacebookIcon size={14} className="text-[#1877F2]" />
            )}
          </span>
          <p className="text-white text-xs font-semibold truncate">{name}</p>
          <p className="text-white/70 text-[10px] flex-shrink-0">Just now</p>
        </div>
        <div className="pointer-events-none absolute bottom-3 left-3 right-3">
          <div className="border border-white/50 rounded-full px-3 py-1.5">
            <p className="text-white/70 text-[10px]">{platform === 'instagram' ? 'Send message' : 'Reply…'}</p>
          </div>
        </div>
      </div>
      <p className="text-center text-[11px] text-gray-500">Stories don&apos;t show a caption.</p>
    </div>
  );
}
