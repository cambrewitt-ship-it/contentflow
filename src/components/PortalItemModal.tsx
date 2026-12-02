"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  X,
  Loader2,
  Check,
  CheckCircle,
  XCircle,
  AlertTriangle,
  MessageSquare,
  FileText,
  Calendar,
  ArrowUp,
  Tag,
  Download,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SocialPreviewCard } from "@/components/SocialPreviewCard";
import { PortalTagDropdown } from "@/components/PortalTagDropdown";
import { WeekDayChooser } from "@/components/WeekDayChooser";
import { PostTimeChip } from "@/components/PostTimeChip";
import { PlatformBadges } from "@/components/PlatformBadges";
import { StoryBadge, StoryPreview } from "@/components/StoryFormat";
import { isStory } from "@/lib/postFormat";
import { PublishStatusBadge } from "@/components/PublishStatusBadge";
import { ApprovalStatusEditor, type EditableApprovalStatus } from "@/components/ApprovalStatusEditor";
import { normalizeTargetPlatforms } from "@/lib/targetPlatforms";
import { PortalParty, usePortal } from "@/contexts/PortalContext";
import {
  CommentThreadList,
  MentionTextarea,
  ReplyingTo,
  useCommentComposer,
  useMentionables,
  type ThreadComment,
} from "@/components/comments";
import logger from "@/lib/logger";
import { playableVideoSrc } from '@/lib/videoUtils';

function weekStartForDateKey(dateKey: string): Date {
  const date = new Date(dateKey + "T12:00:00");
  const dayOfWeek = date.getDay();
  const diff = date.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ModalPost {
  id: string;
  caption: string;
  image_url?: string | null;
  media_urls?: string[] | null;
  scheduled_date?: string | null;
  scheduled_time?: string | null;
  approval_status?: string;
  approval_steps?: ApprovalStep[];
  platforms_scheduled?: string[];
  late_status?: string | null;
  target_platforms?: string[] | null;
  tags?: Array<{ id: string; name: string; color: string }>;
  /** 'story' = posts as an Instagram/Facebook Story */
  post_format?: string | null;
  one_time_approval?: {
    approval_status: string;
    client_comments: string | null;
    updated_at: string;
    approved_at: string | null;
  } | null;
}

type PreviewPlatform = "facebook" | "instagram" | "twitter" | "linkedin" | "tiktok" | "youtube" | "threads";

const PREVIEW_PLATFORMS: { id: PreviewPlatform; label: string; color: string }[] = [
  { id: "instagram", label: "Instagram", color: "from-purple-500 to-pink-500" },
  { id: "facebook",  label: "Facebook",  color: "bg-blue-600" },
  { id: "twitter",   label: "Twitter/X", color: "bg-sky-400" },
  { id: "linkedin",  label: "LinkedIn",  color: "bg-[#0A66C2]" },
  { id: "tiktok",    label: "TikTok",    color: "bg-black" },
];

function pickDefaultPlatform(platforms?: string[]): PreviewPlatform {
  if (!platforms?.length) return "instagram";
  const p = platforms[0].toLowerCase();
  if (p === "facebook") return "facebook";
  if (p === "twitter" || p === "x") return "twitter";
  if (p === "linkedin") return "linkedin";
  if (p === "tiktok") return "tiktok";
  return "instagram";
}

export interface ModalUpload {
  id: string;
  file_name: string;
  file_type: string;
  file_url: string;
  notes: string | null;
  review_notes: string | null;
  created_at: string;
  target_date?: string | null;
  status?: string;
  carousel_order?: number;
  tags?: Array<{ id: string; name: string; color: string }>;
  one_time_approval?: {
    approval_status: string;
    client_comments: string | null;
    updated_at: string;
    approved_at: string | null;
  } | null;
}

export type ModalItem =
  | { type: "post"; data: ModalPost }
  | { type: "upload"; data: ModalUpload; carouselItems?: ModalUpload[] };

interface ApprovalStep {
  id: string;
  step_order: number;
  status: "pending" | "approved" | "rejected" | "changes_requested";
  party: { id: string; name: string; color: string | null } | null;
  actioned_by?: string | null;
  actioned_at?: string | null;
  comments?: string | null;
}

interface Props {
  item: ModalItem;
  portalToken: string;
  party: PortalParty | null;
  onClose: () => void;
  onActioned: () => void;
  onTagsChange?: (postId: string, tags: Array<{ id: string; name: string; color: string }>) => void;
  onNotesChange?: (uploadId: string, notes: string | null) => void;
  onCaptionChange?: (postId: string, caption: string) => void;
  onDeleteUpload?: (uploadIds: string[]) => void;
  /** Called after the status is set/cleared from the modal (the modal stays open). */
  onApprovalStatusChange?: (postId: string, status: EditableApprovalStatus) => void;
  brandName?: string;
  brandLogoUrl?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status?: string }) {
  if (!status || status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600">
        Pending
      </span>
    );
  }
  if (status === "approved") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
        <CheckCircle className="w-3 h-3" /> Approved
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">
        <XCircle className="w-3 h-3" /> Rejected
      </span>
    );
  }
  if (status === "needs_attention" || status === "changes_requested") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700">
        <AlertTriangle className="w-3 h-3" /> Improve
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600">
      {status}
    </span>
  );
}

function mapUploadStatus(status?: string): string {
  if (!status || status === "pending" || status === "unassigned") return "pending";
  if (status === "processing") return "pending";
  if (status === "completed" || status === "in_use" || status === "published") return "approved";
  if (status === "failed") return "rejected";
  return "pending";
}

