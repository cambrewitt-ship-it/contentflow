'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Plus, Loader2, RefreshCw, User, Settings, Calendar, Copy, ExternalLink, Link as LinkIcon, CheckCircle, Columns, KanbanSquare, AlertCircle, FileDown, ArrowLeft, ArrowRight, Smartphone, Inbox } from 'lucide-react';
import { Check, X, AlertTriangle, Minus, Pencil, XCircle, CheckSquare } from 'lucide-react';
import { EditIndicators } from '@/components/EditIndicators';
import { ColumnViewCalendar, type ColumnViewCalendarHandle } from '@/components/ColumnViewCalendar';
import { TrelloBoardCalendar } from '@/components/TrelloBoardCalendar';
import { CalendarEventModal, type CalendarEvent } from '@/components/CalendarEventModal';
import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PDFExportModal } from '@/components/PDFExportModal';
import { ApprovalNotifyButton } from '@/components/ApprovalNotifyButton';
import { accountFullName, accountShortName, platformName } from '@/lib/socialAccounts';
import { FacebookIcon, InstagramIcon, TwitterIcon, LinkedInIcon } from '@/components/social-icons';
import { useAuth } from '@/contexts/AuthContext';
import { useContentEvents } from '@/components/EventsCalendarLayer';
import EventsPanel from '@/components/EventsPanel';
import { ClientPostDetailModal, type ClientPostDetailItem } from '@/components/ClientPostDetailModal';
import { ClientUploadDetailModal, type ClientUploadDetailItem } from '@/components/ClientUploadDetailModal';
import { CreatePostModal } from '@/components/CreatePostModal';
import { dragHasExternalMedia, extractDroppedMediaFiles } from '@/lib/droppedMedia';
import { QuickScheduleDayTimePicker } from '@/components/QuickScheduleDayTimePicker';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { isVideoUrl } from '@/lib/videoUtils';
import { InstagramFeedPreview, buildFeedPreviewItems } from '@/components/InstagramFeedPreview';
import { LiveChangeToasts, type LiveChangeToast } from '@/components/post-history/LiveChangeToasts';
import { actorText } from '@/components/post-history/PostHistory';
import { MediaPreparingBanner } from '@/components/InstagramVideoNotices';
import { postToSchedule } from '@/lib/schedulePostClient';

// Platforms that reject posts without a photo or video (text-only posts can't go there)
const MEDIA_REQUIRED_PLATFORMS = ['instagram', 'tiktok', 'youtube'];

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
            src={src}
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

interface Project {
  id: string;
  name: string;
  description?: string;
  status: string;
  created_at: string;
  updated_at: string;
  content_metadata?: {
    posts?: Array<{
      id: string;
      images?: Array<{
        id: string;
        notes?: string;
        preview: string;
      }>;
      captions?: Array<{
        id: string;
        text: string;
        isSelected: boolean;
      }>;
      selectedCaption?: string;
      postNotes?: string;
      activeImageId?: string;
      createdAt?: string;
    }>;
  };
}

interface Post {
  id: string;
  post_type?: string; // Added for column view compatibility
  project_id: string | null;
  caption: string;
  image_url: string;
  media_urls?: string[] | null;
  target_platforms?: string[] | null;
  scheduled_time: string | null;
  scheduled_date?: string;
  late_post_id?: string;
  platforms_scheduled?: string[];
  late_status?: string;
  approval_status?: 'pending' | 'approved' | 'rejected' | 'needs_attention' | 'draft';
  needs_attention?: boolean;
  client_feedback?: string;
  // New editing fields
  edit_count?: number;
  last_edited_at?: string;
  last_edited_by?: {
    id: string;
    name: string;
    email: string;
  };
  needs_reapproval?: boolean;
  original_caption?: string;
  // Version history (migrations/042)
  caption_version?: number | null;
  sent_caption?: string | null;
  sent_caption_version?: number | null;
  sent_at?: string | null;
  sent_by_name?: string | null;
  caption_changed_after_send?: boolean;
  change_actor_name?: string | null;
  change_actor_type?: string | null;
  change_stamped_at?: string | null;
  status?: 'draft' | 'ready' | 'scheduled' | 'published' | 'archived' | 'deleted';
  post_notes?: string;
  platform?: string;
  tags?: Array<{ id: string; name: string; color: string }>;
}

interface ClientUpload {
  id: string;
  client_id: string;
  project_id: string | null;
  file_name: string;
  file_type: string;
  file_size: number;
  file_url: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  notes: string | null;
  created_at: string;
  updated_at: string;
  target_date?: string | null;
  carousel_group_id?: string | null;
  carousel_order?: number | null;
  one_time_approval?: { approval_status: string; client_comments: string | null } | null;
  tags?: Array<{ id: string; name: string; color: string }>;
}

interface ConnectedAccount {
  _id: string;
  platform: string;
  name?: string;
  username?: string;
  displayName?: string;
  accountId?: string;
}

