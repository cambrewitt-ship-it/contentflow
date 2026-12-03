'use client';

// Trello-style "Board" view of the calendar. Same data + handlers as ColumnViewCalendar,
// but rendered as compact cards in fixed-width week lists on a coloured/photo background.
// Self-contained so it can be removed by deleting this file and the 'board' branch in the
// calendar page.

import React, { useState, useEffect, useRef, useMemo, forwardRef, useImperativeHandle } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Trash2,
  Loader2,
  MessageCircle,
  Sparkles,
  Clock,
  Check,
  Minus,
  Palette,
  Rows3,
  LayoutList,
  Plus,
  Paperclip,
  ChevronsRightLeft,
  ChevronsLeftRight,
  Upload,
  X,
  FileText,
  CalendarDays,
  Tag,
} from 'lucide-react';
import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
  pointerWithin,
  CollisionDetection,
  useDroppable,
  useDraggable,
  useDndContext,
  MeasuringStrategy,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  buildWeekColumns,
  computeInitialStartWeek,
  normalizeToWeekStart,
  DateDivider,
  EventChips,
  type ColumnViewCalendarProps,
  type ColumnViewCalendarHandle,
  type ClientUpload,
  type Post,
  type WeekEntry,
} from '@/components/ColumnViewCalendar';
import { PlatformBadges } from '@/components/PlatformBadges';
import { STORY_CARD_EDGE, StoryBadge } from '@/components/StoryFormat';
import { isStory } from '@/lib/postFormat';
import { PostTagPicker, type PostTag } from '@/components/PostTagPicker';
import { getPublishStatus } from '@/components/PublishStatusBadge';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { isVideoUrl } from '@/lib/videoUtils';
import logger from '@/lib/logger';
import {
  BOARD_BACKGROUNDS,
  brandBackgroundStyle,
  brandBackgroundValue,
  isCustomBoardBackground,
  isValidBoardBackground,
  resolveBoardBackground,
  type BrandStyle,
} from '@/lib/boardBackgrounds';
import { extractLogoPalette } from '@/lib/logoPalette';
import { EVENT_COLOR_CLASSES } from '@/components/CalendarEventModal';

export { BOARD_BACKGROUNDS };

// The picker offers three brand styles (the rest stay valid for boards that already use them)
// and the first few colours, with "See more" for the rest — like Trello's background panel.
const PICKER_BRAND_STYLES: Array<{ id: BrandStyle; label: string }> = [
  { id: 'mesh', label: 'Brand mesh' },
  { id: 'aurora', label: 'Brand aurora' },
  { id: 'gradient', label: 'Brand gradient' },
];
const COLLAPSED_COLOUR_COUNT = 6;

function BgSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <p className="text-xs font-semibold text-gray-500 mb-1.5">{label}</p>
      <div className="grid grid-cols-3 gap-2">{children}</div>
    </div>
  );
}

