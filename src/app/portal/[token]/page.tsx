"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, Check, X, AlertTriangle, Minus, CheckCircle, XCircle, FileText, Calendar, Columns, Inbox, Upload, Image as ImageIcon, Film, Trash2, Sparkles, File, ListOrdered, FileDown, Link as LinkIcon, Copy, CheckCheck, Settings2, Plus, Smartphone } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MonthViewCalendar } from '@/components/MonthViewCalendar';
import { PortalColumnViewCalendar, type PortalCalendarRef } from '@/components/PortalColumnViewCalendar';
import { TrelloBoardCalendar } from '@/components/TrelloBoardCalendar';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { PortalContentInbox, VIEW_OPTIONS as PORTAL_VIEW_OPTIONS } from '@/components/PortalContentInbox';
import { PortalItemModal, type ModalItem } from '@/components/PortalItemModal';
import { type CalendarEvent } from '@/components/CalendarEventModal';
import { PDFExportModal } from '@/components/PDFExportModal';
import { usePortal } from '@/contexts/PortalContext';
import logger from '@/lib/logger';
import { WeekDayChooser } from '@/components/WeekDayChooser';
import { PortalCreatePostModal } from '@/components/PortalCreatePostModal';
import { PortalMobileReview } from '@/components/PortalMobileReview';
import { QuickScheduleDayTimePicker } from '@/components/QuickScheduleDayTimePicker';
import EventsPanel from '@/components/EventsPanel';
import { useContentEvents } from '@/components/EventsCalendarLayer';
import { InstagramFeedPreview, buildFeedPreviewItems } from '@/components/InstagramFeedPreview';
import { viewMediaUrl } from '@/lib/mediaUrl';

// Lazy loading image component
const LazyImage = ({ src, alt, className }: { src: string; alt: string; className?: string }) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.1 }
    );

    if (imgRef.current) {
      observer.observe(imgRef.current);
    }

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={imgRef} className={`relative ${className}`}>
      {isInView && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={viewMediaUrl(src)}
            alt={alt}
            onLoad={() => setIsLoaded(true)}
            className={`transition-opacity duration-200 ${isLoaded ? 'opacity-100' : 'opacity-0'}`}
          />
        </>
      )}
      {!isLoaded && isInView && (
        <div className="absolute inset-0 bg-gray-200 animate-pulse rounded" />
      )}
    </div>
  );
};

interface Post {
  id: string;
  project_id: string;
  caption: string;
  image_url: string;
  media_urls?: string[] | null;
  scheduled_time: string | null;
  scheduled_date?: string;
  late_post_id?: string;
  platforms_scheduled?: string[];
  late_status?: string;
  approval_status?: 'pending' | 'approved' | 'rejected' | 'needs_attention' | 'draft';
  needs_attention?: boolean;
  client_feedback?: string;
  edit_count?: number;
  last_edited_at?: string;
  last_edited_by?: {
    id: string;
    name: string;
    email: string;
  };
  needs_reapproval?: boolean;
  original_caption?: string;
  status?: 'draft' | 'ready' | 'scheduled' | 'published' | 'archived' | 'deleted';
}

interface OneTimeApproval {
  approval_status: string;
  client_comments: string | null;
  updated_at: string;
  approved_at: string | null;
}

interface Upload {
  id: string;
  client_id: string;
  project_id: string | null;
  file_name: string;
  file_type: string;
  file_size: number;
  file_url: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  notes: string | null;
  review_notes: string | null;
  target_date?: string | null;
  created_at: string;
  updated_at: string;
  one_time_approval?: OneTimeApproval | null;
  carousel_group_id?: string | null;
  carousel_order?: number;
}

const COLOR_OPTIONS = [
  { value: 'purple', label: 'Sky', bg: 'bg-sky-500' },
  { value: 'blue',   label: 'Blue',   bg: 'bg-blue-500' },
  { value: 'green',  label: 'Green',  bg: 'bg-green-500' },
  { value: 'red',    label: 'Red',    bg: 'bg-red-500' },
  { value: 'orange', label: 'Orange', bg: 'bg-orange-500' },
  { value: 'yellow', label: 'Yellow', bg: 'bg-yellow-400' },
];