function PipelineSteps({
  steps,
  myPartyId,
}: {
  steps: ApprovalStep[];
  myPartyId?: string;
}) {
  if (steps.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {steps.map((step) => (
        <span
          key={step.id}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium border ${
            step.status === "approved"
              ? "bg-green-50 border-green-200 text-green-700"
              : step.status === "rejected"
              ? "bg-red-50 border-red-200 text-red-700"
              : step.status === "changes_requested"
              ? "bg-amber-50 border-amber-200 text-amber-700"
              : step.party?.id === myPartyId
              ? "bg-blue-50 border-blue-300 text-blue-700"
              : "bg-gray-50 border-gray-200 text-gray-500"
          }`}
        >
          {step.status === "approved"
            ? "✓"
            : step.status === "rejected"
            ? "✗"
            : step.status === "changes_requested"
            ? "↩"
            : "·"}{" "}
          {step.party?.name ?? `Step ${step.step_order}`}
          {step.party?.id === myPartyId && step.status === "pending" && (
            <span className="ml-0.5 font-semibold text-blue-600">← you</span>
          )}
        </span>
      ))}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export function PortalItemModal({ item, portalToken, party, onClose, onActioned, onTagsChange, onNotesChange, onCaptionChange, onDeleteUpload, onApprovalStatusChange, brandName, brandLogoUrl }: Props) {
  const isPost = item.type === "post";
  const isStoryPost = isPost && isStory(item.data as ModalPost);
  const isUpload = item.type === "upload";

  const dateStr = isPost
    ? (item.data as ModalPost).scheduled_date
    : (item.data as ModalUpload).target_date ?? (item.data as ModalUpload).created_at;
  const initialDateKey = dateStr ? new Date(dateStr).toLocaleDateString("en-CA") : "";
  // Whether this item is actually sitting in a week column already (vs. an inbox item that
  // falls back to its upload timestamp for display only) — determines whether changing the
  // date offers a week-scoped day picker or a free date input to place it anywhere.
  const hasAssignedDate = isPost
    ? !!(item.data as ModalPost).scheduled_date
    : !!(item.data as ModalUpload).target_date;

  // Carousel state — for upload groups and posts with multiple media URLs
  const carouselItems: ModalUpload[] | null =
    isUpload && item.type === "upload" && item.carouselItems && item.carouselItems.length > 1
      ? [...item.carouselItems].sort((a, b) => (a.carousel_order ?? 0) - (b.carousel_order ?? 0))
      : null;
  const postMediaUrls: string[] | null =
    isPost ? ((item.data as ModalPost).media_urls?.length ?? 0) > 1 ? (item.data as ModalPost).media_urls! : null : null;
  const carouselLength = carouselItems?.length ?? postMediaUrls?.length ?? 0;
  const [carouselIndex, setCarouselIndex] = useState(0);

  const carouselPrev = () => setCarouselIndex(i => (i - 1 + carouselLength) % carouselLength);
  const carouselNext = () => setCarouselIndex(i => (i + 1) % carouselLength);

  // Social preview platform selector
  const [selectedPlatform, setSelectedPlatform] = useState<PreviewPlatform>(() => {
    if (!isPost) return "instagram";
    const modalPost = item.data as ModalPost;
    const targets = normalizeTargetPlatforms(modalPost.target_platforms);
    return pickDefaultPlatform(targets.length > 0 ? targets : modalPost.platforms_scheduled);
  });

  // Post-specific state
  const [steps, setSteps] = useState<ApprovalStep[]>(
    isPost ? (item.data as ModalPost).approval_steps ?? [] : []
  );
  const [isLoadingPipeline, setIsLoadingPipeline] = useState(isPost);
  const [comments, setComments] = useState<ThreadComment[]>([]);
  const [isLoadingComments, setIsLoadingComments] = useState(true);

  // Download state
  const [isDownloading, setIsDownloading] = useState(false);

  // Action state
  const [isActioning, setIsActioning] = useState(false);
  const [actionDone, setActionDone] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    "approved" | "rejected" | "changes_requested" | null
  >(null);
  const [actionComment, setActionComment] = useState("");

  // Comment composer
  const { setMember } = usePortal();
  const mentionables = useMentionables({ portalToken });
  const composer = useCommentComposer(mentionables);
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const commentsEndRef = useRef<HTMLDivElement>(null);

  // Approval version history (posts only)
  const [approvalHistory, setApprovalHistory] = useState<Array<{
    id: string;
    changed_at: string;
    changed_by: string | null;
    previous_approval_status: string | null;
    new_approval_status: string | null;
    previous_client_feedback: string | null;
    new_client_feedback: string | null;
  }>>([]);
  const [showHistory, setShowHistory] = useState(false);

  // Upload review notes (shown as update notifications)
  const [localReviewNotes] = useState<string | null>(
    isUpload ? (item.data as ModalUpload).review_notes : null
  );

  // Editable notes (uploads only) — compute initial value directly from item.data
  const initialNotes = isUpload
    ? (() => {
        const raw = (item.data as ModalUpload).notes;
        if (!raw) return "";
        return raw
          .split('\n')
          .filter(line => !/^\[.*?—.*?—.*?\]:/.test(line))
          .join('\n')
          .trim();
      })()
    : "";
  const [editedNotes, setEditedNotes] = useState<string>(initialNotes);
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [notesSaveError, setNotesSaveError] = useState<string | null>(null);
  const [notesSaved, setNotesSaved] = useState(false);
  const notesChanged = isUpload && editedNotes !== initialNotes;

  // Editable caption (posts only)
  const initialCaption = isPost ? (item.data as ModalPost).caption || "" : "";
  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const [editedCaption, setEditedCaption] = useState<string>(initialCaption);
  const [isSavingCaption, setIsSavingCaption] = useState(false);
  const [captionSaveError, setCaptionSaveError] = useState<string | null>(null);
  const [captionSaved, setCaptionSaved] = useState(false);

  // Tags (posts and uploads)
  const [postTags, setPostTags] = useState<Array<{ id: string; name: string; color: string }>>(
    isPost ? (item.data as ModalPost).tags ?? [] : (item.data as ModalUpload).tags ?? []
  );
  const [isTagOpen, setIsTagOpen] = useState(false);
  const tagButtonRef = useRef<HTMLButtonElement>(null);

  // Editable scheduled date (posts and uploads)
  const [isEditingDate, setIsEditingDate] = useState(false);
  const [editDateValue, setEditDateValue] = useState(initialDateKey);
  const [isSavingDate, setIsSavingDate] = useState(false);
  const [dateSaveError, setDateSaveError] = useState<string | null>(null);
  // The day shown in the header once changed here; item.data keeps the day the modal opened with
  const [currentDateKey, setCurrentDateKey] = useState<string | null>(null);
  const [dateSaved, setDateSaved] = useState(false);

  // Scroll comments into view on load
  const scrollToBottom = () => {
    commentsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  // ── Data fetching ────────────────────────────────────────────────────────

  const fetchPipeline = useCallback(async () => {
    if (!isPost) return;
    const postId = (item.data as ModalPost).id;
    setIsLoadingPipeline(true);
    try {
      const res = await fetch(
        `/api/posts/${postId}/approval-pipeline?portal_token=${encodeURIComponent(
          portalToken
        )}&post_type=calendar_scheduled`
      );
      const data = await res.json();
      if (res.ok) setSteps(data.steps ?? []);
    } catch (err) {
      logger.error("Pipeline fetch error:", err);
    } finally {
      setIsLoadingPipeline(false);
    }
  }, [isPost, item.data, portalToken]);

  const itemId = isPost ? (item.data as ModalPost).id : (item.data as ModalUpload).id;
  const commentPostType = isPost ? "calendar_scheduled" : "portal_upload";

  const fetchComments = useCallback(async () => {
    setIsLoadingComments(true);
    try {
      const res = await fetch(
        `/api/posts/${itemId}/comments?portal_token=${encodeURIComponent(
          portalToken
        )}&post_type=${commentPostType}`
      );
      const data = await res.json();
      if (res.ok) setComments(data.comments ?? []);
    } catch (err) {
      logger.error("Comments fetch error:", err);
    } finally {
      setIsLoadingComments(false);
    }
  }, [itemId, portalToken, commentPostType]);

  const fetchApprovalHistory = useCallback(async () => {
    if (!isPost) return;
    const postId = (item.data as ModalPost).id;
    try {
      const res = await fetch(
        `/api/portal/approval-history?token=${encodeURIComponent(portalToken)}&postId=${postId}`
      );
      if (res.ok) {
        const data = await res.json();
        setApprovalHistory(data.history ?? []);
      }
    } catch {
      // non-fatal
    }
  }, [isPost, item.data, portalToken]);

  useEffect(() => {
    fetchPipeline();
    fetchComments();
    fetchApprovalHistory();
  }, [fetchPipeline, fetchComments, fetchApprovalHistory]);

  useEffect(() => {
    if (!isLoadingComments && comments.length > 0) scrollToBottom();
  }, [isLoadingComments, comments.length]);

  // ── Approval actions (posts) ─────────────────────────────────────────────

  const activeStep = steps.find((s) => s.status === "pending");
  const isMyTurn = !!(party && activeStep?.party?.id === party.id);

  const handlePostAction = async (
    action: "approved" | "rejected" | "changes_requested"
  ) => {
    if (!party || !isPost) return;
    if (
      (action === "rejected" || action === "changes_requested") &&
      !actionComment.trim()
    ) {
      setPendingAction(action);
      return;
    }
    setIsActioning(true);
    setActionError(null);
    try {
      const res = await fetch("/api/portal/approve-step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal_token: portalToken,
          post_id: (item.data as ModalPost).id,
          post_type: "calendar_scheduled",
          action,
          actioned_by: party.name,
          comments: actionComment.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Failed to submit");
        return;
      }
      setActionDone(
        action === "approved"
          ? "Approved!"
          : action === "rejected"
          ? "Rejected"
          : "Changes requested"
      );
      setTimeout(() => {
        onActioned();
      }, 1500);
    } catch (err) {
      logger.error("Action error:", err);
      setActionError("Failed to submit. Please try again.");
    } finally {
      setIsActioning(false);
      setPendingAction(null);
    }
  };

  // ── Direct approval (portal token, no pipeline required) ────────────────

  const handleDirectApproval = async (status: "approved" | "rejected") => {
    if (!isPost) return;
    setIsActioning(true);
    setActionError(null);
    try {
      const res = await fetch("/api/portal/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          post_id: (item.data as ModalPost).id,
          post_type: "planner_scheduled",
          approval_status: status,
          client_comments: "",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Failed to submit");
        return;
      }
      setActionDone(status === "approved" ? "Approved!" : "Rejected");
      setTimeout(() => {
        onActioned();
      }, 1500);
    } catch (err) {
      logger.error("Direct approval error:", err);
      setActionError("Failed to submit. Please try again.");
    } finally {
      setIsActioning(false);
    }
  };

  // ── Set / clear status from the modal (posts) ───────────────────────────

  const [statusOverride, setStatusOverride] = useState<EditableApprovalStatus | null>(null);

  const handleSetStatus = async (status: EditableApprovalStatus): Promise<boolean> => {
    if (!isPost) return false;
    const postId = (item.data as ModalPost).id;
    try {
      const res = await fetch("/api/portal/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          post_id: postId,
          post_type: "planner_scheduled",
          approval_status: status,
          client_comments: "",
        }),
      });
      if (!res.ok) return false;
      setStatusOverride(status);
      onApprovalStatusChange?.(postId, status);
      fetchApprovalHistory();
      return true;
    } catch (err) {
      logger.error("Status update error:", err);
      return false;
    }
  };

  // ── Upload approval ─────────────────────────────────────────────────────

  const handleUploadApproval = async (action: "approved" | "rejected") => {
    if (!isUpload) return;
    setIsActioning(true);
    setActionError(null);
    try {
      const newStatus = action === "approved" ? "completed" : "failed";
      const res = await fetch("/api/portal/upload", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          uploadId: (item.data as ModalUpload).id,
          status: newStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Failed to submit");
        return;
      }
      setActionDone(action === "approved" ? "Approved!" : "Rejected");
      setTimeout(() => {
        onActioned();
      }, 1500);
    } catch (err) {
      logger.error("Upload approval error:", err);
      setActionError("Failed to submit. Please try again.");
    } finally {
      setIsActioning(false);
    }
  };

  // ── Tag toggle ───────────────────────────────────────────────────────────

  const handleTagToggle = async (tagId: string, tag: { id: string; name: string; color: string }, isSelected: boolean) => {
    const postId = isPost ? (item.data as ModalPost).id : (item.data as ModalUpload).id;
    if (isSelected) {
      const next = postTags.filter(t => t.id !== tagId);
      setPostTags(next);
      const res = await fetch(
        `/api/portal/post-tags?portal_token=${encodeURIComponent(portalToken)}&post_id=${postId}&tag_id=${tagId}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        setPostTags(prev => [...prev, tag]);
      } else {
        onTagsChange?.(postId, next);
      }
    } else {
      const next = [...postTags, tag];
      setPostTags(next);
      const res = await fetch("/api/portal/post-tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portal_token: portalToken, post_id: postId, tag_id: tagId }),
      });
      if (!res.ok) {
        setPostTags(prev => prev.filter(t => t.id !== tagId));
      } else {
        onTagsChange?.(postId, next);
      }
    }
  };

  // ── Save upload notes ────────────────────────────────────────────────────

  const handleSaveNotes = async () => {
    if (!isUpload) return;
    setIsSavingNotes(true);
    setNotesSaveError(null);
    setNotesSaved(false);
    try {
      const res = await fetch("/api/portal/upload", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          uploadId: (item.data as ModalUpload).id,
          notes: editedNotes.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setNotesSaveError(data.error ?? "Failed to save");
        return;
      }
      const savedNotes = editedNotes.trim() || null;
      onNotesChange?.((item.data as ModalUpload).id, savedNotes);
      setNotesSaved(true);
      setTimeout(() => setNotesSaved(false), 2000);
    } catch {
      setNotesSaveError("Failed to save notes");
    } finally {
      setIsSavingNotes(false);
    }
  };

  // ── Save caption ─────────────────────────────────────────────────────────

  const handleSaveCaption = async () => {
    if (!isPost) return;
    if (editedCaption === initialCaption) {
      setIsEditingCaption(false);
      return;
    }
    setIsSavingCaption(true);
    setCaptionSaveError(null);
    setCaptionSaved(false);
    try {
      const res = await fetch("/api/portal/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          postId: (item.data as ModalPost).id,
          caption: editedCaption,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCaptionSaveError(data.error ?? "Failed to save");
        return;
      }
      onCaptionChange?.((item.data as ModalPost).id, editedCaption);
      setIsEditingCaption(false);
      setCaptionSaved(true);
      setTimeout(() => setCaptionSaved(false), 2000);
    } catch {
      setCaptionSaveError("Failed to save caption");
    } finally {
      setIsSavingCaption(false);
    }
  };

  const handleCancelCaptionEdit = () => {
    setEditedCaption(initialCaption);
    setIsEditingCaption(false);
    setCaptionSaveError(null);
  };

  // ── Save posting time ────────────────────────────────────────────────────

  const [postTime, setPostTime] = useState(isPost ? (item.data as ModalPost).scheduled_time ?? null : null);

  const handleSaveTime = async (newTime: string): Promise<string | null> => {
    try {
      const res = await fetch("/api/portal/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          postId: (item.data as ModalPost).id,
          scheduled_time: newTime,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return data.error ?? "Failed to update time";
      }
      setPostTime(`${newTime}:00`);
      onActioned();
      return null;
    } catch {
      return "Failed to update time";
    }
  };

  // ── Save scheduled date ──────────────────────────────────────────────────

  const handleSaveDate = async (dateKeyOverride?: string) => {
    const nextDateKey = dateKeyOverride ?? editDateValue;
    const previousDateKey = currentDateKey;
    if (!nextDateKey || nextDateKey === (currentDateKey ?? initialDateKey)) {
      setIsEditingDate(false);
      return;
    }
    // Show the new day straight away; put the old one back if the save fails
    setCurrentDateKey(nextDateKey);
    setEditDateValue(nextDateKey);
    setIsEditingDate(false);
    setDateSaved(false);
    setIsSavingDate(true);
    setDateSaveError(null);
    const revert = (message: string) => {
      setCurrentDateKey(previousDateKey);
      setEditDateValue(previousDateKey ?? initialDateKey);
      setDateSaveError(message);
    };
    try {
      if (isPost) {
        const res = await fetch("/api/portal/calendar", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: portalToken,
            postId: (item.data as ModalPost).id,
            scheduled_date: nextDateKey,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          revert(data.error ?? "Failed to update date");
          return;
        }
      } else {
        // Carousel items must move together so they stay grouped under one day.
        const idsToUpdate = carouselItems && carouselItems.length > 1
          ? carouselItems.map(c => c.id)
          : [(item.data as ModalUpload).id];
        const results = await Promise.all(idsToUpdate.map(uploadId =>
          fetch("/api/portal/upload", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: portalToken, uploadId, targetDate: nextDateKey }),
          })
        ));
        if (results.some(r => !r.ok)) {
          revert("Failed to update date");
          return;
        }
      }
      setDateSaved(true);
      setTimeout(() => setDateSaved(false), 2000);
      onActioned();
    } catch {
      revert("Failed to update date");
    } finally {
      setIsSavingDate(false);
    }
  };

  // ── Post comment ─────────────────────────────────────────────────────────

  const handlePostComment = async () => {
    if (!composer.draft.text.trim()) return;
    setIsPostingComment(true);
    setCommentError(null);
    try {
      const res = await fetch(`/api/posts/${itemId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal_token: portalToken,
          ...composer.payload(),
          post_type: commentPostType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        // Signed out on this device (e.g. session expired) — back to the sign-in screen
        if (data.code === "not_signed_in") setMember(null);
        setCommentError(data.error ?? "Failed to post");
        return;
      }
      setComments((prev) => [...prev, data.comment]);
      composer.reset();
      setTimeout(scrollToBottom, 100);
    } catch {
      setCommentError("Failed to post comment");
    } finally {
      setIsPostingComment(false);
    }
  };

  // ── Improve: comment + "needs_attention" status in one go (posts) ─────────

  const handleImprove = async () => {
    if (!isPost) return;
    const feedback = composer.draft.text.trim();
    if (!feedback) {
      setActionError("Write what needs improving in the comment box first.");
      return;
    }
    const postId = (item.data as ModalPost).id;
    setIsActioning(true);
    setActionError(null);
    try {
      const res = await fetch("/api/portal/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: portalToken,
          post_id: postId,
          post_type: "planner_scheduled",
          approval_status: "needs_attention",
          client_comments: feedback,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Failed to submit");
        return;
      }
      // Also leave the feedback in the comment thread so the agency sees it there.
      await handlePostComment();
      setStatusOverride("needs_attention");
      onApprovalStatusChange?.(postId, "needs_attention");
      setActionDone("Improve requested");
      setTimeout(() => {
        onActioned();
      }, 1500);
    } catch (err) {
      logger.error("Improve request error:", err);
      setActionError("Failed to submit. Please try again.");
    } finally {
      setIsActioning(false);
    }
  };

  // ── Download ─────────────────────────────────────────────────────────────

  const handleDownload = async () => {
    if (!isUpload) return;
    const items = carouselItems ?? [(item.data as ModalUpload)];
    setIsDownloading(true);
    try {
      for (let i = 0; i < items.length; i++) {
        const upload = items[i];
        if (!upload.file_url) continue;
        try {
          const res = await fetch(upload.file_url);
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = upload.file_name || `file-${i + 1}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          if (i < items.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 400));
          }
        } catch {
          window.open(upload.file_url, "_blank");
        }
      }
    } finally {
      setIsDownloading(false);
    }
  };

  // ── Close on escape ──────────────────────────────────────────────────────

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // ── Derived values ───────────────────────────────────────────────────────

  // Active media for the current carousel index
  const activeUpload: ModalUpload | null = carouselItems ? carouselItems[carouselIndex] : null;

  const imageUrl = isPost
    ? (postMediaUrls ? postMediaUrls[carouselIndex] : (item.data as ModalPost).image_url)
    : (activeUpload ? activeUpload.file_url : (item.data as ModalUpload).file_url);

  const isVideoUrl = (url?: string | null) => {
    if (!url) return false;
    const lower = url.toLowerCase().split("?")[0];
    return [".mp4", ".mov", ".webm", ".avi", ".m4v"].some(ext => lower.endsWith(ext));
  };

  const activeFileType = activeUpload?.file_type ?? (isUpload ? (item.data as ModalUpload).file_type : null);

  const isVideoFile =
    (isUpload && activeFileType?.startsWith("video/")) ||
    (isPost && isVideoUrl(imageUrl));

  const isImageFile = isPost
    ? (!!imageUrl && !isVideoFile)
    : activeFileType?.startsWith("image/");

  const title = isPost ? "Post" : (item.data as ModalUpload).file_name;

  const approvalStatus = isPost
    ? statusOverride ?? (item.data as ModalPost).approval_status
    : ((item.data as ModalUpload).one_time_approval?.approval_status ?? mapUploadStatus((item.data as ModalUpload).status));

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative bg-white rounded-none sm:rounded-2xl shadow-2xl w-full max-w-4xl h-dvh sm:h-auto max-h-dvh sm:max-h-[92vh] pt-[env(safe-area-inset-top)] sm:pt-0 flex flex-col overflow-hidden">

        {/* ── Header ── */}
        <div className="flex items-start justify-between px-5 py-3.5 border-b border-gray-100 flex-shrink-0">
          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0 h-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                {isStoryPost ? "Calendar Story" : isPost ? "Calendar Post" : "Queue Item"}
              </span>
              {isPost && <PlatformBadges platforms={(item.data as ModalPost).target_platforms} size={20} />}
              {isStoryPost && <StoryBadge />}
              {isEditingDate && !hasAssignedDate ? (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    value={editDateValue}
                    onChange={(e) => setEditDateValue(e.target.value)}
                    disabled={isSavingDate}
                    className="text-xs border border-gray-200 rounded-full px-2 py-0.5 text-gray-700 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveDate()}
                    disabled={isSavingDate || !editDateValue}
                    className="inline-flex items-center gap-1 text-xs font-medium text-white bg-gray-900 rounded-full px-2 py-0.5 hover:bg-gray-700 transition-colors disabled:opacity-40"
                  >
                    {isSavingDate ? <Loader2 className="w-3 h-3 animate-spin" /> : "Save"}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setIsEditingDate(false); setEditDateValue(initialDateKey); setDateSaveError(null); }}
                    disabled={isSavingDate}
                    className="text-xs text-gray-400 hover:text-gray-600 px-1 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingDate((open) => !open)}
                  className="inline-flex items-center gap-1 text-xs text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-full px-2 py-0.5 transition-colors"
                  title={hasAssignedDate ? "Change the day within this week" : "Set date"}
                >
                  <Calendar className="w-3 h-3" />
                  {currentDateKey || dateStr
                    ? new Date(currentDateKey ? `${currentDateKey}T12:00:00` : dateStr!).toLocaleDateString("en-GB", {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                      })
                    : "Set date"}
                  {isSavingDate ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : dateSaved ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Pencil className="w-2.5 h-2.5 opacity-60" />
                  )}
                </button>
              )}
              {isPost && hasAssignedDate && (
                <PostTimeChip time={postTime} onSave={handleSaveTime} />
              )}
              {dateSaveError && (
                <span className="text-xs text-red-600">{dateSaveError}</span>
              )}
            </div>
            {isEditingDate && hasAssignedDate && (
              <div className="pt-1 max-w-xs">
                <WeekDayChooser
                  weekStart={weekStartForDateKey(editDateValue || initialDateKey)}
                  selectedDateKey={editDateValue || initialDateKey}
                  onSelect={(dateKey) => handleSaveDate(dateKey)}
                  disabled={isSavingDate}
                />
                <button
                  type="button"
                  onClick={() => { setIsEditingDate(false); setDateSaveError(null); }}
                  disabled={isSavingDate}
                  className="text-xs text-gray-400 hover:text-gray-600 mt-1 disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {isUpload && (
              <>
                {(carouselItems ?? [(item.data as ModalUpload)]).some(u => u.file_url) && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleDownload(); }}
                    disabled={isDownloading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-700 border border-gray-200 hover:bg-gray-100 transition-colors disabled:opacity-50"
                  >
                    {isDownloading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {carouselItems && carouselItems.length > 1
                      ? `Download all (${carouselItems.length})`
                      : "Download"}
                  </button>
                )}
                {onDeleteUpload && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = carouselItems && carouselItems.length > 1
                        ? carouselItems.map(c => c.id)
                        : [(item.data as ModalUpload).id];
                      onDeleteUpload(ids);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 border border-red-200 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {carouselItems && carouselItems.length > 1 ? `Delete all ${carouselItems.length}` : 'Delete'}
                  </button>
                )}
              </>
            )}
            <button
              onClick={onClose}
              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">

          {/* LEFT — social preview (posts) or raw media (uploads) */}
          <div className="lg:w-[45%] flex-shrink-0 bg-gray-50 flex flex-col lg:border-r border-b lg:border-b-0 border-gray-100 overflow-y-auto">

            {/* Show social preview for posts AND image uploads; fallback for video/file */}
            {isStoryPost ? (
              <div className="px-3 pt-4 pb-4">
                <StoryPreview
                  mediaUrls={[(item.data as ModalPost).media_urls?.[0], (item.data as ModalPost).image_url]}
                  accountName={brandName}
                  accountAvatarUrl={brandLogoUrl}
                  targetPlatforms={(item.data as ModalPost).target_platforms}
                />
              </div>
            ) : (isPost || isImageFile) ? (
              <>
                {/* Platform switcher */}
                <div className="flex items-center gap-1 px-4 pt-4 pb-2 flex-shrink-0">
                  {PREVIEW_PLATFORMS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedPlatform(p.id)}
                      className={`flex-1 py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all ${
                        selectedPlatform === p.id
                          ? "bg-white shadow-sm text-gray-900 ring-1 ring-gray-200"
                          : "text-gray-400 hover:text-gray-600"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* Social preview */}
                <div className="flex-1 px-3 pb-4">
                  <SocialPreviewCard
                    platform={selectedPlatform}
                    accountName={brandName || "Your Account"}
                    accountAvatarUrl={brandLogoUrl}
                    caption={
                      isPost
                        ? editedCaption
                        : (item.data as ModalUpload).notes || ""
                    }
                    imageUrl={imageUrl ?? undefined}
                    mediaUrls={
                      carouselItems
                        ? carouselItems.map(c => c.file_url)
                        : postMediaUrls ?? undefined
                    }
                    scheduledDate={
                      isPost
                        ? (item.data as ModalPost).scheduled_date ?? undefined
                        : undefined
                    }
                    scheduledTime={
                      isPost
                        ? postTime ?? undefined
                        : undefined
                    }
                  />
                </div>
              </>
            ) : isVideoFile ? (
              <div className="flex-1 flex flex-col items-center justify-center p-4 gap-3 relative">
                <video
                  src={imageUrl ? playableVideoSrc(imageUrl) : undefined}
                  controls
                  playsInline
                  className="w-full rounded-xl max-h-[420px] bg-black"
                  style={{ aspectRatio: '16/9' }}
                />
                {/* Carousel navigation for video carousels */}
                {carouselLength > 1 && (
                  <div className="flex items-center gap-3 mt-2">
                    <button onClick={carouselPrev} className="w-8 h-8 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors">
                      <ChevronLeft className="w-4 h-4 text-gray-600" />
                    </button>
                    <span className="text-xs text-gray-500 font-medium">{carouselIndex + 1} / {carouselLength}</span>
                    <button onClick={carouselNext} className="w-8 h-8 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors">
                      <ChevronRight className="w-4 h-4 text-gray-600" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center p-6">
                <div className="flex flex-col items-center gap-3 text-gray-400">
                  <div className="w-20 h-20 rounded-2xl bg-gray-200 flex items-center justify-center">
                    <FileText className="w-10 h-10" />
                  </div>
                  <span className="text-sm font-medium">No preview</span>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT — details + actions + comments */}
          <div className="flex-1 overflow-y-auto flex flex-col">
            <div className="p-5 space-y-5">

              {/* Title */}
              <div>
                <h2 className="text-base font-semibold text-gray-900 break-words">{title}</h2>
              </div>

              {/* Scheduled/posted-to platforms + when */}
              {isPost && <PublishStatusBadge post={item.data as ModalPost} variant="panel" />}

              {/* Tags */}
              <div className="relative">
                <div className="flex flex-wrap items-center gap-1.5">
                  {postTags.map(tag => (
                    <span
                      key={tag.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium text-white"
                      style={{ backgroundColor: tag.color }}
                    >
                      {tag.name}
                    </span>
                  ))}
                  <button
                    ref={tagButtonRef}
                    type="button"
                    onClick={() => setIsTagOpen(prev => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs text-gray-400 border border-dashed border-gray-300 hover:border-gray-400 hover:text-gray-600 transition-colors"
                  >
                    <Tag className="w-3 h-3" />
                    Tags
                  </button>
                </div>
                {isTagOpen && (
                  <PortalTagDropdown
                    isOpen={isTagOpen}
                    onClose={() => setIsTagOpen(false)}
                    portalToken={portalToken}
                    postId={isPost ? (item.data as ModalPost).id : (item.data as ModalUpload).id}
                    selectedTagIds={postTags.map(t => t.id)}
                    onTagToggle={handleTagToggle}
                    position={
                      tagButtonRef.current
                        ? (() => {
                            const r = tagButtonRef.current!.getBoundingClientRect();
                            return { top: r.bottom, left: r.left };
                          })()
                        : undefined
                    }
                  />
                )}
              </div>

              {/* Copy / Caption */}
              {isPost ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                      {isStoryPost ? "Caption (not shown on Stories)" : "Caption"}
                    </p>
                    {captionSaved && (
                      <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> Saved
                      </span>
                    )}
                  </div>
                  {isEditingCaption ? (
                    <div>
                      <Textarea
                        autoFocus
                        value={editedCaption}
                        onChange={(e) => setEditedCaption(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            handleSaveCaption();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            handleCancelCaptionEdit();
                          }
                        }}
                        placeholder="Add a caption..."
                        className="text-sm min-h-[100px] resize-none"
                        disabled={isSavingCaption}
                      />
                      {captionSaveError && (
                        <p className="text-xs text-red-600 mt-1">{captionSaveError}</p>
                      )}
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          type="button"
                          onClick={handleSaveCaption}
                          disabled={isSavingCaption || editedCaption === initialCaption}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 text-white hover:bg-gray-700 transition-colors disabled:opacity-50"
                        >
                          {isSavingCaption ? (
                            <><Loader2 className="w-3 h-3 animate-spin" /> Saving…</>
                          ) : (
                            "Save"
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelCaptionEdit}
                          disabled={isSavingCaption}
                          className="text-xs text-gray-400 hover:text-gray-600 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditingCaption(true)}
                      className="w-full text-left text-sm text-gray-700 whitespace-pre-wrap leading-relaxed bg-gray-50 hover:bg-gray-100 rounded-lg p-3 border border-gray-100 transition-colors"
                    >
                      {editedCaption || <span className="text-gray-400">Click to add a caption…</span>}
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                      Notes / Copy
                    </p>
                    {notesSaved && (
                      <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> Saved
                      </span>
                    )}
                  </div>
                  <Textarea
                    value={editedNotes}
                    onChange={(e) => setEditedNotes(e.target.value)}
                    placeholder="Add notes or copy for this upload..."
                    className="text-sm min-h-[100px] resize-none"
                    disabled={isSavingNotes}
                  />
                  {notesSaveError && (
                    <p className="text-xs text-red-600 mt-1">{notesSaveError}</p>
                  )}
                  {notesChanged && (
                    <button
                      type="button"
                      onClick={handleSaveNotes}
                      disabled={isSavingNotes}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 text-white hover:bg-gray-700 transition-colors disabled:opacity-50"
                    >
                      {isSavingNotes ? (
                        <><Loader2 className="w-3 h-3 animate-spin" /> Saving…</>
                      ) : (
                        "Save notes"
                      )}
                    </button>
                  )}
                </div>
              )}

              {/* Review feedback notifications (uploads only) */}
              {isUpload && localReviewNotes && (
                <div>
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
                    Review Feedback
                  </p>
                  <div className="space-y-2">
                    {localReviewNotes
                      .split(/\n\n/)
                      .filter(Boolean)
                      .map((entry, i) => {
                        const isApproved = entry.startsWith("approved:");
                        const displayText = isApproved
                          ? `Approved — ${entry.slice("approved:".length)}`
                          : entry;
                        return (
                          <div
                            key={i}
                            className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${
                              isApproved
                                ? "bg-green-50 border border-green-200 text-green-800"
                                : "bg-amber-50 border border-amber-200 text-amber-800"
                            }`}
                          >
                            {isApproved ? (
                              <CheckCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-green-600" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-amber-500" />
                            )}
                            <span className="whitespace-pre-wrap">{displayText}</span>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* ── STATUS ── */}
              <div className="border-t border-gray-100 pt-4">
                <div className="flex items-center gap-2 mb-3">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                    Status
                  </p>
                  <StatusBadge status={approvalStatus} />
                  {isPost && (() => {
                    const lastActioned = steps
                      .filter(s => s.actioned_at)
                      .sort((a, b) => new Date(b.actioned_at!).getTime() - new Date(a.actioned_at!).getTime())[0];
                    return lastActioned?.actioned_at ? (
                      <span className="text-[10px] text-gray-400">
                        {new Date(lastActioned.actioned_at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    ) : null;
                  })()}
                </div>
                {isPost && (
                  <div className="mb-3">
                    <ApprovalStatusEditor status={approvalStatus} onChange={handleSetStatus} />
                  </div>
                )}
                {isPost && (
                  isLoadingPipeline ? (
                    <div className="flex items-center gap-2 text-sm text-gray-400">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading...
                    </div>
                  ) : steps.length > 0 ? (
                    <PipelineSteps steps={steps} myPartyId={party?.id} />
                  ) : null
                )}
              </div>

              {/* ── ONE-TIME LINK APPROVAL ── */}
              {(() => {
                const ota = isUpload
                  ? (item.data as ModalUpload).one_time_approval
                  : (item.data as ModalPost).one_time_approval;
                if (!ota) return null;
                const statusColor =
                  ota.approval_status === 'approved' ? 'bg-green-50 border-green-200 text-green-800' :
                  ota.approval_status === 'rejected' ? 'bg-red-50 border-red-200 text-red-800' :
                  ota.approval_status === 'needs_attention' ? 'bg-yellow-50 border-yellow-200 text-yellow-800' :
                  'bg-gray-50 border-gray-200 text-gray-700';
                const statusIcon =
                  ota.approval_status === 'approved' ? <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" /> :
                  ota.approval_status === 'rejected' ? <XCircle className="w-3.5 h-3.5 flex-shrink-0" /> :
                  ota.approval_status === 'needs_attention' ? <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" /> :
                  null;
                const timestamp = ota.approved_at || ota.updated_at;
                return (
                  <div className="border-t border-gray-100 pt-4">
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                      Approval Feedback
                    </p>
                    <div className={`rounded-lg border px-3 py-2.5 ${statusColor}`}>
                      <div className="flex items-center gap-2 mb-1">
                        {statusIcon}
                        <span className="text-xs font-semibold capitalize">
                          {ota.approval_status === 'needs_attention' ? 'Improve' : ota.approval_status}
                        </span>
                        {timestamp && (
                          <span className="text-[10px] opacity-60 ml-auto">
                            {new Date(timestamp).toLocaleString(undefined, {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                      {ota.client_comments && (
                        <p className="text-xs whitespace-pre-wrap mt-1 opacity-90">{ota.client_comments}</p>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* ── APPROVAL HISTORY ── */}
              {isPost && approvalHistory.length > 0 && (
                <div className="border-t border-gray-100 pt-4">
                  <button
                    onClick={() => setShowHistory(h => !h)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-gray-400 uppercase tracking-wide hover:text-gray-600 transition-colors w-full text-left"
                  >
                    <span>Approval History ({approvalHistory.length})</span>
                    <span className="ml-auto text-gray-300">{showHistory ? '▲' : '▼'}</span>
                  </button>
                  {showHistory && (
                    <ol className="mt-2 space-y-2">
                      {approvalHistory.map((entry) => (
                        <li key={entry.id} className="flex gap-2 text-xs">
                          <div className="mt-0.5 w-2 h-2 rounded-full bg-gray-300 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <StatusBadge status={entry.new_approval_status ?? undefined} />
                              {entry.previous_approval_status && (
                                <span className="text-gray-400 line-through text-[10px]">
                                  {entry.previous_approval_status === 'needs_attention' ? 'Improve' : entry.previous_approval_status}
                                </span>
                              )}
                              <span className="text-gray-400 ml-auto flex-shrink-0">
                                {new Date(entry.changed_at).toLocaleString(undefined, {
                                  day: 'numeric', month: 'short',
                                  hour: '2-digit', minute: '2-digit',
                                })}
                              </span>
                            </div>
                            {entry.new_client_feedback && (
                              <p className="mt-1 text-gray-500 italic truncate">{entry.new_client_feedback}</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {/* ── COMMENTS ── */}
              <div className="border-t border-gray-100 pt-4 space-y-4">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-gray-400" />
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                      Comments
                      {comments.length > 0 && (
                        <span className="ml-1.5 bg-gray-100 text-gray-500 rounded-full px-1.5 py-0.5 text-[10px]">
                          {comments.length}
                        </span>
                      )}
                    </p>
                  </div>

                  {isLoadingComments ? (
                    <div className="flex items-center gap-2 text-sm text-gray-400">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading comments...
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                      <CommentThreadList
                        comments={comments}
                        emptyText="No comments yet — be the first!"
                        onReply={composer.startReply}
                      />
                      <div ref={commentsEndRef} />
                    </div>
                  )}

                  {/* Comment composer */}
                  <div className="space-y-1.5">
                    {composer.replyTo && (
                      <ReplyingTo name={composer.replyTo.authorName} onCancel={composer.cancelReply} />
                    )}
                    <div className="relative">
                      <MentionTextarea
                        ref={composer.composerRef}
                        draft={composer.draft}
                        mentionables={mentionables}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            handlePostComment();
                          }
                        }}
                        placeholder="Add a comment... type @ to tag someone (⌘↵ to send)"
                        className="resize-none text-sm pr-12 min-h-[96px] pb-12"
                        disabled={isPostingComment}
                      />
                      {/* Send button — top right */}
                      <button
                        onClick={handlePostComment}
                        disabled={isPostingComment || !composer.draft.text.trim()}
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-gray-900 text-white flex items-center justify-center hover:bg-gray-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        {isPostingComment ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowUp className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {/* Approve / Reject buttons — bottom right */}
                      {!actionDone && (
                        <div className="absolute bottom-2 right-2 flex gap-1.5">
                          <button
                            onClick={() => isPost ? handleDirectApproval("approved") : handleUploadApproval("approved")}
                            disabled={isActioning}
                            className="h-8 rounded-full bg-green-600 text-white flex items-center justify-center gap-1.5 px-3 hover:bg-green-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed text-xs font-medium"
                          >
                            {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                            Approve
                          </button>
                          {isPost && (
                            <button
                              onClick={handleImprove}
                              disabled={isActioning || isPostingComment || !composer.draft.text.trim()}
                              title={composer.draft.text.trim() ? "Request changes with this comment" : "Write what needs improving first"}
                              className="h-8 rounded-full bg-amber-500 text-white flex items-center justify-center gap-1.5 px-3 hover:bg-amber-600 transition-colors disabled:opacity-30 disabled:cursor-not-allowed text-xs font-medium"
                            >
                              {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                              Improve
                            </button>
                          )}
                          <button
                            onClick={() => isPost ? handleDirectApproval("rejected") : handleUploadApproval("rejected")}
                            disabled={isActioning}
                            className="w-8 h-8 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            {isActioning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <XCircle className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      )}
                      {actionDone && (
                        <div className="absolute bottom-2 right-2 flex items-center gap-1.5 text-green-700 bg-green-50 border border-green-200 rounded-full px-2.5 py-1 text-xs font-medium">
                          <CheckCircle className="w-3.5 h-3.5" />
                          {actionDone}
                        </div>
                      )}
                    </div>
                    {(commentError || actionError) && (
                      <p className="text-xs text-red-600">{commentError || actionError}</p>
                    )}
                  </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