function BgTile({ label, style, selected, onClick }: { label: string; style: React.CSSProperties; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-14 rounded-md relative overflow-hidden transition-transform hover:scale-[1.03] ${selected ? 'ring-2 ring-blue-500 ring-offset-1' : ''}`}
      style={style}
      title={label}
      aria-pressed={selected}
    >
      {selected && <Check className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow" />}
    </button>
  );
}

const VISIBLE_WEEK_COUNT = 10;

type Density = 'cover' | 'compact';


const readStorage = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode etc.) — the preference just won't persist.
  }
};

// Shrink a photo to at most 2400px on its long side and re-encode it as JPEG, so background
// uploads stay small (well under the API's request limit) and load quickly on the board.
const photoToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 2400 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas unavailable'));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image'));
    };
    img.src = url;
  });

// Trello's card and list elevation.
const TRELLO_SHADOW = 'shadow-[0_1px_1px_#091e4240,0_0_1px_#091e424f]';

const isUploadPost = (post: Post) =>
  post.post_type === 'client-upload' || post.post_type === 'client_upload' || !!post.isClientUpload;

const postKeyOf = (post: Post) => `${post.post_type || 'post'}-${post.id}`;

const APPROVAL_STYLES: Record<string, { label: string; className: string }> = {
  approved: { label: 'Approved', className: 'bg-green-100 text-green-700' },
  rejected: { label: 'Rejected', className: 'bg-red-100 text-red-700' },
  needs_attention: { label: 'Improve', className: 'bg-orange-100 text-orange-700' },
  pending: { label: 'Pending', className: 'bg-gray-200 text-gray-700' },
  draft: { label: 'Draft', className: 'bg-gray-100 text-gray-600' },
};

function fallbackFormatTime(time?: string | null) {
  if (!time) return '';
  if (time.includes('AM') || time.includes('PM')) return time;
  const [h, m = '00'] = time.split(':');
  const hours = parseInt(h);
  return `${hours % 12 || 12}:${m.slice(0, 2)} ${hours >= 12 ? 'PM' : 'AM'}`;
}

function CardCover({ url, isVideo, compact }: { url: string; isVideo: boolean; compact: boolean }) {
  if (compact) {
    return (
      <div className="relative overflow-hidden bg-gray-200 flex-shrink-0 w-14 h-14 rounded-md">
        {isVideo ? (
          <VideoThumbnail src={url} className="w-full h-full" objectFit="cover" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt=""
            loading="lazy"
            draggable={false}
            className="w-full h-full object-cover"
            onError={(e) => {
              e.currentTarget.src = '/api/placeholder/100/100';
            }}
          />
        )}
      </div>
    );
  }

  // Full-bleed cover like Trello: images keep their own shape (capped so tall portraits
  // don't swallow the list); videos use a fixed frame since the thumbnail has no intrinsic size.
  return (
    <div className="relative overflow-hidden rounded-t-lg bg-[#dcdfe4]">
      {isVideo ? (
        <div className="w-full aspect-[4/3]">
          <VideoThumbnail src={url} className="w-full h-full" objectFit="cover" />
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          loading="lazy"
          draggable={false}
          className="block w-full h-auto min-h-[80px] max-h-[260px] object-cover"
          onError={(e) => {
            e.currentTarget.src = '/api/placeholder/100/100';
          }}
        />
      )}
    </div>
  );
}

// Carousel cover: arrows + dots to click through a multi-photo post without opening it.
// A fixed square frame stops the card height jumping between differently shaped slides.
function CarouselCover({ media }: { media: Array<{ url: string; isVideo: boolean }> }) {
  const [index, setIndex] = useState(0);
  const current = media[Math.min(index, media.length - 1)];

  // Clicks here must not open the post or start a drag.
  const step = (e: React.MouseEvent, delta: number) => {
    e.stopPropagation();
    setIndex((i) => (i + delta + media.length) % media.length);
  };
  const stopPointer = (e: React.PointerEvent) => e.stopPropagation();

  return (
    <div className="relative overflow-hidden rounded-t-lg bg-[#dcdfe4] aspect-square">
      {current.isVideo ? (
        <VideoThumbnail key={current.url} src={current.url} className="w-full h-full" objectFit="cover" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={current.url}
          src={current.url}
          alt=""
          loading="lazy"
          draggable={false}
          className="w-full h-full object-cover"
          onError={(e) => {
            e.currentTarget.src = '/api/placeholder/100/100';
          }}
        />
      )}

      <button
        type="button"
        onPointerDown={stopPointer}
        onClick={(e) => step(e, -1)}
        className="absolute left-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white/90 shadow-md flex items-center justify-center text-gray-700 hover:bg-white hover:scale-105 transition"
        title="Previous photo"
        aria-label="Previous photo"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
      <button
        type="button"
        onPointerDown={stopPointer}
        onClick={(e) => step(e, 1)}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white/90 shadow-md flex items-center justify-center text-gray-700 hover:bg-white hover:scale-105 transition"
        title="Next photo"
        aria-label="Next photo"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-semibold">
        {index + 1}/{media.length}
      </span>
      <div className="absolute bottom-1.5 inset-x-0 flex justify-center gap-1">
        {media.map((m, i) => (
          <button
            key={`${m.url}-${i}`}
            type="button"
            onPointerDown={stopPointer}
            onClick={(e) => {
              e.stopPropagation();
              setIndex(i);
            }}
            className={`h-1.5 rounded-full transition-all ${i === index ? 'w-3 bg-white' : 'w-1.5 bg-white/60 hover:bg-white/90'}`}
            aria-label={`Show photo ${i + 1}`}
          />
        ))}
      </div>
    </div>
  );
}

function BoardCard({
  post,
  density,
  isDeleting,
  isDuplicating,
  isSelected,
  labelsExpanded,
  onToggleLabels,
  formatTimeTo12Hour,
  projectName,
  onPostClick,
  onTogglePostSelection,
  onDuplicatePost,
  onDeletePost,
  onDeleteClientUpload,
  onNativeDrop,
  clientId,
  portalToken,
  onTagsChange,
  isDropDay = false,
}: {
  post: Post;
  density: Density;
  isDeleting: boolean;
  isDuplicating: boolean;
  isSelected: boolean;
  labelsExpanded: boolean;
  onToggleLabels: () => void;
  formatTimeTo12Hour?: (time24: string) => string;
  projectName?: string;
  onPostClick?: (post: Post) => void;
  onTogglePostSelection?: (postId: string) => void;
  onDuplicatePost?: (post: Post) => void | Promise<void>;
  onDeletePost?: (post: Post) => void | Promise<void>;
  onDeleteClientUpload?: (upload: ClientUpload) => void | Promise<void>;
  onNativeDrop?: (e: React.DragEvent, dateKey: string) => void;
  clientId?: string;
  portalToken?: string;
  onTagsChange?: (postId: string, tags: PostTag[]) => void;
  /** A dragged post is over this card's day */
  isDropDay?: boolean;
}) {
  const isUpload = isUploadPost(post);
  const dateKey = post.scheduled_date || '';
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: postKeyOf(post),
    disabled: isUpload,
    data: { dateKey },
  });
  const [isNativeDragOver, setIsNativeDragOver] = useState(false);
  const [tagAnchor, setTagAnchor] = useState<HTMLButtonElement | null>(null);
  const compact = density === 'compact';
  // Tags can be set on posts (not uploads) once the page can save and show them.
  const canTag = !isUpload && !!onTagsChange && !!(portalToken || clientId);

  // Media: posts carry image_url/media_urls; uploads carry the upload row (or a carousel group).
  let media: Array<{ url: string; isVideo: boolean }> = [];
  let text = '';
  let approval: { label: string; className: string } | null = null;
  const upload = (post.client_upload || post.upload || null) as ClientUpload | null;

  if (isUpload) {
    const group: ClientUpload[] = (post.carouselUploads?.length ?? 0) > 1 ? post.carouselUploads : upload ? [upload] : [];
    media = group
      .filter((u) => u.file_url)
      .map((u) => ({ url: u.file_url as string, isVideo: u.file_type?.startsWith('video/') ?? false }));
    text = (upload?.notes || post.caption || '')
      .split('\n')
      .filter((line: string) => !/^\[.*?—.*?—.*?\]:/.test(line))
      .join('\n')
      .trim();
    const status = upload?.one_time_approval?.approval_status as string | undefined;
    approval = status ? APPROVAL_STYLES[status] ?? APPROVAL_STYLES.pending : null;
  } else {
    const urls: string[] = (post.media_urls?.length ?? 0) > 1 ? post.media_urls : post.image_url ? [post.image_url] : [];
    media = urls.map((url) => ({ url, isVideo: isVideoUrl(url) }));
    text = post.caption || '';
    approval = post.approval_status ? APPROVAL_STYLES[post.approval_status] ?? APPROVAL_STYLES.pending : null;
  }

  const cover = media[0];
  const tags: Array<{ id: string; name: string; color: string }> = post.tags ?? [];
  const storyPost = !isUpload && isStory(post);
  const publish = isUpload ? null : getPublishStatus(post as any);
  const hasFeedback = !!(post.client_feedback || post.client_comments || post.approval?.client_comments || post.approval_comment);
  const time = post.scheduled_time
    ? formatTimeTo12Hour
      ? formatTimeTo12Hour(post.scheduled_time)
      : fallbackFormatTime(post.scheduled_time)
    : '';

  const handleDelete = () => {
    if (isDeleting) return;
    if (isUpload) {
      if (upload) onDeleteClientUpload?.(upload);
    } else {
      onDeletePost?.(post);
    }
  };

  const quickActions = (
    <div
      className={`absolute top-1.5 right-1.5 z-10 flex items-center gap-1 transition-opacity ${
        isSelected || isDeleting || isDuplicating || tagAnchor ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {!isUpload && onTogglePostSelection && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePostSelection(post.id);
          }}
          className={`w-6 h-6 rounded-md flex items-center justify-center shadow-sm border transition-colors ${
            isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white/95 border-gray-300 text-transparent hover:text-gray-400'
          }`}
          title={isSelected ? 'Deselect post' : 'Select post'}
        >
          <Check className="w-3.5 h-3.5" />
        </button>
      )}
      {canTag && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const button = e.currentTarget;
            setTagAnchor((prev) => (prev ? null : button));
          }}
          className="w-6 h-6 rounded-md bg-white/95 border border-gray-300 shadow-sm flex items-center justify-center text-gray-600 hover:text-blue-600"
          title="Tags"
        >
          <Tag className="w-3.5 h-3.5" />
        </button>
      )}
      {!isUpload && onDuplicatePost && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!isDuplicating && !isDeleting) onDuplicatePost(post);
          }}
          className="w-6 h-6 rounded-md bg-white/95 border border-gray-300 shadow-sm flex items-center justify-center text-gray-600 hover:text-blue-600"
          title="Duplicate post"
        >
          {isDuplicating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      )}
      {(isUpload ? onDeleteClientUpload : onDeletePost) && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleDelete();
          }}
          className="w-6 h-6 rounded-md bg-white/95 border border-gray-300 shadow-sm flex items-center justify-center text-gray-600 hover:text-red-600"
          title={isUpload ? 'Delete upload' : 'Delete post'}
        >
          {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onPostClick?.(post)}
      onDragOver={(e) => {
        e.preventDefault();
        setIsNativeDragOver(true);
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        setIsNativeDragOver(true);
      }}
      onDragLeave={(e) => {
        const related = e.relatedTarget as Node;
        if (!related || !(e.currentTarget as Node).contains(related)) setIsNativeDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsNativeDragOver(false);
        onNativeDrop?.(e, dateKey);
      }}
      className={`group relative mb-2 rounded-lg bg-white ${TRELLO_SHADOW} hover:ring-2 hover:ring-[#388bff] transition-shadow ${
        isUpload ? 'cursor-pointer' : 'cursor-pointer active:cursor-grabbing'
      } ${isDragging ? 'opacity-40' : ''} ${isDeleting ? 'opacity-50 pointer-events-none' : ''} ${
        isSelected ? 'ring-2 ring-blue-500' : ''
      } ${isNativeDragOver || isDropDay ? 'ring-2 ring-blue-500 bg-blue-50' : ''} ${storyPost ? STORY_CARD_EDGE : ''}`}
    >
      {quickActions}
      {canTag && tagAnchor && (
        <PostTagPicker
          postId={post.id}
          tags={tags}
          clientId={clientId}
          portalToken={portalToken}
          anchor={tagAnchor}
          onClose={() => setTagAnchor(null)}
          onTagsChange={onTagsChange!}
        />
      )}

      {!compact && media.length > 1 && <CarouselCover media={media} />}
      {!compact && media.length === 1 && <CardCover url={cover.url} isVideo={cover.isVideo} compact={false} />}

      <div className={`px-3 pt-2 pb-1.5 ${compact ? 'flex gap-2' : ''}`}>
        {compact && cover && <CardCover url={cover.url} isVideo={cover.isVideo} compact />}

        <div className="min-w-0 flex-1">
          {/* Labels row — Trello-style colour bars; click any label to show/hide label names board-wide. */}
          {storyPost && (
            <div className="mb-1.5">
              <StoryBadge solid />
            </div>
          )}
          {(tags.length > 0 || isUpload) && (
            <div className="flex flex-wrap gap-1 mb-1.5 pr-16">
              {[
                ...(isUpload ? [{ id: '__upload', name: 'Portal upload', color: '#579dff' }] : []),
                ...tags,
              ].map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleLabels();
                  }}
                  className={`rounded transition-all hover:brightness-90 ${
                    labelsExpanded
                      ? 'h-4 px-1.5 text-[11px] leading-4 font-semibold text-white max-w-[140px] truncate'
                      : 'h-2 w-10'
                  }`}
                  style={{ backgroundColor: tag.color }}
                  title={labelsExpanded ? 'Hide label names' : tag.name}
                >
                  {labelsExpanded ? tag.name : null}
                </button>
              ))}
            </div>
          )}

          <p className={`text-sm leading-5 text-[#172b4d] break-words ${compact ? 'line-clamp-2' : 'line-clamp-3'} ${
            !cover && tags.length === 0 && !isUpload ? 'pr-16' : ''
          }`}>
            {text || <span className="text-[#626f86] italic">{isUpload ? 'Client upload' : storyPost ? 'Story — no caption needed' : 'No caption'}</span>}
          </p>

          {/* Badges row */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#44546f]">
            {!isUpload && <PlatformBadges platforms={post.target_platforms} size={14} />}
            {time && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="w-3.5 h-3.5" />
                {time}
              </span>
            )}
            {approval && (
              <span className={`px-1.5 py-0.5 rounded font-medium text-[10px] ${approval.className}`}>{approval.label}</span>
            )}
            {publish && (
              <span
                className={`px-1.5 py-0.5 rounded font-semibold text-[10px] text-white ${publish.isPosted ? 'bg-green-500' : 'bg-blue-500'}`}
                title={`${publish.isPosted ? 'Posted' : 'Scheduled'} to ${publish.platforms.join(', ')}`}
              >
                {publish.isPosted ? 'Posted' : 'Scheduled'}
              </span>
            )}
            {post.source === 'autopilot' && (
              <span className="inline-flex items-center gap-0.5 text-orange-500" title="AI-generated post">
                <Sparkles className="w-3 h-3" />
                AI
              </span>
            )}
            {hasFeedback && (
              <span className="inline-flex items-center" title="Client feedback">
                <MessageCircle className="w-3.5 h-3.5" />
              </span>
            )}
            {media.length > 1 && (
              <span className="inline-flex items-center gap-0.5" title={`${media.length} media files`}>
                <Paperclip className="w-3.5 h-3.5" />
                {media.length}
              </span>
            )}
            {projectName && (
              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] truncate max-w-[100px]">
                {projectName}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const dayLabel = (dateKey: string) =>
  new Date(`${dateKey}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'long', day: 'numeric', month: 'short' });

/** Rides above the dragged card: says exactly where the post will land if dropped now. */
function DropTargetLabel({
  fromDateKey,
  toDateKey,
  toWeekStart,
  compact,
}: {
  fromDateKey: string | null;
  toDateKey: string | null;
  toWeekStart: string | null;
  compact: boolean;
}) {
  let text: string;
  let tone: 'move' | 'same' | 'week' | 'none';
  if (toDateKey) {
    const same = toDateKey === fromDateKey;
    text = same ? `Stays on ${dayLabel(toDateKey)}` : `Move to ${dayLabel(toDateKey)}`;
    tone = same ? 'same' : 'move';
  } else if (toWeekStart) {
    const week = new Date(toWeekStart).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
    text = `Week of ${week} — pick the day next`;
    tone = 'week';
  } else {
    text = 'Drag onto a day';
    tone = 'none';
  }
  const toneClass =
    tone === 'move'
      ? 'bg-blue-600 text-white'
      : tone === 'week'
        ? 'bg-sky-500 text-white'
        : tone === 'same'
          ? 'bg-gray-700 text-white'
          : 'bg-white/90 text-[#44546f]';
  return (
    <div
      className={`mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold shadow-lg ${
        compact ? 'text-[10px]' : 'text-xs'
      } ${toneClass}`}
    >
      <CalendarDays className={compact ? 'h-3 w-3 flex-shrink-0' : 'h-3.5 w-3.5 flex-shrink-0'} />
      <span className="truncate">{text}</span>
    </div>
  );
}

// Prefix for the "Add a post" drop zones, so collision detection can favour them under the pointer.
const ADD_BUTTON_DROP_PREFIX = 'week-add-';

// The board's droppables are mostly cards, which closestCorners picks well. But a card just
// above the short "Add a post" button can win even with the pointer on the button, so when the
// pointer is inside one of those buttons, that button is the target.
const boardCollisionDetection: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args).filter((c) => String(c.id).startsWith(ADD_BUTTON_DROP_PREFIX));
  return underPointer.length > 0 ? underPointer : closestCorners(args);
};

function AddCardFooter({
  weekStart,
  onClick,
  onNativeDrop,
}: {
  weekStart: Date;
  onClick?: () => void;
  onNativeDrop?: (e: React.DragEvent) => void;
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  // Also a dnd-kit drop target, so dragging a post here moves it to this week (the page then
  // asks which day). Client uploads can't be moved, so they don't light it up.
  const { setNodeRef, isOver, active } = useDroppable({
    id: `${ADD_BUTTON_DROP_PREFIX}${weekStart.toISOString()}`,
    data: { dateKey: null, weekStart: weekStart.toISOString() },
  });
  const isPostOver = isOver && !!active && !String(active.id).startsWith('client-upload-');
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        onNativeDrop?.(e);
      }}
      className={`w-full flex items-center gap-2 px-2 rounded-lg text-sm font-medium transition-all ${
        isPostOver
          ? 'justify-center py-5 bg-blue-100 text-blue-700 border-2 border-dashed border-blue-400'
          : isDragOver
            ? 'py-1.5 bg-blue-100 text-blue-700 ring-2 ring-blue-400'
            : 'py-1.5 text-[#44546f] hover:bg-[#091e4224] hover:text-[#172b4d]'
      }`}
    >
      {isPostOver ? <CalendarDays className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
      {isPostOver ? 'Drop to move to this week' : isDragOver ? 'Drop to add a post' : 'Add a post'}
    </button>
  );
}

function BoardList({
  weekStart,
  entries,
  title,
  isCurrent,
  density,
  dragOverDateKey,
  labelsExpanded,
  onToggleLabels,
  collapsed,
  onToggleCollapsed,
  props,
}: {
  weekStart: Date;
  entries: WeekEntry[];
  title: string;
  isCurrent: boolean;
  density: Density;
  dragOverDateKey: string | null;
  labelsExpanded: boolean;
  onToggleLabels: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  props: ColumnViewCalendarProps;
}) {
  const { setNodeRef } = useDroppable({
    id: `week-fallback-${weekStart.toISOString()}`,
    data: { dateKey: null, weekStart: weekStart.toISOString() },
  });

  // A post held over this week's "Add a post" button: outline the whole list too, since the
  // dragged card sits on top of the button and hides most of its highlight.
  const { active: dragActive, over: dragOver } = useDndContext();
  const isPostDrag = !!dragActive && !String(dragActive.id).startsWith('client-upload-');
  const isMoveTarget =
    !!dragActive &&
    !String(dragActive.id).startsWith('client-upload-') &&
    (dragOver?.id === `${ADD_BUTTON_DROP_PREFIX}${weekStart.toISOString()}` ||
      dragOver?.id === `week-fallback-${weekStart.toISOString()}`);

  const postEntries = entries.filter((e): e is Extract<WeekEntry, { type: 'post' }> => e.type === 'post');
  const items = postEntries.map((e) => postKeyOf(e.post));
  const today = new Date().toDateString();
  const projectName = (id?: string | null) => (id ? props.projects?.find((p) => p.id === id)?.name : undefined);

  // Select-all for the week: covers the selectable posts in this list (client uploads can't be selected).
  const selectablePostIds = postEntries.filter((e) => !isUploadPost(e.post)).map((e) => e.post.id);
  const selectedCount = selectablePostIds.filter((id) => props.selectedPosts?.has(id)).length;
  const allSelected = selectablePostIds.length > 0 && selectedCount === selectablePostIds.length;
  const someSelected = selectedCount > 0 && !allSelected;
  const toggleSelectWeek = () => {
    const toggle = props.onTogglePostSelection;
    if (!toggle) return;
    // Toggle only the posts whose state differs, so the whole week ends up selected (or cleared).
    selectablePostIds
      .filter((id) => (props.selectedPosts?.has(id) ?? false) === allSelected)
      .forEach((id) => toggle(id));
  };

  // Collapsed list: a narrow vertical strip, like Trello's collapse-list control.
  if (collapsed) {
    return (
      <button
        type="button"
        data-board-list
        ref={setNodeRef}
        onClick={onToggleCollapsed}
        className={`w-10 flex-shrink-0 self-start rounded-xl bg-[#f1f2f4] ${TRELLO_SHADOW} hover:bg-[#dcdfe4] transition-colors flex flex-col items-center gap-2 py-3 ${
          isCurrent ? 'ring-2 ring-white' : ''
        }`}
        title="Expand list"
      >
        <ChevronsLeftRight className="w-4 h-4 text-[#44546f]" />
        <span className="[writing-mode:vertical-rl] text-sm font-semibold text-[#172b4d] whitespace-nowrap">{title}</span>
        <span className="text-xs text-[#626f86]">{postEntries.length}</span>
      </button>
    );
  }

  return (
    <div
      data-board-list
      data-current-week={isCurrent ? '' : undefined}
      className={`w-[300px] max-w-[calc(100vw-3rem)] snap-center flex-shrink-0 max-h-full flex flex-col rounded-xl ${TRELLO_SHADOW} transition-colors ${
        isMoveTarget ? 'bg-blue-50 ring-2 ring-blue-400' : `bg-[#f1f2f4] ${isCurrent ? 'ring-2 ring-white' : ''}`
      }`}
    >
      <div className="flex items-center gap-1 pl-3 pr-1.5 pt-2 pb-1">
        <h3 className="flex-1 min-w-0 text-sm font-semibold text-[#172b4d] truncate py-1">
          {title}
          {isCurrent && (
            <span className="ml-1.5 align-middle px-1.5 py-0.5 rounded bg-[#0c66e4] text-white text-[10px] font-semibold uppercase">
              This week
            </span>
          )}
        </h3>
        <span className="text-xs text-[#626f86] flex-shrink-0 px-1">{postEntries.length}</span>
        {props.onTogglePostSelection && selectablePostIds.length > 0 && (
          <button
            type="button"
            onClick={toggleSelectWeek}
            className="p-1.5 rounded-md hover:bg-[#091e4224] transition-colors flex-shrink-0"
            title={allSelected ? 'Deselect all posts this week' : 'Select all posts this week'}
            aria-label={allSelected ? 'Deselect all posts this week' : 'Select all posts this week'}
            aria-pressed={allSelected ? true : someSelected ? 'mixed' : false}
          >
            <span
              className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                allSelected || someSelected ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-[#8590a2] text-transparent'
              }`}
            >
              {someSelected ? <Minus className="w-3 h-3" /> : <Check className="w-3 h-3" />}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="p-1.5 rounded-md text-[#44546f] hover:bg-[#091e4224] transition-colors flex-shrink-0"
          title="Collapse list"
        >
          <ChevronsRightLeft className="w-4 h-4" />
        </button>
      </div>

      <div ref={setNodeRef} className="flex-1 min-h-[40px] overflow-y-auto px-2 board-list-scroll">
        <SortableContext id={weekStart.toISOString()} items={items} strategy={verticalListSortingStrategy}>
          {entries.map((entry) => {
            if (entry.type === 'divider') {
              return (
                <DateDivider
                  key={`divider-${entry.dateKey}`}
                  dateKey={entry.dateKey}
                  dayDate={entry.dayDate}
                  dayName={entry.dayName}
                  isTodayDay={entry.dayDate.toDateString() === today}
                  isDragOver={dragOverDateKey === entry.dateKey}
                  getDayNumber={(d) => d.getDate()}
                  onNativeDrop={props.onDrop}
                  dayEvents={props.events?.[entry.dateKey] ?? []}
                  onEventAdd={props.onEventAdd}
                  onEventClick={props.onEventClick}
                  contentEventIndicators={props.contentEvents?.[entry.dateKey]}
                  variant="board"
                  dragActive={isPostDrag}
                />
              );
            }
            const post = entry.post;
            const isUpload = isUploadPost(post);
            return (
              <BoardCard
                key={postKeyOf(post)}
                post={post}
                density={density}
                isDeleting={(isUpload ? props.deletingUploadIds : props.deletingPostIds)?.has(post.id) ?? false}
                isDuplicating={props.duplicatingPostIds?.has(post.id) ?? false}
                isSelected={props.selectedPosts?.has(post.id) ?? false}
                labelsExpanded={labelsExpanded}
                onToggleLabels={onToggleLabels}
                formatTimeTo12Hour={props.formatTimeTo12Hour}
                projectName={projectName(post.project_id)}
                onPostClick={props.onPostClick}
                onTogglePostSelection={props.onTogglePostSelection}
                onDuplicatePost={props.onDuplicatePost}
                onDeletePost={props.onDeletePost}
                onDeleteClientUpload={props.onDeleteClientUpload}
                onNativeDrop={props.onDrop}
                clientId={props.clientId}
                portalToken={props.portalToken}
                onTagsChange={props.onTagsChange}
                isDropDay={isPostDrag && dragOverDateKey === entry.dateKey && !isUpload}
              />
            );
          })}
        </SortableContext>
      </div>

      <div className="px-2 pb-2 pt-1">
        <AddCardFooter
          weekStart={weekStart}
          onClick={() => props.onAddCardClick?.(weekStart)}
          onNativeDrop={(e) => props.onAddButtonDrop?.(e, weekStart)}
        />
      </div>
    </div>
  );
}