function PortalCalendarEventModal({
  date,
  event,
  token,
  weekStart,
  onSave,
  onDelete,
  onClose,
}: {
  date: string;
  event?: import('@/components/CalendarEventModal').CalendarEvent | null;
  token: string;
  weekStart?: Date;
  onSave: (event: import('@/components/CalendarEventModal').CalendarEvent) => void;
  onDelete: (eventId: string) => void;
  onClose: () => void;
}) {
  const isEditing = !!event;
  const [selectedDate, setSelectedDate] = useState(date);
  const [title, setTitle] = useState(event?.title ?? '');
  const [notes, setNotes] = useState(event?.notes ?? '');
  const [type, setType] = useState<'event' | 'note'>(event?.type ?? 'note');
  const [color, setColor] = useState(event?.color ?? 'purple');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const displayDate = new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-NZ', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

  const handleSave = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      const method = isEditing ? 'PATCH' : 'POST';
      const body = isEditing
        ? { token, id: event!.id, title: title.trim(), notes: notes || null, type, color }
        : { token, date: selectedDate, title: title.trim(), notes: notes || null, type, color };

      const res = await fetch('/api/portal/events', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('Failed to save');
      const data = await res.json();
      onSave(data.event);
    } catch {
      alert('Failed to save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!event || !confirm('Delete this note?')) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/portal/events', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, id: event.id }),
      });
      if (!res.ok) throw new Error('Failed to delete');
      onDelete(event.id);
    } catch {
      alert('Failed to delete. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-semibold text-gray-900">
              {isEditing ? 'Edit' : 'Add'} to Calendar
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">{displayDate}</p>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-full transition-colors">
            <X className="w-4 h-4 text-gray-500" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {!isEditing && weekStart && (
            <div>
              <p className="text-xs text-gray-500 mb-2">Day</p>
              <WeekDayChooser weekStart={weekStart} selectedDateKey={selectedDate} onSelect={setSelectedDate} />
            </div>
          )}

          <div className="flex gap-2">
            <button type="button" onClick={() => setType('event')}
              className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${type === 'event' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
              Event
            </button>
            <button type="button" onClick={() => setType('note')}
              className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${type === 'note' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
              Note
            </button>
          </div>

          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder={type === 'event' ? 'Event title...' : 'Note...'}
            className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900"
            autoFocus
            onKeyDown={e => e.key === 'Enter' && !e.shiftKey && handleSave()}
          />

          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Add notes (optional)..."
            rows={3}
            className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 resize-none"
          />

          {type === 'event' && (
            <div>
              <p className="text-xs text-gray-500 mb-2">Color</p>
              <div className="flex gap-2">
                {COLOR_OPTIONS.map(opt => (
                  <button key={opt.value} type="button" onClick={() => setColor(opt.value)}
                    className={`w-7 h-7 rounded-full ${opt.bg} transition-transform ${color === opt.value ? 'ring-2 ring-offset-2 ring-gray-900 scale-110' : 'hover:scale-105'}`}
                    title={opt.label}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-5 pb-5">
          <div>
            {isEditing && (
              <button type="button" onClick={handleDelete} disabled={deleting}
                className="flex items-center gap-1.5 text-sm text-red-500 hover:text-red-700 transition-colors disabled:opacity-50">
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors">
              Cancel
            </button>
            <button type="button" onClick={handleSave} disabled={saving || !title.trim()}
              className="px-4 py-2 text-sm font-medium text-white bg-gray-900 hover:bg-gray-700 rounded-lg transition-colors disabled:opacity-40">
              {saving ? 'Saving...' : isEditing ? 'Save' : 'Add'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PortalCalendarPage() {
  const params = useParams();
  const token = params?.token as string;
  const { party, client, setClientLogo, setBoardBackground, setPageTitle, setTopBarActions } = usePortal();

  // Modal state
  const [modalItem, setModalItem] = useState<ModalItem | null>(null);
  
  const [weekOffset, setWeekOffset] = useState(0); // 0 = current week
  const [scheduledPosts, setScheduledPosts] = useState<{[key: string]: Post[]}>({});
  const [uploads, setUploads] = useState<{[key: string]: Upload[]}>({});
  const [allUploads, setAllUploads] = useState<Upload[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<{[key: string]: CalendarEvent[]}>({});

  // Deep link from comment notification emails: /portal/<token>?post=<id> opens that item
  const deepLinkItemIdRef = useRef<string | null>(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('post') : null
  );
  const openItemByIdRef = useRef<((id: string) => boolean) | null>(null);
  useEffect(() => {
    const id = deepLinkItemIdRef.current;
    if (!id || !openItemByIdRef.current?.(id)) return;
    deepLinkItemIdRef.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('post');
    window.history.replaceState(null, '', url.toString());
  }, [scheduledPosts, allUploads]);
  // useRef instead of useState so the cache check inside fetchScheduledPosts
  // (a useCallback) always reads the current value without a stale closure.
  const lastFetchTimeRef = useRef<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [isLoadingScheduledPosts, setIsLoadingScheduledPosts] = useState(false);
  
  // Upload states
  const [editingNotes, setEditingNotes] = useState<string | null>(null);
  const [tempNotes, setTempNotes] = useState<string>('');
  const [isLoadingUploads, setIsLoadingUploads] = useState(false);
  const isLoadingUploadsRef = useRef(false);
  const fileInputRefs = useRef<{[key: string]: HTMLInputElement | null}>({});
  // Monotonically-increasing counter — each fetch increments this, and only the
  // response matching the latest count is applied. Discards stale in-flight responses
  // that can arrive out of order and clobber newer state (the root cause of the
  // approval_status / client_feedback "disappearing" glitch).
  const fetchScheduledPostsIdRef = useRef(0);
  
  // Ref to track currently dragged queue item(s) — avoids DataTransfer.getData() issues
  // Holds an array to support carousel groups (multiple uploads treated as one post)
  const draggingQueueItemRef = useRef<Upload[] | null>(null);

  // Loading state for queue-item-to-calendar drag
  const [movingUploadId, setMovingUploadId] = useState<string | null>(null);
  const [movingToDate, setMovingToDate] = useState<string | null>(null);

  // Drag and drop state for column view
  const [movingItems, setMovingItems] = useState<{[key: string]: boolean}>({});
  
  // Delete states
  const [deletingItems, setDeletingItems] = useState<{[key: string]: boolean}>({});
  const deletingUploadIds = useMemo(() => {
    const ids = new Set<string>();
    Object.entries(deletingItems).forEach(([key, value]) => {
      if (value && key.startsWith('upload-') && value) {
        ids.add(key.slice('upload-'.length));
      }
    });
    return ids;
  }, [deletingItems]);
  
  // Approval states
  const [selectedPosts, setSelectedPosts] = useState<{[key: string]: 'approved' | 'rejected' | 'needs_attention'}>({});
  const [comments, setComments] = useState<{[key: string]: string}>({});
  const [editedCaptions, setEditedCaptions] = useState<{[key: string]: string}>({});
  const [isSubmittingApprovals, setIsSubmittingApprovals] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Calendar selection (for PDF / OTL / Delete toolbar)
  const [calendarSelectedPostIds, setCalendarSelectedPostIds] = useState<Set<string>>(new Set());
  const [showPDFExportModal, setShowPDFExportModal] = useState(false);
  const [exportingPDF, setExportingPDF] = useState(false);
  const [generatingApprovalLink, setGeneratingApprovalLink] = useState(false);
  const [approvalLinkUrl, setApprovalLinkUrl] = useState<string | null>(null);
  const [showApprovalLinkDialog, setShowApprovalLinkDialog] = useState(false);
  const [approvalLinkCopied, setApprovalLinkCopied] = useState(false);
  const [isDeletingSelected, setIsDeletingSelected] = useState(false);
  const [pendingDeleteConfirm, setPendingDeleteConfirm] = useState(false);

  // Brand settings (persisted in localStorage, keyed by portal token)
  const [brandName, setBrandName] = useState('');
  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [showBrandSettings, setShowBrandSettings] = useState(false);
  const [tempBrandName, setTempBrandName] = useState('');
  const [tempBrandLogoUrl, setTempBrandLogoUrl] = useState('');
  const [brandLogoUploading, setBrandLogoUploading] = useState(false);
  const [brandLogoError, setBrandLogoError] = useState<string | null>(null);
  const brandLogoInputRef = useRef<HTMLInputElement>(null);
  const brandInitializedRef = useRef(false);

  // View mode state
  const [viewMode, setViewMode] = useState<'board' | 'column' | 'month' | 'inbox'>('board');
  // Phones hide the queue column behind a toolbar toggle
  const [showMobileQueue, setShowMobileQueue] = useState(false);
  const [showMobileReview, setShowMobileReview] = useState(false);

  // Show the view's title in the portal top bar.
  const pageTitle = viewMode === 'inbox' ? 'Content Inbox' : 'Content Calendar';
  useEffect(() => {
    setPageTitle(pageTitle);
    return () => setPageTitle(null);
  }, [pageTitle, setPageTitle]);

  const [queueRefreshKey, setQueueRefreshKey] = useState(0);

  // Posts still waiting on the client: not yet approved/rejected, not already sent back for changes, not published
  const postsAwaitingReview = useMemo(
    () =>
      Object.values(scheduledPosts)
        .flat()
        .filter(p =>
          (!p.approval_status || p.approval_status === 'pending') &&
          p.late_status !== 'published' &&
          p.status !== 'published'
        )
        .sort((a, b) => `${a.scheduled_date ?? ''}${a.scheduled_time ?? ''}`.localeCompare(`${b.scheduled_date ?? ''}${b.scheduled_time ?? ''}`)),
    [scheduledPosts]
  );
  // Events panel on the board (holidays + custom events), shared with the agency calendar.
  const [showEventsPanel, setShowEventsPanel] = useState(false);
  // Instagram grid mock-up of the calendar's posts, in publish order
  const [showFeedPreview, setShowFeedPreview] = useState(false);
  const feedPreviewItems = useMemo(
    () => (showFeedPreview ? buildFeedPreviewItems(scheduledPosts, uploads) : []),
    [showFeedPreview, scheduledPosts, uploads]
  );
  const { eventsByDate: contentEventsByDate, refetch: refetchContentEvents } = useContentEvents(
    client?.id ?? '',
    undefined,
    undefined,
    token
  );
  const [monthDragOverDate, setMonthDragOverDate] = useState<string | null>(null);

  // Calendar event modal state (for Note feature)
  const [portalEventModal, setPortalEventModal] = useState<{date: string; event?: CalendarEvent | null} | null>(null);
  const [portalEventModalWeekStart, setPortalEventModalWeekStart] = useState<Date | null>(null);

  // Trello-style "+" add-card: click opens the quick-add modal, drag-drop opens a quick
  // day/time picker for the dropped queue photo.
  const [quickAddModal, setQuickAddModal] = useState<{ open: boolean; weekStart: Date } | null>(null);
  // "+ Upload Content" at the top of the Queue: the new-post modal, saving to the queue instead of a date.
  const [queueUploadOpen, setQueueUploadOpen] = useState(false);
  const [quickScheduleQueueDrop, setQuickScheduleQueueDrop] = useState<{
    weekStart: Date;
    uploadIds: string[];
    imageUrl?: string;
  } | null>(null);
  const [quickScheduleSubmitting, setQuickScheduleSubmitting] = useState(false);

  // An already-scheduled post/upload dragged into a different week's empty space (or its "Add
  // post" button) — dnd-kit knows the target week but not which day, so this opens a day-only
  // picker rather than moving straight away like a drop onto a specific day/card does.
  const [moveToWeekModal, setMoveToWeekModal] = useState<{
    weekStart: Date;
    kind: 'post' | 'upload';
    id: string;
    imageUrl?: string;
  } | null>(null);

  // Inbox-specific states
  const [inboxUploading, setInboxUploading] = useState(false);
  const [inboxDragOver, setInboxDragOver] = useState(false);
  const [inboxNotes, setInboxNotes] = useState('');
  const [inboxCaptionPrompt, setInboxCaptionPrompt] = useState('');
  const [inboxTargetDate, setInboxTargetDate] = useState('');
  const [inboxUploads, setInboxUploads] = useState<Upload[]>([]);
  const [isLoadingInbox, setIsLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const inboxFileInputRef = useRef<HTMLInputElement | null>(null);
  const portalCalendarRef = useRef<PortalCalendarRef>(null);
  
  // Client timezone for calendar display
  const [clientTimezone, setClientTimezone] = useState<string>('Pacific/Auckland');

  // Load brand settings from localStorage on mount
  useEffect(() => {
    if (!token) return;
    try {
      const stored = localStorage.getItem(`portal_brand_${token}`);
      if (stored) {
        const { name, logoUrl } = JSON.parse(stored);
        if (name !== undefined) setBrandName(name);
        if (logoUrl !== undefined) setBrandLogoUrl(logoUrl);
        brandInitializedRef.current = true;
      }
    } catch {
      // ignore
    }
  }, [token]);

  // Get start of week (Monday) in client's timezone
  const getStartOfWeek = useCallback((offset: number = 0) => {
    const today = new Date();
    const clientDate = new Date(today.toLocaleString("en-US", {timeZone: clientTimezone}));
    const monday = new Date(clientDate);
    const dayOfWeek = monday.getDay();
    const diff = monday.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
    monday.setDate(diff + (offset * 7));
    monday.setHours(0, 0, 0, 0);
    return monday;
  }, [clientTimezone]);

  // Calculate week offset for a given date
  const getWeekOffsetForDate = (date: Date) => {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const targetStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    
    const diffTime = targetStart.getTime() - todayStart.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    // Calculate week offset (positive for future weeks, negative for past weeks)
    return Math.floor(diffDays / 7);
  };

  // Handle date click from month view
  const handleDateClick = (date: Date) => {
    const weekOffset = getWeekOffsetForDate(date);
    setWeekOffset(weekOffset);
    setViewMode('column');
  };

  // silent: a live-update refresh — no loading spinner
  const fetchScheduledPosts = useCallback(async (retryCount = 0, forceRefresh = false, silent = false) => {
    if (!token) return;

    // Cache guard — use a ref so this is always the current value (avoids stale closure).
    const now = Date.now();
    if (!forceRefresh && now - lastFetchTimeRef.current < 30000) {
      logger.debug('📦 Using cached scheduled posts data');
      return;
    }

    // Stale-response guard: only apply the response from the most-recent fetch.
    const fetchId = ++fetchScheduledPostsIdRef.current;
    
    const maxRetries = 1;
    
    try {
      if (retryCount === 0 && !silent) {
        setIsLoadingScheduledPosts(true);
      setError(null);
      }
      logger.debug(`🔍 FETCHING - Scheduled posts for portal (attempt ${retryCount + 1})`);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      let response: Response;
      try {
        response = await fetch(
          `/api/portal/calendar?token=${encodeURIComponent(token)}`,
          { signal: controller.signal }
        );
      } finally {
        clearTimeout(timeoutId);
      }
      
      if (!response.ok) {
        const errorData = await response.json();
        
        if (response.status === 408) {
          logger.error('⏰ Query timeout:', errorData);
          
          if (retryCount < maxRetries) {
            logger.debug(`🔄 Retrying... (attempt ${retryCount + 1})`);
            return fetchScheduledPosts(retryCount + 1);
          } else {
            setError('Query timeout - please try refreshing the page');
            setIsLoadingScheduledPosts(false);
            return;
          }
        }
        
        if (response.status === 404) {
          logger.debug('📭 No scheduled posts found for this period');
          if (fetchId === fetchScheduledPostsIdRef.current) {
            setScheduledPosts({});
            setIsLoadingScheduledPosts(false);
          }
          return;
        }
        
        throw new Error(`HTTP ${response.status}: ${errorData.error || response.statusText}`);
      }

      const data = await response.json();
      const postsByDate = data.posts || {};

      // Discard this response if a newer fetch has already resolved.
      if (fetchId !== fetchScheduledPostsIdRef.current) {
        logger.debug('📦 Discarding stale fetch response');
        return;
      }

      logger.debug(`✅ Retrieved posts for ${Object.keys(postsByDate).length} dates`);

      // Set client timezone from response (for calendar display)
      if (data.timezone) {
        setClientTimezone(data.timezone);
        logger.debug('📍 Portal using client timezone:', data.timezone);
      }

      // Seed brand defaults from client record if not yet set via localStorage
      if (!brandInitializedRef.current && data.client) {
        brandInitializedRef.current = true;
        setBrandName(data.client.name || '');
        setBrandLogoUrl(data.client.logo_url || '');
      }

      // The API already returns posts grouped by date, so we can use it directly
      setScheduledPosts(postsByDate);
      setCalendarEvents(data.events || {});
      lastFetchTimeRef.current = Date.now();
      setIsLoadingScheduledPosts(false);
      logger.debug('Scheduled posts loaded - dates:', Object.keys(postsByDate).length);
      
    } catch (error) {
      if (retryCount === 0) {
        setIsLoadingScheduledPosts(false);
      }
      logger.error('❌ Error fetching scheduled posts:', error);

      const isTimeout = error instanceof Error && error.name === 'AbortError';
      const errorMessage = isTimeout ? 'Request timed out' : (error instanceof Error ? error.message : String(error));

      if (!isTimeout && retryCount < maxRetries && errorMessage.includes('fetch')) {
        logger.debug(`🔄 Network error, retrying... (attempt ${retryCount + 1})`);
        setTimeout(() => fetchScheduledPosts(retryCount + 1), 2000);
        return;
      }

      setError(isTimeout
        ? 'Loading timed out. Please try refreshing the page.'
        : `Failed to load scheduled posts: ${errorMessage}`
      );
      setIsLoadingScheduledPosts(false);
    }
  }, [token]); // Fetch all posts once — no date range restriction

  // Live updates: when the agency (or another reviewer) changes a post, reload the posts
  // so this page never shows — or approves — an out-of-date caption.
  useEffect(() => {
    if (!token) return;
    let since: string | null = null;
    let stopped = false;
    let inFlight = false;
    const seen = new Set<string>();
    const poll = async () => {
      if (stopped || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      try {
        const qs = new URLSearchParams({ token });
        if (since) qs.set('since', since);
        const res = await fetch(`/api/portal/changes?${qs}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.now) since = data.now;
        const fresh = (data.changes ?? []).filter((c: { id: string }) => !seen.has(c.id));
        fresh.forEach((c: { id: string }) => seen.add(c.id));
        if (fresh.length > 0) await fetchScheduledPosts(0, true, true);
      } catch {
        // the next poll catches up
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const interval = window.setInterval(poll, 10000);
    const onVisible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [token, fetchScheduledPosts]);

  // Fetch uploads for the current date range
  const fetchUploads = useCallback(async () => {
    if (!token || isLoadingUploadsRef.current) return; // Prevent multiple simultaneous calls

    isLoadingUploadsRef.current = true;
    setIsLoadingUploads(true);
    try {
      const response = await fetch(`/api/portal/upload?token=${encodeURIComponent(token)}`);

      if (!response.ok) {
        throw new Error('Failed to fetch uploads');
      }

      const data = await response.json();
      const uploadsList = data.uploads || [];

      // Group uploads by target_date — only include on calendar if explicitly placed there
      const uploadsByDate: {[key: string]: Upload[]} = {};
      uploadsList.forEach((upload: Upload) => {
        if (!upload.target_date) return; // queue-only items stay out of the calendar
        if (!uploadsByDate[upload.target_date]) {
          uploadsByDate[upload.target_date] = [];
        }
        uploadsByDate[upload.target_date].push(upload);
      });

      setUploads(uploadsByDate);
      setAllUploads(uploadsList);
    } catch (err) {
      logger.error('Error fetching uploads:', err);
    } finally {
      isLoadingUploadsRef.current = false;
      setIsLoadingUploads(false);
    }
  }, [token]);

  // Refresh lives in the portal top bar.
  const isRefreshing = isLoadingScheduledPosts || isLoadingUploads;
  useEffect(() => {
    setTopBarActions(
      <Button
        onClick={() => {
          if (!isRefreshing) {
            fetchScheduledPosts(0, true);
            fetchUploads();
          }
        }}
        disabled={isRefreshing}
        variant="outline"
        size="sm"
        className="flex-shrink-0"
      >
        <RefreshCw className={`h-4 w-4 sm:mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
        <span className="hidden sm:inline">Refresh</span>
      </Button>
    );
  }, [isRefreshing, fetchScheduledPosts, fetchUploads, setTopBarActions]);
  useEffect(() => () => setTopBarActions(null), [setTopBarActions]);

  // Handle notes editing
  const handleEditNotes = (uploadId: string, currentNotes: string) => {
    setEditingNotes(uploadId);
    setTempNotes(currentNotes || '');
  };

  const handleSaveNotes = async (uploadId: string) => {
    try {
      const response = await fetch('/api/portal/upload', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          token,
          uploadId,
          notes: tempNotes
        })
      });

      if (!response.ok) {
        throw new Error('Failed to update notes');
      }

      // Update local state
      setUploads(prev => {
        const newUploads = { ...prev };
        Object.keys(newUploads).forEach(date => {
          newUploads[date] = newUploads[date].map(upload => 
            upload.id === uploadId 
              ? { ...upload, notes: tempNotes }
              : upload
          );
        });
        return newUploads;
      });

      setEditingNotes(null);
      setTempNotes('');
    } catch (err) {
      logger.error('Error updating notes:', err);
      alert('Failed to update notes');
    }
  };

  const handleCancelEdit = () => {
    setEditingNotes(null);
    setTempNotes('');
  };

  // Format file size
  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  // Get file icon
  const getFileIcon = (fileType: string) => {
    if (fileType.startsWith('image/')) {
      return <ImageIcon className="h-8 w-8 text-blue-600" />;
    }
    return <File className="h-8 w-8 text-gray-600" />;
  };

  // Drag and drop handlers removed with week view; column view handles its own interactions

  // Delete handlers
  const handleDeleteUpload = async (uploadIds: string[], uploadDate: string) => {
    const label = uploadIds.length > 1 ? `these ${uploadIds.length} carousel images` : 'this upload';
    if (!confirm(`Are you sure you want to delete ${label}? This action cannot be undone.`)) {
      return;
    }

    uploadIds.forEach(id => {
      setDeletingItems(prev => ({ ...prev, [`upload-${id}`]: true }));
    });

    try {
      await Promise.all(uploadIds.map(uploadId =>
        fetch('/api/portal/upload', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, uploadId }),
        })
      ));

      // Remove all deleted IDs from local state
      setUploads(prev => {
        const newUploads = { ...prev };
        const idSet = new Set(uploadIds);
        if (newUploads[uploadDate]) {
          newUploads[uploadDate] = newUploads[uploadDate].filter(upload => !idSet.has(upload.id));
          if (newUploads[uploadDate].length === 0) {
            delete newUploads[uploadDate];
          }
        }
        return newUploads;
      });
      setAllUploads(prev => {
        const idSet = new Set(uploadIds);
        return prev.filter(u => !idSet.has(u.id));
      });
    } catch (err) {
      logger.error('Error deleting upload:', err);
      alert('Failed to delete upload. Please try again.');
    } finally {
      uploadIds.forEach(id => {
        setDeletingItems(prev => ({ ...prev, [`upload-${id}`]: false }));
      });
    }
  };

  const handleDeleteUploadFromCalendar = (upload: Upload) => {
    const existingEntry = Object.entries(uploads).find(([, items]) =>
      items.some(item => item.id === upload.id)
    );
    const uploadDateKey =
      existingEntry?.[0] ||
      (upload.created_at ? new Date(upload.created_at).toLocaleDateString('en-CA') : null);

    if (!uploadDateKey) {
      logger.warn('Unable to determine upload date for deletion', upload);
      return;
    }

    // Delete all members of the carousel group if applicable
    const groupIds = upload.carousel_group_id
      ? allUploads.filter(u => u.carousel_group_id === upload.carousel_group_id).map(u => u.id)
      : [upload.id];

    void handleDeleteUpload(groupIds, uploadDateKey);
  };

  // Inbox: fetch all uploads as a flat list
  const fetchInboxUploads = useCallback(async () => {
    if (!token) return;
    setIsLoadingInbox(true);
    setInboxError(null);
    try {
      const response = await fetch(`/api/portal/upload?token=${encodeURIComponent(token)}`);
      if (!response.ok) throw new Error('Failed to fetch uploads');
      const data = await response.json();
      setInboxUploads(data.uploads || []);
    } catch (err) {
      logger.error('Error fetching inbox uploads:', err);
      setInboxError('Failed to load uploads');
    } finally {
      setIsLoadingInbox(false);
    }
  }, [token]);

  // Inbox: handle file upload(s) with notes + caption prompt attached
  const handleInboxUpload = async (files: FileList | File[]) => {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    setInboxUploading(true);
    try {
      for (const file of fileArray) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        // Combine notes + caption prompt into the notes field
        const combinedNotes = [
          inboxNotes.trim() ? `Notes: ${inboxNotes.trim()}` : '',
          inboxCaptionPrompt.trim() ? `Caption Brief: ${inboxCaptionPrompt.trim()}` : '',
        ].filter(Boolean).join('\n\n') || null;

        const response = await fetch('/api/portal/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            fileName: file.name,
            fileType: file.type,
            fileSize: file.size,
            fileUrl: base64,
            notes: combinedNotes,
            targetDate: inboxTargetDate || null,
          }),
        });

        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || `Failed to upload ${file.name}`);
        }
      }
      // Clear form, refresh list
      setInboxNotes('');
      setInboxCaptionPrompt('');
      setInboxTargetDate('');
      await fetchInboxUploads();
    } catch (err) {
      logger.error('Inbox upload error:', err);
      alert(`Upload failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setInboxUploading(false);
    }
  };

  const handleInboxDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setInboxDragOver(true);
  };

  const handleInboxDragLeave = () => setInboxDragOver(false);

  const handleInboxDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setInboxDragOver(false);
    await handleInboxUpload(e.dataTransfer.files);
  };

  // Inbox: delete an upload
  const handleInboxDelete = async (uploadId: string) => {
    if (!confirm('Delete this upload? This cannot be undone.')) return;
    try {
      const response = await fetch('/api/portal/upload', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, uploadId }),
      });
      if (!response.ok) throw new Error('Failed to delete');
      setInboxUploads(prev => prev.filter(u => u.id !== uploadId));
    } catch (err) {
      logger.error('Error deleting inbox upload:', err);
      alert('Failed to delete upload.');
    }
  };

  // Fetch inbox uploads when switching to inbox view
  useEffect(() => {
    if (viewMode === 'inbox' && token) {
      fetchInboxUploads();
    }
  }, [viewMode, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDeletePost = async (postId: string, postDate: string) => {
    if (!confirm('Are you sure you want to delete this post? This action cannot be undone.')) {
      return;
    }

    const itemKey = `post-${postId}`;
    setDeletingItems(prev => ({ ...prev, [itemKey]: true }));

    try {
      const response = await fetch('/api/portal/delete-post', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          portal_token: token,
          post_id: postId,
        })
      });

      if (!response.ok) {
        throw new Error('Failed to delete post');
      }

      // Remove from local state
      setScheduledPosts(prev => {
        const newPosts = { ...prev };
        if (newPosts[postDate]) {
          newPosts[postDate] = newPosts[postDate].filter(post => post.id !== postId);
          if (newPosts[postDate].length === 0) {
            delete newPosts[postDate];
          }
        }
        return newPosts;
      });
    } catch (err) {
      logger.error('Error deleting post:', err);
      alert('Failed to delete post. Please try again.');
    } finally {
      setDeletingItems(prev => ({ ...prev, [itemKey]: false }));
    }
  };

  // Brand settings handlers
  const openBrandSettings = () => {
    setTempBrandName(brandName);
    setTempBrandLogoUrl(brandLogoUrl);
    setBrandLogoError(null);
    setShowBrandSettings(true);
  };

  const handleBrandLogoUpload = async (file: File) => {
    setBrandLogoError(null);

    if (!file.type.startsWith('image/')) {
      setBrandLogoError('Please choose an image file');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setBrandLogoError('Logo must be smaller than 5MB');
      return;
    }

    setBrandLogoUploading(true);
    try {
      const imageData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/portal/brand-logo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, imageData, filename: file.name }),
      });
      const data = await res.json();

      if (!res.ok || !data.logoUrl) {
        setBrandLogoError(data.error || 'Upload failed');
        return;
      }

      setTempBrandLogoUrl(data.logoUrl);

      // The API adopts the upload as the client logo when there wasn't one —
      // mirror that into context so the top bar updates right away.
      if (data.adoptedAsClientLogo) {
        setClientLogo(data.logoUrl);
      }
    } catch (err) {
      setBrandLogoError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBrandLogoUploading(false);
    }
  };

  const saveBrandSettings = () => {
    setBrandName(tempBrandName);
    setBrandLogoUrl(tempBrandLogoUrl);
    setShowBrandSettings(false);
    try {
      localStorage.setItem(`portal_brand_${token}`, JSON.stringify({ name: tempBrandName, logoUrl: tempBrandLogoUrl }));
    } catch {
      // ignore
    }
  };

  // Calendar selection toolbar handlers
  const handleToggleCalendarPostSelection = (postId: string) => {
    setCalendarSelectedPostIds(prev => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  };

  const handleTagsChange = (postId: string, tags: Array<{ id: string; name: string; color: string }>) => {
    setScheduledPosts(prev => {
      const next = { ...prev };
      for (const [dateKey, posts] of Object.entries(next)) {
        const idx = posts.findIndex(p => p.id === postId);
        if (idx !== -1) {
          const updated = [...posts];
          updated[idx] = { ...updated[idx], tags };
          next[dateKey] = updated;
          break;
        }
      }
      return next;
    });
  };

  const handleCaptionSaved = (postId: string, caption: string) => {
    setScheduledPosts(prev => {
      const next = { ...prev };
      for (const [dateKey, posts] of Object.entries(next)) {
        const idx = posts.findIndex(p => p.id === postId);
        if (idx !== -1) {
          const updated = [...posts];
          updated[idx] = { ...updated[idx], caption };
          next[dateKey] = updated;
          break;
        }
      }
      return next;
    });
  };

  const handleNotesChange = (uploadId: string, notes: string | null) => {
    setUploads(prev => {
      const next = { ...prev };
      for (const [dateKey, items] of Object.entries(next)) {
        const idx = items.findIndex(u => u.id === uploadId);
        if (idx !== -1) {
          const updated = [...items];
          updated[idx] = { ...updated[idx], notes };
          next[dateKey] = updated;
          break;
        }
      }
      return next;
    });
    setAllUploads(prev => {
      const idx = prev.findIndex(u => u.id === uploadId);
      if (idx === -1) return prev;
      const updated = [...prev];
      updated[idx] = { ...updated[idx], notes };
      return updated;
    });
  };

  const handleCalendarExportToPDF = () => {
    if (calendarSelectedPostIds.size === 0) return;
    setShowPDFExportModal(true);
  };

  const performCalendarPDFExport = async (pdfTitle: string, pdfFileName: string) => {
    setShowPDFExportModal(false);
    setExportingPDF(true);
    try {
      const response = await fetch('/api/portal/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, postIds: Array.from(calendarSelectedPostIds), pdfTitle, pdfFileName }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Failed to export PDF' }));
        throw new Error(err.error || 'Failed to export PDF');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = pdfFileName.endsWith('.pdf') ? pdfFileName : `${pdfFileName}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (error) {
      alert(`Failed to export PDF: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setExportingPDF(false);
    }
  };

  const handleCalendarGenerateApprovalLink = async () => {
    if (calendarSelectedPostIds.size === 0) return;
    setGeneratingApprovalLink(true);
    try {
      const response = await fetch('/api/portal/approval-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, postIds: Array.from(calendarSelectedPostIds) }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Failed to create link' }));
        throw new Error(err.error || 'Failed to create link');
      }
      const data = await response.json();
      setApprovalLinkUrl(data.share_url);
      setShowApprovalLinkDialog(true);
    } catch (error) {
      alert(`Failed to generate approval link: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setGeneratingApprovalLink(false);
    }
  };

  const handleCalendarDeleteSelectedPosts = async () => {
    if (calendarSelectedPostIds.size === 0) return;
    setPendingDeleteConfirm(false);
    setIsDeletingSelected(true);
    try {
      const idsToDelete = new Set(calendarSelectedPostIds);
      const results = await Promise.allSettled(
        Array.from(idsToDelete).map(postId =>
          fetch('/api/portal/delete-post', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ portal_token: token, post_id: postId }),
          })
        )
      );
      const succeeded = results.filter(r => r.status === 'fulfilled' && (r as PromiseFulfilledResult<Response>).value.ok);
      if (succeeded.length > 0) {
        setScheduledPosts(prev => {
          const updated = { ...prev };
          Object.keys(updated).forEach(date => {
            updated[date] = updated[date].filter(p => !idsToDelete.has(p.id));
            if (updated[date].length === 0) delete updated[date];
          });
          return updated;
        });
        setCalendarSelectedPostIds(new Set());
        // Close modal if it was showing a deleted post
        setModalItem(prev => {
          if (prev?.type === 'post' && idsToDelete.has(prev.data.id)) return null;
          return prev;
        });
      }
      const failed = results.length - succeeded.length;
      if (failed > 0) logger.error(`Failed to delete ${failed} post(s)`);
    } catch (err) {
      logger.error('Error deleting posts:', err);
    } finally {
      setIsDeletingSelected(false);
    }
  };

  // Approval handlers
  const handlePostSelection = (postKey: string, status: 'approved' | 'rejected' | 'needs_attention' | null) => {
    setSelectedPosts(prev => {
      const newSelected = { ...prev };
      if (status === null) {
        delete newSelected[postKey];
      } else {
        newSelected[postKey] = status;
      }
      return newSelected;
    });
  };

  const handleCommentChange = (postKey: string, comment: string) => {
    setComments(prev => ({
      ...prev,
      [postKey]: comment
    }));
  };

  const handleCaptionChange = (postKey: string, caption: string) => {
    setEditedCaptions(prev => ({
      ...prev,
      [postKey]: caption
    }));
  };

  // Portal calendar event (note) handlers
  const handlePortalEventSave = (event: CalendarEvent) => {
    setCalendarEvents(prev => {
      const updated = { ...prev };
      const dateKey = event.date;
      const existing = updated[dateKey] ?? [];
      const idx = existing.findIndex(e => e.id === event.id);
      if (idx >= 0) {
        updated[dateKey] = existing.map(e => e.id === event.id ? event : e);
      } else {
        updated[dateKey] = [...existing, event];
      }
      return updated;
    });
    setPortalEventModal(null);
    setPortalEventModalWeekStart(null);
  };

  const handlePortalEventDelete = (eventId: string) => {
    setCalendarEvents(prev => {
      const updated = { ...prev };
      Object.keys(updated).forEach(date => {
        updated[date] = updated[date].filter(e => e.id !== eventId);
        if (updated[date].length === 0) delete updated[date];
      });
      return updated;
    });
    setPortalEventModal(null);
    setPortalEventModalWeekStart(null);
  };

  const handleSubmitApprovals = async () => {
    if (Object.keys(selectedPosts).length === 0) {
      alert('Please select at least one post to approve or reject');
      return;
    }

    logger.info('🚀 Starting approval submission:', selectedPosts);
    setIsSubmittingApprovals(true);
    setError(null);

    try {
      const promises = Object.entries(selectedPosts).map(async ([postKey, approvalStatus]) => {
        logger.debug(`📝 Processing post ${postKey} with status ${approvalStatus}`);
        
        // Split on the first hyphen only (UUIDs contain hyphens)
        const firstHyphenIndex = postKey.indexOf('-');
        const postId = postKey.substring(firstHyphenIndex + 1);
        
        // Portal calendar posts come from calendar_scheduled_posts table, so use 'planner_scheduled' type
        const postType = 'planner_scheduled';
        
        logger.debug(`🔍 Parsed key "${postKey}" -> postType: "${postType}", postId: "${postId}"`);
        
        const editedCaption = editedCaptions[postKey];
        const post = Object.values(scheduledPosts)
          .flat()
          .find(p => p.id === postId);
        
        if (!post) {
          logger.error(`❌ Post not found for key ${postKey}`);
          throw new Error(`Post not found for key ${postKey}`);
        }

        const hasEditedCaption = editedCaption && editedCaption !== post.caption;
        
        logger.debug(`🔄 Making API call for post ${postId}:`, {
          token: token.substring(0, 8) + '...',
          post_id: post.id,
          post_type: postType,
          approval_status: approvalStatus,
          has_comments: !!comments[postKey],
          has_edited_caption: hasEditedCaption
        });
        
        const response = await fetch('/api/portal/approvals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            post_id: post.id,
            post_type: postType,
            approval_status: approvalStatus,
            client_comments: comments[postKey] || '',
            edited_caption: hasEditedCaption ? editedCaption : undefined,
            // The caption this page loaded, so an edit can't overwrite a newer one
            expected_caption: hasEditedCaption ? post.caption : undefined
          })
        });
        
        logger.debug(`📡 API response for ${postId}:`, response.status, response.statusText);
        
        if (!response.ok) {
          const errorData = await response.json();
          logger.error(`❌ API error for ${postId}:`, errorData);
          throw new Error(errorData.error || `Failed to submit approval for post ${postId}`);
        }
        
        const result = await response.json();
        logger.debug(`✅ API success for ${postId}:`, result);
        
        return { postKey, success: true, result };
      });

      const results = await Promise.allSettled(promises);
      logger.debug('✅ Approval submission results:', results);
      
      // Check for any failures
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length > 0) {
        logger.error('❌ Some submissions failed:', failures);
        const errorMessages = failures.map(f => f.reason?.message || 'Unknown error');
        throw new Error(`Some submissions failed: ${errorMessages.join(', ')}`);
      }
      
      const successes = results.filter(result => result.status === 'fulfilled');
      logger.debug(`✅ Successfully submitted ${successes.length} approvals`);
      
      // Clear selections and refresh data
      setSelectedPosts({});
      setComments({});
      setEditedCaptions({});
      
      logger.debug('🔄 Refreshing calendar data...');
      await fetchScheduledPosts(0, true);
      logger.debug('✅ Calendar data refreshed');

      // Show success message
      const count = Object.keys(selectedPosts).length;
      setSuccessMessage(`Successfully submitted ${count} approval(s)! Your feedback has been sent to the team.`);
      setTimeout(() => setSuccessMessage(null), 8000);
      
    } catch (error) {
      logger.error('Error submitting approvals:', error);
      setError(error instanceof Error ? error.message : 'Failed to submit approvals');
    } finally {
      setIsSubmittingApprovals(false);
    }
  };

  // Debounced effect to prevent rapid API calls
  useEffect(() => {
    if (!token) return;
    
    const timeoutId = setTimeout(() => {
      fetchScheduledPosts(0, true);
      fetchUploads();
    }, 100); // Small delay to debounce rapid changes
    
    return () => clearTimeout(timeoutId);
  }, [token]); // weekOffset no longer triggers a refetch — all posts fetched upfront

  const getWeeksToDisplay = (count: number = 2) => {
    const weeks = [];
    for (let i = 0; i < count; i++) {
      weeks.push(getStartOfWeek(weekOffset + i));
    }
    return weeks;
  };

  // Format week commencing date as "W/C 8th Sept"
  const formatWeekCommencing = (weekStart: Date) => {
    const day = weekStart.getDate();
    const month = weekStart.toLocaleDateString('en-NZ', { month: 'short' });
    const suffix = day === 1 || day === 21 || day === 31 ? 'st' : 
                   day === 2 || day === 22 ? 'nd' : 
                   day === 3 || day === 23 ? 'rd' : 'th';
    return `W/C ${day}${suffix} ${month}`;
  };

  // Helper function to convert 24-hour time to 12-hour format
  const formatTimeTo12Hour = (time24: string) => {
    if (!time24) return '12:00 PM';
    
    // Check if time already has AM/PM
    if (time24.includes('AM') || time24.includes('PM')) {
      return time24;
    }
    
    // Handle different time formats (with or without seconds)
    const timeParts = time24.split(':');
    const hours = parseInt(timeParts[0]);
    const minutes = timeParts[1] || '00';
    
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hour12 = hours % 12 || 12;
    
    return `${hour12}:${minutes} ${ampm}`;
  };

  // Board background — saved on the client, so the agency's calendar board shows the same one.
  const postBoardBackground = async (body: Record<string, unknown>) => {
    try {
      const res = await fetch('/api/board-background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, ...body }),
      });
      if (!res.ok) {
        logger.error('Failed to save board background:', res.status);
        return null;
      }
      const { background } = await res.json();
      setBoardBackground(background);
      return background as string;
    } catch (err) {
      logger.error('Failed to save board background:', err);
      return null;
    }
  };
  const saveBoardBackground = (background: string) => { void postBoardBackground({ background }); };
  const uploadBoardBackground = (imageData: string, filename: string) => postBoardBackground({ imageData, filename });

  const handleColumnPostMove = async (postKey: string, newDate: string) => {
    const firstHyphenIndex = postKey.indexOf('-');
    const postId = firstHyphenIndex >= 0 ? postKey.substring(firstHyphenIndex + 1) : postKey;

    let sourceDate: string | null = null;
    let movingPost: Post | undefined;

    for (const [dateKey, posts] of Object.entries(scheduledPosts)) {
      const foundPost = posts.find((post) => post.id === postId);
      if (foundPost) {
        sourceDate = dateKey;
        movingPost = foundPost;
        break;
      }
    }

    if (!movingPost || !sourceDate || sourceDate === newDate) {
      return;
    }

    const itemKey = `post-${postId}`;
    const previousState: {[key: string]: Post[]} = JSON.parse(JSON.stringify(scheduledPosts));

    setMovingItems((prev) => ({ ...prev, [itemKey]: true }));

    setScheduledPosts((prev) => {
      const updated = { ...prev };

      if (updated[sourceDate]) {
        updated[sourceDate] = updated[sourceDate].filter((post) => post.id !== postId);
        if (updated[sourceDate].length === 0) {
          delete updated[sourceDate];
        }
      }

      const updatedPost = { ...movingPost, scheduled_date: newDate };
      const targetPosts = updated[newDate] ? [...updated[newDate], updatedPost] : [updatedPost];

      targetPosts.sort((a, b) => (a.scheduled_time || '').localeCompare(b.scheduled_time || ''));

      updated[newDate] = targetPosts;

      return updated;
    });

    try {
      const response = await fetch('/api/portal/calendar', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          token,
          postId: movingPost.id,
          scheduled_date: newDate,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to move post');
      }
      // Re-sync from DB so approval_status/comments are never lost after an optimistic move.
      fetchScheduledPosts(0, true);
    } catch (err) {
      logger.error('Error moving post in column view:', err);
      setScheduledPosts(previousState);
      await fetchScheduledPosts(0, true);
      alert('Failed to move post. Please try again.');
    } finally {
      setMovingItems((prev) => {
        const next = { ...prev };
        delete next[itemKey];
        return next;
      });
    }
  };

  // Helper function to get approval status badge
  const getApprovalStatusBadge = (post: Post) => {
    const status = post.approval_status || 'pending';
    const baseClasses = "inline-flex items-center px-2 py-1 rounded-full text-xs font-medium";
    
    switch (status) {
      case 'approved':
        return (
          <span className={`${baseClasses} bg-green-100 text-green-800`}>
            <CheckCircle className="w-3 h-3 mr-1" />
            Approved
          </span>
        );
      case 'rejected':
        return (
          <span className={`${baseClasses} bg-red-100 text-red-800`}>
            <XCircle className="w-3 h-3 mr-1" />
            Rejected
          </span>
        );
      case 'needs_attention':
        return (
          <span className={`${baseClasses} bg-orange-100 text-orange-800`}>
            <AlertTriangle className="w-3 h-3 mr-1" />
            Improve
          </span>
        );
      case 'draft':
        return (
          <span className={`${baseClasses} bg-gray-100 text-gray-800`}>
            <FileText className="w-3 h-3 mr-1" />
            Draft
          </span>
        );
      default:
        return (
          <span className={`${baseClasses} bg-gray-100 text-gray-800`}>
            <Minus className="w-3 h-3 mr-1" />
            Pending
          </span>
        );
    }
  };

  if (isLoadingScheduledPosts && Object.keys(scheduledPosts).length === 0) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4 text-primary" />
          <p className="text-muted-foreground">Loading calendar...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-12">
        <div className="text-destructive mb-4">{error}</div>
        <Button onClick={() => fetchScheduledPosts(0, true)} variant="outline">
          <RefreshCw className="h-4 w-4 mr-2" />
          Try Again
        </Button>
      </div>
    );
  }

  // Queue sidebar — left of the Column calendar, and the left drawer of the Board view.
  const renderQueueSidebar = (variant: 'column' | 'board') => {
        const queueItems = allUploads.filter(u => !u.target_date);
        // Group items by carousel_group_id
        const groupedQueue: Upload[][] = [];
        const seenGroups = new Set<string>();
        for (const item of queueItems) {
          if (item.carousel_group_id) {
            if (!seenGroups.has(item.carousel_group_id)) {
              seenGroups.add(item.carousel_group_id);
              const group = queueItems
                .filter(i => i.carousel_group_id === item.carousel_group_id)
                .sort((a, b) => (a.carousel_order ?? 0) - (b.carousel_order ?? 0));
              groupedQueue.push(group);
            }
          } else {
            groupedQueue.push([item]);
          }
        }
        return (
          <div
            className={variant === 'board'
              ? `${showMobileQueue ? 'flex absolute inset-y-0 left-0 z-20 shadow-2xl' : 'hidden'} md:relative md:z-10 md:flex md:shadow-[0_1px_1px_#091e4240,0_0_1px_#091e424f] w-44 flex-shrink-0 m-3 mr-0 rounded-xl bg-[#f1f2f4] flex-col overflow-hidden`
              : 'bg-white rounded-lg shadow flex flex-col flex-shrink-0 w-44 sticky top-0'}
            style={variant === 'board' ? undefined : { height: 'calc(100vh - 112px)' }}
          >
            {/* Sidebar header */}
            <div className="flex items-center justify-between px-3 py-3 border-b border-gray-100">
              <div className="flex items-center gap-1.5">
                <ListOrdered className="w-4 h-4 text-gray-400" />
                <span className="text-sm font-semibold text-gray-700">Queue</span>
                {groupedQueue.length > 0 && (
                  <span className="text-xs bg-gray-100 text-gray-500 rounded-full px-1.5 py-0.5 font-medium leading-none">
                    {groupedQueue.length}
                  </span>
                )}
              </div>
              {isLoadingUploads && <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-300" />}
            </div>

            <div className="px-2 pt-2">
              <button
                type="button"
                onClick={() => setQueueUploadOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-2.5 rounded-lg bg-gradient-to-r from-[#1d4ed8] to-[#1e3a8a] hover:from-[#1e40af] hover:to-[#172554] text-white text-sm font-semibold shadow-sm transition-all"
              >
                <Plus className="w-4 h-4" />
                Upload Content
              </button>
            </div>

            {/* Sidebar content */}
            <div className="flex-1 overflow-y-auto p-2">
              {isLoadingUploads && groupedQueue.length === 0 ? (
                <div className="flex flex-col gap-2">
                  {[0, 1, 2].map(i => (
                    <div key={i} className="rounded-lg border border-gray-100 bg-gray-50 overflow-hidden animate-pulse">
                      <div className="h-28 bg-gray-200" />
                      <div className="p-2 space-y-1.5">
                        <div className="h-2.5 bg-gray-200 rounded w-3/4" />
                        <div className="h-2 bg-gray-100 rounded w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : groupedQueue.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-6 px-2">No items in queue</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {groupedQueue.map(group => {
                    const item = group[0];
                    const isCarousel = group.length > 1;
                    const isImage = item.file_type?.startsWith('image/');
                    const isVideo = item.file_type?.startsWith('video/');
                    const isMoving = group.some(g => movingUploadId === g.id);
                    return (
                      <div
                        key={isCarousel ? (item.carousel_group_id ?? item.id) : item.id}
                        draggable={!isMoving}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/portal-upload', JSON.stringify(isCarousel ? group : item));
                          draggingQueueItemRef.current = group;
                        }}
                        onDragEnd={() => {
                          draggingQueueItemRef.current = null;
                        }}
                        onClick={() => !isMoving && setModalItem({ type: 'upload', data: item as any, carouselItems: isCarousel ? group as any[] : undefined })}
                        className={`relative rounded-lg border border-gray-100 bg-gray-50 overflow-hidden transition-all ${isMoving ? 'opacity-50 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing hover:shadow-md hover:border-gray-200'}`}
                      >
                        {isMoving && (
                          <div className="absolute inset-0 flex items-center justify-center bg-white/60 z-10">
                            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
                          </div>
                        )}
                        <div className="h-28 bg-gray-200 flex items-center justify-center overflow-hidden relative">
                          {isImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={viewMediaUrl(item.file_url)} alt={item.file_name} draggable={false} className="w-full h-full object-cover" />
                          ) : isVideo ? (
                            <VideoThumbnail src={item.file_url} className="w-full h-full" objectFit="cover" />
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-gray-400">
                              <FileText className="w-6 h-6" />
                              <span className="text-xs">{item.file_type?.split('/')[1]?.toUpperCase() ?? 'File'}</span>
                            </div>
                          )}
                          {isCarousel && (
                            <div className="absolute top-1 left-1 bg-black/60 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded-full">
                              {group.length}
                            </div>
                          )}
                        </div>
                        <div className="p-2">
                          <p className="text-xs font-medium text-gray-700 truncate" title={isCarousel ? `Carousel (${group.length})` : item.file_name}>
                            {isCarousel ? `Carousel (${group.length})` : item.file_name}
                          </p>
                          <p className="text-[10px] text-gray-400 mt-0.5">
                            {new Date(item.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
  };

  // Delete / Export PDF / One-Time Link toolbar — above the Column calendar and inside the Board view.
  const renderSelectionToolbar = (variant: 'column' | 'board') => (
    <div
      className={variant === 'board'
        ? 'flex items-center gap-2 bg-white/90 backdrop-blur-sm rounded-xl shadow-sm px-3 py-1.5 w-max min-w-full'
        : 'flex items-center gap-2 mb-4 pb-3 border-b border-gray-200 flex-wrap'}
    >
      <span className={`text-sm font-medium ${calendarSelectedPostIds.size > 0 ? 'text-gray-800' : 'text-gray-900'}`}>
        {calendarSelectedPostIds.size > 0 ? `${calendarSelectedPostIds.size} post${calendarSelectedPostIds.size !== 1 ? 's' : ''} selected` : 'Select posts to use toolbar'}
      </span>

      {pendingDeleteConfirm ? (
        <div className="inline-flex items-center gap-1.5">
          <span className="text-sm text-red-700 font-medium">
            Delete {calendarSelectedPostIds.size} post{calendarSelectedPostIds.size !== 1 ? 's' : ''}?
          </span>
          <button
            onClick={handleCalendarDeleteSelectedPosts}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium rounded text-white bg-red-600 hover:bg-red-700 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Yes, delete
          </button>
          <button
            onClick={() => setPendingDeleteConfirm(false)}
            className="px-3 py-1.5 text-sm font-medium rounded border border-gray-300 bg-white text-gray-600 hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          onClick={() => calendarSelectedPostIds.size > 0 && setPendingDeleteConfirm(true)}
          disabled={isDeletingSelected || calendarSelectedPostIds.size === 0}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded text-white transition-all ${
            isDeletingSelected ? 'bg-red-400 cursor-not-allowed opacity-70'
            : calendarSelectedPostIds.size === 0 ? 'bg-red-600 opacity-40 cursor-not-allowed'
            : 'bg-red-600 hover:bg-red-700'
          }`}
        >
          {isDeletingSelected ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          {isDeletingSelected ? 'Deleting…' : 'Delete'}
        </button>
      )}

      <button
        onClick={handleCalendarExportToPDF}
        disabled={exportingPDF || calendarSelectedPostIds.size === 0}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded text-white transition-all ${
          exportingPDF ? 'bg-blue-400 cursor-not-allowed opacity-70'
          : calendarSelectedPostIds.size === 0 ? 'bg-blue-600 opacity-40 cursor-not-allowed'
          : 'bg-blue-600 hover:bg-blue-700'
        }`}
      >
        {exportingPDF ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
        {exportingPDF ? 'Exporting…' : `Export PDF${calendarSelectedPostIds.size > 0 ? ` (${calendarSelectedPostIds.size})` : ''}`}
      </button>

      <button
        onClick={handleCalendarGenerateApprovalLink}
        disabled={generatingApprovalLink || calendarSelectedPostIds.size === 0}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded text-white transition-all ${
          generatingApprovalLink ? 'bg-blue-400 cursor-not-allowed opacity-70'
          : calendarSelectedPostIds.size === 0 ? 'bg-blue-600 opacity-40 cursor-not-allowed'
          : 'bg-blue-600 hover:bg-blue-700'
        }`}
      >
        {generatingApprovalLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LinkIcon className="w-3.5 h-3.5" />}
        {generatingApprovalLink ? 'Generating…' : `One-Time Link${calendarSelectedPostIds.size > 0 ? ` (${calendarSelectedPostIds.size})` : ''}`}
      </button>

      {/* Calendar nav buttons (the Board view has its own in its header) */}
      {variant === 'column' && (
      <>
      <button
        onClick={() => portalCalendarRef.current?.navigatePrev()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded border border-gray-200 bg-white text-gray-600 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300 transition-colors flex-shrink-0"
      >
        <ChevronLeft className="w-3.5 h-3.5" /> Previous
      </button>
      <button
        onClick={() => portalCalendarRef.current?.navigateNext()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded border border-gray-200 bg-white text-gray-600 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300 transition-colors flex-shrink-0"
      >
        Next <ChevronRight className="w-3.5 h-3.5" />
      </button>
      </>
      )}

      {/* Brand Settings button — always visible, on the right end */}
      <button
        onClick={openBrandSettings}
        className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded border border-gray-300 bg-white text-gray-700 hover:border-gray-400 hover:bg-gray-50 transition-colors flex-shrink-0"
        title="Set brand name & logo for previews"
      >
        {brandLogoUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={viewMediaUrl(brandLogoUrl)} alt="" className="w-4 h-4 rounded-full object-cover flex-shrink-0" />
        ) : (
          <Settings2 className="w-3.5 h-3.5" />
        )}
        {brandName ? <span className="max-w-[120px] truncate">{brandName}</span> : 'Brand'}
      </button>

      {calendarSelectedPostIds.size > 0 && (
        <button
          onClick={() => { setCalendarSelectedPostIds(new Set()); setPendingDeleteConfirm(false); }}
          className="text-xs text-gray-500 hover:text-gray-700 underline"
        >
          Clear selection
        </button>
      )}
    </div>
  );

  // Shared by the Column calendar and the Board view.
  const portalCalendarProps: Omit<React.ComponentProps<typeof PortalColumnViewCalendar>, 'ref'> = {
    weeks: getWeeksToDisplay(3),
    scheduledPosts: scheduledPosts,
    clientUploads: uploads,
    events: calendarEvents,
    loading: isLoadingScheduledPosts,
    onPostMove: handleColumnPostMove,
    formatWeekCommencing: formatWeekCommencing,
    formatTimeTo12Hour: formatTimeTo12Hour,
    portalToken: token,
    onAddCardClick: (weekStart) => setQuickAddModal({ open: true, weekStart }),
    onAddButtonDrop: (e: React.DragEvent, weekStart: Date) => {
      const refData = draggingQueueItemRef.current;
      const parsedData = (() => {
        try {
          const raw = e.dataTransfer.getData('text/portal-upload');
          return raw ? JSON.parse(raw) : null;
        } catch { return null; }
      })();
      draggingQueueItemRef.current = null;
      const uploadsDropped: Upload[] = refData ?? (Array.isArray(parsedData) ? parsedData : (parsedData ? [parsedData] : []));
      if (uploadsDropped.length === 0) return;
      setQuickScheduleQueueDrop({
        weekStart,
        uploadIds: uploadsDropped.map(u => u.id),
        imageUrl: uploadsDropped[0]?.file_url,
      });
    },
    onAddNoteForWeek: (weekStart) => {
      setPortalEventModalWeekStart(weekStart);
      setPortalEventModal({ date: weekStart.toLocaleDateString('en-CA') });
    },
    onPostMoveToWeek: (postKey, weekStart) => {
      const firstHyphenIndex = postKey.indexOf('-');
      const postId = firstHyphenIndex >= 0 ? postKey.substring(firstHyphenIndex + 1) : postKey;
      let found: Post | undefined;
      Object.values(scheduledPosts).forEach(posts => {
        const match = posts.find(p => p.id === postId);
        if (match) found = match;
      });
      if (!found) return;
      setMoveToWeekModal({ weekStart, kind: 'post', id: postId, imageUrl: found.image_url });
    },
    onUploadMoveToWeek: (uploadId, weekStart) => {
      const upload = allUploads.find(u => u.id === uploadId);
      setMoveToWeekModal({ weekStart, kind: 'upload', id: uploadId, imageUrl: upload?.file_url });
    },
    selectedPosts: selectedPosts,
    onPostSelection: handlePostSelection,
    comments: comments,
    onCommentChange: handleCommentChange,
    editedCaptions: editedCaptions,
    onCaptionChange: handleCaptionChange,
    onDeleteClientUpload: (upload) => handleDeleteUploadFromCalendar(upload as unknown as Upload),
    deletingUploadIds: deletingUploadIds,
    onPostClick: (post) => {
      const isUpload =
        post.post_type === 'client-upload' ||
        post.post_type === 'client_upload' ||
        (post as any).isClientUpload;
      if (isUpload) {
        const uploadData = (post as any).client_upload || (post as any).upload || post;
        const carouselUploads = (post as any).carouselUploads as any[] | undefined;
        setModalItem({
          type: 'upload',
          data: {
            id: post.id,
            file_name: uploadData.file_name || post.caption || 'Upload',
            file_type: uploadData.file_type || 'image/jpeg',
            file_url: uploadData.file_url || post.image_url || '',
            notes: uploadData.notes || null,
            review_notes: uploadData.review_notes || null,
            created_at: uploadData.created_at || new Date().toISOString(),
            target_date: uploadData.target_date ?? null,
            status: uploadData.status ?? (post as any).status,
            one_time_approval: uploadData.one_time_approval ?? null,
          },
          carouselItems: carouselUploads && carouselUploads.length > 1
            ? carouselUploads.map(u => ({
                id: u.id,
                file_name: u.file_name || '',
                file_type: u.file_type || '',
                file_url: u.file_url || '',
                notes: u.notes ?? null,
                review_notes: u.review_notes ?? null,
                created_at: u.created_at || new Date().toISOString(),
                target_date: u.target_date ?? null,
                status: u.status,
                carousel_order: u.carousel_order ?? 0,
              }))
            : undefined,
        });
      } else {
        setModalItem({
          type: 'post',
          data: {
            id: post.id,
            caption: post.caption,
            image_url: post.image_url,
            media_urls: (post as any).media_urls ?? null,
            scheduled_date: post.scheduled_date,
            scheduled_time: post.scheduled_time ?? null,
            approval_status: post.approval_status,
            approval_steps: post.approval_steps,
            platforms_scheduled: post.platforms_scheduled,
            late_status: post.late_status ?? null,
            target_platforms: (post as any).target_platforms ?? [],
            tags: post.tags ?? [],
            one_time_approval: (post as any).one_time_approval ?? null,
          },
        });
      }
    },
    movingToDate: movingToDate,
    movingUploadId: movingUploadId,
    calendarSelectedPostIds: calendarSelectedPostIds,
    onToggleCalendarPostSelection: handleToggleCalendarPostSelection,
    onTagsChange: handleTagsChange,
    onEventAdd: (dateKey) => setPortalEventModal({ date: dateKey }),
    onEventClick: (event) => setPortalEventModal({ date: event.date, event }),
    onQueueItemDrop: async (uploadId, dateKey) => {
      // Move all members of a carousel group together
      const upload = allUploads.find(u => u.id === uploadId);
      const groupIds = upload?.carousel_group_id
        ? allUploads.filter(u => u.carousel_group_id === upload.carousel_group_id).map(u => u.id)
        : [uploadId];
      setMovingUploadId(uploadId);
      setMovingToDate(dateKey);
      try {
        await Promise.all(groupIds.map(id =>
          fetch('/api/portal/upload', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, uploadId: id, targetDate: dateKey }),
          })
        ));
        fetchUploads();
        // Refresh scheduled posts so approval_status/comments stay visible
        fetchScheduledPosts(0, true);
        setQueueRefreshKey(k => k + 1);
      } catch {
        // silent fail
      } finally {
        setMovingUploadId(null);
        setMovingToDate(null);
      }
    },
    onDrop: async (e, dateKey) => {
      // Use ref first (most reliable), fall back to DataTransfer
      const refData = draggingQueueItemRef.current;
      const parsedData = (() => {
        try {
          const raw = e.dataTransfer.getData('text/portal-upload');
          return raw ? JSON.parse(raw) : null;
        } catch { return null; }
      })();
      draggingQueueItemRef.current = null;

      // Normalise: could be an array (carousel) or a single upload
      const uploads: Upload[] = refData ?? (
        Array.isArray(parsedData) ? parsedData : (parsedData ? [parsedData] : [])
      );
      if (uploads.length === 0) return;

      setMovingUploadId(uploads[0].id);
      setMovingToDate(dateKey);
      try {
        await Promise.all(uploads.map(u =>
          fetch('/api/portal/upload', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, uploadId: u.id, targetDate: dateKey }),
          })
        ));
        await fetchUploads();
        // Refresh scheduled posts so approval_status/comments stay visible
        fetchScheduledPosts(0, true);
        setQueueRefreshKey(k => k + 1);
      } catch {
        // silent fail — user can retry
      } finally {
        setMovingUploadId(null);
        setMovingToDate(null);
      }
    },
  };

  // Lets the notification-email deep link open an item once it has loaded (see effect above)
  openItemByIdRef.current = (id: string) => {
    const post = Object.values(scheduledPosts).flat().find(p => p.id === id);
    if (post) {
      portalCalendarProps.onPostClick?.(post as any);
      return true;
    }
    const upload = allUploads.find(u => u.id === id);
    if (upload) {
      setModalItem({ type: 'upload', data: upload as any });
      return true;
    }
    return false;
  };

  return (
    <div
      className={`space-y-6 ${viewMode === 'board' ? 'flex-1 min-h-0 flex flex-col' : ''}`}
      data-fill-height={viewMode === 'board' ? '' : undefined}
    >
      {/* Phones: one-tap entry into the one-post-at-a-time review */}
      {!party && postsAwaitingReview.length > 0 && (
        <button
          type="button"
          onClick={() => setShowMobileReview(true)}
          className="md:hidden w-full flex items-center justify-between gap-3 rounded-xl bg-green-600 px-4 py-3 text-left text-white shadow-md active:bg-green-700"
        >
          <span>
            <span className="block font-semibold">
              {postsAwaitingReview.length} post{postsAwaitingReview.length === 1 ? '' : 's'} waiting for your review
            </span>
            <span className="block text-sm text-white/80">Approve or request changes in a few taps</span>
          </span>
          <ChevronRight className="w-5 h-5 flex-shrink-0" />
        </button>
      )}
      {showMobileReview && (
        <PortalMobileReview
          token={token}
          posts={postsAwaitingReview}
          onClose={() => setShowMobileReview(false)}
          onReviewed={() => {
            fetchScheduledPosts(0, true);
            setQueueRefreshKey(k => k + 1);
          }}
        />
      )}
      {/* Submit Approvals Section */}
      {Object.keys(selectedPosts).length > 0 && (
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">Submit Your Approvals</h3>
              <p className="text-sm text-gray-600 mt-1">
                {Object.keys(selectedPosts).length} post{Object.keys(selectedPosts).length !== 1 ? 's' : ''} selected for approval
              </p>
            </div>
            
            <div className="flex gap-3">
              <Button
                onClick={() => {
                  setSelectedPosts({});
                  setComments({});
                  setEditedCaptions({});
                }}
                variant="outline"
                disabled={isSubmittingApprovals}
              >
                Clear All
              </Button>
              
              <Button
                onClick={handleSubmitApprovals}
                disabled={isSubmittingApprovals || Object.keys(selectedPosts).length === 0}
                className="bg-primary hover:bg-primary/90"
              >
                {isSubmittingApprovals ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  `Submit ${Object.keys(selectedPosts).length} Approval${Object.keys(selectedPosts).length !== 1 ? 's' : ''}`
                )}
              </Button>
            </div>
          </div>
          
          {Object.keys(selectedPosts).length > 0 && (
            <div className="mt-4 p-3 bg-gray-50 rounded text-sm">
              <div className="font-medium text-gray-900 mb-2">Selected posts:</div>
              <div className="space-y-1">
                {Object.entries(selectedPosts).map(([postKey, status]) => {
                  const postId = postKey.replace('post-', '');
                  const post = Object.values(scheduledPosts)
                    .flat()
                    .find(p => p.id === postId);
                  
                  if (!post) return null;
                  
                  return (
                    <div key={postKey} className="flex items-center gap-2 text-xs">
                      <span className={`px-2 py-1 rounded text-white ${
                        status === 'approved' ? 'bg-green-600' :
                        status === 'rejected' ? 'bg-red-600' :
                        'bg-orange-600'
                      }`}>
                        {status === 'approved' ? '✓ Approved' :
                         status === 'rejected' ? '✗ Rejected' :
                         '⚠ Improve'}
                      </span>
                      <span className="text-gray-600">
                        {post.scheduled_date && new Date(post.scheduled_date).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short'
                        })} - {post.caption.substring(0, 50)}...
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}


      {/* Content Inbox View */}
      {viewMode === 'inbox' && (
        <div className="space-y-6">
          {/* Upload Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg font-semibold">Upload Media</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Drag & Drop Zone */}
              <div
                className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-2 ${
                  inboxDragOver
                    ? 'border-primary bg-primary/5'
                    : 'border-gray-300 hover:border-gray-400'
                }`}
                onDragOver={handleInboxDragOver}
                onDragLeave={handleInboxDragLeave}
                onDrop={handleInboxDrop}
                onClick={() => inboxFileInputRef.current?.click()}
              >
                {inboxUploading ? (
                  <>
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">Uploading...</p>
                  </>
                ) : (
                  <>
                    <div className="text-5xl font-light text-gray-400 leading-none">+</div>
                    <p className="text-sm text-muted-foreground mt-1">
                      Drag & drop files here, or click to browse
                    </p>
                    <p className="text-xs text-gray-400">Images, videos, PDFs up to 50MB</p>
                  </>
                )}
                <input
                  ref={inboxFileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,.pdf"
                  className="hidden"
                  onChange={e => {
                    if (e.target.files?.length) handleInboxUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              {/* Target Date */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Target Date <span className="text-gray-400 font-normal">(optional)</span>
                </label>
                <input
                  type="date"
                  value={inboxTargetDate}
                  onChange={e => setInboxTargetDate(e.target.value)}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>

              {/* Notes */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
                <Textarea
                  value={inboxNotes}
                  onChange={e => setInboxNotes(e.target.value)}
                  placeholder="Add context, references, or instructions for this content..."
                  className="min-h-[90px] resize-none border-2 border-gray-200 focus:border-primary"
                />
              </div>

              {/* AI Caption Prompt */}
              <div>
                <label className="flex items-center gap-1.5 text-sm font-medium text-gray-700 mb-1">
                  <Sparkles className="w-4 h-4 text-primary" />
                  Caption Brief
                </label>
                <Textarea
                  value={inboxCaptionPrompt}
                  onChange={e => setInboxCaptionPrompt(e.target.value)}
                  placeholder="Describe what you want the caption to communicate — key messages, tone, call-to-action, hashtags, etc. The team will use this to generate the copy."
                  className="min-h-[90px] resize-none border-2 border-blue-300 focus:border-blue-500"
                />
                <p className="text-xs text-gray-400 mt-1">
                  This brief will be passed to the content team as AI generation context.
                </p>
              </div>

              <Button
                onClick={() => inboxFileInputRef.current?.click()}
                disabled={inboxUploading}
                className="w-full"
              >
                {inboxUploading ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Uploading...</>
                ) : (
                  <><Upload className="w-4 h-4 mr-2" /> Upload Files</>
                )}
              </Button>
            </CardContent>
          </Card>

          {/* Uploaded Files */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-lg font-semibold">Uploaded Files</CardTitle>
              {isLoadingInbox && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </CardHeader>
            <CardContent>
              {inboxError && (
                <p className="text-sm text-destructive mb-4">{inboxError}</p>
              )}
              {!isLoadingInbox && inboxUploads.length === 0 && (
                <div className="text-center py-10 text-muted-foreground">
                  <Inbox className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p className="text-sm">No uploads yet. Use the form above to send files to the team.</p>
                </div>
              )}
              {inboxUploads.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {inboxUploads.map(upload => {
                    const isImage = upload.file_type?.startsWith('image/');
                    const isVideo = upload.file_type?.startsWith('video/');
                    return (
                      <div key={upload.id} className="border rounded-lg overflow-hidden bg-gray-50 flex flex-col">
                        {/* Thumbnail */}
                        <div className="aspect-video bg-gray-200 flex items-center justify-center relative overflow-hidden">
                          {isImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={viewMediaUrl(upload.file_url)}
                              alt={upload.file_name}
                              className="w-full h-full object-cover"
                            />
                          ) : isVideo ? (
                            <VideoThumbnail src={upload.file_url} className="w-full h-full" objectFit="cover" />
                          ) : (
                            <div className="flex flex-col items-center gap-2 text-gray-500">
                              <File className="h-8 w-8" />
                              <span className="text-xs">{upload.file_type?.split('/')[1]?.toUpperCase() ?? 'File'}</span>
                            </div>
                          )}
                          {/* Status badge */}
                          <span className={`absolute top-2 right-2 px-2 py-0.5 text-xs rounded-full font-medium ${
                            upload.status === 'completed' || upload.status === 'published' ? 'bg-green-100 text-green-800' :
                            upload.status === 'in_use' ? 'bg-blue-100 text-blue-800' :
                            upload.status === 'unassigned' ? 'bg-gray-100 text-gray-700' :
                            'bg-yellow-100 text-yellow-800'
                          }`}>
                            {upload.status === 'unassigned' ? 'Received' :
                             upload.status === 'in_use' ? 'In Use' :
                             upload.status === 'published' ? 'Published' :
                             upload.status === 'completed' ? 'Done' :
                             upload.status ?? 'Pending'}
                          </span>
                        </div>
                        {/* Info */}
                        <div className="p-3 flex flex-col gap-1 flex-1">
                          <p className="text-sm font-medium text-gray-800 truncate" title={upload.file_name}>
                            {upload.file_name}
                          </p>
                          <p className="text-xs text-gray-400">
                            {new Date(upload.created_at).toLocaleDateString('en-GB', {
                              day: 'numeric', month: 'short', year: 'numeric'
                            })}
                            {' · '}
                            {upload.file_size ? `${(upload.file_size / (1024 * 1024)).toFixed(1)} MB` : ''}
                          </p>
                          {upload.notes && (
                            <p className="text-xs text-gray-500 mt-1 line-clamp-2">{upload.notes}</p>
                          )}
                        </div>
                        {/* Actions */}
                        <div className="px-3 pb-3">
                          <button
                            onClick={() => handleInboxDelete(upload.id)}
                            className="text-xs text-red-500 hover:text-red-700 flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* View toggle for Column / Month (the Board view has its own, next to Events) */}
      {(viewMode === 'column' || viewMode === 'month') && (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setShowFeedPreview(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white text-xs font-medium text-gray-600 hover:text-gray-900"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Feed preview
          </button>
          <div className="flex items-center bg-gray-100 rounded-lg p-1 gap-0.5">
            {PORTAL_VIEW_OPTIONS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewMode(id)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-all ${
                  viewMode === id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Queue strip — Month view only (Column and Board show the queue as a sidebar) */}
      {viewMode === 'month' && (
        <PortalContentInbox
          token={token}
          refreshTrigger={queueRefreshKey}
          externalQueueItems={allUploads.filter(u => !u.target_date)}
          isExternalQueueLoading={isLoadingUploads}
          onUploadClick={() => setQueueUploadOpen(true)}
          onCalendarSuccess={() => {
            fetchUploads();
            fetchScheduledPosts(0, true);
          }}
          onQueueItemClick={(items) => {
            const upload = items[0] as any;
            const carouselItems = items.length > 1 ? items as any[] : undefined;
            setModalItem({ type: 'upload', data: upload, carouselItems });
          }}
        />
      )}

      {/* Calendar — Board View (Trello-style; the default). Queue on the left, selection toolbar on top. */}
      {viewMode === 'board' && (
        // Full-bleed: cancel the portal's p-6 so the background reaches both sides and the bottom of the screen.
        // Min height fits ~1.75 cards per list (cards are up to ~340px tall) plus the board's top bar and toolbar.
        <div className="flex-1 md:min-h-[850px] -mx-3 -mb-3 md:-mx-6 md:-mb-6 overflow-hidden">
          <TrelloBoardCalendar
            {...(portalCalendarProps as any)}
            clientId={`portal-${token}`}
            background={(client?.portal_settings?.board_background as string | undefined) ?? null}
            onBackgroundChange={saveBoardBackground}
            onBackgroundUpload={uploadBoardBackground}
            logoUrl={client?.logo_url}
            contentEvents={contentEventsByDate}
            toolbar={
              <>
                <div className="flex items-center bg-white/15 rounded-lg p-0.5">
                  {PORTAL_VIEW_OPTIONS.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      onClick={() => setViewMode(id)}
                      className={`px-2.5 py-1 text-sm rounded-md transition-all flex items-center gap-1.5 ${
                        viewMode === id ? 'bg-white text-gray-900 shadow-sm' : 'text-white/90 hover:bg-white/20'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="hidden lg:inline">{label}</span>
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setShowEventsPanel(v => !v)}
                  className={`px-2.5 py-1 text-sm rounded-md transition-colors flex items-center gap-1.5 ${showEventsPanel ? 'bg-white/30' : 'hover:bg-white/20'}`}
                >
                  <Calendar className="w-4 h-4" />
                  <span className="hidden sm:inline">Events</span>
                </button>
                <button
                  onClick={() => setShowFeedPreview(true)}
                  className="px-2.5 py-1 text-sm rounded-md transition-colors flex items-center gap-1.5 hover:bg-white/20"
                >
                  <Smartphone className="w-4 h-4" />
                  <span className="hidden lg:inline">Feed preview</span>
                </button>
                <button
                  onClick={() => setShowMobileQueue(v => !v)}
                  className={`md:hidden px-2.5 py-1 text-sm rounded-md transition-colors flex items-center gap-1.5 ${showMobileQueue ? 'bg-white/30' : 'hover:bg-white/20'}`}
                >
                  <ListOrdered className="w-4 h-4" />
                  Queue
                </button>
              </>
            }
            rightPanel={
              showEventsPanel && client?.id ? (
                <EventsPanel
                  clientId={client.id}
                  portalToken={token}
                  onClose={() => setShowEventsPanel(false)}
                  onEventsChange={refetchContentEvents}
                />
              ) : null
            }
            selectedPosts={calendarSelectedPostIds}
            onTogglePostSelection={handleToggleCalendarPostSelection}
            subToolbar={<div className="overflow-x-auto calendar-hscroll">{renderSelectionToolbar('board')}</div>}
            leftDrawer={renderQueueSidebar('board')}
          />
        </div>
      )}

      {/* Calendar — Column View (sidebar + calendar, no overflow-hidden so sticky works) */}
      {viewMode === 'column' && (
        <div className="flex gap-4 items-start">

          {/* ── Queue Sidebar — sticky, never scrolls past top of content area ── */}
          {renderQueueSidebar('column')}

          {/* ── Column Calendar ── */}
          <div className="flex-1 min-w-0 bg-white rounded-lg shadow p-4">

            {renderSelectionToolbar('column')}

            <PortalColumnViewCalendar
              ref={portalCalendarRef}
              {...portalCalendarProps}
            />
          </div>
        </div>
      )}

      {/* Calendar — Month View */}
      {viewMode === 'month' && (
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <MonthViewCalendar
            posts={Object.values(scheduledPosts).flat()}
            uploads={uploads}
            events={calendarEvents}
            loading={isLoadingScheduledPosts}
            onDateClick={handleDateClick}
            dragOverDate={monthDragOverDate}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }}
            onDragEnter={(e, dateKey) => {
              e.preventDefault();
              setMonthDragOverDate(dateKey);
            }}
            onDragLeave={(_e, _dateKey) => {
              setMonthDragOverDate(null);
            }}
            onDrop={async (e, date) => {
              setMonthDragOverDate(null);
              const queueData = e.dataTransfer.getData('text/portal-upload');
              if (!queueData) return;
              try {
                const parsed = JSON.parse(queueData);
                const uploads: Upload[] = Array.isArray(parsed) ? parsed : [parsed];
                const dateKey = date.toLocaleDateString('en-CA');
                await Promise.all(uploads.map(u =>
                  fetch('/api/portal/upload', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token, uploadId: u.id, targetDate: dateKey }),
                  })
                ));
                fetchUploads();
                // Refresh scheduled posts so approval_status/comments stay visible
                fetchScheduledPosts(0, true);
                setQueueRefreshKey(k => k + 1);
              } catch {
                // silent fail
              }
            }}
          />
        </div>
      )}

      {/* Success Message */}
      {successMessage && (
        <div className="mt-6 p-4 bg-green-50 border border-green-200 rounded-lg">
          <div className="flex items-center">
            <CheckCircle className="w-5 h-5 text-green-600 mr-2" />
            <span className="text-green-800 font-medium">{successMessage}</span>
          </div>
        </div>
      )}

      <InstagramFeedPreview
        open={showFeedPreview}
        onClose={() => setShowFeedPreview(false)}
        items={feedPreviewItems}
        accountName={brandName || client?.name || ''}
        avatarUrl={brandLogoUrl || client?.logo_url || null}
      />

      {/* Trello-style item modal */}
      {modalItem && (
        <PortalItemModal
          item={modalItem}
          portalToken={token}
          party={party}
          brandName={brandName || undefined}
          brandLogoUrl={brandLogoUrl || undefined}
          onClose={() => setModalItem(null)}
          onActioned={() => {
            setModalItem(null);
            fetchScheduledPosts(0, true);
            fetchUploads();
            setQueueRefreshKey(k => k + 1);
          }}
          onTagsChange={handleTagsChange}
          onNotesChange={handleNotesChange}
          onApprovalStatusChange={(postId, status) => {
            setScheduledPosts(prev => {
              const updated = { ...prev };
              Object.keys(updated).forEach(date => {
                updated[date] = updated[date].map(p => (p.id === postId ? { ...p, approval_status: status } : p));
              });
              return updated;
            });
          }}
          onCaptionChange={handleCaptionSaved}
          onDeleteUpload={(uploadIds) => {
            const primaryId = uploadIds[0];
            const existingEntry = Object.entries(uploads).find(([, items]) =>
              items.some(item => uploadIds.includes(item.id))
            );
            const uploadDateKey = existingEntry?.[0]
              ?? allUploads.find(u => u.id === primaryId)?.target_date
              ?? null;
            if (uploadDateKey) void handleDeleteUpload(uploadIds, uploadDateKey);
          }}
        />
      )}

      {/* Portal calendar event / note modal */}
      {portalEventModal && (
        <PortalCalendarEventModal
          date={portalEventModal.date}
          event={portalEventModal.event}
          token={token}
          weekStart={portalEventModalWeekStart ?? undefined}
          onSave={handlePortalEventSave}
          onDelete={handlePortalEventDelete}
          onClose={() => { setPortalEventModal(null); setPortalEventModalWeekStart(null); }}
        />
      )}

      {/* Trello-style "+" add-card modals */}
      {quickAddModal && client && (
        <PortalCreatePostModal
          open={quickAddModal.open}
          onClose={() => setQuickAddModal(null)}
          token={token}
          clientId={client.id}
          brandName={brandName || client.name}
          brandLogoUrl={brandLogoUrl || client.logo_url || undefined}
          weekStart={quickAddModal.weekStart}
          onCreated={(post) => {
            const dateKey = post.scheduled_date;
            if (dateKey) {
              setScheduledPosts(prev => ({
                ...prev,
                [dateKey]: [...(prev[dateKey] || []), post as unknown as Post],
              }));
            }
            setQuickAddModal(null);
          }}
        />
      )}

      {client && (
        <PortalCreatePostModal
          open={queueUploadOpen}
          onClose={() => setQueueUploadOpen(false)}
          token={token}
          clientId={client.id}
          brandName={brandName || client.name}
          brandLogoUrl={brandLogoUrl || client.logo_url || undefined}
          mode="queue"
          onCreated={() => {}}
          onQueued={() => {
            fetchUploads();
            setQueueRefreshKey(k => k + 1);
          }}
        />
      )}

      {quickScheduleQueueDrop && (
        <QuickScheduleDayTimePicker
          open={!!quickScheduleQueueDrop}
          onOpenChange={(open) => { if (!open) setQuickScheduleQueueDrop(null); }}
          weekStart={quickScheduleQueueDrop.weekStart}
          imageUrl={quickScheduleQueueDrop.imageUrl}
          isSubmitting={quickScheduleSubmitting}
          onConfirm={async (dateKey, time) => {
            setQuickScheduleSubmitting(true);
            try {
              await Promise.all(quickScheduleQueueDrop.uploadIds.map(id =>
                fetch('/api/portal/upload', {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ token, uploadId: id, targetDate: dateKey, targetTime: `${time}:00` }),
                })
              ));
              await fetchUploads();
              fetchScheduledPosts(0, true);
              setQueueRefreshKey(k => k + 1);
              setQuickScheduleQueueDrop(null);
            } finally {
              setQuickScheduleSubmitting(false);
            }
          }}
        />
      )}

      {moveToWeekModal && (
        <QuickScheduleDayTimePicker
          open={!!moveToWeekModal}
          onOpenChange={(open) => { if (!open) setMoveToWeekModal(null); }}
          weekStart={moveToWeekModal.weekStart}
          imageUrl={moveToWeekModal.imageUrl}
          showTimeField={false}
          title="Move this post"
          confirmLabel="Move"
          submittingLabel="Moving..."
          isSubmitting={quickScheduleSubmitting}
          onConfirm={async (dateKey) => {
            setQuickScheduleSubmitting(true);
            try {
              if (moveToWeekModal.kind === 'post') {
                await handleColumnPostMove(`post-${moveToWeekModal.id}`, dateKey);
              } else {
                const upload = allUploads.find(u => u.id === moveToWeekModal.id);
                const groupIds = upload?.carousel_group_id
                  ? allUploads.filter(u => u.carousel_group_id === upload.carousel_group_id).map(u => u.id)
                  : [moveToWeekModal.id];
                setMovingUploadId(moveToWeekModal.id);
                setMovingToDate(dateKey);
                await Promise.all(groupIds.map(id =>
                  fetch('/api/portal/upload', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token, uploadId: id, targetDate: dateKey }),
                  })
                ));
                await fetchUploads();
                fetchScheduledPosts(0, true);
                setQueueRefreshKey(k => k + 1);
              }
              setMoveToWeekModal(null);
            } finally {
              setQuickScheduleSubmitting(false);
              setMovingUploadId(null);
              setMovingToDate(null);
            }
          }}
        />
      )}

      {/* Brand Settings Modal */}
      {showBrandSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={() => setShowBrandSettings(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-base font-semibold text-gray-900">Brand Settings</h2>
                <p className="text-xs text-gray-500 mt-0.5">Used in post previews &amp; social mock-ups</p>
              </div>
              <button onClick={() => setShowBrandSettings(false)} className="p-1.5 hover:bg-gray-100 rounded-full transition-colors">
                <X className="w-4 h-4 text-gray-500" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Brand name */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Brand Name</label>
                <input
                  type="text"
                  value={tempBrandName}
                  onChange={e => setTempBrandName(e.target.value)}
                  placeholder="e.g. Acme Co."
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
                />
              </div>

              {/* Logo */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Logo</label>

                <input
                  ref={brandLogoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) handleBrandLogoUpload(file);
                    e.target.value = '';
                  }}
                />

                <div className="flex items-center gap-3">
                  {tempBrandLogoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={viewMediaUrl(tempBrandLogoUrl)}
                      alt="Logo preview"
                      className="w-12 h-12 rounded-full object-cover border border-gray-200 bg-gray-50 flex-shrink-0"
                      onError={e => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }}
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center flex-shrink-0">
                      <ImageIcon className="w-5 h-5 text-gray-400" />
                    </div>
                  )}

                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => brandLogoInputRef.current?.click()}
                      disabled={brandLogoUploading}
                      className="px-3 py-1.5 text-sm font-medium text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {brandLogoUploading
                        ? 'Uploading...'
                        : tempBrandLogoUrl ? 'Replace logo' : 'Upload logo'}
                    </button>
                    {tempBrandLogoUrl && !brandLogoUploading && (
                      <button
                        type="button"
                        onClick={() => { setTempBrandLogoUrl(''); setBrandLogoError(null); }}
                        className="text-xs text-red-600 hover:underline text-left"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {brandLogoError && (
                  <p className="mt-2 text-xs text-red-600">{brandLogoError}</p>
                )}

                <label className="block text-xs font-medium text-gray-500 mt-3 mb-1">Or paste a logo URL</label>
                <input
                  type="url"
                  value={tempBrandLogoUrl}
                  onChange={e => setTempBrandLogoUrl(e.target.value)}
                  placeholder="https://example.com/logo.png"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
                />
              </div>
            </div>

            <div className="flex gap-2 mt-6">
              <button
                onClick={() => setShowBrandSettings(false)}
                className="flex-1 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              {(brandName || brandLogoUrl) && (
                <button
                  onClick={() => {
                    setTempBrandName('');
                    setTempBrandLogoUrl('');
                    setBrandName('');
                    setBrandLogoUrl('');
                    setShowBrandSettings(false);
                    try { localStorage.removeItem(`portal_brand_${token}`); } catch { /* ignore */ }
                  }}
                  className="px-3 py-2 text-sm font-medium text-red-600 border border-red-200 rounded-lg hover:bg-red-50 transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                onClick={saveBrandSettings}
                className="flex-1 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PDF Export Modal */}
      <PDFExportModal
        open={showPDFExportModal}
        onClose={() => setShowPDFExportModal(false)}
        onExport={performCalendarPDFExport}
        defaultTitle="Content Calendar"
        defaultFileName={`content-calendar-${new Date().toISOString().split('T')[0]}`}
      />

      {/* Approval Link Dialog */}
      {showApprovalLinkDialog && approvalLinkUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={() => setShowApprovalLinkDialog(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-gray-900">One-Time Approval Link</h2>
              <button onClick={() => setShowApprovalLinkDialog(false)} className="p-1.5 hover:bg-gray-100 rounded-full transition-colors">
                <X className="w-4 h-4 text-gray-500" />
              </button>
            </div>
            <p className="text-sm text-gray-600 mb-3">
              Share this link with someone to review and approve the selected {calendarSelectedPostIds.size} post{calendarSelectedPostIds.size !== 1 ? 's' : ''}. The link expires in 30 days.
            </p>
            <div className="flex items-center gap-2 p-3 bg-gray-50 rounded-lg border border-gray-200 mb-4">
              <span className="flex-1 text-sm text-gray-700 truncate font-mono">{approvalLinkUrl}</span>
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(approvalLinkUrl);
                  setApprovalLinkCopied(true);
                  setTimeout(() => setApprovalLinkCopied(false), 2000);
                }}
                className="flex-shrink-0 inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded transition-colors"
              >
                {approvalLinkCopied ? <CheckCheck className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {approvalLinkCopied ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <button onClick={() => setShowApprovalLinkDialog(false)} className="w-full py-2 text-sm font-medium text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}