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
  Calendar,
  ArrowUp,
  RotateCcw,
  Tag,
  Wand2,
  Replace,
  ImagePlus,
  Film,
} from "lucide-react";
import { LazyImageEditor } from "@/components/image-editor";
import PhotoSwapDialog from "@/components/PhotoSwapDialog";
import { uploadMediaToBlob } from "@/lib/blobUpload";
import { isVideoUrl } from "@/lib/videoUtils";
import { SocialPreviewCard } from "@/components/SocialPreviewCard";
import { WeekDayChooser } from "@/components/WeekDayChooser";
import { PostTimeChip } from "@/components/PostTimeChip";
import { PlatformBadges, PlatformPicker } from "@/components/PlatformBadges";
import { PublishStatusBadge } from "@/components/PublishStatusBadge";
import { PostTagPicker, type PostTag } from "@/components/PostTagPicker";
import { ApprovalStatusEditor, type EditableApprovalStatus } from "@/components/ApprovalStatusEditor";
import { normalizeTargetPlatforms, type TargetPlatform } from "@/lib/targetPlatforms";
import logger from "@/lib/logger";
import {
  CommentThreadList,
  MentionTextarea,
  ReplyingTo,
  useCommentComposer,
  useMentionables,
  type ThreadComment,
} from "@/components/comments";
import { CaptionTextarea } from '@/components/caption-library/CaptionTextarea';
import { PostResults } from "@/components/analytics/PostResults";
import { PostComments } from "@/components/social-comments/PostComments";
import { PostHistory } from "@/components/post-history/PostHistory";
import { FirstCommentField } from "@/components/social-comments/FirstCommentField";
import { accountFullName, platformName } from "@/lib/socialAccounts";
import { InstagramVideoSizeNotice } from "@/components/InstagramVideoNotices";

interface ApprovalStep {
  id: string;
  step_order: number;
  status: "pending" | "approved" | "rejected" | "changes_requested";
  party: { id: string; name: string; color: string | null } | null;
  actioned_by?: string | null;
  actioned_at?: string | null;
  comments?: string | null;
}

export interface ClientPostDetailItem {
  id: string;
  caption: string;
  image_url?: string | null;
  media_urls?: string[] | null;
  scheduled_date?: string | null;
  scheduled_time?: string | null;
  approval_status?: string;
  platforms_scheduled?: string[];
  late_status?: string | null;
  /** Zernio post id once scheduled — used to show the post's results */
  late_post_id?: string | null;
  target_platforms?: string[] | null;
  tags?: Array<{ id: string; name: string; color: string }>;
}

interface Props {
  post: ClientPostDetailItem;
  onClose: () => void;
  getAccessToken: () => string | null;
  accountName?: string;
  accountAvatarUrl?: string;
  onSaveCaption?: (newCaption: string) => Promise<boolean>;
  isSavingCaption?: boolean;
  onResubmit?: () => Promise<boolean>;
  isResubmitting?: boolean;
  onChangeDate?: (newDateKey: string) => Promise<boolean>;
  isChangingDate?: boolean;
  /** Save a new posting time ("HH:MM"); resolves to an error message, or null on success. */
  onChangeTime?: (newTime: string) => Promise<string | null>;
  onChangeTargetPlatforms?: (platforms: TargetPlatform[]) => Promise<boolean>;
  /** Set or clear ("pending") the approval status. */
  onChangeApprovalStatus?: (status: EditableApprovalStatus) => Promise<boolean>;
  /** Connected social accounts this post can be scheduled to from the modal. */
  scheduleAccounts?: Array<{ _id: string; platform: string; name?: string; username?: string; displayName?: string }>;
  /** Schedules the post to every picked account at once (one post to Facebook + Instagram, etc.). */
  onSchedule?: (accounts: Array<{ _id: string; platform: string; name?: string; username?: string; displayName?: string }>) => Promise<boolean | void>;
  /** True while a schedule is in flight (shows a spinner on the Schedule button). */
  isScheduling?: boolean;
  /** With onTagsChange, lets the agency add/remove the post's tags from the modal. */
  clientId?: string;
  onTagsChange?: (postId: string, tags: PostTag[]) => void;
  /** Save the post's photos after one was changed in the image editor. */
  onSaveMedia?: (mediaUrls: string[]) => Promise<boolean>;
}