const MONTH_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// A post in a month-grid day cell: a small Trello-style card that can be dragged to another day.
function MonthPostCard({
  post,
  density,
  isSelected,
  isDeleting,
  formatTimeTo12Hour,
  onPostClick,
  onTogglePostSelection,
}: {
  post: Post;
  density: Density;
  isSelected: boolean;
  isDeleting: boolean;
  formatTimeTo12Hour?: (time24: string) => string;
  onPostClick?: (post: Post) => void;
  onTogglePostSelection?: (postId: string) => void;
}) {
  const isUpload = isUploadPost(post);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: postKeyOf(post),
    disabled: isUpload,
    data: { dateKey: post.scheduled_date || '' },
  });

  const upload = (post.client_upload || post.upload || null) as ClientUpload | null;
  const coverUrl: string | undefined = isUpload ? upload?.file_url ?? post.image_url : post.media_urls?.[0] ?? post.image_url;
  const coverIsVideo = isUpload ? upload?.file_type?.startsWith('video/') ?? false : coverUrl ? isVideoUrl(coverUrl) : false;
  const text = (isUpload ? upload?.notes || '' : post.caption || '').trim();
  const storyPost = !isUpload && isStory(post);
  const status = isUpload ? (upload?.one_time_approval?.approval_status as string | undefined) : post.approval_status;
  const approval = status ? APPROVAL_STYLES[status] ?? APPROVAL_STYLES.pending : null;
  const publish = isUpload ? null : getPublishStatus(post as any);
  const time = post.scheduled_time
    ? formatTimeTo12Hour
      ? formatTimeTo12Hour(post.scheduled_time)
      : fallbackFormatTime(post.scheduled_time)
    : '';
  const showCover = density === 'cover' && coverUrl;

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => onPostClick?.(post)}
      title={text || undefined}
      className={`group/card relative rounded-md bg-white ${TRELLO_SHADOW} hover:ring-2 hover:ring-[#388bff] transition-shadow cursor-pointer overflow-hidden ${
        isDragging ? 'opacity-40' : ''
      } ${isDeleting ? 'opacity-50 pointer-events-none' : ''} ${isSelected ? 'ring-2 ring-blue-500' : ''} ${
        storyPost ? STORY_CARD_EDGE : ''
      }`}
    >
      {!isUpload && onTogglePostSelection && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePostSelection(post.id);
          }}
          className={`absolute top-1 right-1 z-10 w-5 h-5 rounded flex items-center justify-center shadow-sm border transition ${
            isSelected
              ? 'bg-blue-600 border-blue-600 text-white opacity-100'
              : 'bg-white/95 border-gray-300 text-transparent hover:text-gray-400 opacity-0 group-hover/card:opacity-100'
          }`}
          title={isSelected ? 'Deselect post' : 'Select post'}
        >
          <Check className="w-3 h-3" />
        </button>
      )}

      {showCover && (
        <div className="relative w-full h-20 bg-[#dcdfe4]">
          {coverIsVideo ? (
            <VideoThumbnail src={coverUrl} className="w-full h-full" objectFit="cover" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              draggable={false}
              className="w-full h-full object-cover"
              onError={(e) => {
                e.currentTarget.src = '/api/placeholder/100/100';
              }}
            />
          )}
        </div>
      )}

      <div className={`px-1.5 py-1 flex items-center gap-1.5 ${showCover ? '' : 'pr-6'}`}>
        {!showCover && coverUrl && !coverIsVideo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={coverUrl} alt="" loading="lazy" draggable={false} className="w-6 h-6 rounded object-cover flex-shrink-0" />
        )}
        {storyPost && <StoryBadge size="xs" solid />}
        <span className="min-w-0 flex-1 truncate text-xs text-[#172b4d]">
          {text || <span className="italic text-[#626f86]">{isUpload ? 'Client upload' : storyPost ? 'Story' : 'No caption'}</span>}
        </span>
      </div>

      {(time || approval || publish) && (
        <div className="px-1.5 pb-1 flex flex-wrap items-center gap-1 text-[10px] text-[#44546f]">
          {time && <span>{time}</span>}
          {approval && <span className={`px-1 rounded font-medium ${approval.className}`}>{approval.label}</span>}
          {publish && (
            <span className={`px-1 rounded font-semibold text-white ${publish.isPosted ? 'bg-green-500' : 'bg-blue-500'}`}>
              {publish.isPosted ? 'Posted' : 'Scheduled'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// One day in the month grid. Takes dnd-kit drops (moving a post between days) and native drops
// (dragging a post in from the posts tray).
function MonthDayCell({
  dayDate,
  dateKey,
  posts,
  inMonth,
  isToday,
  isDragOver,
  density,
  props,
}: {
  dayDate: Date;
  dateKey: string;
  posts: Post[];
  inMonth: boolean;
  isToday: boolean;
  isDragOver: boolean;
  density: Density;
  props: ColumnViewCalendarProps;
}) {
  const { setNodeRef } = useDroppable({ id: `month-day-${dateKey}`, data: { dateKey } });
  const [isNativeDragOver, setIsNativeDragOver] = useState(false);
  const dayEvents = props.events?.[dateKey] ?? [];
  const contentEvents = props.contentEvents?.[dateKey] ?? [];

  return (
    <div
      ref={setNodeRef}
      data-board-list
      onDragOver={(e) => {
        e.preventDefault();
        setIsNativeDragOver(true);
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        setIsNativeDragOver(true);
      }}
      onDragLeave={(e) => {
        const related = e.relatedTarget as Node;
        if (!related || !(e.currentTarget as Node).contains(related)) setIsNativeDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsNativeDragOver(false);
        props.onDrop?.(e, dateKey);
      }}
      className={`group/day min-w-0 min-h-[120px] flex flex-col rounded-lg p-1.5 transition-colors ${
        inMonth ? 'bg-[#e9ebee]' : 'bg-[#e9ebee]/50'
      } ${isNativeDragOver || isDragOver ? 'bg-blue-100 ring-[3px] ring-blue-600 shadow-md' : isToday ? 'ring-2 ring-[#0c66e4]' : ''}`}
    >
      <div className="flex items-center justify-between gap-1 mb-1 px-0.5">
        <span
          className={`text-xs font-semibold leading-5 ${
            isToday
              ? 'min-w-5 h-5 px-1 rounded-full bg-[#0c66e4] text-white text-center'
              : inMonth
                ? 'text-[#172b4d]'
                : 'text-[#8590a2]'
          }`}
        >
          {dayDate.getDate() === 1 && !isToday
            ? dayDate.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })
            : dayDate.getDate()}
        </span>
        <div className="flex items-center gap-0.5 opacity-0 group-hover/day:opacity-100 focus-within:opacity-100 transition-opacity">
          {props.onEventAdd && (
            <button
              type="button"
              onClick={() => props.onEventAdd?.(dateKey)}
              className="px-1 py-0.5 text-[10px] font-medium text-[#44546f] rounded hover:bg-[#091e4224] hover:text-blue-700"
              title="Mark event or note"
            >
              + Note
            </button>
          )}
          {props.onAddCardClick && (
            <button
              type="button"
              onClick={() => props.onAddCardClick?.(normalizeToWeekStart(dayDate))}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                // Handle here rather than in the day cell, so a dropped photo starts a new post.
                e.preventDefault();
                e.stopPropagation();
                props.onAddButtonDrop?.(e, normalizeToWeekStart(dayDate));
              }}
              className="p-0.5 rounded text-[#44546f] hover:bg-[#091e4224] hover:text-[#172b4d]"
              title="Add a post (or drop a photo here)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {contentEvents.length > 0 && (
        <div className="mb-1">
          <EventChips events={contentEvents} />
        </div>
      )}

      {dayEvents.length > 0 && (
        <div className="mb-1 space-y-0.5">
          {dayEvents.map((evt) => {
            const cls = EVENT_COLOR_CLASSES[evt.color] ?? EVENT_COLOR_CLASSES['purple'];
            return (
              <button
                key={evt.id}
                type="button"
                onClick={() => props.onEventClick?.(evt)}
                className={`w-full text-left px-1.5 py-0.5 rounded text-[11px] font-medium truncate border ${cls.bg} ${cls.text} ${cls.border} hover:opacity-80 transition-opacity`}
                title={evt.notes ?? evt.title}
              >
                <span className="inline-flex items-center gap-1 max-w-full">
                  {evt.type === 'note' ? <FileText className="w-2.5 h-2.5 flex-shrink-0" /> : <CalendarDays className="w-2.5 h-2.5 flex-shrink-0" />}
                  <span className="truncate">{evt.title}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-1">
        {posts.map((post) => {
          const isUpload = isUploadPost(post);
          return (
            <MonthPostCard
              key={postKeyOf(post)}
              post={post}
              density={density}
              isSelected={props.selectedPosts?.has(post.id) ?? false}
              isDeleting={(isUpload ? props.deletingUploadIds : props.deletingPostIds)?.has(post.id) ?? false}
              formatTimeTo12Hour={props.formatTimeTo12Hour}
              onPostClick={props.onPostClick}
              onTogglePostSelection={props.onTogglePostSelection}
            />
          );
        })}
      </div>
    </div>
  );
}

export interface TrelloBoardCalendarProps extends ColumnViewCalendarProps {
  /** Controls rendered in the board's top bar (view toggle, events, exit, …). */
  toolbar?: React.ReactNode;
  /** Optional strip rendered under the top bar (e.g. bulk actions when posts are selected). */
  subToolbar?: React.ReactNode;
  /** Optional left drawer (the unscheduled posts tray). */
  leftDrawer?: React.ReactNode;
  /** Optional right-hand panel (the events panel). */
  rightPanel?: React.ReactNode;
  /** Optional floating dock centred at the bottom of the board (Trello-style view switcher). */
  bottomDock?: React.ReactNode;
  /**
   * Saved background id. When given, it wins over this browser's local choice (so the client
   * portal matches the agency's calendar).
   */
  background?: string | null;
  /** Called when the user picks a background; omit to hide the picker (read-only). */
  onBackgroundChange?: (id: string) => void;
  /**
   * Uploads a photo (a JPEG data URL) as the background and saves it; resolves to the saved
   * background value (the photo's URL), or null on failure. Omit to hide "Upload photo".
   */
  onBackgroundUpload?: (imageData: string, filename: string) => Promise<string | null>;
  /** The client's logo; its colours drive the "Brand" backgrounds in the picker. */
  logoUrl?: string | null;
  /** 'weeks' = Trello-style week lists; 'month' = a month grid on the same board. */
  layout?: 'weeks' | 'month';
}

export const TrelloBoardCalendar = forwardRef<ColumnViewCalendarHandle, TrelloBoardCalendarProps>(function TrelloBoardCalendar(
  props,
  ref
) {
  const { weeks, scheduledPosts, clientUploads = {}, events = {}, contentEvents, loading, clientId, formatWeekCommencing } = props;
  const { toolbar, subToolbar, leftDrawer, rightPanel, bottomDock, background, onBackgroundChange, onBackgroundUpload, logoUrl } = props;
  const isMonth = props.layout === 'month';

  // A photo dragged in from another window that misses the "Add a post" button would otherwise
  // make the browser open the file and leave the board.
  useEffect(() => {
    const blockFileDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', blockFileDrop);
    window.addEventListener('drop', blockFileDrop);
    return () => {
      window.removeEventListener('dragover', blockFileDrop);
      window.removeEventListener('drop', blockFileDrop);
    };
  }, []);

  const initialStart = () => {
    const start = new Date(computeInitialStartWeek(weeks));
    start.setDate(start.getDate() - 7);
    return start;
  };

  const [startWeek, setStartWeek] = useState<Date>(initialStart);
  // First day of the month shown in the month layout.
  const [month, setMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const hasInitializedStartWeek = useRef(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);
  // The week under the pointer when it's over a list but not a particular day
  const [dragOverWeek, setDragOverWeek] = useState<string | null>(null);
  // A post is over a week's "Add a post" button: fade the dragged card so the button shows through.
  const [overAddButton, setOverAddButton] = useState(false);
  // The chosen background; null = nothing chosen yet, so the board uses the brand default.
  const [bgId, setBgId] = useState<string | null>(null);
  const [density, setDensity] = useState<Density>('cover');
  const [showBgPicker, setShowBgPicker] = useState(false);
  const [bgUploading, setBgUploading] = useState(false);
  const [bgUploadError, setBgUploadError] = useState<string | null>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const bgPickerRef = useRef<HTMLDivElement>(null);
  const [showAllColours, setShowAllColours] = useState(false);
  const [showAllPhotos, setShowAllPhotos] = useState(false);
  const [brandPalette, setBrandPalette] = useState<[string, string, string] | null>(null);
  const [brandStatus, setBrandStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [labelsExpanded, setLabelsExpanded] = useState(false);
  const [collapsedWeeks, setCollapsedWeeks] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ x: number; scrollLeft: number } | null>(null);

  const bgKey = `boardBg:${clientId ?? 'default'}`;

  useEffect(() => {
    const savedBg = readStorage(bgKey);
    if (isValidBoardBackground(savedBg)) setBgId(savedBg);
    const savedDensity = readStorage('boardDensity');
    if (savedDensity === 'cover' || savedDensity === 'compact') setDensity(savedDensity);
    setLabelsExpanded(readStorage('boardLabelsExpanded') === '1');
  }, [bgKey]);

  useEffect(() => {
    if (!hasInitializedStartWeek.current && weeks.length > 0) {
      setStartWeek(initialStart());
      hasInitializedStartWeek.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks]);

  const isPostDragging = !!activeId && !activeId.startsWith('client-upload-');
  const columns = useMemo(
    () =>
      buildWeekColumns(
        startWeek,
        VISIBLE_WEEK_COUNT,
        scheduledPosts,
        clientUploads,
        events,
        contentEvents,
        // While a post is dragged, every day gets a header so it can be dropped on any day
        isPostDragging
      ),
    [startWeek, scheduledPosts, clientUploads, events, contentEvents, isPostDragging]
  );

  // Month layout: whole weeks (Mon–Sun) covering the month, reusing the board's week builder.
  const monthWeeks = useMemo(() => {
    if (!isMonth) return [];
    const gridStart = normalizeToWeekStart(month);
    const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const weekCount = Math.round((normalizeToWeekStart(lastDay).getTime() - gridStart.getTime()) / (7 * 86400000)) + 1;
    return buildWeekColumns(gridStart, weekCount, scheduledPosts, clientUploads, events, contentEvents).map((week) => {
      const days = Array.from({ length: 7 }, (_, i) => {
        const dayDate = new Date(week.weekStart);
        dayDate.setDate(week.weekStart.getDate() + i);
        const dateKey = dayDate.toLocaleDateString('en-CA');
        const posts = week.entries
          .filter((e): e is Extract<WeekEntry, { type: 'post' }> => e.type === 'post' && e.dateKey === dateKey)
          .map((e) => e.post);
        return { dayDate, dateKey, posts };
      });
      return { weekStart: week.weekStart, days };
    });
  }, [isMonth, month, scheduledPosts, clientUploads, events, contentEvents]);

  const sensors = useSensors(
    // Mouse drags after a small move; touch needs a long-press so a swipe still scrolls the board
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } })
  );

  const navigate = (direction: 'left' | 'right') => {
    if (isMonth) {
      setMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + (direction === 'left' ? -1 : 1), 1));
      return;
    }
    setStartWeek((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + (direction === 'left' ? -7 : 7));
      next.setHours(0, 0, 0, 0);
      return next;
    });
  };

  const goToToday = () => {
    const now = new Date();
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    const start = normalizeToWeekStart(new Date());
    start.setDate(start.getDate() - 7);
    setStartWeek(start);
    scrollToCurrentWeek('smooth');
  };

  // The board starts a week back so desktop shows last week alongside this one. Phones only fit one
  // list, so bring the current week into view instead of an (often empty) past week.
  const scrollToCurrentWeek = (behavior: ScrollBehavior) => {
    const container = scrollRef.current;
    if (!container) return;
    const current = container.querySelector<HTMLElement>('[data-current-week]');
    const isPhone = window.matchMedia('(max-width: 767px)').matches;
    container.scrollTo({ left: isPhone && current ? current.offsetLeft - 12 : 0, behavior });
  };

  // The lists remount whenever a load finishes (the spinner replaces them), which resets the scroll.
  useEffect(() => {
    if (loading || isMonth) return;
    requestAnimationFrame(() => scrollToCurrentWeek('auto'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, isMonth]);

  useImperativeHandle(ref, () => ({ navigate }));

  // A saved (server-side) background overrides the local one.
  useEffect(() => {
    if (isValidBoardBackground(background)) setBgId(background);
  }, [background]);

  const selectBg = (id: string) => {
    // Like Trello, the picker stays open so people can click through a few options.
    setBgId(id);
    writeStorage(bgKey, id);
    onBackgroundChange?.(id);
  };

  const uploadBg = async (file: File) => {
    if (!onBackgroundUpload) return;
    setBgUploadError(null);
    setBgUploading(true);
    try {
      const saved = await onBackgroundUpload(await photoToDataUrl(file), file.name.replace(/\.[^.]+$/, '') + '.jpg');
      if (saved) {
        setBgId(saved);
        writeStorage(bgKey, saved);
      } else {
        setBgUploadError('Upload failed — please try again.');
      }
    } catch (err) {
      logger.error('Board background upload failed:', err);
      setBgUploadError('Could not use that image — try a JPG or PNG.');
    } finally {
      setBgUploading(false);
    }
  };

  // Read the logo's colours when they're needed — for the brand default (nothing chosen yet) or
  // when the picker opens — and again if the logo changes.
  useEffect(() => {
    setBrandPalette(null);
    setBrandStatus('idle');
  }, [logoUrl]);

  useEffect(() => {
    if (!(showBgPicker || bgId === null) || !logoUrl || brandPalette || brandStatus !== 'idle') return;
    let cancelled = false;
    setBrandStatus('loading');
    extractLogoPalette(logoUrl)
      .then((palette) => {
        if (cancelled) return;
        setBrandPalette(palette);
        setBrandStatus('idle');
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error('Could not read logo colours:', err);
        setBrandStatus('error');
      });
    return () => {
      cancelled = true;
      // Closed (or logo changed) mid-read: let the next open try again.
      setBrandStatus((s) => (s === 'loading' ? 'idle' : s));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBgPicker, bgId === null, logoUrl, brandPalette === null]);

  // Close the picker on a click outside it or Escape.
  useEffect(() => {
    if (!showBgPicker) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!bgPickerRef.current?.contains(e.target as Node)) setShowBgPicker(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowBgPicker(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showBgPicker]);

  const toggleDensity = () => {
    const next: Density = density === 'cover' ? 'compact' : 'cover';
    setDensity(next);
    writeStorage('boardDensity', next);
  };

  const toggleLabels = () => {
    setLabelsExpanded((prev) => {
      writeStorage('boardLabelsExpanded', prev ? '0' : '1');
      return !prev;
    });
  };

  const toggleCollapsed = (weekKey: string) => {
    setCollapsedWeeks((prev) => {
      const next = new Set(prev);
      if (next.has(weekKey)) next.delete(weekKey);
      else next.add(weekKey);
      return next;
    });
  };

  const handleDragStart = (event: DragStartEvent) => setActiveId(String(event.active.id));

  const handleDragOver = (event: DragOverEvent) => {
    setOverAddButton(!!event.over && String(event.over.id).startsWith(ADD_BUTTON_DROP_PREFIX));
    const overData = event.over?.data.current as { dateKey?: string | null; weekStart?: string } | undefined;
    setDragOverDay(overData?.dateKey ?? null);
    setDragOverWeek(overData?.dateKey ? null : overData?.weekStart ?? null);
  };

  // Same drop semantics as ColumnViewCalendar: a card/divider carries its dateKey; the list's
  // fallback zone carries only the week, so the page asks which day.
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setDragOverDay(null);
    setDragOverWeek(null);
    setOverAddButton(false);
    setActiveId(null);
    const activeIdStr = String(active.id);
    if (activeIdStr.startsWith('client-upload-') || !over) return;

    const overData = over.data.current as { dateKey?: string | null; weekStart?: string } | undefined;
    const targetDateKey = overData?.dateKey ?? null;
    const currentDateKey = (active.data.current as { dateKey?: string } | undefined)?.dateKey ?? null;

    if (targetDateKey) {
      if (targetDateKey !== currentDateKey) {
        logger.debug('🔵 Board: moving post', { from: currentDateKey, to: targetDateKey });
        props.onPostMove?.(activeIdStr, targetDateKey);
      }
    } else if (overData?.weekStart) {
      props.onPostMoveToWeek?.(activeIdStr, new Date(overData.weekStart));
    }
  };

  // Trello-style click-and-drag panning on empty board background.
  const onPanStart = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-board-list], button, a, input, select, textarea')) return;
    if (!scrollRef.current) return;
    panRef.current = { x: e.clientX, scrollLeft: scrollRef.current.scrollLeft };
  };
  const onPanMove = (e: React.MouseEvent) => {
    if (!panRef.current || !scrollRef.current) return;
    e.preventDefault();
    scrollRef.current.scrollLeft = panRef.current.scrollLeft - (e.clientX - panRef.current.x);
  };
  const onPanEnd = () => {
    panRef.current = null;
  };

  const isCurrentWeek = (weekStart: Date) =>
    normalizeToWeekStart(weekStart).getTime() === normalizeToWeekStart(new Date()).getTime();

  // Nothing chosen: the client's brand mesh when they have a logo (a neutral dark while its
  // colours are read, so the board doesn't flash blue first), otherwise the default preset.
  const brandDefault = brandPalette ? brandBackgroundValue('mesh', brandPalette) : null;
  const effectiveBgId = bgId ?? brandDefault;
  const bg =
    effectiveBgId === null && logoUrl && brandStatus !== 'error'
      ? { id: '', label: '', style: { background: '#1e2433' } as React.CSSProperties, isPhoto: false }
      : resolveBoardBackground(effectiveBgId);
  const colourBackgrounds = [...BOARD_BACKGROUNDS.filter((b) => b.group === 'studio'), ...BOARD_BACKGROUNDS.filter((b) => b.group === 'classic')];
  const photoBackgrounds = BOARD_BACKGROUNDS.filter((b) => b.group === 'photo');
  const selectedColourIndex = colourBackgrounds.findIndex((b) => b.id === effectiveBgId);
  const visibleColours =
    showAllColours || selectedColourIndex >= COLLAPSED_COLOUR_COUNT ? colourBackgrounds : colourBackgrounds.slice(0, COLLAPSED_COLOUR_COUNT);
  // Two rows collapsed, counting the Upload tile when there is one.
  const collapsedPhotoCount = onBackgroundUpload ? COLLAPSED_COLOUR_COUNT - 1 : COLLAPSED_COLOUR_COUNT;
  const selectedPhotoIndex = photoBackgrounds.findIndex((b) => b.id === effectiveBgId);
  const visiblePhotos =
    showAllPhotos || selectedPhotoIndex >= collapsedPhotoCount ? photoBackgrounds : photoBackgrounds.slice(0, collapsedPhotoCount);
  const activePost = activeId
    ? isMonth
      ? monthWeeks
          .flatMap((w) => w.days.flatMap((d) => d.posts))
          .map((post) => ({ type: 'post' as const, post }))
          .find((e) => postKeyOf(e.post) === activeId)
      : columns.flatMap((c) => c.entries).find((e) => e.type === 'post' && postKeyOf(e.post) === activeId)
    : undefined;
  const todayKey = new Date().toLocaleDateString('en-CA');

  return (
    <div className="relative w-full h-full flex flex-col overflow-hidden" style={bg.style}>
      {bg.isPhoto && <div className="absolute inset-0 bg-black/20 pointer-events-none" />}

      {/* Top bar */}
      {/* z-30 so its dropdowns (background picker) sit above the sub-toolbar and side panels. */}
      <div className="relative z-30 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 md:px-4 py-2 md:py-2.5 bg-black/35 backdrop-blur-md text-white">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('left')}
            className="p-1.5 rounded-md hover:bg-white/20 transition-colors"
            title={isMonth ? 'Previous month' : 'Previous week'}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goToToday}
            className="px-2.5 py-1 rounded-md text-sm font-medium bg-white/20 hover:bg-white/30 transition-colors"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => navigate('right')}
            className="p-1.5 rounded-md hover:bg-white/20 transition-colors"
            title={isMonth ? 'Next month' : 'Next week'}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <span className="ml-2 text-base font-bold tracking-tight hidden md:inline">
            {isMonth
              ? month.toLocaleDateString('en-NZ', { month: 'long', year: 'numeric' })
              : `${formatWeekCommencing(columns[0]?.weekStart ?? startWeek)} – ${formatWeekCommencing(columns[columns.length - 1]?.weekStart ?? startWeek)}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1 md:gap-2">
          {toolbar}
          <button
            type="button"
            onClick={toggleDensity}
            className="px-2.5 py-1 text-sm rounded-md hover:bg-white/20 transition-colors flex items-center gap-1.5"
            title={density === 'cover' ? 'Compact cards' : 'Show image covers'}
          >
            {density === 'cover' ? <Rows3 className="w-4 h-4" /> : <LayoutList className="w-4 h-4" />}
            <span className="hidden sm:inline">{density === 'cover' ? 'Hide post images' : 'Show post images'}</span>
          </button>
          {onBackgroundChange && (
          <div ref={bgPickerRef} className="relative">
            <button
              type="button"
              onClick={() => setShowBgPicker((v) => !v)}
              className={`px-2.5 py-1 text-sm rounded-md transition-colors flex items-center gap-1.5 ${showBgPicker ? 'bg-white/25' : 'hover:bg-white/20'}`}
              title="Change background"
              aria-expanded={showBgPicker}
            >
              <Palette className="w-4 h-4" />
              <span className="hidden sm:inline">Background</span>
            </button>
            {showBgPicker && (
              <div className="absolute right-0 top-full mt-2 w-[18rem] max-h-[min(75vh,600px)] overflow-y-auto p-3 rounded-xl bg-white shadow-2xl ring-1 ring-black/5 text-gray-800 z-20">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold text-gray-700">Change background</p>
                  <button
                    type="button"
                    onClick={() => setShowBgPicker(false)}
                    className="p-1 -mr-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                    title="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Brand — gradients in the client's logo colours. Hidden when there's no logo to read. */}
                {logoUrl && brandStatus !== 'error' && (
                  <BgSection label="Brand">
                    {brandPalette ? (
                      PICKER_BRAND_STYLES.map((s) => {
                        const value = brandBackgroundValue(s.id, brandPalette);
                        return <BgTile key={s.id} label={s.label} style={brandBackgroundStyle(s.id, brandPalette)} selected={value === effectiveBgId} onClick={() => selectBg(value)} />;
                      })
                    ) : (
                      <p className="col-span-3 text-xs text-gray-500 flex items-center gap-1.5 h-14">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Reading logo colours…
                      </p>
                    )}
                  </BgSection>
                )}

                <BgSection label="Colours">
                  {visibleColours.map((b) => (
                    <BgTile key={b.id} label={b.label} style={b.style} selected={b.id === effectiveBgId} onClick={() => selectBg(b.id)} />
                  ))}
                </BgSection>
                {visibleColours.length < colourBackgrounds.length && (
                  <button
                    type="button"
                    onClick={() => setShowAllColours(true)}
                    className="-mt-1 mb-3 w-full py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-xs font-medium text-gray-700 transition-colors"
                  >
                    See more
                  </button>
                )}

                <BgSection label="Photos">
                  {visiblePhotos.map((b) => (
                    <BgTile key={b.id} label={b.label} style={b.style} selected={b.id === effectiveBgId} onClick={() => selectBg(b.id)} />
                  ))}
                  {isCustomBoardBackground(effectiveBgId) && <BgTile label="Your photo" style={bg.style} selected onClick={() => {}} />}
                  {onBackgroundUpload && (
                    <button
                      type="button"
                      onClick={() => bgFileInputRef.current?.click()}
                      disabled={bgUploading}
                      className="h-14 rounded-md border-2 border-dashed border-gray-300 text-gray-500 hover:border-blue-400 hover:text-blue-600 transition-colors flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium disabled:opacity-60"
                      title="Upload your own photo"
                    >
                      {bgUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                      {bgUploading ? 'Uploading…' : 'Upload'}
                    </button>
                  )}
                </BgSection>
                {visiblePhotos.length < photoBackgrounds.length && (
                  <button
                    type="button"
                    onClick={() => setShowAllPhotos(true)}
                    className="-mt-1 mb-3 w-full py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-xs font-medium text-gray-700 transition-colors"
                  >
                    See more
                  </button>
                )}
                {bgUploadError && <p className="-mt-1 text-xs text-red-600">{bgUploadError}</p>}
                {onBackgroundUpload && (
                  <input
                    ref={bgFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) uploadBg(file);
                    }}
                  />
                )}
              </div>
            )}
          </div>
          )}
        </div>
      </div>

      {subToolbar && <div className="relative z-10 flex-shrink-0 bg-black/20 backdrop-blur-sm px-3 md:px-4 py-2">{subToolbar}</div>}

      <div className="relative flex-1 min-h-0 flex">
        {leftDrawer}

        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={boardCollisionDetection}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDragEnd={handleDragEnd}
            measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
            onDragCancel={() => {
              setDragOverDay(null);
              setDragOverWeek(null);
              setOverAddButton(false);
              setActiveId(null);
            }}
          >
            {isMonth ? (
              <div className="flex-1 min-w-0 overflow-auto calendar-hscroll p-3">
                <div className={`min-w-[720px] rounded-xl bg-[#f1f2f4] ${TRELLO_SHADOW} p-2 ${bottomDock ? 'mb-16' : ''}`}>
                  <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                    {MONTH_WEEKDAYS.map((d) => (
                      <div key={d} className="px-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#44546f]">
                        {d}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {monthWeeks.flatMap((week) =>
                      week.days.map((day) => (
                        <MonthDayCell
                          key={day.dateKey}
                          dayDate={day.dayDate}
                          dateKey={day.dateKey}
                          posts={day.posts}
                          inMonth={day.dayDate.getMonth() === month.getMonth()}
                          isToday={day.dateKey === todayKey}
                          isDragOver={dragOverDay === day.dateKey}
                          density={density}
                          props={props}
                        />
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div
                ref={scrollRef}
                className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden calendar-hscroll snap-x snap-mandatory md:snap-none"
                onMouseDown={onPanStart}
                onMouseMove={onPanMove}
                onMouseUp={onPanEnd}
                onMouseLeave={onPanEnd}
              >
                {/* Bottom padding keeps the last cards clear of the floating dock. */}
                <div className={`h-full flex items-start gap-3 p-3 w-max ${bottomDock ? 'pb-20' : ''}`}>
                  {columns.map((column) => (
                    <BoardList
                      key={column.weekStart.toISOString()}
                      weekStart={column.weekStart}
                      entries={column.entries}
                      title={formatWeekCommencing(column.weekStart)}
                      isCurrent={isCurrentWeek(column.weekStart)}
                      density={density}
                      dragOverDateKey={dragOverDay}
                      labelsExpanded={labelsExpanded}
                      onToggleLabels={toggleLabels}
                      collapsed={collapsedWeeks.has(column.weekStart.toISOString())}
                      onToggleCollapsed={() => toggleCollapsed(column.weekStart.toISOString())}
                      props={props}
                    />
                  ))}
                </div>
              </div>
            )}

            <DragOverlay>
              {activePost && activePost.type === 'post' ? (
                <div className={`${isMonth ? 'w-[160px]' : 'w-[284px]'} rotate-2 transition-opacity ${overAddButton ? 'opacity-60' : ''}`}>
                  <DropTargetLabel
                    fromDateKey={activePost.post.scheduled_date ?? null}
                    toDateKey={dragOverDay}
                    toWeekStart={dragOverWeek}
                    compact={isMonth}
                  />
                  <div className={`${isMonth ? 'text-xs' : 'text-sm'} rounded-lg bg-white shadow-2xl ring-2 ring-blue-500 px-3 py-2 text-[#172b4d] line-clamp-3`}>
                    {activePost.post.caption || (isStory(activePost.post) ? 'Story' : 'Post')}
                  </div>
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}

        {rightPanel && <div className="relative z-10 flex-shrink-0 h-full bg-white">{rightPanel}</div>}

        {bottomDock && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-0.5 p-1 rounded-xl bg-white shadow-[0_8px_24px_rgba(9,30,66,0.25)] text-sm text-[#44546f]">
            {bottomDock}
          </div>
        )}
      </div>
    </div>
  );
});
