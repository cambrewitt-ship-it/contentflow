'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, AlertCircle, CheckCircle, XCircle, AlertTriangle, Minus, Eye, EyeOff, ChevronLeft, ChevronRight } from 'lucide-react';
import { playableVideoSrc } from '@/lib/videoUtils';
import logger from '@/lib/logger';
import { PostSocialPreview } from '@/components/PostSocialPreview';
import { viewMediaUrl } from '@/lib/mediaUrl';

interface WeekData {
  weekStart: Date;
  weekLabel: string;
  posts: any[];
}

interface ApprovalThreadComment {
  id: string;
  author_name: string;
  author_type: string;
  content: string;
  created_at: string;
  parent_comment_id: string | null;
}

function formatCommentTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

// The post's full comment history (calendar, portal and earlier approval links), so
// "see last comment" always has something to point at.
function ApprovalCommentThread({
  comments,
  fallback,
}: {
  comments: ApprovalThreadComment[];
  fallback: string | null;
}) {
  // Replies sit under the comment they answer
  const ids = new Set(comments.map(c => c.id));
  const roots = comments.filter(c => !c.parent_comment_id || !ids.has(c.parent_comment_id));
  const threaded = roots.flatMap(r => [r, ...comments.filter(c => c.parent_comment_id === r.id && c !== r)]);
  const list: ApprovalThreadComment[] =
    comments.length > 0
      ? threaded
      : fallback?.trim()
        ? [{ id: 'fallback', author_name: 'Your comment', author_type: 'portal_party', content: fallback, created_at: '', parent_comment_id: null }]
        : [];
  if (list.length === 0) return null;
  return (
    <div className="mb-3">
      <p className="block text-xs font-medium text-gray-700 mb-1">
        Comments ({list.length})
      </p>
      <div className="max-h-56 overflow-y-auto space-y-1.5 rounded border border-gray-200 bg-gray-50 p-2">
        {list.map(c => (
          <div key={c.id} className={`text-xs ${c.parent_comment_id ? 'ml-4 border-l-2 border-gray-200 pl-2' : ''}`}>
            <div className="flex items-baseline justify-between gap-2">
              <span className={`font-medium ${c.author_type === 'agency' ? 'text-blue-700' : 'text-gray-900'}`}>
                {c.author_name}
              </span>
              {c.created_at && (
                <span className="text-[10px] text-gray-400 shrink-0">{formatCommentTime(c.created_at)}</span>
              )}
            </div>
            <p className="text-gray-700 whitespace-pre-wrap break-words">{c.content}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function isVideoUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = url.toLowerCase().split("?")[0];
  return [".mp4", ".mov", ".webm", ".avi", ".m4v"].some(ext => lower.endsWith(ext));
}

// Lazy loading image component for approval page
const LazyApprovalImage = ({
  src,
  alt,
  className,
}: { src: string; alt: string; className?: string }) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const imgRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new window.IntersectionObserver(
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
    <div ref={imgRef} className={className}>
      {isInView ? (
        <>
          <img
            src={viewMediaUrl(src)}
            alt={alt}
            onLoad={() => setIsLoaded(true)}
            className={`w-full h-auto max-h-96 object-contain rounded-lg transition-opacity duration-300 ${isLoaded ? 'opacity-100' : 'opacity-0'}`}
          />
          {!isLoaded && (
            <div className="w-full h-48 bg-gray-200 animate-pulse rounded-lg flex items-center justify-center">
              <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
            </div>
          )}
        </>
      ) : (
        <div className="w-full h-48 bg-gray-200 animate-pulse rounded-lg flex items-center justify-center">
          <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
        </div>
      )}
    </div>
  );
};

export default function PublicApprovalPage() {
  const params = useParams();
  const token = params?.token as string;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [weeks, setWeeks] = useState<WeekData[]>([]);
  const [session, setSession] = useState<any>(null);
  const [submittingApprovals, setSubmittingApprovals] = useState<Set<string>>(new Set());
  const [comments, setComments] = useState<{ [key: string]: string }>({});
  const [editedCaptions, setEditedCaptions] = useState<{ [key: string]: string }>({});
  const [selectedPosts, setSelectedPosts] = useState<{ [key: string]: 'approved' | 'rejected' | 'needs_attention' }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [socialPreviewEnabled, setSocialPreviewEnabled] = useState<Set<string>>(new Set());
  const previewDefaultsApplied = useRef(false);
  const [carouselIndexes, setCarouselIndexes] = useState<{ [postKey: string]: number }>({});
  // Who is reviewing: saved in the post history next to every change made here
  const [reviewerName, setReviewerName] = useState('');
  useEffect(() => {
    try {
      setReviewerName(window.localStorage.getItem('cf_reviewer_name') ?? '');
    } catch {
      // storage unavailable (private mode)
    }
  }, []);
  const updateReviewerName = (value: string) => {
    setReviewerName(value);
    try {
      window.localStorage.setItem('cf_reviewer_name', value);
    } catch {
      // ignore
    }
  };

  // Fetch approval data using the token
  const fetchApprovalData = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      logger.debug('🔍 Fetching approval data...');
      const response = await fetch(`/api/approval-sessions/posts-by-token?token=${token}`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 410) {
          setError('This approval link has expired. Please contact your content manager for a new link.');
        } else {
          throw new Error(errorData.error || `Failed to fetch approval data: ${response.statusText}`);
        }
        return;
      }

      const { session: sessionData, weeks: weeksData } = await response.json();

      setSession(sessionData);
      setWeeks(weeksData || []);

      // Posts marked for specific platforms open in that platform's social preview (first load only)
      if (!previewDefaultsApplied.current) {
        previewDefaultsApplied.current = true;
        const markedKeys = ((weeksData || []) as WeekData[])
          .flatMap((week) => week.posts)
          .filter((post) => Array.isArray(post.target_platforms) && post.target_platforms.length > 0)
          .map((post) => `${post.post_type}-${post.id}`);
        setSocialPreviewEnabled(new Set(markedKeys));
      }
    } catch (err: any) {
      logger.error('❌ Error fetching approval data:', err);
      setError(err instanceof Error ? err.message : 'Failed to load approval data');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      fetchApprovalData();
    }
  }, [token, fetchApprovalData]);

  const totalPosts = useMemo(() => {
    return weeks.reduce((total, week) => total + week.posts.length, 0);
  }, [weeks]);

  const selectedCount = useMemo(() => {
    return Object.keys(selectedPosts).length;
  }, [selectedPosts]);

  const handlePostSelection = (
    postKey: string,
    status: 'approved' | 'rejected' | 'needs_attention' | null
  ) => {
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

  const handleBatchSubmit = async () => {
    if (Object.keys(selectedPosts).length === 0) {
      setError('Please select at least one post to approve or reject');
      return;
    }

    logger.info('🚀 Starting batch submission:', selectedPosts);
    setIsSubmitting(true);
    setError(null);

    try {
      const promises = Object.entries(selectedPosts).map(async ([postKey, approvalStatus]) => {
        logger.debug(`📝 Processing post ${postKey} with status ${approvalStatus}`);
        // Split on the first hyphen only (UUIDs contain hyphens)
        // Key format: "calendar_scheduled-a77281ae-f505-4b56-8b9a-22c48435407d"
        const firstHyphenIndex = postKey.indexOf('-');
        const postType = postKey.substring(0, firstHyphenIndex);
        const postId = postKey.substring(firstHyphenIndex + 1);

        logger.debug(
          `🔍 Parsed key "${postKey}" -> postType: "${postType}", postId: "${postId}"`
        );

        const editedCaption = editedCaptions[postKey];
        const post = weeks
          .flatMap(week => week.posts)
          .find(p => p.id === postId && p.post_type === postType);

        if (!post) {
          logger.error(`❌ Post not found for key ${postKey}`);
          throw new Error(`Post not found for key ${postKey}`);
        }

        const hasEditedCaption = editedCaption && editedCaption !== post.caption;

        logger.debug(`🔄 Making API call for post ${postId}:`, {
          session_id: session.id,
          post_id: post.id,
          post_type: post.post_type,
          approval_status: approvalStatus,
          has_comments: !!comments[postKey],
          has_edited_caption: hasEditedCaption,
        });

        const response = await fetch('/api/approval-sessions/submit-approval', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            share_token: token,
            post_id: post.id,
            post_type: post.post_type,
            approval_status: approvalStatus,
            client_comments: comments[postKey] || '',
            edited_caption: hasEditedCaption ? editedCaption : undefined,
            // The caption this page loaded, so an edit can't overwrite a newer one
            expected_caption: hasEditedCaption ? post.caption : undefined,
            reviewer_name: reviewerName.trim() || undefined,
          }),
        });

        logger.debug(
          `📡 API response for ${postId}:`,
          response.status,
          response.statusText
        );

        if (!response.ok) {
          let errorData;
          try {
            errorData = await response.json();
          } catch (e) {
            errorData = {};
          }
          logger.error(`❌ API error for ${postId}:`, errorData);
          throw new Error(errorData.error || `Failed to submit approval for post ${postId}`);
        }

        const result = await response.json();
        logger.debug(`✅ API success for ${postId}:`, result);

        return { postKey, success: true, result };
      });

      const results = await Promise.allSettled(promises);
      logger.debug('✅ Batch submission results:', results);

      // Check for any failures
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length > 0) {
        logger.error('❌ Some submissions failed:', failures);
        // @ts-expect-error - Promise.allSettled results can have different shapes
        const errorMessages = failures.map(f => (f as any).reason?.message || 'Unknown error');
        throw new Error(`Some submissions failed: ${errorMessages.join(', ')}`);
      }

      // const successes = results.filter(result => result.status === 'fulfilled');
      // logger.debug(`✅ Successfully submitted ${successes.length} approvals`);

      // Clear selections and refresh data
      setSelectedPosts({});
      setComments({});
      setEditedCaptions({});

      logger.debug('🔄 Refreshing approval data...');
      await fetchApprovalData();
      logger.debug('✅ Approval data refreshed');

      // Show success message
      const count = Object.keys(selectedPosts).length;
      setSuccessMessage(
        `Successfully submitted ${count} post(s) feedback. The content portal will display post status.`
      );
      setTimeout(() => setSuccessMessage(null), 8000);

    } catch (error: any) {
      logger.error('Error submitting batch approvals:', error);
      setError(error instanceof Error ? error.message : 'Failed to submit approvals');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
        </div>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="max-w-4xl mx-auto py-8 px-4">
          <div className="text-center">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-gray-900 mb-2">
              Failed to Load Approval Board
            </h2>
            <p className="text-gray-600 mb-4">{error}</p>
            <Button onClick={fetchApprovalData} variant="outline">
              Try Again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-4 py-4">
        <div className="max-w-7xl mx-auto">
          <div className="flex items-center">
            <Link href="/">
              <img
                src="/cm-logo.png"
                alt="CM Logo"
                className="h-12 w-auto object-contain"
              />
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto py-6 px-4">
        {/* Success Message */}
        {successMessage && (
          <div className="mb-6 p-4 bg-green-50 border border-green-200 rounded-lg">
            <div className="flex items-center">
              <CheckCircle className="w-5 h-5 text-green-600 mr-2" />
              <span className="text-green-800 font-medium">{successMessage}</span>
            </div>
          </div>
        )}

        {/* Submit Section - Moved to top */}
        {weeks.length > 0 && (
          <div className="mb-8 p-6 bg-white border border-gray-200 rounded-lg">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Submit Your Approvals</h3>
                <p className="text-sm text-gray-600 mt-1">
                  {selectedCount} post(s) selected for approval
                </p>
                <label className="mt-3 flex flex-col gap-1 text-sm text-gray-700">
                  <span className="font-medium">Your name</span>
                  <input
                    type="text"
                    value={reviewerName}
                    onChange={(e) => updateReviewerName(e.target.value)}
                    placeholder="So the team knows who approved or edited"
                    maxLength={120}
                    className="w-64 max-w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex gap-3">
                <Button
                  onClick={() => {
                    setSelectedPosts({});
                    setComments({});
                    setEditedCaptions({});
                  }}
                  variant="outline"
                  disabled={isSubmitting}
                >
                  Clear All
                </Button>

                <Button
                  onClick={handleBatchSubmit}
                  disabled={isSubmitting || Object.keys(selectedPosts).length === 0}
                  className="bg-blue-600 hover:bg-blue-700"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    `Submit ${Object.keys(selectedPosts).length} Approval(s)`
                  )}
                </Button>
              </div>
            </div>

            {Object.keys(selectedPosts).length > 0 && (
              <div className="mt-4 p-3 bg-gray-50 rounded text-sm">
                <div className="font-medium text-gray-700 mb-2">Selected posts:</div>
                <div className="space-y-1">
                  {Object.entries(selectedPosts).map(([postKey, status]) => {
                    const firstHyphenIndex = postKey.indexOf('-');
                    const postType = postKey.substring(0, firstHyphenIndex);
                    const postId = postKey.substring(firstHyphenIndex + 1);
                    const post = weeks
                      .flatMap(week => week.posts)
                      .find(p => p.id === postId && p.post_type === postType);

                    if (!post) return null;

                    return (
                      <div key={postKey} className="flex items-center gap-2 text-xs">
                        <span className={`px-2 py-1 rounded text-white ${
                          status === 'approved'
                            ? 'bg-green-600'
                            : status === 'rejected'
                            ? 'bg-red-600'
                            : 'bg-orange-600'
                        }`}>
                          {status === 'approved'
                            ? '✓ Approved'
                            : status === 'rejected'
                            ? '✗ Rejected'
                            : '⚠ Improve'}
                        </span>
                        <span className="text-gray-600">
                          {post.scheduled_date &&
                            new Date(post.scheduled_date).toLocaleDateString('en-GB', {
                              day: 'numeric',
                              month: 'short',
                            })}{' '}
                          - {post.caption.substring(0, 50)}...
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {weeks.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <p className="text-gray-500">No scheduled posts found for this project.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {weeks.map((week, index) => (
              <Card key={index}>
                <CardHeader>
                  <CardTitle className="text-lg font-semibold text-gray-900">
                    {week.weekLabel}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {week.posts.map((post: any) => {
                      const postKey = `${post.post_type}-${post.id}`;
                      const selectedStatus = selectedPosts[postKey];

                      // Determine card styling based on selected status or existing approval status
                      const getCardStyling = () => {
                        // Priority: selected status (current session) > existing approval status
                        const statusToUse = selectedStatus || post.approval?.approval_status;

                        if (statusToUse === 'approved') {
                          return 'border-2 border-green-500 bg-green-50';
                        } else if (statusToUse === 'needs_attention') {
                          return 'border-2 border-yellow-500 bg-yellow-50';
                        } else if (statusToUse === 'rejected') {
                          return 'border-2 border-red-500 bg-red-50';
                        } else {
                          return 'border border-gray-200 bg-white';
                        }
                      };

                      return (
                        <div key={postKey} className={`rounded-lg p-4 transition-all duration-200 ${getCardStyling()}`}>
                          {/* Card Title - Date and Time */}
                          <div className="mb-4">
                            <h3 className="text-sm font-semibold text-gray-900">
                              {new Date(post.scheduled_date).toLocaleDateString('en-GB', {
                                weekday: 'long',
                                day: 'numeric',
                                month: 'short',
                              })}
                              {post.scheduled_time && (
                                <span className="text-gray-600 font-normal"> - {post.scheduled_time.slice(0, 5)}</span>
                              )}
                            </h3>
                          </div>

                          {/* Approval Buttons */}
                          <div className="mb-4">
                            <div className="text-xs font-medium text-gray-700 mb-2">Select approval:</div>
                            <div className="flex gap-1 w-full">
                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handlePostSelection(postKey, 'approved')}
                                className={`flex items-center justify-center gap-1 text-xs flex-1 ${
                                  (selectedStatus || post.approval?.approval_status) === 'approved'
                                    ? 'bg-green-600 hover:bg-green-700 text-white border-green-600 ring-2 ring-green-300 ring-offset-1'
                                    : 'bg-green-600 hover:bg-green-700 text-white border-green-600'
                                }`}
                              >
                                <CheckCircle className="w-3 h-3" />
                                Approve
                              </Button>

                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handlePostSelection(postKey, 'needs_attention')}
                                className={`flex items-center justify-center gap-1 text-xs flex-1 ${
                                  (selectedStatus || post.approval?.approval_status) === 'needs_attention'
                                    ? 'bg-yellow-600 hover:bg-yellow-700 text-white border-yellow-600 ring-2 ring-yellow-300 ring-offset-1'
                                    : 'bg-yellow-600 hover:bg-yellow-700 text-white border-yellow-600'
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3" />
                                Improve
                              </Button>

                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handlePostSelection(postKey, 'rejected')}
                                className={`flex items-center justify-center text-xs w-8 h-8 p-0 ${
                                  (selectedStatus || post.approval?.approval_status) === 'rejected'
                                    ? 'bg-red-600 hover:bg-red-700 text-white border-red-600 ring-2 ring-red-300 ring-offset-1'
                                    : 'bg-red-600 hover:bg-red-700 text-white border-red-600'
                                }`}
                              >
                                <XCircle className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>

                          {/* Every comment on this post, wherever it was left */}
                          <ApprovalCommentThread
                            comments={post.comments ?? []}
                            fallback={post.approval?.client_comments ?? null}
                          />

                          {/* Comment Input - Moved to be right after approval buttons */}
                          <div className="mb-3">
                            <label className="block text-xs font-medium text-gray-700 mb-1">
                              Comments or feedback:
                            </label>
                            <textarea
                              placeholder="Let us know what changes you'd like to see..."
                              value={comments[`${post.post_type}-${post.id}`] || ''}
                              onChange={e =>
                                setComments(prev => ({
                                  ...prev,
                                  [`${post.post_type}-${post.id}`]: e.target.value,
                                }))
                              }
                              className="w-full p-2 text-xs border border-gray-300 rounded resize-none"
                              rows={2}
                            />
                          </div>

                          {/* Social Preview Toggle */}
                          <div className="mb-3 flex items-center justify-between">
                            <span className="text-xs font-medium text-gray-500">View as:</span>
                            <button
                              type="button"
                              onClick={() => setSocialPreviewEnabled(prev => {
                                const next = new Set(prev);
                                if (next.has(postKey)) next.delete(postKey);
                                else next.add(postKey);
                                return next;
                              })}
                              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                                socialPreviewEnabled.has(postKey)
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-gray-600 border-gray-300 hover:border-blue-400 hover:text-blue-600'
                              }`}
                            >
                              {socialPreviewEnabled.has(postKey) ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                              {socialPreviewEnabled.has(postKey) ? 'Standard View' : 'Social Preview'}
                            </button>
                          </div>

                          {/* Image/Video or Social Preview */}
                          {(() => {
                            const mediaUrls: string[] | null =
                              post.media_urls && post.media_urls.length > 1 ? post.media_urls : null;
                            const carouselIdx = carouselIndexes[postKey] ?? 0;
                            const activeImageUrl = mediaUrls
                              ? mediaUrls[carouselIdx]
                              : post.image_url;

                            if (socialPreviewEnabled.has(postKey)) {
                              return (
                                <div className="mb-3">
                                  <PostSocialPreview
                                    imageUrl={post.image_url}
                                    fileUrl={post.file_url}
                                    fileType={post.file_type}
                                    caption={editedCaptions[postKey] || post.caption}
                                    businessName={session?.client_name || ''}
                                    logoUrl={session?.client_logo_url || null}
                                    mediaUrls={mediaUrls ?? undefined}
                                    targetPlatforms={post.target_platforms}
                                  />
                                </div>
                              );
                            }

                            if (post.file_type?.startsWith('video/') && post.file_url) {
                              return (
                                <div className="relative w-full mb-3">
                                  <video src={playableVideoSrc(`${post.file_url}#t=0.1`)} controls preload="metadata" playsInline className="w-full max-h-96 rounded-lg object-contain bg-black" />
                                </div>
                              );
                            }

                            if (activeImageUrl) {
                              return (
                                <div className="relative w-full mb-3">
                                  {isVideoUrl(activeImageUrl) ? (
                                    <video key={activeImageUrl} src={playableVideoSrc(`${activeImageUrl}#t=0.1`)} controls preload="metadata" playsInline className="w-full max-h-96 rounded-lg bg-black" />
                                  ) : (
                                    <LazyApprovalImage src={activeImageUrl} alt="Post" className="w-full h-auto max-h-96 object-contain" />
                                  )}
                                  {mediaUrls && mediaUrls.length > 1 && (
                                    <div className="flex items-center justify-center gap-3 mt-2">
                                      <button
                                        onClick={() => setCarouselIndexes(prev => ({ ...prev, [postKey]: (carouselIdx - 1 + mediaUrls.length) % mediaUrls.length }))}
                                        className="w-7 h-7 rounded-full bg-gray-200 hover:bg-gray-300 flex items-center justify-center transition-colors"
                                      >
                                        <ChevronLeft className="w-4 h-4 text-gray-700" />
                                      </button>
                                      <span className="text-xs text-gray-500 font-medium">{carouselIdx + 1} / {mediaUrls.length}</span>
                                      <button
                                        onClick={() => setCarouselIndexes(prev => ({ ...prev, [postKey]: (carouselIdx + 1) % mediaUrls.length }))}
                                        className="w-7 h-7 rounded-full bg-gray-200 hover:bg-gray-300 flex items-center justify-center transition-colors"
                                      >
                                        <ChevronRight className="w-4 h-4 text-gray-700" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            }

                            return null;
                          })()}

                          {/* Editable Caption */}
                          <div className="mb-3">
                            <label className="block text-xs font-medium text-gray-700 mb-1">
                              Caption (you can edit this):
                            </label>
                            <textarea
                              value={editedCaptions[`${post.post_type}-${post.id}`] || post.caption}
                              onChange={e => {
                                setEditedCaptions(prev => ({
                                  ...prev,
                                  [`${post.post_type}-${post.id}`]: e.target.value,
                                }));
                                // Auto-expand textarea
                                e.target.style.height = 'auto';
                                e.target.style.height = Math.max(60, e.target.scrollHeight) + 'px';
                              }}
                              className="w-full p-2 text-sm border border-gray-300 rounded resize-none overflow-hidden"
                              style={{ 
                                minHeight: '60px',
                                height: 'auto',
                              }}
                              ref={(textarea) => {
                                if (textarea) {
                                  textarea.style.height = 'auto';
                                  textarea.style.height = Math.max(60, textarea.scrollHeight) + 'px';
                                }
                              }}
                            />
                            {editedCaptions[`${post.post_type}-${post.id}`] &&
                              editedCaptions[`${post.post_type}-${post.id}`] !== post.caption && (
                                <p className="text-xs text-blue-600 mt-1">Caption has been edited</p>
                              )}
                          </div>

                          {/* Approval Status */}
                          <div className="flex items-center justify-end mb-3 mr-2">
                            <div
                              className={`text-xs px-2 py-1 rounded flex items-center gap-1 ${
                                post.approval?.approval_status === 'approved'
                                  ? 'bg-green-100 text-green-700'
                                  : post.approval?.approval_status === 'rejected'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-gray-100 text-gray-700'
                              }`}
                            >
                              {post.approval?.approval_status === 'approved' && <CheckCircle className="w-3 h-3" />}
                              {post.approval?.approval_status === 'rejected' && <XCircle className="w-3 h-3" />}
                              {(!post.approval?.approval_status ||
                                post.approval?.approval_status === 'pending') && <Minus className="w-3 h-3" />}
                              {post.approval?.approval_status || 'pending'}
                            </div>
                          </div>

                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

      </div>
    </div>
  );
}