function weekStartForDateKey(dateKey: string): Date {
  const date = new Date(dateKey + "T12:00:00");
  const dayOfWeek = date.getDay();
  const diff = date.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

type PreviewPlatform = "facebook" | "instagram" | "twitter" | "linkedin" | "tiktok";

const PREVIEW_PLATFORMS: { id: PreviewPlatform; label: string }[] = [
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "twitter", label: "Twitter/X" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "tiktok", label: "TikTok" },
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

function PipelineSteps({ steps }: { steps: ApprovalStep[] }) {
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
        </span>
      ))}
    </div>
  );
}

/** True once the post's scheduled time has passed. */
function isPastPost(post: ClientPostDetailItem): boolean {
  if (!post.scheduled_date) return false;
  const at = Date.parse(`${post.scheduled_date}T${post.scheduled_time || "00:00"}`);
  return !Number.isNaN(at) && at <= Date.now();
}

export function ClientPostDetailModal({ post, onClose, getAccessToken, accountName, accountAvatarUrl, onSaveCaption, isSavingCaption, onResubmit, isResubmitting, onChangeDate, isChangingDate, onChangeTime, onChangeTargetPlatforms, onChangeApprovalStatus, scheduleAccounts = [], onSchedule, isScheduling = false, clientId, onTagsChange, onSaveMedia }: Props) {
  const [tagAnchor, setTagAnchor] = useState<HTMLButtonElement | null>(null);
  const canEditTags = !!clientId && !!onTagsChange;
  const [targetPlatforms, setTargetPlatforms] = useState<TargetPlatform[]>(() =>
    normalizeTargetPlatforms(post.target_platforms)
  );
  const [platformsError, setPlatformsError] = useState<string | null>(null);

  // Image editor: the post's photos, which one is open, and the save in flight
  const postMedia = (post.media_urls?.length ? post.media_urls : [post.image_url]).filter(
    (u): u is string => !!u
  );
  const [editorIndex, setEditorIndex] = useState<number | null>(null);
  const [savingMediaIndex, setSavingMediaIndex] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  // The file just swapped in, for the "over Instagram's limit" notice (a stored URL has no size)
  const [swappedInFile, setSwappedInFile] = useState<File | null>(null);
  // Once a post is with Zernio (LATE), it publishes the image it was sent — changing
  // ours wouldn't change theirs, so editing waits until it's unscheduled.
  const sentToZernio = post.late_status === "scheduled" || post.late_status === "published";
  const canEditImages = !!onSaveMedia && !sentToZernio;

  // Swap a photo for a new upload (index === postMedia.length adds one to a post with none)
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  // Swap opens the client's Media Gallery (with "Upload a new file" in it); without a
  // client id there's no gallery, so it goes straight to the file picker
  const pickReplacement = (index: number) => {
    setReplaceIndex(index);
    setMediaError(null);
    if (clientId) setGalleryOpen(true);
    else replaceInputRef.current?.click();
  };

  const saveReplacement = async (index: number, url: string) => {
    if (!onSaveMedia) return;
    const next = index >= postMedia.length ? [...postMedia, url] : postMedia.map((u, i) => (i === index ? url : u));
    const ok = await onSaveMedia(next);
    if (!ok) setMediaError("Couldn't save the new photo. Please try again.");
  };

  const handleGalleryPick = async (_id: string, url: string) => {
    const index = replaceIndex;
    setGalleryOpen(false);
    setReplaceIndex(null);
    if (index === null) return;
    setSavingMediaIndex(index);
    try {
      await saveReplacement(index, url);
    } finally {
      setSavingMediaIndex(null);
    }
  };

  const handleReplaceFile = async (file: File | undefined) => {
    const index = replaceIndex;
    setReplaceIndex(null);
    if (replaceInputRef.current) replaceInputRef.current.value = "";
    if (index === null || !file) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      setMediaError("Choose a photo or video file.");
      return;
    }
    setSavingMediaIndex(index);
    setMediaError(null);
    try {
      const { url } = await uploadMediaToBlob(file, `content-${Date.now()}-${file.name}`);
      await saveReplacement(index, url);
      setSwappedInFile(file);
    } catch (err) {
      logger.error("Failed to replace post photo:", err);
      setMediaError("Couldn't upload the new photo. Please try again.");
    } finally {
      setSavingMediaIndex(null);
    }
  };

  const handleSaveEditedImage = async (index: number, file: File) => {
    if (!onSaveMedia) return;
    setEditorIndex(null);
    setSavingMediaIndex(index);
    setMediaError(null);
    try {
      const { url } = await uploadMediaToBlob(file, `content-${Date.now()}-${file.name}`);
      const next = postMedia.map((u, i) => (i === index ? url : u));
      const ok = await onSaveMedia(next);
      if (!ok) setMediaError("Couldn't save the edited image. Please try again.");
    } catch (err) {
      logger.error("Failed to save edited image:", err);
      setMediaError("Couldn't upload the edited image. Please try again.");
    } finally {
      setSavingMediaIndex(null);
    }
  };
  const [isSavingPlatforms, setIsSavingPlatforms] = useState(false);

  // Accounts picked in "Schedule". Starts with the accounts on the post's intended
  // platforms that it isn't scheduled to yet, so Facebook + Instagram is one click.
  const [scheduleSelection, setScheduleSelection] = useState<Set<string>>(() => {
    const targets = normalizeTargetPlatforms(post.target_platforms) as string[];
    const scheduled = post.platforms_scheduled ?? [];
    return new Set(
      scheduleAccounts
        .filter((a) => targets.includes(a.platform) && !scheduled.includes(a.platform))
        .map((a) => a._id)
    );
  });
  const toggleScheduleAccount = (accountId: string) => {
    setScheduleSelection((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  };
  const pickedScheduleAccounts = scheduleAccounts.filter((a) => scheduleSelection.has(a._id));

  const [selectedPlatform, setSelectedPlatform] = useState<PreviewPlatform>(() => {
    const targets = normalizeTargetPlatforms(post.target_platforms);
    return pickDefaultPlatform(targets.length > 0 ? targets : post.platforms_scheduled);
  });

  const handleTogglePlatform = async (platform: TargetPlatform) => {
    if (!onChangeTargetPlatforms || isSavingPlatforms) return;
    const previous = targetPlatforms;
    const isOn = previous.includes(platform);
    const next = normalizeTargetPlatforms(isOn ? previous.filter((p) => p !== platform) : [...previous, platform]);
    setTargetPlatforms(next);
    if (!isOn) setSelectedPlatform(platform);
    setPlatformsError(null);
    setIsSavingPlatforms(true);
    const ok = await onChangeTargetPlatforms(next);
    setIsSavingPlatforms(false);
    if (!ok) {
      setTargetPlatforms(previous);
      setPlatformsError("Failed to update platforms");
    }
  };

  const initialCaption = post.caption || "";
  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const [editedCaption, setEditedCaption] = useState<string>(initialCaption);
  const [captionSaveError, setCaptionSaveError] = useState<string | null>(null);
  const [captionSaved, setCaptionSaved] = useState(false);

  const handleSaveCaption = async () => {
    if (!onSaveCaption) return;
    if (editedCaption === initialCaption) {
      setIsEditingCaption(false);
      return;
    }
    setCaptionSaveError(null);
    setCaptionSaved(false);
    const ok = await onSaveCaption(editedCaption);
    if (!ok) {
      setCaptionSaveError("Failed to save caption");
      return;
    }
    setIsEditingCaption(false);
    setCaptionSaved(true);
    setTimeout(() => setCaptionSaved(false), 2000);
  };

  const handleCancelCaptionEdit = () => {
    setEditedCaption(initialCaption);
    setIsEditingCaption(false);
    setCaptionSaveError(null);
  };

  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [dateChangeError, setDateChangeError] = useState<string | null>(null);
  const [isSavingDate, setIsSavingDate] = useState(false);
  const [dateSaved, setDateSaved] = useState(false);
  const isDateBusy = isChangingDate || isSavingDate;

  // The parent shows the new day straight away and puts the old one back if the save fails
  const handleSelectDate = async (newDateKey: string) => {
    setIsDatePickerOpen(false);
    if (!onChangeDate || newDateKey === post.scheduled_date) return;
    setDateChangeError(null);
    setDateSaved(false);
    setIsSavingDate(true);
    const ok = await onChangeDate(newDateKey);
    setIsSavingDate(false);
    if (!ok) {
      setDateChangeError("Couldn't move this post. It's back on its original day.");
      return;
    }
    setDateSaved(true);
    setTimeout(() => setDateSaved(false), 2000);
  };

  const [steps, setSteps] = useState<ApprovalStep[]>([]);
  const [isLoadingPipeline, setIsLoadingPipeline] = useState(true);
  const [comments, setComments] = useState<ThreadComment[]>([]);
  const [isLoadingComments, setIsLoadingComments] = useState(true);

  const mentionables = useMentionables({ clientId, getAccessToken });
  const composer = useCommentComposer(mentionables);
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const commentsEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    commentsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const fetchPipeline = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    setIsLoadingPipeline(true);
    try {
      const res = await fetch(
        `/api/posts/${post.id}/approval-pipeline?post_type=calendar_scheduled`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await res.json();
      if (res.ok) setSteps(data.steps ?? []);
    } catch (err) {
      logger.error("Pipeline fetch error:", err);
    } finally {
      setIsLoadingPipeline(false);
    }
  }, [post.id, getAccessToken]);

  const fetchComments = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    setIsLoadingComments(true);
    try {
      const res = await fetch(
        `/api/posts/${post.id}/comments?post_type=calendar_scheduled`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await res.json();
      if (res.ok) setComments(data.comments ?? []);
    } catch (err) {
      logger.error("Comments fetch error:", err);
    } finally {
      setIsLoadingComments(false);
    }
  }, [post.id, getAccessToken]);

  useEffect(() => {
    fetchPipeline();
    fetchComments();
  }, [fetchPipeline, fetchComments]);

  const [resubmitError, setResubmitError] = useState<string | null>(null);

  const handleResubmit = async () => {
    if (!onResubmit) return;
    setResubmitError(null);
    const ok = await onResubmit();
    if (!ok) {
      setResubmitError("Failed to resubmit for approval");
      return;
    }
    fetchPipeline();
  };

  useEffect(() => {
    if (!isLoadingComments && comments.length > 0) scrollToBottom();
  }, [isLoadingComments, comments.length]);

  const handlePostComment = async () => {
    if (!composer.draft.text.trim()) return;
    const token = getAccessToken();
    if (!token) return;
    setIsPostingComment(true);
    setCommentError(null);
    try {
      const res = await fetch(`/api/posts/${post.id}/comments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...composer.payload(),
          post_type: "calendar_scheduled",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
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

  useEffect(() => {
    // While the image editor or photo picker is open, Escape belongs to it
    if (editorIndex !== null || galleryOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editorIndex, galleryOpen]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative bg-white rounded-none sm:rounded-2xl shadow-2xl w-full max-w-4xl h-dvh sm:h-auto max-h-dvh sm:max-h-[92vh] pt-[env(safe-area-inset-top)] sm:pt-0 flex flex-col overflow-hidden">

        {/* Header */}
        <div className="flex items-start justify-between px-5 py-3.5 border-b border-gray-100 flex-shrink-0">
          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0 h-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                Calendar Post
              </span>
              <PlatformBadges platforms={targetPlatforms} size={20} />
              {post.scheduled_date && (
                <button
                  type="button"
                  onClick={() => onChangeDate && setIsDatePickerOpen((open) => !open)}
                  disabled={!onChangeDate || isDateBusy}
                  className="inline-flex items-center gap-1 text-xs text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-full px-2 py-0.5 transition-colors disabled:hover:bg-gray-100"
                  title={onChangeDate ? "Change the day within this week" : undefined}
                >
                  <Calendar className="w-3 h-3" />
                  {new Date(post.scheduled_date + "T12:00:00").toLocaleDateString("en-GB", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                  })}
                  {isDateBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : dateSaved ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : null}
                </button>
              )}
              {post.scheduled_date && (
                <PostTimeChip time={post.scheduled_time} onSave={onChangeTime} />
              )}
            </div>
            {isDatePickerOpen && post.scheduled_date && (
              <div className="pt-1 max-w-xs">
                <WeekDayChooser
                  weekStart={weekStartForDateKey(post.scheduled_date)}
                  selectedDateKey={post.scheduled_date}
                  onSelect={handleSelectDate}
                  disabled={isDateBusy}
                />
              </div>
            )}
            {dateChangeError && (
              <p className="text-xs text-red-600">{dateChangeError}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">

          {/* LEFT — social preview */}
          <div className="lg:w-[45%] flex-shrink-0 bg-gray-50 flex flex-col lg:border-r border-b lg:border-b-0 border-gray-100 overflow-y-auto">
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
            <div className="flex-1 px-3 pb-4">
              <SocialPreviewCard
                platform={selectedPlatform}
                accountName={accountName || "Your Account"}
                accountAvatarUrl={accountAvatarUrl}
                caption={editedCaption}
                imageUrl={post.image_url ?? undefined}
                mediaUrls={post.media_urls ?? undefined}
                scheduledDate={post.scheduled_date ?? undefined}
                scheduledTime={post.scheduled_time ?? undefined}
              />

              {onSaveMedia && (
                <div className="mt-3">
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(e) => handleReplaceFile(e.target.files?.[0])}
                  />
                  <div className="flex gap-2 flex-wrap">
                    {postMedia.map((url, i) => (
                      <div key={`${i}-${url}`} className="relative w-16 h-16 rounded-lg overflow-hidden border border-gray-200 bg-gray-100">
                        {isVideoUrl(url) ? (
                          <div className="w-full h-full flex items-center justify-center text-gray-400">
                            <Film className="w-5 h-5" />
                          </div>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                        )}
                        {savingMediaIndex === i ? (
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <Loader2 className="w-4 h-4 text-white animate-spin" />
                          </div>
                        ) : (
                          canEditImages && (
                            <div className="absolute inset-x-1 bottom-1 flex gap-0.5">
                              <button
                                type="button"
                                onClick={() => pickReplacement(i)}
                                disabled={savingMediaIndex !== null}
                                className="flex-1 flex items-center justify-center gap-0.5 rounded-full bg-white/95 hover:bg-white text-[10px] font-semibold text-gray-700 shadow py-0.5"
                                title={isVideoUrl(url) ? "Swap this video for another file" : "Swap this photo for another one"}
                              >
                                <Replace className="w-2.5 h-2.5" /> Swap
                              </button>
                              {!isVideoUrl(url) && (
                                <button
                                  type="button"
                                  onClick={() => setEditorIndex(i)}
                                  disabled={savingMediaIndex !== null}
                                  className="flex items-center justify-center rounded-full bg-white/95 hover:bg-white text-blue-700 shadow px-1 py-0.5"
                                  title="Edit image — add text, logos, filters"
                                  aria-label="Edit image"
                                >
                                  <Wand2 className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          )
                        )}
                      </div>
                    ))}
                    {postMedia.length === 0 && canEditImages && (
                      <button
                        type="button"
                        onClick={() => pickReplacement(0)}
                        disabled={savingMediaIndex !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-600 hover:border-blue-300 hover:text-blue-700"
                      >
                        {savingMediaIndex === 0 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                        Add a photo
                      </button>
                    )}
                  </div>
                  {sentToZernio && postMedia.length > 0 && (
                    <p className="mt-1.5 text-[11px] text-gray-500">
                      This post has already been sent for publishing, so its photos can&apos;t be changed here.
                    </p>
                  )}
                  {mediaError && <p className="mt-1.5 text-[11px] text-red-600">{mediaError}</p>}
                  {swappedInFile && (
                    <InstagramVideoSizeNotice
                      className="mt-1.5"
                      media={[{ size: swappedInFile.size, type: swappedInFile.type }]}
                    />
                  )}
                </div>
              )}

              {clientId && (
                <PhotoSwapDialog
                  open={galleryOpen}
                  onOpenChange={(open) => {
                    setGalleryOpen(open);
                    if (!open) setReplaceIndex(null);
                  }}
                  clientId={clientId}
                  onPhotoSelected={handleGalleryPick}
                  onUploadInstead={() => {
                    // Keep replaceIndex for the file picker
                    setGalleryOpen(false);
                    replaceInputRef.current?.click();
                  }}
                />
              )}

              {editorIndex !== null && postMedia[editorIndex] && (
                <LazyImageEditor
                  imageUrl={postMedia[editorIndex]}
                  otherImages={postMedia.filter((u, i) => i !== editorIndex && !isVideoUrl(u))}
                  brandLogoUrl={accountAvatarUrl}
                  brandName={accountName}
                  clientId={clientId}
                  onCancel={() => setEditorIndex(null)}
                  onSave={(file) => handleSaveEditedImage(editorIndex, file)}
                />
              )}
            </div>
          </div>

          {/* RIGHT — details + status + comments */}
          <div className="flex-1 overflow-y-auto flex flex-col">
            <div className="p-5 space-y-5">

              {/* Scheduled/posted-to platforms + when */}
              <PublishStatusBadge post={post} variant="panel" />

              {/* Schedule this post to a connected account */}
              {onSchedule && (
                <div>
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
                    Schedule
                  </p>
                  {scheduleAccounts.length === 0 ? (
                    <p className="text-xs text-gray-500">
                      Connect a social account in Social Accounts to schedule posts.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-gray-500">Pick one or more accounts — they all get this post at its date and time.</p>
                      <div className="flex flex-wrap gap-2">
                        {scheduleAccounts.map((account) => {
                          const accountLabel = accountFullName(account) ?? platformName(account.platform);
                          const alreadyScheduled = (post.platforms_scheduled ?? []).includes(account.platform);
                          const picked = scheduleSelection.has(account._id);
                          return (
                            <button
                              key={account._id}
                              type="button"
                              role="checkbox"
                              aria-checked={picked}
                              onClick={() => toggleScheduleAccount(account._id)}
                              disabled={isScheduling}
                              title={
                                alreadyScheduled
                                  ? `Already scheduled to ${platformName(account.platform)} — pick it again only to post it a second time`
                                  : `${picked ? "Don't schedule" : "Schedule"} to ${platformName(account.platform)} — ${accountLabel}`
                              }
                              className={`inline-flex max-w-full items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                picked
                                  ? "border-blue-500 bg-blue-50 text-blue-800"
                                  : "border-gray-200 bg-white text-gray-700 hover:border-blue-300 hover:bg-blue-50"
                              }`}
                            >
                              <span
                                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                  picked ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 bg-white"
                                }`}
                                aria-hidden
                              >
                                {picked && <Check className="h-2.5 w-2.5" />}
                              </span>
                              <PlatformBadges platforms={[account.platform]} size={14} />
                              <span className="truncate">{accountLabel}</span>
                              {alreadyScheduled && <span className="shrink-0 text-[10px] font-normal text-gray-400">· scheduled</span>}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          if (pickedScheduleAccounts.length === 0) return;
                          const ok = await onSchedule(pickedScheduleAccounts);
                          // Keep the picks if nothing went out, so a retry is one click
                          if (ok !== false) setScheduleSelection(new Set());
                        }}
                        disabled={isScheduling || !editedCaption.trim() || pickedScheduleAccounts.length === 0}
                        title={
                          !editedCaption.trim()
                            ? "Add a caption before scheduling"
                            : pickedScheduleAccounts.length === 0
                            ? "Pick at least one account"
                            : `Schedule to ${pickedScheduleAccounts.map((a) => accountFullName(a) ?? platformName(a.platform)).join(", ")}`
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isScheduling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {pickedScheduleAccounts.length > 1
                          ? `Schedule to ${pickedScheduleAccounts.length} accounts`
                          : pickedScheduleAccounts.length === 1
                          ? `Schedule to ${accountFullName(pickedScheduleAccounts[0]) ?? platformName(pickedScheduleAccounts[0].platform)}`
                          : "Schedule"}
                      </button>
                      {isScheduling && (
                        <p className="text-[11px] leading-relaxed text-gray-500">
                          You can close this window and keep working; it keeps sending in the background. Just don&apos;t close
                          Content Manager until it&apos;s done.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Tags */}
              {((post.tags ?? []).length > 0 || canEditTags) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(post.tags ?? []).map(tag => (
                    <span
                      key={tag.id}
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium text-white"
                      style={{ backgroundColor: tag.color }}
                    >
                      {tag.name}
                    </span>
                  ))}
                  {canEditTags && (
                    <button
                      type="button"
                      onClick={(e) => {
                        const button = e.currentTarget;
                        setTagAnchor(prev => (prev ? null : button));
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs text-gray-400 border border-dashed border-gray-300 hover:border-gray-400 hover:text-gray-600 transition-colors"
                    >
                      <Tag className="w-3 h-3" />
                      Tags
                    </button>
                  )}
                  {canEditTags && tagAnchor && (
                    <PostTagPicker
                      postId={post.id}
                      tags={post.tags ?? []}
                      clientId={clientId}
                      anchor={tagAnchor}
                      onClose={() => setTagAnchor(null)}
                      onTagsChange={onTagsChange!}
                    />
                  )}
                </div>
              )}

              {/* Intended platforms */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                    Platforms
                  </p>
                  {isSavingPlatforms && <Loader2 className="w-3 h-3 animate-spin text-gray-400" />}
                </div>
                <PlatformPicker
                  selected={targetPlatforms}
                  onToggle={handleTogglePlatform}
                  disabled={!onChangeTargetPlatforms}
                />
                {platformsError && (
                  <p className="text-xs text-red-600 mt-1">{platformsError}</p>
                )}
              </div>

              {/* Results once it's been published */}
              {clientId && post.late_post_id && isPastPost(post) && (
                <>
                  <PostResults clientId={clientId} latePostId={post.late_post_id} />
                  <PostComments clientId={clientId} latePostId={post.late_post_id} />
                </>
              )}

              {/* First comment (e.g. the link for "link in comments" posts) */}
              {clientId && <FirstCommentField clientId={clientId} postId={post.id} />}

              {/* Caption */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                    Caption
                  </p>
                  {captionSaved && (
                    <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> Saved
                    </span>
                  )}
                </div>
                {isEditingCaption ? (
                  <div>
                    <CaptionTextarea clientId={clientId}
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
                    disabled={!onSaveCaption}
                    className="w-full text-left text-sm text-gray-700 whitespace-pre-wrap leading-relaxed bg-gray-50 hover:bg-gray-100 rounded-lg p-3 border border-gray-100 transition-colors disabled:hover:bg-gray-50 disabled:cursor-default"
                  >
                    {editedCaption || <span className="text-gray-400">Click to add a caption…</span>}
                  </button>
                )}
              </div>

              {/* Status + Pipeline */}
              <div className="border-t border-gray-100 pt-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                      Approval Status
                    </p>
                    <StatusBadge status={post.approval_status} />
                  </div>
                  {(post.approval_status === "needs_attention" || post.approval_status === "changes_requested") && onResubmit && (
                    <button
                      type="button"
                      onClick={handleResubmit}
                      disabled={isResubmitting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 text-white hover:bg-gray-700 transition-colors disabled:opacity-50"
                    >
                      {isResubmitting ? (
                        <><Loader2 className="w-3 h-3 animate-spin" /> Resubmitting…</>
                      ) : (
                        <><RotateCcw className="w-3 h-3" /> Resubmit for approval</>
                      )}
                    </button>
                  )}
                </div>
                {resubmitError && (
                  <p className="text-xs text-red-600 mb-3">{resubmitError}</p>
                )}
                {onChangeApprovalStatus && (
                  <div className="mb-3">
                    <ApprovalStatusEditor
                      status={post.approval_status}
                      onChange={async (status) => {
                        const ok = await onChangeApprovalStatus(status);
                        if (ok) fetchPipeline();
                        return ok;
                      }}
                    />
                  </div>
                )}
                {isLoadingPipeline ? (
                  <div className="flex items-center gap-2 text-sm text-gray-400">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading...
                  </div>
                ) : steps.length > 0 ? (
                  <PipelineSteps steps={steps} />
                ) : null}
              </div>

              {/* Who changed what, and the copy that was sent to Zernio */}
              <PostHistory
                postId={post.id}
                getAccessToken={getAccessToken}
                refreshKey={`${post.caption}|${post.approval_status ?? ''}|${post.scheduled_date ?? ''}|${post.scheduled_time ?? ''}|${post.late_post_id ?? ''}`}
              />

              {/* Comments */}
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
                    <CommentThreadList comments={comments} onReply={composer.startReply} />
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
                      className="resize-none text-sm pr-12 min-h-[80px]"
                      disabled={isPostingComment}
                    />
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
                  </div>
                  {commentError && (
                    <p className="text-xs text-red-600">{commentError}</p>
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