export default function CalendarPage() {
  const params = useParams();
  const clientId = params?.clientId as string;
  const { user, getAccessToken } = useAuth();
  const requireAccessToken = useCallback(() => {
    const token = getAccessToken();
    if (!token) {
      throw new Error('Authentication required. Please refresh and sign in again.');
    }
    return token;
  }, [getAccessToken]);
  
  // Initialize Supabase client (memoized to prevent multiple instances)
  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);
  
  console.log('📍 CalendarPage render - clientId:', clientId);

  // Log user's actual timezone
  useEffect(() => {
    const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = new Date();
    const localTime = now.toLocaleString();
    const utcTime = now.toUTCString();
    
    console.log('🌍 USER TIMEZONE DETECTION:');
    console.log('  - Browser timezone:', userTimezone);
    console.log('  - Local time:', localTime);
    console.log('  - UTC time:', utcTime);
    console.log('  - Timezone offset (minutes):', now.getTimezoneOffset());
    console.log('  - Timezone offset (hours):', now.getTimezoneOffset() / 60);
  }, []);
  
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('all'); // 'all', 'untagged', or project id
  const [weekOffset, setWeekOffset] = useState(0); // 0 = current week

  const [projectPosts, setProjectPosts] = useState<Post[]>([]);
  const [scheduledPosts, setScheduledPosts] = useState<{[key: string]: Post[]}>({});
  const [clientUploads, setClientUploads] = useState<{[key: string]: ClientUpload[]}>({});
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [selectedPosts, setSelectedPosts] = useState<Set<string>>(new Set());
  const [selectedUnscheduledPosts, setSelectedUnscheduledPosts] = useState<Set<string>>(new Set());
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoadingPosts, setIsLoadingPosts] = useState(false);
  const [isLoadingScheduledPosts, setIsLoadingScheduledPosts] = useState(false);
  // _id of the account being scheduled to (two accounts can share a platform)
  // Account ids a schedule is in flight to (empty = not scheduling)
  const [schedulingAccountIds, setSchedulingAccountIds] = useState<Set<string>>(new Set());
  // Accounts picked in the toolbar's Schedule row: one post goes to all of them
  const [toolbarAccountIds, setToolbarAccountIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [movingPostId, setMovingPostId] = useState<string | null>(null);
  const [deletingPostIds, setDeletingPostIds] = useState<Set<string>>(new Set());
  const [deletingUploadIds, setDeletingUploadIds] = useState<Set<string>>(new Set());
  const [deletingUnscheduledPostIds, setDeletingUnscheduledPostIds] = useState<Set<string>>(new Set());
  const [duplicatingPostIds, setDuplicatingPostIds] = useState<Set<string>>(new Set());
  const [schedulingPostIds, setSchedulingPostIds] = useState<Set<string>>(new Set());
  const [editingTimePostIds, setEditingTimePostIds] = useState<Set<string>>(new Set());
  const [savingCaptionPostIds, setSavingCaptionPostIds] = useState<Set<string>>(new Set());
  const [resubmittingPostIds, setResubmittingPostIds] = useState<Set<string>>(new Set());

  const [editingCaptions, setEditingCaptions] = useState<Record<string, string>>({});
  const [postDetailModal, setPostDetailModal] = useState<ClientPostDetailItem | null>(null);
  const [uploadDetailModal, setUploadDetailModal] = useState<ClientUploadDetailItem | null>(null);
  const [viewMode, setViewModeState] = useState<'month' | 'column' | 'board'>('board');
  // Phones hide the unscheduled-posts tray behind a toolbar toggle
  const [showMobileTray, setShowMobileTray] = useState(false);
  const setViewMode = useCallback((mode: 'month' | 'column' | 'board') => {
    setViewModeState(mode);
    try {
      window.localStorage.setItem('calendarViewMode', mode);
    } catch {
      // Storage unavailable — the choice just won't persist.
    }
  }, []);
  const calendarScrollRef = useRef<HTMLDivElement>(null);
  const columnViewRef = useRef<ColumnViewCalendarHandle>(null);
  // Month and Board share the board shell (background, top bar, posts tray); only the grid differs.
  const isBoardShell = viewMode === 'board' || viewMode === 'month';

  // Tell the dashboard layout when the Board view is showing, so the app sidebar
  // collapses for it (and expands again for other views or when leaving the calendar).
  // (Waits until the saved view is restored, so a non-Board choice doesn't flash the sidebar shut.)
  const [viewRestored, setViewRestored] = useState(false);
  useEffect(() => {
    if (!viewRestored) return;
    window.dispatchEvent(new CustomEvent('calendar-board-view', { detail: { active: viewMode === 'board' } }));
  }, [viewMode, viewRestored]);
  useEffect(
    () => () => {
      window.dispatchEvent(new CustomEvent('calendar-board-view', { detail: { active: false } }));
    },
    []
  );

  // Restore the last calendar view the user picked.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('calendarViewMode');
      // Only Board and Month are offered now; anyone who last used Column lands on Board.
      if (saved === 'month' || saved === 'board') {
        setViewModeState(saved);
      }
    } catch {
      // Storage unavailable — keep the default view.
    }
    setViewRestored(true);
  }, []);

  // Calendar events / notes
  const [calendarEvents, setCalendarEvents] = useState<{[dateKey: string]: CalendarEvent[]}>({});
  const [eventModalDate, setEventModalDate] = useState<string | null>(null);
  const [eventModalWeekStart, setEventModalWeekStart] = useState<Date | null>(null);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);

  // Trello-style "+" add-card: click opens the AI creation modal, drag-drop opens a quick
  // day/time picker for the dropped photo.
  const [createPostModal, setCreatePostModal] = useState<{ open: boolean; weekStart: Date; initialFiles?: File[] } | null>(null);
  const [quickSchedule, setQuickSchedule] = useState<{
    weekStart: Date;
    post: Post;
    // 'schedule' = an unscheduled post/photo dropped in, needs a new scheduled_posts row.
    // 'move' = an already-scheduled post dragged into a different week, just needs its date updated.
    mode: 'schedule' | 'move';
  } | null>(null);
  const [quickScheduleSubmitting, setQuickScheduleSubmitting] = useState(false);
  // Set while a post waits for Zernio to compress its Instagram video
  const [mediaPreparingMessage, setMediaPreparingMessage] = useState<string | null>(null);
  const [showPlanRestrictionDialog, setShowPlanRestrictionDialog] = useState(false);
  const [planRestrictionMessage, setPlanRestrictionMessage] = useState(
    'Social media posting is not available on the free plan. Please upgrade to post to social media.'
  );
  
  // Content Portal states
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [generatingPortalLink, setGeneratingPortalLink] = useState(false);
  const [portalLinkCopied, setPortalLinkCopied] = useState(false);
  const [showPortalModal, setShowPortalModal] = useState(false);
  const [exportingPDF, setExportingPDF] = useState(false);
  const [showPDFExportModal, setShowPDFExportModal] = useState(false);
  const [clientName, setClientName] = useState<string>('');
  const [clientLogoUrl, setClientLogoUrl] = useState<string | null>(null);
  // Board background saved on the client (shared with the client portal). undefined = not loaded yet.
  const [boardBackground, setBoardBackground] = useState<string | null | undefined>(undefined);

  // Client timezone for calendar display
  const [clientTimezone, setClientTimezone] = useState<string>('Pacific/Auckland');
  
  // Approval Link states
  const [showApprovalLinkDialog, setShowApprovalLinkDialog] = useState(false);
  const [approvalLinkUrl, setApprovalLinkUrl] = useState<string | null>(null);
  const [generatingApprovalLink, setGeneratingApprovalLink] = useState(false);
  const [approvalLinkCopied, setApprovalLinkCopied] = useState(false);
  const [showEventsPanel, setShowEventsPanel] = useState(false);
  const [showFeedPreview, setShowFeedPreview] = useState(false);

  const { eventsByDate: contentEventsByDate, refetch: refetchContentEvents } = useContentEvents(clientId as string);

  const updatePostCaption = (postId: string, newCaption: string) => {
    setEditingCaptions(prev => ({
      ...prev,
      [postId]: newCaption
    }));
  };

  const fetchConnectedAccounts = useCallback(async () => {
    try {
      console.log('🔄 Fetching connected accounts for client:', clientId);
      const accessToken = requireAccessToken();
      console.log('🔑 Got access token:', !!accessToken);
      
      const response = await fetch(`/api/late/get-accounts/${clientId}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
      });
      
      console.log('📡 Connected accounts response status:', response.status);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Failed to fetch accounts:', errorText);
        throw new Error(`Failed to fetch accounts: ${response.status}`);
      }
      
      const data = await response.json();
      console.log('✅ Connected accounts data:', data);
      console.log('📊 Connected accounts count:', data.accounts?.length || 0);
      console.log('📋 Accounts:', data.accounts);
      
      setConnectedAccounts(data.accounts || []);
    } catch (error) {
      console.error('💥 Error fetching accounts:', error);
      setError(error instanceof Error ? error.message : 'Failed to load connected accounts');
    }
  }, [clientId, requireAccessToken]); // Removed state dependencies to prevent recreation

  const fetchCalendarEvents = useCallback(async () => {
    try {
      const accessToken = requireAccessToken();
      const res = await fetch(`/api/calendar/events?clientId=${clientId}`, {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      const grouped: {[dateKey: string]: CalendarEvent[]} = {};
      for (const evt of (data.events ?? [])) {
        if (!grouped[evt.date]) grouped[evt.date] = [];
        grouped[evt.date].push(evt);
      }
      setCalendarEvents(grouped);
    } catch { /* silent */ }
  }, [clientId, requireAccessToken]);

  const handleEventSave = (event: CalendarEvent) => {
    setCalendarEvents(prev => {
      const updated = { ...prev };
      // Remove from all dates first (handles date changes)
      for (const key of Object.keys(updated)) {
        updated[key] = updated[key].filter(e => e.id !== event.id);
        if (updated[key].length === 0) delete updated[key];
      }
      // Add to correct date
      if (!updated[event.date]) updated[event.date] = [];
      updated[event.date] = [...updated[event.date], event];
      return updated;
    });
    setEventModalDate(null);
    setEventModalWeekStart(null);
    setEditingEvent(null);
  };

  const handleEventDelete = (eventId: string) => {
    setCalendarEvents(prev => {
      const updated = { ...prev };
      for (const key of Object.keys(updated)) {
        updated[key] = updated[key].filter(e => e.id !== eventId);
        if (updated[key].length === 0) delete updated[key];
      }
      return updated;
    });
    setEventModalDate(null);
    setEventModalWeekStart(null);
    setEditingEvent(null);
  };

  const handleOpenEventModal = (dateKey: string) => {
    setEditingEvent(null);
    setEventModalWeekStart(null);
    setEventModalDate(dateKey);
  };

  // Triggered by the week-wide "+ Note" hover affordance — no single date is known yet, so
  // the modal opens its own day picker scoped to weekStart (defaulting to the Monday).
  const handleOpenEventModalForWeek = (weekStart: Date) => {
    setEditingEvent(null);
    setEventModalWeekStart(weekStart);
    setEventModalDate(weekStart.toLocaleDateString('en-CA'));
  };

  const handleEditEvent = (event: CalendarEvent) => {
    setEditingEvent(event);
    setEventModalWeekStart(null);
    setEventModalDate(event.date);
  };

  // Generate portal link
  const handleGeneratePortalLink = async () => {
    try {
      setGeneratingPortalLink(true);
      
      const accessToken = getAccessToken();
      if (!accessToken) {
        alert('Authentication required. Please refresh the page and try again.');
        return;
      }

      const response = await fetch(`/api/clients/${clientId}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch client data: ${response.statusText}`);
      }

      const data = await response.json();
      const clientData = data.client;
      
      if (!clientData.portal_token) {
        alert('No portal token found for this client. Please contact support.');
        return;
      }

      const portalUrl = `${window.location.origin}/portal/${clientData.portal_token}`;
      setPortalToken(clientData.portal_token);
      setPortalUrl(portalUrl);
      
      console.log('✅ Portal link generated:', portalUrl);
      
    } catch (err) {
      console.error('❌ Error generating portal link:', err);
      alert(`Failed to generate portal link: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGeneratingPortalLink(false);
    }
  };

  // Copy portal link to clipboard
  const handleCopyPortalLink = async () => {
    if (!portalUrl) return;

    try {
      await navigator.clipboard.writeText(portalUrl);
      setPortalLinkCopied(true);
      setTimeout(() => setPortalLinkCopied(false), 2000);
      console.log('✅ Portal link copied to clipboard');
    } catch (err) {
      console.error('❌ Error copying to clipboard:', err);
      alert('Failed to copy link to clipboard');
    }
  };

  // Open the Content Portal modal, fetching the link the first time.
  const handleOpenPortalModal = () => {
    setShowPortalModal(true);
    if (!portalUrl && !generatingPortalLink) handleGeneratePortalLink();
  };

  // Generate approval link for selected posts
  const handleGenerateApprovalLink = async () => {
    if (selectedPosts.size === 0) {
      alert('Please select posts to create an approval link');
      return;
    }

    try {
      setGeneratingApprovalLink(true);
      setError(null);

      // Get all selected posts from scheduled posts
      const allScheduledPosts = Object.values(scheduledPosts).flat();
      const selectedPostsArray = allScheduledPosts.filter(p => selectedPosts.has(p.id));

      if (selectedPostsArray.length === 0) {
        alert('Selected posts not found. Please refresh and try again.');
        return;
      }

      const postIds = selectedPostsArray.map(p => p.id);

      const accessToken = requireAccessToken();
      
      const response = await fetch('/api/approval-sessions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          client_id: clientId,
          expires_in_days: 30,
          selected_post_ids: postIds
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to create approval link');
      }

      const data = await response.json();
      
      // Construct URL - prefer share_url from API, otherwise construct from session token
      let shareUrl = data.share_url;
      if (!shareUrl && data.session?.share_token) {
        shareUrl = `${window.location.origin}/approval/${data.session.share_token}`;
      }
      
      if (!shareUrl) {
        throw new Error('Failed to get approval link from server');
      }
      
      setApprovalLinkUrl(shareUrl);
      setShowApprovalLinkDialog(true);
      console.log('✅ Approval link generated:', shareUrl);

    } catch (err) {
      console.error('❌ Error generating approval link:', err);
      setError(err instanceof Error ? err.message : 'Failed to generate approval link');
      alert(`Failed to generate approval link: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setGeneratingApprovalLink(false);
    }
  };

  // Copy approval link to clipboard
  const handleCopyApprovalLink = async () => {
    if (!approvalLinkUrl) return;

    try {
      await navigator.clipboard.writeText(approvalLinkUrl);
      setApprovalLinkCopied(true);
      setTimeout(() => setApprovalLinkCopied(false), 2000);
      console.log('✅ Approval link copied to clipboard');
    } catch (err) {
      console.error('❌ Error copying to clipboard:', err);
      alert('Failed to copy link to clipboard');
    }
  };

  const fetchUnscheduledPosts = useCallback(async (forceRefresh = false) => {
      try {
        setIsLoadingPosts(true);
        setError(null);
        
        // Build query string based on filter
        let queryString = `clientId=${clientId}`;
        if (selectedProjectFilter === 'untagged') {
          queryString += '&filterUntagged=true';
        } else if (selectedProjectFilter !== 'all') {
          queryString += `&projectId=${selectedProjectFilter}`;
        }
        
        console.log('Fetching unscheduled posts with filter:', selectedProjectFilter);

        const accessToken = requireAccessToken();

        const response = await fetch(`/api/calendar/unscheduled?${queryString}`, {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
          },
        });
        
        if (!response.ok) {
          throw new Error(`Failed to fetch unscheduled posts: ${response.status}`);
        }
        
        const data = await response.json();
        console.log('Unscheduled posts response - count:', data.posts?.length || 0);
        
        // Debug image data (safe logging)
        if (data.posts && data.posts.length > 0) {
          console.log(`Found ${data.posts.length} unscheduled posts`);
          data.posts.forEach((post: Post, index: number) => {
            console.log(`Post ${index}:`, {
              hasImage: !!post.image_url,
              imageType: typeof post.image_url,
              imageLength: post.image_url?.length || 0
            });
          });
        }
        
        setProjectPosts(data.posts || []);
      } catch (error) {
        console.error('Error fetching unscheduled posts:', error);
        setError(error instanceof Error ? error.message : 'Failed to load unscheduled posts');
      } finally {
        setIsLoadingPosts(false);
      }
    }, [clientId, selectedProjectFilter, requireAccessToken]); // Removed state dependencies to prevent recreation

  // silent: a live-update refresh — no spinner, and errors don't replace the calendar.
  // Resolves to the loaded posts (or null when the load failed).
  const fetchScheduledPosts = useCallback(async (retryCount = 0, forceRefresh = false, silent = false): Promise<Post[] | null> => {
    const maxRetries = 1; // Reduced retries to prevent loops
    
    try {
      if (retryCount === 0 && !silent) {
        setIsLoadingScheduledPosts(true);
        setError(null);
      }
      
      // Build query string based on filter
      let queryString = `clientId=${clientId}&includeImageData=true`;
      if (selectedProjectFilter === 'untagged') {
        queryString += '&filterUntagged=true';
      } else if (selectedProjectFilter !== 'all') {
        queryString += `&projectId=${selectedProjectFilter}`;
      }
      
      console.log(`🔍 FETCHING - Scheduled posts with filter: ${selectedProjectFilter} (attempt ${retryCount + 1})`);
      
      // Simplified query - always include image data for better UX
      const accessToken = requireAccessToken();
      const response = await fetch(`/api/calendar/scheduled?${queryString}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        
        if (response.status === 408) {
          // Handle timeout error with retry logic
          console.error('⏰ Query timeout:', errorData);
          
          if (retryCount < maxRetries) {
            console.log(`🔄 Retrying... (attempt ${retryCount + 1})`);
            return fetchScheduledPosts(retryCount + 1, forceRefresh, silent);
          } else {
            if (!silent) setError('Query timeout - please try refreshing the page');
            setIsLoadingScheduledPosts(false);
            return null;
          }
        }
        
        if (response.status === 404) {
          console.log('📭 No scheduled posts found for this project');
          setScheduledPosts({});
          setIsLoadingScheduledPosts(false);
          return [];
        }
        
        throw new Error(`HTTP ${response.status}: ${errorData.error || response.statusText}`);
      }
      
      const data = await response.json();
      const posts = data.posts || [];
      const uploads = data.uploads || [];
      
      console.log(`✅ Retrieved ${posts.length} scheduled posts and ${uploads.length} client uploads`);
      
      // Map posts by date
      const mapped: {[key: string]: Post[]} = {};
      posts.forEach((post: Post) => {
        const dateKey = post.scheduled_date;
        if (dateKey && !mapped[dateKey]) mapped[dateKey] = [];
        if (dateKey) mapped[dateKey].push(post);
      });
      
      // Map uploads by target_date (only include uploads explicitly placed on the calendar)
      const uploadsMapped: {[key: string]: ClientUpload[]} = {};
      uploads.forEach((upload: ClientUpload) => {
        if (!upload.target_date) return; // queue-only items stay off the calendar
        if (!uploadsMapped[upload.target_date]) uploadsMapped[upload.target_date] = [];
        uploadsMapped[upload.target_date].push(upload);
      });
      
      setScheduledPosts(mapped);
      setClientUploads(uploadsMapped);
      setIsLoadingScheduledPosts(false);
      console.log('Scheduled posts loaded - dates:', Object.keys(mapped).length, 'Uploads dates:', Object.keys(uploadsMapped).length);
      return posts as Post[];
      
    } catch (error) {
      if (retryCount === 0) {
        setIsLoadingScheduledPosts(false);
      }
      console.error('❌ Error fetching scheduled posts:', error);
      
      // Simplified retry logic
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (retryCount < maxRetries && errorMessage.includes('fetch')) {
        console.log(`🔄 Network error, retrying... (attempt ${retryCount + 1})`);
        if (silent) return null;
        setTimeout(() => fetchScheduledPosts(retryCount + 1), 2000); // Longer delay
        return null;
      }
      
      // Show user-friendly error message
      if (!silent) setError(`Failed to load scheduled posts: ${errorMessage}`);
      setIsLoadingScheduledPosts(false);
      return null;
    }
  }, [clientId, selectedProjectFilter, requireAccessToken]); // Removed state dependencies to prevent recreation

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

  // Fetch projects for the client
  const fetchProjects = useCallback(async () => {
    try {
      console.log('Fetching projects for client:', clientId);
      const accessToken = requireAccessToken();
      const response = await fetch(`/api/projects?clientId=${clientId}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
      });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch projects: ${response.status}`);
      }
      
      const data = await response.json();
      console.log('Projects response:', data);
      
      if (data.success && data.projects) {
        setProjects(data.projects);
      }
    } catch (error) {
      console.error('Error fetching projects:', error);
    }
  }, [clientId, requireAccessToken]);

  // Consolidated initial data fetch - fetches all necessary data on mount
  useEffect(() => {
    const initializeCalendar = async () => {
      console.log('🚀 Starting calendar initialization for client:', clientId);
      
      if (!clientId) {
        console.log('⚠️ No clientId, skipping initialization');
        return;
      }
      
      try {
        // Fetch client timezone and name via API route (avoids wrong Supabase project issue)
        const accessToken = requireAccessToken();
        const clientRes = await fetch(`/api/clients/${clientId}`, {
          headers: { 'Authorization': `Bearer ${accessToken}` },
        });
        if (clientRes.ok) {
          const { client: clientData } = await clientRes.json();
          if (clientData?.timezone) {
            setClientTimezone(clientData.timezone);
          }
          if (clientData?.name) {
            setClientName(clientData.name);
          }
          if (clientData?.logo_url) {
            setClientLogoUrl(clientData.logo_url);
          }
          setBoardBackground((clientData?.portal_settings?.board_background as string | undefined) ?? null);
        } else {
          console.error('❌ Error fetching client data:', clientRes.status);
        }
      } catch (err) {
        console.error('💥 Failed to fetch client data:', err);
      }
      
      try {
        // Batch all API calls to run in parallel
        console.log('🔄 Fetching all calendar data in parallel...');
        await Promise.all([
          fetchProjects(),
          fetchConnectedAccounts(),
          fetchUnscheduledPosts(true),
          fetchScheduledPosts(0, true),
          fetchCalendarEvents(),
        ]);
        
        console.log('✅ Calendar initialized with all data loaded');
      } catch (err) {
        console.error('💥 Error during parallel data fetch:', err);
      }
    };
    
    initializeCalendar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]); // Only clientId to prevent infinite loop - functions are stable via useCallback
  
  // Refetch posts when filter changes
  useEffect(() => {
    if (clientId && selectedProjectFilter !== null) {
      fetchUnscheduledPosts(true);
      fetchScheduledPosts(0, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectFilter, clientId]); // Only filter and clientId, not the fetch functions

  // Check for refresh flag from content suite
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const shouldRefresh = urlParams.get('refresh') === 'true';
    
    if (shouldRefresh && clientId) {
      console.log('🔄 Refreshing data after returning from content suite');
      fetchUnscheduledPosts(true);
      fetchScheduledPosts(0, true);
      
      // Remove the refresh parameter from URL
      const newUrl = new URL(window.location.href);
      newUrl.searchParams.delete('refresh');
      window.history.replaceState({}, '', newUrl.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]); // Only depend on clientId to prevent infinite loop

  const getWeeksToDisplay = () => {
    const weeks = [];
    for (let i = -1; i <= 1; i++) {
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



  const handleDragStart = (e: React.DragEvent, post: Post) => {
    e.dataTransfer.setData('post', JSON.stringify(post));
    e.dataTransfer.effectAllowed = 'move';
    
    // Set custom drag image for consistent thumbnail
    try {
      if (post.image_url) {
        // Find the image element in the drag source (should already be loaded since it's visible)
        const dragElement = e.currentTarget as HTMLElement;
        const imgElement = dragElement.querySelector('img') as HTMLImageElement;
        
        if (imgElement) {
          // Check if image is loaded
          if (imgElement.complete && imgElement.naturalWidth > 0) {
            // Image is already loaded - clone it for drag preview
            const dragImage = imgElement.cloneNode(true) as HTMLImageElement;
            dragImage.style.width = '80px';
            dragImage.style.height = '80px';
            dragImage.style.objectFit = 'cover';
            dragImage.style.borderRadius = '8px';
            dragImage.style.border = '2px solid #3B82F6';
            dragImage.style.boxShadow = '0 4px 6px rgba(0, 0, 0, 0.1)';
            
            // Temporarily add to DOM (required for setDragImage)
            dragImage.style.position = 'absolute';
            dragImage.style.top = '-9999px';
            dragImage.style.left = '-9999px';
            dragImage.style.zIndex = '10000';
            document.body.appendChild(dragImage);
            
            // Set as drag image immediately (synchronously)
            e.dataTransfer.setDragImage(dragImage, 40, 40); // Center the image
            
            // Clean up after drag ends
            setTimeout(() => {
              if (document.body.contains(dragImage)) {
                document.body.removeChild(dragImage);
              }
            }, 0);
          } else {
            // Image might be loading - try to create a canvas-based preview
            // Create a new image and try to use it if cached
            const dragImage = new Image();
            dragImage.src = post.image_url;
            
            // If image is cached/complete, use it immediately
            if (dragImage.complete && dragImage.naturalWidth > 0) {
              dragImage.style.width = '80px';
              dragImage.style.height = '80px';
              dragImage.style.objectFit = 'cover';
              dragImage.style.borderRadius = '8px';
              dragImage.style.border = '2px solid #3B82F6';
              dragImage.style.boxShadow = '0 4px 6px rgba(0, 0, 0, 0.1)';
              dragImage.style.position = 'absolute';
              dragImage.style.top = '-9999px';
              dragImage.style.left = '-9999px';
              dragImage.style.zIndex = '10000';
              document.body.appendChild(dragImage);
              
              e.dataTransfer.setDragImage(dragImage, 40, 40);
              
              setTimeout(() => {
                if (document.body.contains(dragImage)) {
                  document.body.removeChild(dragImage);
                }
              }, 0);
            }
            // If not cached, we can't show it (browser limitation)
            // The default drag image will be used
          }
        }
      }
    } catch (error) {
      console.log('Could not set custom drag image:', error);
      // Continue with default drag behavior if custom image fails
    }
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

  // Helper function to get available dates for the dropdown (next 30 days)
  const getAvailableDates = () => {
    const dates = [];
    const today = new Date();
    for (let i = 0; i < 30; i++) {
      const date = new Date(today);
      date.setDate(today.getDate() + i);
      dates.push(date.toLocaleDateString('en-CA'));
    }
    return dates;
  };

  // Helper function to handle date changes
  const handleDateChange = async (post: Post, newDate: string) => {
    try {
      // Add to moving state
      setMovingPostId(post.id);
      
      console.log('Moving post to new date:', newDate);
      
      // Optimistic update - move the post immediately in local state
      const oldDate = post.scheduled_date;
      if (oldDate && scheduledPosts[oldDate]) {
        setScheduledPosts(prev => {
          const newPosts = { ...prev };
          
          // Remove from old date
          newPosts[oldDate] = newPosts[oldDate].filter(p => p.id !== post.id);
          
          // Add to new date
          if (!newPosts[newDate]) {
            newPosts[newDate] = [];
          }
          newPosts[newDate] = [...newPosts[newDate], {
            ...post,
            scheduled_date: newDate
          }];
          
          return newPosts;
        });
      }
      
      // Update in database
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          postId: post.id,
          scheduledDate: newDate,
          clientId: clientId
        }),
      });
      
      if (!response.ok) {
        throw new Error('Failed to update post date');
      }
      
      console.log('Successfully updated post date');
      
    } catch (error) {
      console.error('Error updating post date:', error);
      
      // Revert optimistic update on error
      const oldDate = post.scheduled_date;
      if (oldDate && scheduledPosts[oldDate]) {
        setScheduledPosts(prev => {
          const newPosts = { ...prev };
          
          // Remove from new date
          if (newPosts[newDate]) {
            newPosts[newDate] = newPosts[newDate].filter(p => p.id !== post.id);
          }
          
          // Add back to old date
          if (!newPosts[oldDate]) {
            newPosts[oldDate] = [];
          }
          newPosts[oldDate] = [...newPosts[oldDate], post];
          
          return newPosts;
        });
      }
      
      alert('Failed to update post date. Please try again.');
    } finally {
      setMovingPostId(null);
    }
  };

  // Resolves to an error message, or null once saved
  const handleEditScheduledPost = async (post: Post, newTime: string): Promise<string | null> => {
    if (!newTime || newTime === post.scheduled_time?.slice(0, 5)) return null;
    
    try {
      // Add to editing time state
      setEditingTimePostIds(prev => new Set([...prev, post.id]));
      
      console.log('Updating post time to:', newTime);
      
      // Convert 12-hour format back to 24-hour format for database storage
      let timeToSave = newTime;
      if (newTime.includes('AM') || newTime.includes('PM')) {
        const [timePart, ampm] = newTime.split(' ');
        const [hours, minutes] = timePart.split(':');
        let hour24 = parseInt(hours);
        
        if (ampm === 'AM' && hour24 === 12) {
          hour24 = 0;
        } else if (ampm === 'PM' && hour24 !== 12) {
          hour24 += 12;
        }
        
        timeToSave = `${hour24.toString().padStart(2, '0')}:${minutes}:00`;
      } else {
        timeToSave = newTime + ':00';
      }
      
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json' 
        },
        body: JSON.stringify({
          postId: post.id,
          updates: {
            scheduled_time: timeToSave
          }
        })
      });
      
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to update');
      }
      
      // Update local state instead of refreshing entire calendar
      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p => 
            p.id === post.id 
              ? { ...p, scheduled_time: timeToSave }
              : p
          );
        });
        return updated;
      });
      setPostDetailModal(prev => (prev && prev.id === post.id ? { ...prev, scheduled_time: timeToSave } : prev));
      return null;
    } catch (error) {
      console.error('Error updating post:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setError(`Failed to update time: ${errorMessage}`);
      return errorMessage;
    } finally {
      // Remove from editing time state
      setEditingTimePostIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(post.id);
        return newSet;
      });
    }
  };

  const handleUpdateTargetPlatforms = async (postId: string, platforms: string[]): Promise<boolean> => {
    try {
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ postId, updates: { target_platforms: platforms } })
      });
      if (!response.ok) throw new Error(`Failed to update platforms (${response.status})`);

      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p => (p.id === postId ? { ...p, target_platforms: platforms } : p));
        });
        return updated;
      });
      return true;
    } catch (error) {
      console.error('Error updating target platforms:', error);
      return false;
    }
  };

  const handleUpdateCaption = async (post: Post, newCaption: string): Promise<boolean> => {
    if (newCaption === post.caption) return true;

    try {
      // Add to saving caption state
      setSavingCaptionPostIds(prev => new Set([...prev, post.id]));

      console.log('Updating post caption:', { postId: post.id, captionLength: newCaption.length });

      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json' 
        },
        body: JSON.stringify({
          postId: post.id,
          updates: {
            caption: newCaption
          }
        })
      });

      if (!response.ok) {
        throw new Error('Failed to update caption');
      }

      // Update local state
      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p => 
            p.id === post.id 
              ? { ...p, caption: newCaption }
              : p
          );
        });
        return updated;
      });

      console.log('Caption updated successfully');
      return true;
    } catch (error) {
      console.error('Error updating caption:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setError(`Failed to update caption: ${errorMessage}`);
      return false;
    } finally {
      // Remove from saving caption state
      setSavingCaptionPostIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(post.id);
        return newSet;
      });
    }
  };

  // Save a post's photos after one was edited in the image editor (from its detail modal).
  const handleUpdatePostMedia = async (postId: string, mediaUrls: string[]): Promise<boolean> => {
    const imageUrl = mediaUrls[0] ?? null;
    const multi = mediaUrls.length > 1 ? mediaUrls : null;
    try {
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, updates: { image_url: imageUrl, media_urls: multi } }),
      });
      if (!response.ok) throw new Error(`Failed to update image (${response.status})`);

      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p =>
            p.id === postId ? { ...p, image_url: imageUrl ?? p.image_url, media_urls: multi } as typeof p : p
          );
        });
        return updated;
      });
      return true;
    } catch (error) {
      console.error('Error updating post image:', error);
      return false;
    }
  };

  // Set or clear ("pending") a post's approval status from its detail modal.
  const handleSetApprovalStatus = async (
    postId: string,
    status: 'pending' | 'approved' | 'needs_attention' | 'rejected'
  ): Promise<boolean> => {
    try {
      const accessToken = requireAccessToken();
      const response = await fetch(`/api/posts/${postId}/approval-status`, {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ post_type: 'calendar_scheduled', approval_status: status }),
      });
      if (!response.ok) throw new Error(`Failed to update status (${response.status})`);

      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p =>
            p.id === postId
              ? {
                  ...p,
                  approval_status: status,
                  needs_attention: status === 'needs_attention',
                  ...(status === 'pending' ? { client_feedback: undefined } : {}),
                }
              : p
          );
        });
        return updated;
      });
      return true;
    } catch (error) {
      console.error('Error updating approval status:', error);
      return false;
    }
  };

  const handleResubmitPost = async (postId: string): Promise<boolean> => {
    try {
      setResubmittingPostIds(prev => new Set([...prev, postId]));

      const accessToken = requireAccessToken();
      const response = await fetch(`/api/posts/${postId}/resubmit`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ post_type: 'calendar_scheduled' })
      });

      if (!response.ok) {
        throw new Error('Failed to resubmit post');
      }

      // Update local state
      setScheduledPosts(prevScheduled => {
        const updated = { ...prevScheduled };
        Object.keys(updated).forEach(date => {
          updated[date] = updated[date].map(p =>
            p.id === postId
              ? { ...p, approval_status: 'pending', needs_attention: false, client_feedback: undefined }
              : p
          );
        });
        return updated;
      });

      return true;
    } catch (error) {
      console.error('Error resubmitting post:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setError(`Failed to resubmit post: ${errorMessage}`);
      return false;
    } finally {
      setResubmittingPostIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(postId);
        return newSet;
      });
    }
  };

  const handleDrop = async (e: React.DragEvent, weekIndex: number, dayIndex: number) => {
    e.preventDefault();
    const postData = e.dataTransfer.getData('post');
    if (!postData) return;
    
    const post = JSON.parse(postData);
    const weekStart = getWeeksToDisplay()[weekIndex];
    const targetDate = new Date(weekStart);
    targetDate.setDate(weekStart.getDate() + dayIndex);
    
    const time = '12:00'; // Default to noon, will add proper time picker later
    
    // Set loading state for this specific post
    setMovingPostId(post.id);
    
    // STEP 1: Log what the user actually selected
    console.log('📅 STEP 1 - USER SELECTION:');
    console.log('  - Week index:', weekIndex);
    console.log('  - Day index:', dayIndex);
    console.log('  - Week start:', weekStart);
    console.log('  - Target date object:', targetDate);
    console.log('  - Target date ISO:', targetDate.toISOString());
    console.log('  - Target date local string:', targetDate.toLocaleString());
    console.log('  - Target date local date string:', targetDate.toLocaleDateString());
    console.log('  - Target date local time string:', targetDate.toLocaleTimeString());
    console.log('  - Default time:', time);
    
    const scheduledDate = targetDate.toLocaleDateString('en-CA'); // Keeps local timezone
    const scheduledTime = time + ':00';
    
    console.log('📅 STEP 2 - FORMATTED VALUES:');
    console.log('  - scheduled_date:', scheduledDate);
    console.log('  - scheduled_time:', scheduledTime);
    console.log('  - Combined datetime:', `${scheduledDate}T${scheduledTime}`);
    
    try {
      // Just move to scheduled table for planning
      const requestBody = {
        unscheduledId: post.id,
        scheduledPost: {
          project_id: post.project_id, // Preserve the project_id from the unscheduled post
          client_id: clientId,
          caption: post.caption,
          image_url: post.image_url,
          media_urls: post.media_urls ?? null,
          post_notes: post.post_notes,
          scheduled_date: scheduledDate,
          scheduled_time: scheduledTime
        }
      };
      
      console.log('📅 STEP 3 - API REQUEST BODY:');
      console.log('  - Request body keys:', Object.keys(requestBody));
      
      console.log('📅 STEP 4 - SENDING REQUEST TO /api/calendar/scheduled:');
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json' 
        },
        body: JSON.stringify(requestBody)
      });
      
      console.log('📅 STEP 5 - API RESPONSE:');
      console.log('  - Response status:', response.status);
      console.log('  - Response ok:', response.ok);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ API Error Response:', errorText);
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }
      
      const responseData = await response.json();
      console.log('✅ STEP 6 - SUCCESSFUL RESPONSE:');
      console.log('  - Response keys:', Object.keys(responseData));
      
      // Update posts locally instead of refreshing entire calendar
      console.log('📅 STEP 7 - UPDATING POSTS LOCALLY:');
      
      // Remove from unscheduled posts (projectPosts contains the unscheduled posts)
      setProjectPosts(prevPosts => prevPosts.filter(p => p.id !== post.id));
      
      // Add to scheduled posts for the target date
      const newScheduledPost = {
        ...post,
        id: responseData.post.id,
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime
      };
      
      setScheduledPosts(prevScheduled => ({
        ...prevScheduled,
        [scheduledDate]: [...(prevScheduled[scheduledDate] || []), newScheduledPost]
      }));
      
    } catch (error) {
      console.error('❌ DRAG & DROP ERROR:');
      console.error('  - Error type:', typeof error);
      
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : 'No stack trace';
      
      console.error('  - Error message:', errorMessage);
      console.error('  - Error stack:', errorStack);
      
      setError(`Failed to plan post: ${errorMessage}`);
    } finally {
      // Clear loading state for this post
      setMovingPostId(null);
    }
  };

  const handleMovePost = async (e: React.DragEvent, weekIndex: number, dayIndex: number) => {
    e.preventDefault();
    const postData = e.dataTransfer.getData('scheduledPost');
    if (!postData) return;
    
    const post: Post = JSON.parse(postData);
    
    const weekStart = getWeeksToDisplay()[weekIndex];
    const newDate = new Date(weekStart);
    newDate.setDate(weekStart.getDate() + dayIndex);
    
    // Set loading state for this specific post
    setMovingPostId(post.id);
    
    try {
      const accessToken = requireAccessToken();
      await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json' 
        },
        body: JSON.stringify({
          postId: post.id,
          updates: {
            scheduled_date: newDate.toLocaleDateString('en-CA') // Keeps local timezone
          }
        })
      });
      
      // Update the post in local state instead of refetching all posts
      const oldDateKey = post.scheduled_date;
      const newDateKey = newDate.toLocaleDateString('en-CA');
      
      setScheduledPosts(prev => {
        const updated = { ...prev };
        
        // Remove from old date
        if (oldDateKey && updated[oldDateKey]) {
          updated[oldDateKey] = updated[oldDateKey].filter(p => p.id !== post.id);
          if (updated[oldDateKey].length === 0) {
            delete updated[oldDateKey];
          }
        }
        
        // Add to new date
        if (!updated[newDateKey]) {
          updated[newDateKey] = [];
        }
        updated[newDateKey].push({
          ...post,
          scheduled_date: newDateKey
        });
        
        return updated;
      });
      
    } catch (error) {
      console.error('Error moving post:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setError(`Failed to move post: ${errorMessage}`);
    } finally {
      // Clear loading state for this post
      setMovingPostId(null);
    }
  };

  // Shared by both drop paths: dropping an unscheduled photo directly onto an existing card
  // (dateKey known already), and dropping it onto the "+" button then confirming a day+time
  // via QuickScheduleDayTimePicker.
  const scheduleUnscheduledPost = async (post: Post, dateKey: string, time: string) => {
    const scheduledDate = dateKey;
    const scheduledTime = time.length === 5 ? `${time}:00` : time;

    setMovingPostId(post.id);
    try {
      const requestBody = {
        unscheduledId: post.id,
        scheduledPost: {
          project_id: post.project_id,
          client_id: clientId,
          caption: post.caption,
          image_url: post.image_url,
          media_urls: post.media_urls ?? null,
          post_notes: post.post_notes,
          scheduled_date: scheduledDate,
          scheduled_time: scheduledTime
        }
      };

      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }

      const responseData = await response.json();

      setProjectPosts(prevPosts => prevPosts.filter(p => p.id !== post.id));

      const newScheduledPost: Post = {
        ...post,
        id: responseData.post.id,
        post_type: post.post_type || 'post',
        scheduled_date: scheduledDate,
        scheduled_time: scheduledTime
      };

      setScheduledPosts(prevScheduled => ({
        ...prevScheduled,
        [scheduledDate]: [...(prevScheduled[scheduledDate] || []), newScheduledPost]
      }));
    } catch (error) {
      console.error('Error dropping post:', error);
      setError(error instanceof Error ? error.message : 'Failed to plan post');
    } finally {
      setMovingPostId(null);
    }
  };

  const handleColumnPostMove = async (postKey: string, newDate: string) => {
    const firstHyphenIndex = postKey.indexOf('-');
    if (firstHyphenIndex === -1) return;
    const postType = postKey.substring(0, firstHyphenIndex);
    const postId = postKey.substring(firstHyphenIndex + 1);

    let postToMove: Post | null = null;
    let oldDateKey: string | null = null;
    Object.entries(scheduledPosts).forEach(([dateKey, posts]) => {
      const found = posts.find(p => p.id === postId && (p.post_type || 'post') === postType);
      if (found) { postToMove = found; oldDateKey = dateKey; }
    });
    if (!postToMove || !oldDateKey) return;

    setMovingPostId((postToMove as Post).id);
    try {
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: (postToMove as Post).id, updates: { scheduled_date: newDate } }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Failed to move post (${response.status})`);
      }
      setScheduledPosts(prev => {
        const updated = { ...prev };
        if (updated[oldDateKey!]) {
          updated[oldDateKey!] = updated[oldDateKey!].filter(
            p => !(p.id === (postToMove as Post).id && (p.post_type || 'post') === ((postToMove as Post).post_type || 'post'))
          );
          if (updated[oldDateKey!].length === 0) delete updated[oldDateKey!];
        }
        updated[newDate] = [...(updated[newDate] || []), { ...(postToMove as Post), post_type: (postToMove as Post).post_type || 'post', scheduled_date: newDate }];
        return updated;
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Failed to move post');
    } finally {
      setMovingPostId(null);
    }
  };

  // Looks up an already-scheduled post by id (regardless of week) and re-opens the quick-schedule
  // day picker for it — used when a post is dragged into a different week's empty space/"Add post"
  // button, where dnd-kit knows the target week but not which day the user wants within it.
  const handlePostMoveToWeek = (postKey: string, weekStart: Date) => {
    const firstHyphenIndex = postKey.indexOf('-');
    if (firstHyphenIndex === -1) return;
    const postType = postKey.substring(0, firstHyphenIndex);
    const postId = postKey.substring(firstHyphenIndex + 1);

    let found: Post | null = null;
    Object.values(scheduledPosts).forEach(posts => {
      const match = posts.find(p => p.id === postId && (p.post_type || 'post') === postType);
      if (match) found = match;
    });
    if (!found) return;
    setQuickSchedule({ weekStart, post: found, mode: 'move' });
  };

  // Changes only the day-of-week for an already-scheduled post, keeping its time — used by the
  // post detail modal's inline day picker (choosing another day within the post's current week).
  // Moves the post on the board straight away and puts it back if the save fails
  const handleChangePostDate = async (postId: string, newDateKey: string): Promise<boolean> => {
    let postToMove: Post | null = null;
    let oldDateKey: string | null = null;
    Object.entries(scheduledPosts).forEach(([dateKey, posts]) => {
      const found = posts.find(p => p.id === postId);
      if (found) { postToMove = found; oldDateKey = dateKey; }
    });
    if (!postToMove || !oldDateKey || oldDateKey === newDateKey) return false;
    const original: Post = postToMove;
    const fromKey: string = oldDateKey;

    const movePost = (from: string, to: string, post: Post) => {
      setScheduledPosts(prev => {
        const updated = { ...prev };
        if (updated[from]) {
          updated[from] = updated[from].filter(p => p.id !== postId);
          if (updated[from].length === 0) delete updated[from];
        }
        updated[to] = [...(updated[to] || []), post];
        return updated;
      });
    };

    movePost(fromKey, newDateKey, { ...original, scheduled_date: newDateKey });

    try {
      const accessToken = requireAccessToken();
      const response = await fetch('/api/calendar/scheduled', {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, updates: { scheduled_date: newDateKey } }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Failed to update date: ${response.statusText}`);
      }
      return true;
    } catch (error) {
      movePost(newDateKey, fromKey, original);
      setError(error instanceof Error ? error.message : 'Failed to update date');
      return false;
    }
  };

  const handleBulkDelete = async () => {
    if (!confirm(`Delete ${selectedPosts.size} posts?`)) return;
    
    // Set loading state for delete operation
    setIsDeleting(true);
    
    const toDelete = Array.from(selectedPosts);
    const allPosts = Object.values(scheduledPosts).flat();
    
    // Set individual loading states for posts being deleted
    setDeletingPostIds(new Set(toDelete));
    
    // Process all deletions with Promise.all for better handling
    let accessToken: string;
    try {
      accessToken = requireAccessToken();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentication required. Please refresh the page and sign in again.';
      alert(message);
      setIsDeleting(false);
      setDeletingPostIds(new Set());
      return;
    }

    const deletePromises = toDelete.map(async (postId) => {
      try {
        const post = allPosts.find(p => p.id === postId);
        
        console.log(`🗑️ Deleting post ${postId}:`, {
          hasLatePostId: !!post?.late_post_id,
          latePostId: post?.late_post_id,
          caption: post?.caption?.substring(0, 50)
        });
        
        // The server removes it from Zernio (LATE) too
        // Delete from database
        console.log(`🗄️ Deleting post ${postId} from database...`);
        const dbResponse = await fetch('/api/calendar/scheduled', {
          method: 'DELETE',
          headers: { 
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json' 
          },
          body: JSON.stringify({ postId: postId })
        });
        
        if (!dbResponse.ok) {
          const dbError = await dbResponse.json().catch(() => ({}));
          console.error(`❌ Failed to delete post:`, dbError);
          throw new Error(dbError.error || `Failed to delete post (${dbResponse.status})`);
        }
        
        console.log(`✅ Successfully deleted post ${postId} from database`);
        return { success: true, postId };
      } catch (error) {
        console.error(`💥 Error deleting ${postId}:`, error);
        return { success: false, postId, error: error instanceof Error ? error.message : 'Unknown error' };
      }
    });
    
    // Wait for all deletions to complete
    const results = await Promise.all(deletePromises);
    
    const failed = results.filter(r => !r.success);
    const succeeded = results.filter(r => r.success);
    
    // Update scheduled posts locally instead of refreshing entire calendar
    setScheduledPosts(prevScheduled => {
      const updated = { ...prevScheduled };
      Object.keys(updated).forEach(date => {
        updated[date] = updated[date].filter(post => !succeeded.some(s => s.postId === post.id));
      });
      return updated;
    });
    
    // Clear loading states
    setIsDeleting(false);
    setDeletingPostIds(new Set());
    
    if (failed.length > 0) {
      alert(`Deleted ${succeeded.length} posts. Failed to delete ${failed.length} posts.`);
    } else {
      alert(`Successfully deleted ${succeeded.length} posts`);
    }
  };

  const handleDeleteScheduledPost = async (post: Post) => {
    const confirmMessage = 'Are you sure you want to delete this scheduled post? This action cannot be undone.';
    if (!confirm(confirmMessage)) {
      return;
    }

    setDeletingPostIds(prev => {
      const next = new Set(prev);
      next.add(post.id);
      return next;
    });

    try {
      const accessToken = requireAccessToken();

      // The server removes it from Zernio (LATE) too
      const response = await fetch('/api/calendar/scheduled', {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ postId: post.id }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Failed to delete post (${response.status})`);
      }

      setScheduledPosts(prev => {
        const updated = { ...prev };
        Object.keys(updated).forEach(dateKey => {
          updated[dateKey] = updated[dateKey].filter(p => p.id !== post.id);
          if (updated[dateKey].length === 0) {
            delete updated[dateKey];
          }
        });
        return updated;
      });

      setSelectedPosts(prev => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
    } catch (error) {
      console.error('Error deleting scheduled post:', error);
      alert(`Failed to delete post: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setDeletingPostIds(prev => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
    }
  };

  const handleDuplicatePost = async (post: Post) => {
    setDuplicatingPostIds(prev => {
      const next = new Set(prev);
      next.add(post.id);
      return next;
    });

    try {
      const accessToken = requireAccessToken();

      const response = await fetch('/api/posts/duplicate', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ postId: post.id }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || `Failed to duplicate post (${response.status})`);
      }

      const data = await response.json();
      
      // Add the duplicated post to the unscheduled posts list (left sidebar)
      if (data.post) {
        setProjectPosts(prev => [...prev, {
          id: data.post.id,
          project_id: data.post.project_id,
          caption: data.post.caption,
          image_url: data.post.image_url,
          post_notes: data.post.post_notes || '',
          scheduled_time: null,
          status: 'draft',
        }]);
      }

      alert('Post duplicated! Check the unscheduled posts section.');
    } catch (error) {
      console.error('Error duplicating post:', error);
      alert(`Failed to duplicate post: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setDuplicatingPostIds(prev => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
    }
  };

  const handleDeleteClientUpload = async (upload: ClientUpload) => {
    if (!confirm('Are you sure you want to delete this client upload? This action cannot be undone.')) {
      return;
    }

    setDeletingUploadIds(prev => {
      const next = new Set(prev);
      next.add(upload.id);
      return next;
    });

    try {
      const accessToken = requireAccessToken();

      const response = await fetch(`/api/clients/${clientId}/uploads/${upload.id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        let errorMessage = `Failed to delete upload (${response.status})`;
        try {
          const data = await response.json();
          errorMessage = data.error || errorMessage;
        } catch {
          // ignore JSON parse errors
        }
        throw new Error(errorMessage);
      }

      setClientUploads(prev => {
        const updated = { ...prev };
        Object.keys(updated).forEach(dateKey => {
          updated[dateKey] = updated[dateKey].filter(item => item.id !== upload.id);
          if (updated[dateKey].length === 0) {
            delete updated[dateKey];
          }
        });
        return updated;
      });
    } catch (error) {
      console.error('Error deleting client upload:', error);
      alert(`Failed to delete upload: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setDeletingUploadIds(prev => {
        const next = new Set(prev);
        next.delete(upload.id);
        return next;
      });
    }
  };

  const handleDeleteUnscheduledPost = async (postId: string) => {
    try {
      // Add to deleting state
      setDeletingUnscheduledPostIds(prev => new Set([...prev, postId]));
      
      console.log(`🗑️ Deleting unscheduled post: ${postId}`);
      
        const accessToken = requireAccessToken();

        const response = await fetch(`/api/calendar/unscheduled?postId=${postId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
      });
      
      if (!response.ok) {
        throw new Error(`Failed to delete post: ${response.status}`);
      }
      
      // Remove from local state
      setProjectPosts(prevPosts => prevPosts.filter(p => p.id !== postId));
      
      console.log(`✅ Successfully deleted unscheduled post: ${postId}`);
      
    } catch (error) {
      console.error(`❌ Error deleting unscheduled post ${postId}:`, error);
      alert(`Failed to delete post: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      // Remove from deleting state
      setDeletingUnscheduledPostIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(postId);
        return newSet;
      });
    }
  };

  // Unified post selection handlers
  const handleTogglePostSelection = (postId: string) => {
    setSelectedPosts(prev => {
      const newSet = new Set(prev);
      if (newSet.has(postId)) {
        newSet.delete(postId);
      } else {
        newSet.add(postId);
      }
      return newSet;
    });
  };

  const handleSelectAllPosts = () => {
    const allPostIds = new Set<string>();
    
    // Add all scheduled posts from calendar
    Object.values(scheduledPosts).forEach(weekPosts => {
      weekPosts.forEach(post => allPostIds.add(post.id));
    });
    
    setSelectedPosts(allPostIds);
  };

  const handleDeselectAllPosts = () => {
    setSelectedPosts(new Set());
  };

  const handleDeleteSelectedPosts = async () => {
    if (selectedPosts.size === 0) return;
    
    const confirmMessage = `Are you sure you want to delete ${selectedPosts.size} post${selectedPosts.size > 1 ? 's' : ''}? This action cannot be undone.`;
    if (!confirm(confirmMessage)) return;
    
    setDeletingPostIds(new Set(selectedPosts));
    
    try {
      const accessToken = requireAccessToken();
      const deletePromises = Array.from(selectedPosts).map(async (postId) => {
        const response = await fetch(`/api/calendar/scheduled/${postId}`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        });
        
        if (!response.ok) {
          throw new Error(`Failed to delete post ${postId}`);
        }
        
        return { postId, success: true };
      });
      
      const results = await Promise.allSettled(deletePromises);
      const successful = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.filter(r => r.status === 'rejected').length;
      
      if (successful > 0) {
        // Update scheduled posts locally
        setScheduledPosts(prevScheduled => {
          const updated = { ...prevScheduled };
          Object.keys(updated).forEach(date => {
            updated[date] = updated[date].filter(post => !selectedPosts.has(post.id));
          });
          return updated;
        });
        
        console.log(`✅ Successfully deleted ${successful} post${successful > 1 ? 's' : ''}`);
      }
      
      if (failed > 0) {
        console.error(`❌ Failed to delete ${failed} post${failed > 1 ? 's' : ''}`);
        alert(`Failed to delete ${failed} post${failed > 1 ? 's' : ''}. Please try again.`);
      }
      
    } catch (error) {
      console.error('Error deleting posts:', error);
      alert('An error occurred while deleting posts. Please try again.');
    } finally {
      setDeletingPostIds(new Set());
      setSelectedPosts(new Set());
    }
  };

  // Schedules the selected posts — or just `postIds` (e.g. one post from its detail modal) —
  // to every account in `accounts` at once: one Zernio post per calendar post, sent to all
  // of them (Facebook + Instagram together). Resolves true if at least one post went out.
  const handleScheduleToAccounts = async (accounts: ConnectedAccount[], postIds?: string[]): Promise<boolean> => {
    const idsToSchedule = postIds ? new Set(postIds) : selectedPosts;
    if (idsToSchedule.size === 0 || accounts.length === 0) return false;
    const accountLabel = (account: ConnectedAccount) =>
      `${platformName(account.platform)}${accountFullName(account) ? ` (${accountFullName(account)})` : ''}`;
    
    const allScheduledPosts = Object.values(scheduledPosts).flat();
    const postsToSchedule = allScheduledPosts.filter(p => idsToSchedule.has(p.id));
    
    // Validate that all posts have captions
    console.log('🔍 Pre-scheduling validation:', {
      postsToScheduleCount: postsToSchedule.length,
      postsToSchedule: postsToSchedule.map(p => ({
        id: p.id,
        caption: p.caption,
        captionType: typeof p.caption,
        captionLength: p.caption?.length,
        trimmedCaption: p.caption?.trim(),
        hasCaption: !!p.caption,
        captionIsEmpty: !p.caption || p.caption.trim() === ''
      }))
    });
    
    const postsWithoutCaptions = postsToSchedule.filter(post => {
      const currentCaption = editingCaptions[post.id] || post.caption || '';
      return currentCaption.trim().length === 0;
    });
    console.log('🔍 Posts without captions:', postsWithoutCaptions.length, postsWithoutCaptions);
    
    if (postsWithoutCaptions.length > 0) {
      alert(`Cannot schedule posts: ${postsWithoutCaptions.length} post(s) are missing captions. Please add captions before scheduling.`);
      return false;
    }

    // Instagram/TikTok/YouTube need a photo or video: say so before anything is sent
    const mediaAccounts = accounts.filter(a => MEDIA_REQUIRED_PLATFORMS.includes(String(a.platform).toLowerCase()));
    const textOnlyPosts = postsToSchedule.filter(p => !p.image_url);
    if (mediaAccounts.length > 0 && textOnlyPosts.length > 0) {
      alert(
        `${mediaAccounts.map(accountLabel).join(', ')} ${mediaAccounts.length > 1 ? 'need' : 'needs'} a photo or video, and ${
          textOnlyPosts.length === 1 ? 'this post is' : `${textOnlyPosts.length} of these posts are`
        } text-only. Add media, or untick ${mediaAccounts.length > 1 ? 'those accounts' : 'that account'}.`
      );
      return false;
    }
    
    const target = accounts.map(accountLabel).join(' + ');
    const confirmed = confirm(
      idsToSchedule.size === 1
        ? `Schedule this post to ${target}?`
        : `Schedule ${idsToSchedule.size} posts to ${target}?`
    );
    if (!confirmed) return false;

    let accessToken: string;
    try {
      accessToken = requireAccessToken();
    } catch (error) {
      console.error('Failed to retrieve access token before scheduling:', error);
      const message =
        error instanceof Error
          ? error.message
          : 'Authentication required. Please refresh the page and sign in again.';
      alert(message);
      return false;
    }
    
    // Set loading state for these accounts
    setSchedulingAccountIds(new Set(accounts.map(a => a._id)));
    
    // Add all posts to scheduling state
    setSchedulingPostIds(new Set(postsToSchedule.map(p => p.id)));
    
    let successCount = 0;
    let failCount = 0;
    const conflictMessages: string[] = [];
    // Reasons per post/account, shown in the summary so a failure is never a bare count
    const failureMessages: string[] = [];
    
    for (const post of postsToSchedule) {
      try {
        console.log(`Scheduling post ${successCount + failCount + 1} of ${postsToSchedule.length}`);
        
        // Debug the image_url field (safe logging)
        console.log('🔍 DEBUG - Post image_url details:', {
          postId: post.id,
          hasImageUrl: !!post.image_url,
          imageUrlType: typeof post.image_url,
          imageUrlLength: post.image_url?.length || 0,
          isBase64: post.image_url?.startsWith('data:image'),
          isBlob: post.image_url?.startsWith('blob:'),
          isUrl: post.image_url?.startsWith('http')
        });
        
        // No image = a text-only post (e.g. copy + an article link) — schedule it without media
        let lateMediaUrl: string | null = null;
        let lateMediaType: 'image' | 'video' | undefined;

        if (post.image_url) {
          // Use image_url directly from database - no need for blob URL conversion
          console.log('Using image from database...');
          const base64Image = post.image_url;
        
          // Check if we still have a blob URL (this shouldn't happen with the updated system)
          if (base64Image.startsWith('blob:')) {
            console.error('❌ ERROR: Found blob URL in database image_url field!');
            console.error('This suggests the post was created before the image_url fix was implemented.');
            throw new Error('Post contains invalid blob URL. Please recreate this post from Content Suite.');
          }

          // Additional debugging for image data
          console.log('🔍 Image data analysis:');
          console.log('  - Type:', typeof base64Image);
          console.log('  - Length:', base64Image.length);
          console.log('  - Starts with data:', base64Image.startsWith('data:'));
          console.log('  - Starts with data:image:', base64Image.startsWith('data:image'));
          console.log('  - First 100 chars:', base64Image.substring(0, 100));
          console.log('  - Last 50 chars:', base64Image.substring(base64Image.length - 50));

          // Step 1: Upload image to LATE
          console.log('Uploading image to LATE...');
          console.log('Image URL type:', typeof base64Image);
          console.log('Image size in bytes:', base64Image?.length || 0);

          const mediaResponse = await fetch('/api/late/upload-media', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`
            },
            body: JSON.stringify({ imageBlob: base64Image })
          });

          console.log('Media upload response status:', mediaResponse.status);

          if (!mediaResponse.ok) {
            const errorText = await mediaResponse.text();
            console.error('Media upload error:', mediaResponse.status, errorText);
            // A crashed or refused request comes back as an HTML page or plain text, not JSON
            let reason: string;
            try {
              const errorBody = JSON.parse(errorText);
              reason = [errorBody?.error, errorBody?.details].filter(Boolean).join(': ') || `error ${mediaResponse.status}`;
            } catch {
              reason =
                mediaResponse.status === 413
                  ? 'the photo or video is too large to send'
                  : `the server couldn't process this photo or video (error ${mediaResponse.status})`;
            }
            throw new Error(`Media upload failed: ${reason}`);
          }
        
          const mediaResponseData = await mediaResponse.json();
          console.log('🔍 Media upload response data:', JSON.stringify(mediaResponseData, null, 2));
        
          lateMediaUrl = mediaResponseData.lateMediaUrl;
          lateMediaType = mediaResponseData.mediaType;
          console.log('🔍 Extracted lateMediaUrl:', lateMediaUrl);
        
          if (!lateMediaUrl) {
            console.error('❌ ERROR: lateMediaUrl is missing or undefined!');
            console.error('Media response data:', mediaResponseData);
            throw new Error('Failed to get media URL from LATE API');
          }
        
        }

        // Step 2: Schedule via LATE
        const scheduledDateTime = `${post.scheduled_date}T${post.scheduled_time}`;
        const finalCaption = editingCaptions[post.id] || post.caption || '';
        
        console.log('🚀 STEP 4 - LATE API SCHEDULING:');
        console.log('  - Post from database:');
        console.log('    - scheduled_date:', post.scheduled_date);
        console.log('    - scheduled_time:', post.scheduled_time);
        console.log('    - original caption:', post.caption);
        console.log('    - edited caption:', editingCaptions[post.id]);
        console.log('    - final caption:', finalCaption);
        console.log('    - caption type:', typeof finalCaption);
        console.log('    - caption length:', finalCaption?.length);
        console.log('  - Combined scheduledDateTime:', scheduledDateTime);
        console.log('  - Post ID:', post.id);
        console.log('  - Accounts:', accounts.map(a => a.platform));
        console.log('  - Client ID:', clientId);
        const lateRequestBody = {
          postId: post.id,
          caption: finalCaption,
          lateMediaUrl: lateMediaUrl,
          mediaType: lateMediaType,
          scheduledDateTime: scheduledDateTime,
          selectedAccounts: accounts,
          clientId: clientId,
          // The copy this calendar loaded; the server refuses if it has changed since
          expectedCaption: post.caption ?? ''
        };
        
        console.log('🚀 STEP 5 - LATE API REQUEST BODY:');
        console.log('  - Request body keys:', Object.keys(lateRequestBody));
        
        // Waits (and asks again) while Zernio compresses an oversized video for Instagram
        const response = await postToSchedule(lateRequestBody, accessToken, {
          onWaiting: (info) => setMediaPreparingMessage(info.message),
        }).finally(() => setMediaPreparingMessage(null));
        
        if (!response.ok) {
          if (response.status === 403) {
            const errorBody = await response.json().catch(() => null);
            const errorMessage =
              errorBody?.error ||
              'Social media posting is not available on the free plan. Please upgrade to post to social media.';
            setPlanRestrictionMessage(errorMessage);
            setShowPlanRestrictionDialog(true);
            setSchedulingAccountIds(new Set());
            setSchedulingPostIds(new Set());
            if (!postIds) setSelectedPosts(new Set());
            return false;
          }

          if (response.status === 409) {
            // Someone changed the caption after this calendar loaded it: show the latest
            // copy and don't post the old one
            const conflict = await response.json().catch(() => null);
            if (conflict?.code === 'caption_changed' && typeof conflict.currentCaption === 'string') {
              setScheduledPosts(prevScheduled => {
                const updated = { ...prevScheduled };
                Object.keys(updated).forEach(date => {
                  updated[date] = updated[date].map(p =>
                    p.id === post.id ? { ...p, caption: conflict.currentCaption, caption_version: conflict.captionVersion ?? p.caption_version } : p
                  );
                });
                return updated;
              });
              setPostDetailModal(prev => (prev && prev.id === post.id ? { ...prev, caption: conflict.currentCaption } : prev));
              setEditingCaptions(prev => {
                if (!(post.id in prev)) return prev;
                const next = { ...prev };
                delete next[post.id];
                return next;
              });
            }
            conflictMessages.push(conflict?.error || 'Not posted: the caption changed since the calendar loaded it.');
            throw new Error(conflict?.error || 'Caption changed');
          }

          const errorBody = await response.json().catch(() => null);
          console.error('Schedule API error:', response.status, errorBody);
          throw new Error(errorBody?.error || `Schedule failed (${response.status})`);
        }
        
        const result = await response.json();
        // Platforms publish independently: Zernio may take some accounts and not others
        const failedAccounts: Array<{ name: string; platform: string; error: string }> = result.failedPlatforms ?? [];
        for (const failed of failedAccounts) {
          failureMessages.push(`“${finalCaption.slice(0, 40)}…” → ${failed.name} (${platformName(failed.platform)}): ${failed.error}`);
        }
        const latePostId = result.latePostId || result.late_post_id || result.id;
        
        if (latePostId) {
          // The schedule route saves the post's LATE id and merged platform list;
          // mirror them in local state so the card shows every platform
          setScheduledPosts(prevScheduled => {
            const updated = { ...prevScheduled };
            Object.keys(updated).forEach(date => {
              updated[date] = updated[date].map(p => {
                if (p.id !== post.id) return p;
                const platforms: string[] = result.platforms_scheduled
                  ?? Array.from(new Set([...(p.platforms_scheduled || []), ...accounts.map(a => a.platform)]));
                return {
                  ...p,
                  caption: finalCaption,
                  sent_caption: finalCaption,
                  caption_changed_after_send: false,
                  late_status: 'scheduled',
                  late_post_id: latePostId,
                  platforms_scheduled: platforms,
                };
              });
            });
            return updated;
          });
        }
        
        successCount++;
        
        // Remove this post from scheduling state
        setSchedulingPostIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(post.id);
          return newSet;
        });
        
        // Small delay between posts to avoid rate limiting
        if (postsToSchedule.length > 1 && successCount < postsToSchedule.length) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        
      } catch (error) {
        console.error(`Failed to schedule post:`, error);
        const message = error instanceof Error ? error.message : 'Unknown error';
        if (!conflictMessages.includes(message)) {
          failureMessages.push(`“${(post.caption || '').slice(0, 40)}…”: ${message}`);
        }
        failCount++;
        
        // Remove this post from scheduling state even on error
        setSchedulingPostIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(post.id);
          return newSet;
        });
      }
    }
    
    // Clear loading state (even if there were errors)
    setSchedulingAccountIds(new Set());
    setSchedulingPostIds(new Set()); // Clear any remaining scheduling states
    
    // Clear selection (no need to refresh - posts are already visible)
    if (!postIds) setSelectedPosts(new Set());
    
    // Show results
    const targetNames = accounts.map(a => platformName(a.platform)).join(' + ');
    if (failCount === 0 && failureMessages.length === 0) {
      alert(`Successfully scheduled ${successCount} post${successCount === 1 ? '' : 's'} to ${targetNames}!`);
    } else {
      const details = [...conflictMessages, ...failureMessages];
      alert(
        `Scheduled ${successCount} post${successCount === 1 ? '' : 's'} to ${targetNames}.` +
          (failCount ? `\n\nFailed: ${failCount}` : '') +
          (details.length ? `\n\n${details.join('\n\n')}` : '')
      );
    }
    // Clear the toolbar's account picks once something went out
    if (!postIds && successCount > 0) setToolbarAccountIds(new Set());
    return successCount > 0;
  };

  const handleExportToPDF = () => {
    if (selectedPosts.size === 0) {
      alert('Please select posts to export');
      return;
    }
    setShowPDFExportModal(true);
  };

  const performPDFExport = async (pdfTitle: string, pdfFileName: string) => {
    setShowPDFExportModal(false);
    setExportingPDF(true);

    try {
      const accessToken = requireAccessToken();
      const postIds = Array.from(selectedPosts);

      const response = await fetch('/api/calendar/export-pdf', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          postIds,
          clientId,
          pdfTitle,
          pdfFileName,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to export PDF' }));
        throw new Error(errorData.error || 'Failed to export PDF');
      }

      // Download the PDF
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Ensure filename has .pdf extension
      const fileName = pdfFileName.endsWith('.pdf') ? pdfFileName : `${pdfFileName}.pdf`;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      console.log('✅ PDF exported successfully');
    } catch (error) {
      console.error('Error exporting PDF:', error);
      alert(`Failed to export PDF: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setExportingPDF(false);
    }
  };


  // Shared by the Column and Board views: open the right detail modal for a card.
  const handleCalendarCardClick = (post: any) => {
    const isUpload =
      post.post_type === 'client-upload' ||
      post.post_type === 'client_upload' ||
      (post as any).isClientUpload;
    if (isUpload) {
      const uploadData = (post as any).client_upload || (post as any).upload || post;
      setUploadDetailModal({
        id: post.id,
        file_name: uploadData.file_name || post.caption || 'Upload',
        file_type: uploadData.file_type || 'image/jpeg',
        file_url: uploadData.file_url || post.image_url || '',
        notes: uploadData.notes || null,
        created_at: uploadData.created_at || new Date().toISOString(),
        target_date: uploadData.target_date ?? null,
      });
    } else {
      setPostDetailModal({
        id: post.id,
        caption: post.caption,
        image_url: post.image_url,
        media_urls: (post as any).media_urls ?? null,
        scheduled_date: post.scheduled_date,
        scheduled_time: post.scheduled_time,
        approval_status: post.approval_status,
        platforms_scheduled: post.platforms_scheduled,
        late_status: post.late_status ?? null,
        late_post_id: post.late_post_id ?? null,
        target_platforms: post.target_platforms ?? [],
        tags: post.tags ?? [],
      });
    }
  };

  // A post's tags changed (board card or post modal) — keep the calendar and open modal in step.
  const handlePostTagsChange = (postId: string, tags: Array<{ id: string; name: string; color: string }>) => {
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
    setPostDetailModal(prev => (prev && prev.id === postId ? { ...prev, tags } : prev));
  };

  // Native HTML5 drag from the unscheduled posts tray, dropped directly onto an existing card/date.
  const handleCalendarCardDrop = async (e: React.DragEvent, dateKey: string) => {
    const postData = e.dataTransfer.getData('post');
    if (!postData) return;
    const post = JSON.parse(postData);
    await scheduleUnscheduledPost(post, dateKey, '12:00');
  };

  // Tray post dropped on a week's "Add post" button — ask which day. A photo dragged in from
  // another window or Chrome's downloads opens the new-post modal with that photo loaded.
  const handleAddButtonDrop = async (e: React.DragEvent, weekStart: Date) => {
    const postData = e.dataTransfer.getData('post');
    if (postData) {
      const post = JSON.parse(postData);
      setQuickSchedule({ weekStart, post, mode: 'schedule' });
      return;
    }
    if (!dragHasExternalMedia(e.dataTransfer)) return;
    const files = await extractDroppedMediaFiles(e.dataTransfer);
    if (files.length === 0) {
      alert("Couldn't read that photo. Try saving it to your computer first, then drag it in from there.");
      return;
    }
    setCreatePostModal({ open: true, weekStart, initialFiles: files });
  };

  // ---- Live updates: edits, approvals and sends made anywhere show up without a reload ----
  const [liveToasts, setLiveToasts] = useState<LiveChangeToast[]>([]);
  const dismissLiveToast = useCallback((id: string) => setLiveToasts(prev => prev.filter(t => t.id !== id)), []);
  const scheduledPostsRef = useRef(scheduledPosts);
  scheduledPostsRef.current = scheduledPosts;
  const openPostByIdRef = useRef<(postId: string) => void>(() => {});
  openPostByIdRef.current = (postId: string) => {
    const post = Object.values(scheduledPostsRef.current).flat().find(p => p.id === postId);
    if (post) handleCalendarCardClick(post);
  };

  useEffect(() => {
    if (!clientId) return;
    let since: string | null = null;
    let stopped = false;
    let inFlight = false;
    const seen = new Set<string>();

    const poll = async () => {
      if (stopped || inFlight || document.visibilityState !== 'visible') return;
      const token = getAccessToken();
      if (!token) return;
      inFlight = true;
      try {
        const qs = new URLSearchParams({ clientId });
        if (since) qs.set('since', since);
        const res = await fetch(`/api/calendar/changes?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const data = await res.json();
        if (data.now) since = data.now;
        const fresh = (data.changes ?? []).filter((c: { id: string }) => !seen.has(c.id));
        fresh.forEach((c: { id: string }) => seen.add(c.id));
        if (fresh.length === 0) return;

        const posts = await fetchScheduledPosts(0, true, true);
        if (posts) {
          const changedIds = new Set<string>(fresh.map((c: { post_id: string }) => c.post_id));
          // Keep an open post modal showing the latest copy
          setPostDetailModal(prev => {
            if (!prev || !changedIds.has(prev.id)) return prev;
            const latest = posts.find(p => p.id === prev.id);
            return latest
              ? {
                  ...prev,
                  caption: latest.caption,
                  image_url: latest.image_url,
                  media_urls: latest.media_urls ?? null,
                  scheduled_date: latest.scheduled_date,
                  scheduled_time: latest.scheduled_time,
                  approval_status: latest.approval_status,
                  late_status: latest.late_status ?? null,
                  late_post_id: latest.late_post_id ?? null,
                  platforms_scheduled: latest.platforms_scheduled,
                  target_platforms: latest.target_platforms ?? [],
                }
              : prev;
          });
          // The caption a schedule click would compare against is now the latest one;
          // drop unsaved inline edits of posts someone else changed
          setEditingCaptions(prev => {
            const next = { ...prev };
            let dropped = false;
            for (const id of changedIds) if (id in next) { delete next[id]; dropped = true; }
            return dropped ? next : prev;
          });
        }

        // Tell the team about changes they didn't make here
        const notices: LiveChangeToast[] = [];
        for (const c of fresh as Array<{ id: string; post_id: string; event: string; changed_fields: string[] | null; caption_version: number | null; actor_type: string; actor_name: string | null; note: string | null }>) {
          const who = actorText(c.actor_type, c.actor_name);
          const fields = c.changed_fields ?? [];
          const preview = posts?.find(p => p.id === c.post_id)?.caption?.replace(/\s+/g, ' ').slice(0, 90);
          if (c.event === 'zernio_update_failed' || c.event === 'send_blocked') {
            notices.push({ id: c.id, tone: 'warning', postId: c.post_id, title: c.event === 'send_blocked' ? 'Posting stopped — the caption had changed' : 'Zernio still has an older caption', body: c.note ?? undefined });
          } else if (c.event === 'edited' && c.actor_type !== 'agency' && c.actor_type !== 'system') {
            const what = fields.includes('caption')
              ? `edited the caption (now version ${c.caption_version ?? '?'})`
              : fields.includes('approval_status')
                ? 'changed the approval status'
                : fields.includes('schedule')
                  ? 'moved a post'
                  : 'changed a post';
            notices.push({ id: c.id, tone: fields.includes('caption') ? 'warning' : 'info', postId: c.post_id, title: `${who} ${what}`, body: preview ? `"${preview}…"` : undefined });
          }
        }
        if (notices.length) setLiveToasts(prev => [...prev, ...notices].slice(-8));
      } catch {
        // offline or a blip: the next poll catches up
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const interval = window.setInterval(poll, 8000);
    const onVisible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, getAccessToken]);

  // Deep link from a notification: /calendar?post=<id> opens that post
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (deepLinkHandled.current) return;
    const postId = new URLSearchParams(window.location.search).get('post');
    if (!postId) { deepLinkHandled.current = true; return; }
    const post = Object.values(scheduledPosts).flat().find(p => p.id === postId);
    if (!post) return;
    deepLinkHandled.current = true;
    handleCalendarCardClick(post);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduledPosts]);

  // Keep an open post modal in step with the calendar (e.g. after scheduling it from the modal).
  useEffect(() => {
    if (!postDetailModal) return;
    const fresh = Object.values(scheduledPosts).flat().find(p => p.id === postDetailModal.id);
    if (!fresh) return;
    if (
      fresh.late_status !== postDetailModal.late_status ||
      (fresh.platforms_scheduled ?? []).join() !== (postDetailModal.platforms_scheduled ?? []).join()
    ) {
      setPostDetailModal(prev => prev ? { ...prev, late_status: fresh.late_status ?? null, late_post_id: fresh.late_post_id ?? null, platforms_scheduled: fresh.platforms_scheduled } : prev);
    }
  }, [scheduledPosts, postDetailModal]);

  // Save the board background on the client so the client portal shows the same one.
  const saveBoardBackground = useCallback(async (id: string) => {
    setBoardBackground(id);
    try {
      const accessToken = requireAccessToken();
      const res = await fetch(`/api/clients/${clientId}`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ board_background: id }),
      });
      if (!res.ok) console.error('❌ Failed to save board background:', res.status);
    } catch (err) {
      console.error('💥 Failed to save board background:', err);
    }
  }, [clientId, requireAccessToken]);

  // Upload a photo as the board background (also saved on the client for the portal).
  const uploadBoardBackground = useCallback(async (imageData: string, filename: string) => {
    try {
      const accessToken = requireAccessToken();
      const res = await fetch('/api/board-background', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, imageData, filename }),
      });
      if (!res.ok) {
        console.error('❌ Failed to upload board background:', res.status);
        return null;
      }
      const { background } = await res.json();
      setBoardBackground(background);
      return background as string;
    } catch (err) {
      console.error('💥 Failed to upload board background:', err);
      return null;
    }
  }, [clientId, requireAccessToken]);

  // One-off: a background picked before it was saved server-side lives only in localStorage —
  // push it up so the portal picks it up too.
  useEffect(() => {
    if (boardBackground !== null || !clientId) return;
    try {
      const local = window.localStorage.getItem(`boardBg:${clientId}`);
      if (local && local !== 'ocean') saveBoardBackground(local);
    } catch {
      // Storage unavailable — nothing to migrate.
    }
  }, [boardBackground, clientId, saveBoardBackground]);

  const feedPreviewItems = useMemo(
    () => (showFeedPreview ? buildFeedPreviewItems(scheduledPosts, clientUploads) : []),
    [showFeedPreview, scheduledPosts, clientUploads]
  );

  // Props shared by the Column view and the Board view.
  const sharedCalendarProps = {
    weeks: getWeeksToDisplay(),
    scheduledPosts: scheduledPosts as any,
    clientUploads,
    events: calendarEvents,
    loading: isLoadingScheduledPosts,
    formatWeekCommencing,
    clientId,
    handleEditScheduledPost: handleEditScheduledPost as any,
    editingPostId,
    setEditingPostId,
    editingTimePostIds,
    formatTimeTo12Hour,
    projects,
    onDeletePost: handleDeleteScheduledPost as any,
    onDuplicatePost: handleDuplicatePost as any,
    deletingPostIds,
    duplicatingPostIds,
    deletingUploadIds,
    selectedPosts,
    onTogglePostSelection: handleTogglePostSelection,
    onDeleteClientUpload: handleDeleteClientUpload as any,
    onUpdateCaption: handleUpdateCaption as any,
    savingCaptionPostIds,
    onEventAdd: handleOpenEventModal,
    onEventClick: handleEditEvent,
    contentEvents: contentEventsByDate,
    onPostClick: handleCalendarCardClick,
    onTagsChange: handlePostTagsChange,
    onDrop: handleCalendarCardDrop,
    onPostMove: handleColumnPostMove,
    onPostMoveToWeek: handlePostMoveToWeek,
    onAddCardClick: (weekStart: Date) => setCreatePostModal({ open: true, weekStart }),
    onAddButtonDrop: handleAddButtonDrop,
    onAddNoteForWeek: handleOpenEventModalForWeek,
  };

  // Bulk actions / scheduling / project filter bar — shown above the calendar, and (always on)
  // inside the Board view, where it's rendered as a compact frosted strip.
  const renderActionBar = (variant: 'default' | 'board') => (
    <div
      className={
        variant === 'board'
          ? 'bg-white/90 backdrop-blur-sm px-3 py-1.5 rounded-xl shadow-sm flex items-center justify-between gap-3 w-max min-w-full text-sm [&_button]:py-1.5 [&_button]:px-3 [&_button]:text-sm [&_button]:whitespace-nowrap [&_select]:py-1.5 [&>div>a]:py-1.5'
                    : 'bg-white/85 backdrop-blur-xl border border-gray-200/80 px-3 py-2.5 mb-4 rounded-2xl shadow-card flex items-center justify-between gap-3 overflow-x-auto calendar-hscroll text-[13px]'
      }
    >
            {/* Left side - action buttons */}
      <div className="flex flex-shrink-0 items-center gap-2">
        <button
          onClick={() => {
            const totalPosts = Object.values(scheduledPosts).reduce((acc, week) => acc + week.length, 0);
            if (selectedPosts.size === totalPosts && totalPosts > 0) {
              handleDeselectAllPosts();
            } else {
              handleSelectAllPosts();
            }
          }}
          className="h-9 px-3 rounded-lg flex items-center gap-1.5 whitespace-nowrap font-medium transition-all border border-gray-200 bg-white text-gray-700 shadow-xs hover:bg-gray-50 hover:border-gray-300"
        >
                    <CheckSquare className="w-4 h-4 text-gray-500" />
          {(() => {
            const totalPosts = Object.values(scheduledPosts).reduce((acc, week) => acc + week.length, 0);
            return selectedPosts.size === totalPosts && totalPosts > 0 ? 'Deselect All' : 'Select All';
          })()}
        </button>

        <button
          onClick={handleBulkDelete}
          disabled={isDeleting || selectedPosts.size === 0}
          className={`h-9 px-3 rounded-lg flex items-center gap-1.5 whitespace-nowrap font-medium transition-all border ${
            isDeleting ? 'opacity-50 cursor-not-allowed border-red-200 bg-red-50 text-red-600' :
            selectedPosts.size === 0 ? 'opacity-40 cursor-not-allowed border-gray-200 bg-white text-gray-500' :
            'border-red-200 bg-white text-red-600 shadow-xs hover:bg-red-50'
          }`}
        >
          {isDeleting && (
            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-red-600"></div>
          )}
          {isDeleting ? 'Deleting...' : `Delete ${selectedPosts.size || 0} Selected Post${selectedPosts.size === 1 ? '' : 's'}`}
        </button>

        <button
          onClick={handleExportToPDF}
          disabled={exportingPDF || selectedPosts.size === 0}
          className={`h-9 px-3 rounded-lg flex items-center gap-1.5 whitespace-nowrap font-medium transition-all border border-gray-200 bg-white text-gray-700 ${
            exportingPDF ? 'opacity-50 cursor-not-allowed' :
            selectedPosts.size === 0 ? 'opacity-40 cursor-not-allowed' :
            'shadow-xs hover:bg-gray-50 hover:border-gray-300'
          }`}
          title={selectedPosts.size === 0 ? 'Select posts to export' : 'Export selected posts to PDF'}
        >
          {exportingPDF ? (
                        <>
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
              Exporting...
            </>
          ) : (
            <>
              <FileDown className="w-4 h-4" />
              Export to PDF ({selectedPosts.size || 0})
            </>
          )}
        </button>

        <button
          onClick={handleGenerateApprovalLink}
          disabled={generatingApprovalLink || selectedPosts.size === 0}
          className={`h-9 px-3 rounded-lg flex items-center gap-1.5 whitespace-nowrap font-medium text-white transition-all bg-blue-600 ${
            generatingApprovalLink ? 'opacity-50 cursor-not-allowed' :
            selectedPosts.size === 0 ? 'opacity-40 cursor-not-allowed' :
            'shadow-button hover:bg-blue-700'
          }`}
          title={selectedPosts.size === 0 ? 'Select posts to create approval link' : 'Create approval link for client'}
        >
          {generatingApprovalLink ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
              Generating...
            </>
          ) : (
            <>
              <LinkIcon className="w-4 h-4" />
              Share Approval Link ({selectedPosts.size || 0})
            </>
          )}
        </button>

        <button
          onClick={handleOpenPortalModal}
          className="h-9 px-3 rounded-lg flex items-center gap-1.5 whitespace-nowrap font-medium transition-all border border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-50 hover:border-teal-300"
          title="Get the client's Content Portal link"
        >
          <User className="w-4 h-4" />
          Content Portal
        </button>

        <ApprovalNotifyButton clientId={clientId} />
      </div>

            {/* Right side - schedule + project filter + nav buttons */}
      <div className="flex flex-shrink-0 items-center gap-2">
        {/* Schedule buttons */}
        {(connectedAccounts.length > 0 || selectedPosts.size > 0) && (
          <span
            className={`whitespace-nowrap py-2 text-xs font-medium transition-colors ${
            selectedPosts.size > 0 ? 'text-gray-600' : 'text-gray-900'
            }`}
          >
            {selectedPosts.size || 0} selected:
          </span>
        )}
        {connectedAccounts.length > 0 ? (() => {
          const allScheduledPosts = Object.values(scheduledPosts).flat();
          const postsToSchedule = allScheduledPosts.filter(p => selectedPosts.has(p.id));
          const hasEmptyCaptions = postsToSchedule.some(post => {
            const currentCaption = editingCaptions[post.id] || post.caption || '';
            return currentCaption.trim().length === 0;
          });
          const isScheduling = schedulingAccountIds.size > 0;
          const pickedAccounts = connectedAccounts.filter(a => toolbarAccountIds.has(a._id));
          const isDisabled = isScheduling || hasEmptyCaptions || selectedPosts.size === 0 || pickedAccounts.length === 0;
          const platformColor = (platform: string) =>
            platform === 'facebook' ? 'border-blue-600 bg-blue-600 text-white' :
            platform === 'twitter' ? 'border-sky-500 bg-sky-500 text-white' :
            // Instagram's own brand gradient (allowed on its badges)
            platform === 'instagram' ? 'border-transparent bg-gradient-to-r from-purple-500 to-pink-500 text-white' :
            platform === 'linkedin' ? 'border-blue-700 bg-blue-700 text-white' :
            'border-gray-600 bg-gray-600 text-white';

          return (
            <>
              {/* Pick one or more accounts; Schedule sends each selected post to all of them */}
              {connectedAccounts.map((account) => {
                const accountLabel = accountShortName(account);
                const picked = toolbarAccountIds.has(account._id);
                return (
                  <button
                    key={account._id}
                    type="button"
                    role="checkbox"
                    aria-checked={picked}
                    onClick={() =>
                      setToolbarAccountIds(prev => {
                        const next = new Set(prev);
                        if (next.has(account._id)) next.delete(account._id);
                        else next.add(account._id);
                        return next;
                      })
                    }
                    disabled={isScheduling}
                    className={`h-9 px-2.5 rounded-lg whitespace-nowrap text-xs font-medium flex items-center gap-1.5 border transition-all ${
                      picked ? `${platformColor(account.platform)} shadow-button` : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                    } ${isScheduling ? 'opacity-60 cursor-not-allowed' : ''}`}
                    title={`${picked ? "Don't schedule" : 'Schedule'} to ${platformName(account.platform)}${accountFullName(account) ? ` — ${accountFullName(account)}` : ''}`}
                  >
                    {schedulingAccountIds.has(account._id) ? (
                      <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-current"></div>
                    ) : picked ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : null}
                    {account.platform === 'facebook' && <FacebookIcon size={14} />}
                    {account.platform === 'instagram' && <InstagramIcon size={14} />}
                    {account.platform === 'twitter' && <TwitterIcon size={14} />}
                    {account.platform === 'linkedin' && <LinkedInIcon size={14} />}
                    {accountLabel ? (
                      <span className="max-w-[8rem] truncate">{accountLabel}</span>
                    ) : (
                      <span>{platformName(account.platform)}</span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleScheduleToAccounts(pickedAccounts)}
                disabled={isDisabled}
                className={`h-9 px-3 rounded-lg whitespace-nowrap font-medium flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white shadow-button transition-all ${
                  isDisabled ? 'opacity-40 cursor-not-allowed' : ''
                }`}
                title={
                  selectedPosts.size === 0 ? 'Select posts to schedule' :
                  pickedAccounts.length === 0 ? 'Pick one or more accounts to schedule to' :
                  hasEmptyCaptions ? 'Add captions to selected posts before scheduling' :
                  `Schedule ${selectedPosts.size} post${selectedPosts.size === 1 ? '' : 's'} to ${pickedAccounts.map(a => platformName(a.platform)).join(' + ')}`
                }
              >
                {isScheduling && <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-white"></div>}
                <span>
                  Schedule{selectedPosts.size > 0 ? ` (${selectedPosts.size})` : ''}
                  {pickedAccounts.length > 1 ? ` to ${pickedAccounts.length} accounts` : ''}
                </span>
              </button>
            </>
          );
        })() : (
          selectedPosts.size > 0 && (
            <Link href={`/dashboard/client/${clientId}`}>
              <button className="h-9 px-3 rounded-lg whitespace-nowrap font-medium bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-2 shadow-button transition-all">
                Connect Social Media to Publish
              </button>
            </Link>
          )
        )}

        {/* Divider */}
        <div className="w-px h-6 bg-gray-200" />

        {/* Project Filter Dropdown */}
        <select
          value={selectedProjectFilter}
          onChange={(e) => setSelectedProjectFilter(e.target.value)}
          className="h-9 px-3 border border-gray-200 rounded-lg text-[13px] font-medium text-gray-700 bg-white shadow-xs hover:border-gray-300 outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 transition-colors"
        >
          <option value="all">All Projects</option>
          <option value="untagged">Untagged</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>

      </div>
    </div>
  );

  // Unscheduled posts tray — the left sidebar in Column/Month, a drawer in the Board view.
  const postsTrayContent = (
    <>
      {/* Sidebar Header */}
      <div className="flex items-center justify-between px-3 py-3 border-b border-gray-100 min-h-[60px]">
        <h3 className="text-[13px] font-semibold text-gray-900">Posts</h3>
        <button
          onClick={() => fetchUnscheduledPosts(true)}
          disabled={isLoadingPosts}
          className="inline-flex items-center p-2 text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded-lg disabled:opacity-50 transition-colors"
          title="Refresh unscheduled posts"
        >
          <RefreshCw className={`w-4 h-4 ${isLoadingPosts ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Sidebar Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {/* Loading State for Unscheduled Posts */}
        {isLoadingPosts && projectPosts.length === 0 && (
          <div className="mb-3 p-2.5 bg-blue-50/80 border border-blue-100 rounded-xl">
            <div className="flex items-center">
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600 mr-3"></div>
              <p className="text-sm text-blue-800">Loading...</p>
            </div>
          </div>
        )}

        {/* Posts Grid - Vertical Layout */}
        <div className="flex flex-col gap-3">
          {projectPosts.length === 0 && !isLoadingPosts ? (
            <div className="text-gray-400 text-xs leading-5 py-4 text-center">
              No posts added yet. Add posts from Content Suite.
            </div>
          ) : (
            projectPosts.map((post) => {
              const isMoving = movingPostId === post.id;
              const isDeleting = deletingUnscheduledPostIds.has(post.id);
              return (
                <div
                  key={post.id}
                  className={`group w-full aspect-square rounded-xl overflow-hidden border-2 relative shadow-xs transition-all ${
                    isMoving || isDeleting
                      ? 'border-blue-500 bg-blue-50 cursor-not-allowed opacity-50'
                      : 'border-gray-200 cursor-move hover:border-blue-400'
                  }`}
                  draggable={!isMoving && !isDeleting}
                  onDragStart={(e) => !isMoving && !isDeleting && handleDragStart(e, post)}
                >
                  {isMoving ? (
                    <div className="w-full h-full flex items-center justify-center bg-blue-50">
                      <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                    </div>
                  ) : isDeleting ? (
                    <div className="w-full h-full flex items-center justify-center bg-red-50">
                      <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-red-600"></div>
                    </div>
                  ) : (
                    <>
                      {post.image_url && isVideoUrl(post.image_url) ? (
                        <VideoThumbnail src={post.image_url} className="w-full h-full" objectFit="cover" />
                      ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={post.image_url || '/api/placeholder/100/100'}
                        alt="Post"
                        className="w-full h-full object-cover"
                        loading="eager"
                        onLoad={(e) => {
                          // Image is loaded - ensure it's ready for drag preview
                          (e.target as HTMLImageElement).decode().catch(() => {});
                        }}
                        onError={(e) => {
                          console.log('Image failed to load, using placeholder for post:', post.id);
                          e.currentTarget.src = '/api/placeholder/100/100';
                        }}
                      />
                      )}
                      {/* Action buttons */}
                      <div className="absolute top-1.5 right-1.5 flex flex-col gap-1">
                        {/* Edit button */}
                        <button
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              // Navigate to content suite with editPostId parameter in same tab
                              window.location.href = `/dashboard/client/${clientId}/content-suite?editPostId=${post.id}`;
                            }}
                            className="w-6 h-6 bg-white/90 hover:bg-white text-blue-600 rounded-full flex items-center justify-center shadow-sm ring-1 ring-black/5 backdrop-blur-sm transition-colors"
                            title="Edit in Content Suite"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>

                          {/* Delete button */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              if (confirm('Are you sure you want to delete this post?')) {
                                handleDeleteUnscheduledPost(post.id);
                              }
                            }}
                            className="w-6 h-6 bg-white/90 hover:bg-red-50 text-red-600 rounded-full flex items-center justify-center shadow-sm ring-1 ring-black/5 backdrop-blur-sm transition-colors"
                            title="Delete post"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className={`${isBoardShell ? 'h-full' : 'min-h-screen'} bg-background`}>
      {/* Board — Trello-style view. It fills the page's content area so the app sidebar and
          top bar stay visible; the posts tray and action bar are always shown. Remove this block + TrelloBoardCalendar.tsx to drop it. */}
      {isBoardShell && (
        <div className="h-full flex flex-col">
          <div className="flex-1 min-h-0">
            <TrelloBoardCalendar
              ref={columnViewRef}
              {...sharedCalendarProps}
              layout={viewMode === 'month' ? 'month' : 'weeks'}
              toolbar={
                <>
                  <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-black/20">
                    {([
                      ['board', 'Board', KanbanSquare],
                      ['month', 'Month', Calendar],
                    ] as const).map(([mode, label, Icon]) => (
                      <button
                        key={mode}
                        onClick={() => setViewMode(mode)}
                        className={`px-2.5 py-1 text-sm rounded-md font-medium transition-colors flex items-center gap-1.5 ${
                          viewMode === mode ? 'bg-white/30' : 'hover:bg-white/20'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span className="hidden sm:inline">{label}</span>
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
                    <span className="hidden sm:inline">Feed preview</span>
                  </button>
                  <button
                    onClick={() => setShowMobileTray(v => !v)}
                    className={`md:hidden px-2.5 py-1 text-sm rounded-md transition-colors flex items-center gap-1.5 ${showMobileTray ? 'bg-white/30' : 'hover:bg-white/20'}`}
                  >
                    <Inbox className="w-4 h-4" />
                    Posts
                  </button>
                </>
              }
              subToolbar={<div className="overflow-x-auto calendar-hscroll">{renderActionBar('board')}</div>}
              leftDrawer={
                <div className={`${showMobileTray ? 'flex absolute inset-y-0 left-0 z-20 shadow-2xl' : 'hidden'} md:relative md:z-10 md:flex md:shadow-none w-44 flex-shrink-0 m-3 mr-0 rounded-xl bg-[#f1f2f4] md:shadow-[0_1px_1px_#091e4240,0_0_1px_#091e424f] flex-col overflow-hidden`}>
                  {postsTrayContent}
                </div>
              }
              rightPanel={
                showEventsPanel ? (
                  <EventsPanel clientId={clientId as string} onClose={() => setShowEventsPanel(false)} onEventsChange={refetchContentEvents} />
                ) : null
              }
              background={boardBackground}
              onBackgroundChange={saveBoardBackground}
              onBackgroundUpload={uploadBoardBackground}
              logoUrl={clientLogoUrl}
            />
          </div>
        </div>
      )}
      <div className={`px-4 py-5 md:px-6 md:pb-8 ${isBoardShell && !error ? 'hidden' : ''}`}>
      {/* Error Display */}
      {error && (
        <div className="mb-4 px-3.5 py-2.5 bg-red-50/80 border border-red-200/80 rounded-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center">
              <div className="text-red-600">
                <XCircle className="w-4 h-4" />
              </div>
              <div className="ml-3">
                <p className="text-sm text-red-800">{error}</p>
              </div>
            </div>
            <button
              onClick={() => setError(null)}
              className="text-red-400 hover:text-red-600"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {!isBoardShell && renderActionBar('default')}

        {/* Main Layout: Sidebar + Calendar Content (the Board view renders its own, above) */}
        <div className={`flex gap-6 relative min-w-0 ${isBoardShell ? 'hidden' : ''}`} style={{ height: 'calc(100vh - 200px)' }}>
          {/* Left Sidebar - Posts in Project (Vertical) */}
          <div
            className="bg-white/90 backdrop-blur-sm rounded-2xl border border-gray-200/80 shadow-card transition-all duration-300 flex flex-col w-36 flex-shrink-0 sticky top-0 overflow-hidden"
            style={{ height: 'calc(100vh - 200px)' }}
          >
            {postsTrayContent}
          </div>

          {/* Main Content - Calendar */}
          <div className="flex-1 flex flex-col min-h-0 min-w-0">

        {/* Calendar */}
        <div
          ref={calendarScrollRef}
          className="bg-white rounded-2xl border border-gray-200/80 shadow-card flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden"
        >
          {isBoardShell ? (
              <div className="flex-1" />
            ) : (
              <>
                <div className="px-3 py-3 border-b border-gray-100 min-h-[60px] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => columnViewRef.current?.navigate('left')}
                    className="flex h-9 items-center gap-1.5 px-3 rounded-lg border border-gray-200 bg-white text-gray-700 text-[13px] font-medium shadow-xs transition hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Previous
                  </button>
                  {/* View Toggle */}
                  <div className="flex items-center gap-2">
                    <div className="flex items-center bg-gray-100/80 rounded-xl p-1">
                      <button
                        onClick={() => setViewMode('month')}
                        className="px-3 py-1.5 text-[13px] font-medium rounded-lg transition-all flex items-center gap-1.5 text-gray-600 hover:text-gray-900"
                      >
                        <Calendar className="w-4 h-4" />
                        Month
                      </button>
                      <button
                        onClick={() => setViewMode('column')}
                        className={`px-3 py-1.5 text-[13px] font-medium rounded-lg transition-all flex items-center gap-1.5 ${
                          viewMode === 'column'
                            ? 'bg-white text-blue-700 shadow-sm ring-1 ring-gray-200/80'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <Columns className="w-4 h-4" />
                        Column
                      </button>
                      <button
                        onClick={() => setViewMode('board')}
                        className="px-3 py-1.5 text-[13px] font-medium rounded-lg transition-all flex items-center gap-1.5 text-gray-600 hover:text-gray-900"
                        title="Board view"
                      >
                        <KanbanSquare className="w-4 h-4" />
                        Board
                      </button>
                    </div>
                    <button
                      onClick={() => setShowEventsPanel(v => !v)}
                      className={`h-9 px-3 text-[13px] font-medium rounded-lg transition-all flex items-center gap-1.5 border ${
                        showEventsPanel
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-white text-gray-600 hover:text-gray-900 hover:bg-gray-50 border-gray-200 shadow-xs'
                      }`}
                    >
                      <Calendar className="w-4 h-4" />
                      Events
                    </button>
                    <button
                      onClick={() => setShowFeedPreview(true)}
                      className="h-9 px-3 text-[13px] font-medium rounded-lg transition-all flex items-center gap-1.5 border bg-white text-gray-600 hover:text-gray-900 hover:bg-gray-50 border-gray-200 shadow-xs"
                    >
                      <Smartphone className="w-4 h-4" />
                      Feed preview
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => columnViewRef.current?.navigate('right')}
                    className="flex h-9 items-center gap-1.5 px-3 rounded-lg border border-gray-200 bg-white text-gray-700 text-[13px] font-medium shadow-xs transition hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200"
                  >
                    Next
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-1 min-w-0 min-h-0">
                <div className="flex-1 min-w-0 min-h-0">
                <ColumnViewCalendar
                  ref={columnViewRef}
                  {...sharedCalendarProps}
                />
                </div>
                {showEventsPanel && (
                  <EventsPanel
                    clientId={clientId as string}
                    onClose={() => setShowEventsPanel(false)}
                    onEventsChange={refetchContentEvents}
                  />
                )}
                </div>
              </>
            )}
        </div>
        </div> {/* End Sidebar + Calendar Flex Container */}
        </div> {/* End Outer Flex Container */}

      </div>

      {/* Content Portal link — opened from the "Content Portal" button in the action bar */}
      <Dialog open={showPortalModal} onOpenChange={setShowPortalModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <User className="w-5 h-5 text-teal-600" />
              Content Portal
            </DialogTitle>
            <DialogDescription>
              Share this secure link with your client so they can view, approve and upload content.
            </DialogDescription>
          </DialogHeader>

          {generatingPortalLink && !portalUrl ? (
            <div className="flex items-center gap-3 py-4 text-sm text-gray-600">
              <div className="animate-spin rounded-full h-4 w-4 border-2 border-teal-600 border-t-transparent" />
              Getting portal link...
            </div>
          ) : portalUrl ? (
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={portalUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 px-3 py-2 text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <Button onClick={handleCopyPortalLink} variant="outline" size="sm" className="flex items-center shrink-0">
                {portalLinkCopied ? (
                  <>
                    <CheckCircle className="w-4 h-4 mr-1 text-green-600" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 mr-1" />
                    Copy
                  </>
                )}
              </Button>
              <Button onClick={() => window.open(portalUrl, '_blank')} variant="outline" size="sm" className="flex items-center shrink-0">
                <ExternalLink className="w-4 h-4 mr-1" />
                Open
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 py-2">
              <p className="text-sm text-gray-600">Couldn&apos;t load the portal link.</p>
              <Button onClick={handleGeneratePortalLink} size="sm" className="bg-teal-600 hover:bg-teal-700 text-white">
                <LinkIcon className="w-4 h-4 mr-1" />
                Try again
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showPlanRestrictionDialog} onOpenChange={setShowPlanRestrictionDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-orange-500" />
              Upgrade Required
            </DialogTitle>
            <DialogDescription>
              {planRestrictionMessage}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col sm:flex-row sm:justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => setShowPlanRestrictionDialog(false)}
            >
              Close
            </Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700 text-white"
              onClick={() => {
                window.location.href = '/pricing';
              }}
            >
              Upgrade Plan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MediaPreparingBanner message={mediaPreparingMessage} />

      <LiveChangeToasts toasts={liveToasts} onDismiss={dismissLiveToast} onOpenPost={(id) => openPostByIdRef.current(id)} />

      {/* Post Detail Modal */}
      {postDetailModal && (
        <ClientPostDetailModal
          post={postDetailModal}
          onClose={() => setPostDetailModal(null)}
          getAccessToken={getAccessToken}
          clientId={clientId}
          onTagsChange={handlePostTagsChange}
          accountName={clientName || undefined}
          accountAvatarUrl={clientLogoUrl || undefined}
          isSavingCaption={savingCaptionPostIds.has(postDetailModal.id)}
          onSaveCaption={async (newCaption) => {
            const ok = await handleUpdateCaption({ id: postDetailModal.id, caption: postDetailModal.caption } as Post, newCaption);
            if (ok) setPostDetailModal(prev => prev ? { ...prev, caption: newCaption } : prev);
            return ok;
          }}
          isResubmitting={resubmittingPostIds.has(postDetailModal.id)}
          onResubmit={async () => {
            const ok = await handleResubmitPost(postDetailModal.id);
            if (ok) setPostDetailModal(prev => prev ? { ...prev, approval_status: 'pending' } : prev);
            return ok;
          }}
          onChangeDate={async (newDateKey) => {
            const postId = postDetailModal.id;
            const previousDateKey = postDetailModal.scheduled_date;
            setPostDetailModal(prev => (prev && prev.id === postId ? { ...prev, scheduled_date: newDateKey } : prev));
            const ok = await handleChangePostDate(postId, newDateKey);
            if (!ok) setPostDetailModal(prev => (prev && prev.id === postId ? { ...prev, scheduled_date: previousDateKey } : prev));
            return ok;
          }}
          onChangeTime={(newTime) => {
            const post = Object.values(scheduledPosts).flat().find(p => p.id === postDetailModal.id);
            return post ? handleEditScheduledPost(post, newTime) : Promise.resolve('Post not found');
          }}
          onChangeTargetPlatforms={async (platforms) => {
            const ok = await handleUpdateTargetPlatforms(postDetailModal.id, platforms);
            if (ok) setPostDetailModal(prev => prev ? { ...prev, target_platforms: platforms } : prev);
            return ok;
          }}
          onChangeApprovalStatus={async (status) => {
            const ok = await handleSetApprovalStatus(postDetailModal.id, status);
            if (ok) setPostDetailModal(prev => prev ? { ...prev, approval_status: status } : prev);
            return ok;
          }}
          onSaveMedia={async (mediaUrls) => {
            const postId = postDetailModal.id;
            const ok = await handleUpdatePostMedia(postId, mediaUrls);
            if (ok) {
              setPostDetailModal(prev =>
                prev && prev.id === postId
                  ? { ...prev, image_url: mediaUrls[0] ?? prev.image_url, media_urls: mediaUrls.length > 1 ? mediaUrls : null }
                  : prev
              );
            }
            return ok;
          }}
          scheduleAccounts={connectedAccounts}
          isScheduling={schedulingAccountIds.size > 0}
          onSchedule={(accounts) => handleScheduleToAccounts(accounts as ConnectedAccount[], [postDetailModal.id])}
        />
      )}

      {uploadDetailModal && (
        <ClientUploadDetailModal
          upload={uploadDetailModal}
          onClose={() => setUploadDetailModal(null)}
          getAccessToken={getAccessToken}
          clientId={clientId}
          onDelete={(upload) => {
            const existingEntry = Object.entries(clientUploads).find(([, items]) =>
              items.some(item => item.id === upload.id)
            );
            const uploadDateKey = existingEntry?.[0];
            if (uploadDateKey) {
              const found = clientUploads[uploadDateKey]?.find(u => u.id === upload.id);
              if (found) handleDeleteClientUpload(found as any);
            }
          }}
        />
      )}

      {/* Calendar Event Modal */}
      {eventModalDate && (
        <CalendarEventModal
          date={eventModalDate}
          event={editingEvent}
          clientId={clientId}
          weekStart={eventModalWeekStart ?? undefined}
          onSave={handleEventSave}
          onDelete={handleEventDelete}
          onClose={() => { setEventModalDate(null); setEventModalWeekStart(null); setEditingEvent(null); }}
        />
      )}

      {/* Trello-style "+" add-card modals */}
      {createPostModal && (
        <CreatePostModal
          open={createPostModal.open}
          onClose={() => setCreatePostModal(null)}
          clientId={clientId}
          weekStart={createPostModal.weekStart}
          initialFiles={createPostModal.initialFiles}
          projects={projects}
          accountName={clientName || undefined}
          accountAvatarUrl={clientLogoUrl || undefined}
          unscheduledPosts={projectPosts}
          onScheduleExisting={(post, dateKey, time) => scheduleUnscheduledPost(post as Post, dateKey, time)}
          onCreated={(post) => {
            const dateKey = post.scheduled_date;
            if (dateKey) {
              setScheduledPosts(prevScheduled => ({
                ...prevScheduled,
                [dateKey]: [...(prevScheduled[dateKey] || []), { ...post, post_type: post.post_type || 'post' } as Post],
              }));
            }
            setCreatePostModal(null);
          }}
        />
      )}

      {quickSchedule && (
        <QuickScheduleDayTimePicker
          open={!!quickSchedule}
          onOpenChange={(open) => { if (!open) setQuickSchedule(null); }}
          weekStart={quickSchedule.weekStart}
          imageUrl={quickSchedule.post.image_url}
          showTimeField={quickSchedule.mode === 'schedule'}
          title={quickSchedule.mode === 'move' ? 'Move this post' : undefined}
          confirmLabel={quickSchedule.mode === 'move' ? 'Move' : undefined}
          submittingLabel={quickSchedule.mode === 'move' ? 'Moving...' : undefined}
          isSubmitting={quickScheduleSubmitting}
          onConfirm={async (dateKey, time) => {
            setQuickScheduleSubmitting(true);
            try {
              if (quickSchedule.mode === 'move') {
                await handleColumnPostMove(`${quickSchedule.post.post_type || 'post'}-${quickSchedule.post.id}`, dateKey);
              } else {
                await scheduleUnscheduledPost(quickSchedule.post, dateKey, time);
              }
              setQuickSchedule(null);
            } finally {
              setQuickScheduleSubmitting(false);
            }
          }}
        />
      )}

      {/* PDF Export Modal */}
      <InstagramFeedPreview
        open={showFeedPreview}
        onClose={() => setShowFeedPreview(false)}
        items={feedPreviewItems}
        accountName={clientName}
        avatarUrl={clientLogoUrl}
      />
      <PDFExportModal
        open={showPDFExportModal}
        onClose={() => setShowPDFExportModal(false)}
        onExport={performPDFExport}
        defaultTitle={clientName ? `${clientName} Content Calendar` : 'Content Calendar'}
        defaultFileName={clientName 
          ? `${clientName.toLowerCase().replace(/\s+/g, '-')}-content-${new Date().toISOString().split('T')[0]}`
          : `content-calendar-${new Date().toISOString().split('T')[0]}`
        }
      />

      {/* Approval Link Dialog */}
      <Dialog open={showApprovalLinkDialog} onOpenChange={setShowApprovalLinkDialog}>
        <DialogContent className="sm:max-w-md bg-white opacity-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LinkIcon className="w-5 h-5 text-blue-600" />
              Approval Link Generated
            </DialogTitle>
            <DialogDescription>
              Share this link with your client to get approval for the selected posts.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
              <p className="text-sm font-medium text-gray-700 mb-2">Approval Link:</p>
              <p className="text-sm text-gray-600 break-all">{approvalLinkUrl}</p>
            </div>
            <div className="flex items-center justify-between">
              <p className="text-xs text-gray-500">
                This link will expire in 30 days
              </p>
            </div>
          </div>
          <DialogFooter className="flex flex-col sm:flex-row sm:justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowApprovalLinkDialog(false);
                setApprovalLinkUrl(null);
              }}
            >
              Close
            </Button>
            <Button
              onClick={handleCopyApprovalLink}
              className="bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-2"
            >
              {approvalLinkCopied ? (
                <>
                  <CheckCircle className="w-4 h-4" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Copy Link
                </>
              )}
            </Button>
            <Button
              onClick={() => {
                if (approvalLinkUrl) {
                  window.open(approvalLinkUrl, '_blank');
                }
              }}
              variant="outline"
              className="flex items-center gap-2"
            >
              <ExternalLink className="w-4 h-4" />
              Open Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

