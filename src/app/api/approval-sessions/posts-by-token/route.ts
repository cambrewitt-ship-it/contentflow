import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import logger from '@/lib/logger';
import { mentionsToPlainText } from '@/lib/mentions';

interface ApprovalThreadComment {
  id: string;
  author_name: string;
  author_type: string;
  content: string;
  created_at: string;
  parent_comment_id: string | null;
}

interface ApprovalBoardPost {
  id: string;
  caption: string;
  image_url: string;
  scheduled_time: string;
  scheduled_date: string;
  post_type: 'scheduled' | 'planner_scheduled' | 'portal_upload';
  project_id?: string;
  client_id?: string;
  target_platforms?: string[] | null;
  approval?: {
    post_id: string;
    post_type: string;
    approval_status: string;
    client_comments?: string;
    created_at: string;
  };
  // The post's whole comment thread — the same one the calendar and portal show
  comments?: ApprovalThreadComment[];
}

interface WeekData {
  weekStart: Date;
  weekLabel: string;
  posts: ApprovalBoardPost[];
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_SUPABASE_SERVICE_ROLE!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// Public route - get posts by share token (no auth required)
export async function GET(request: NextRequest) {
  try {
    const startTime = Date.now();
    const { searchParams } = new URL(request.url);
    const share_token = searchParams.get('token');

    if (!share_token) {
      return NextResponse.json(
        { error: 'Token is required' },
        { status: 400 }
      );
    }

    logger.debug('Fetching approval posts by token', { 
      tokenPreview: share_token.substring(0, 8) + '...'
    });

    // Get session by token
    const { data: session, error: sessionError } = await supabase
      .from('client_approval_sessions')
      .select('id, project_id, client_id, expires_at, created_at')
      .eq('share_token', share_token)
      .single();

    if (sessionError || !session) {
      logger.error('❌ Session not found:', sessionError);
      return NextResponse.json(
        { error: 'Session not found or invalid token' },
        { status: 404 }
      );
    }

    // Check if session is expired
    if (new Date(session.expires_at) < new Date()) {
      return NextResponse.json(
        { error: 'Session has expired' },
        { status: 410 }
      );
    }

    // Get post approvals and client brand info in parallel
    const [{ data: postApprovals, error: approvalsError }, { data: clientData }] = await Promise.all([
      supabase
        .from('post_approvals')
        .select('post_id, post_type, approval_status, client_comments, created_at')
        .eq('session_id', session.id),
      supabase
        .from('clients')
        .select('name, logo_url')
        .eq('id', session.client_id)
        .single(),
    ]);

    if (approvalsError) {
      logger.error('❌ Error fetching post approvals:', approvalsError);
      return NextResponse.json(
        { error: 'Failed to fetch post approvals' },
        { status: 500 }
      );
    }

    // Extract selected post IDs by type
    const selectedPlannerPostIds = postApprovals
      ?.filter(approval => approval.post_type === 'planner_scheduled')
      ?.map(approval => approval.post_id) || [];

    const selectedScheduledPostIds = postApprovals
      ?.filter(approval => approval.post_type === 'scheduled')
      ?.map(approval => approval.post_id) || [];

    const selectedUploadIds = postApprovals
      ?.filter(approval => approval.post_type === 'portal_upload')
      ?.map(approval => approval.post_id) || [];

    // Fetch posts by their IDs (already validated in post_approvals table)
    const [scheduledResult, otherScheduledResult, uploadsResult] = await Promise.all([
      selectedPlannerPostIds.length > 0 ? supabase
        .from('calendar_scheduled_posts')
        .select(`
          id,
          caption,
          image_url,
          media_urls,
          scheduled_time,
          scheduled_date,
          project_id,
          client_id,
          target_platforms
        `)
        .eq('client_id', session.client_id)
        .in('id', selectedPlannerPostIds)
        .order('scheduled_date', { ascending: true }) : { data: [], error: null },

      selectedScheduledPostIds.length > 0 ? supabase
        .from('scheduled_posts')
        .select(`
          id,
          caption,
          image_url,
          scheduled_time,
          project_id,
          client_id
        `)
        .eq('client_id', session.client_id)
        .in('id', selectedScheduledPostIds)
        .order('scheduled_time', { ascending: true }) : { data: [], error: null },

      selectedUploadIds.length > 0 ? supabase
        .from('client_uploads')
        .select('id, notes, file_url, file_type, target_date, created_at, client_id, carousel_group_id')
        .eq('client_id', session.client_id)
        .in('id', selectedUploadIds) : { data: [], error: null },
    ]);

    const { data: scheduledPosts, error: scheduledError } = scheduledResult;
    const { data: otherScheduledPosts, error: otherScheduledError } = otherScheduledResult;
    const { data: uploadPosts, error: uploadsError } = uploadsResult;
    const approvals = postApprovals;

    if (scheduledError) {
      logger.error('❌ Error fetching scheduled posts:', scheduledError);
    }
    if (otherScheduledError) {
      logger.error('❌ Error fetching other scheduled posts:', otherScheduledError);
    }
    if (uploadsError) {
      logger.error('❌ Error fetching portal uploads:', uploadsError);
    }

    // Build carousel media_urls for portal uploads that belong to a group
    const carouselGroupIds = (uploadPosts || [])
      .map((u: any) => u.carousel_group_id)
      .filter(Boolean) as string[];

    let carouselUrlsByGroupId: Record<string, string[]> = {};
    if (carouselGroupIds.length > 0) {
      const { data: siblings } = await supabase
        .from('client_uploads')
        .select('carousel_group_id, file_url, carousel_order')
        .eq('client_id', session.client_id)
        .in('carousel_group_id', carouselGroupIds)
        .order('carousel_order', { ascending: true });
      for (const sibling of siblings || []) {
        if (!carouselUrlsByGroupId[sibling.carousel_group_id]) {
          carouselUrlsByGroupId[sibling.carousel_group_id] = [];
        }
        carouselUrlsByGroupId[sibling.carousel_group_id].push(sibling.file_url);
      }
    }

    // Combine and format posts
    const allPosts: ApprovalBoardPost[] = [
      ...(scheduledPosts || []).map(post => ({
        ...post,
        post_type: 'planner_scheduled' as const,
        scheduled_date: post.scheduled_date || '',
        approval: approvals?.find(a => a.post_id === post.id && a.post_type === 'planner_scheduled')
      })),
      ...(otherScheduledPosts || []).map(post => ({
        ...post,
        post_type: 'scheduled' as const,
        scheduled_date: post.scheduled_time?.split('T')[0] || '',
        approval: approvals?.find(a => a.post_id === post.id && a.post_type === 'scheduled')
      })),
      ...(uploadPosts || []).map((upload: any) => {
        const groupUrls = upload.carousel_group_id
          ? carouselUrlsByGroupId[upload.carousel_group_id]
          : null;
        return {
          id: upload.id,
          caption: upload.notes || 'Portal Upload',
          image_url: upload.file_type?.startsWith('image/') ? upload.file_url : '',
          media_urls: groupUrls && groupUrls.length > 1 ? groupUrls : null,
          file_url: upload.file_url,
          file_type: upload.file_type,
          scheduled_time: '',
          scheduled_date: upload.target_date || upload.created_at?.split('T')[0] || '',
          post_type: 'portal_upload' as const,
          client_id: upload.client_id,
          approval: approvals?.find(a => a.post_id === upload.id && a.post_type === 'portal_upload')
        };
      }),
    ];

    // Every comment on these posts, wherever it was left (calendar, portal, earlier links)
    const commentKey = (postType: string, id: string) =>
      `${postType === 'planner_scheduled' ? 'calendar_scheduled' : postType}:${id}`;
    const commentsByPost: Record<string, ApprovalThreadComment[]> = {};
    const allIds = allPosts.map(p => p.id);
    if (allIds.length > 0) {
      const { data: threadRows, error: threadError } = await supabase
        .from('post_comments')
        .select('id, post_id, post_type, author_name, author_type, content, created_at, parent_comment_id')
        .in('post_id', allIds)
        .order('created_at', { ascending: true });
      if (threadError) {
        logger.error('❌ Error fetching post comments for approval link:', threadError);
      }
      for (const row of threadRows || []) {
        const key = `${row.post_type}:${row.post_id}`;
        (commentsByPost[key] ||= []).push({
          id: row.id,
          author_name: row.author_name,
          author_type: row.author_type,
          content: mentionsToPlainText(row.content ?? ''),
          created_at: row.created_at,
          parent_comment_id: row.parent_comment_id ?? null,
        });
      }
    }
    for (const post of allPosts) {
      post.comments = commentsByPost[commentKey(post.post_type, post.id)] ?? [];
    }

    // Group posts by week
    const getStartOfWeek = (date: Date) => {
      const d = new Date(date);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      d.setDate(diff);
      d.setHours(0, 0, 0, 0);
      return d;
    };
    
    const formatWeekLabel = (date: Date) => {
      const options: Intl.DateTimeFormatOptions = { 
        day: 'numeric', 
        month: 'long'
      };
      
      return `W/C ${date.toLocaleDateString('en-GB', options)}`;
    };
    
    const weekMap = new Map<string, ApprovalBoardPost[]>();
    
    allPosts.forEach(post => {
      if (post.scheduled_date) {
        const postDate = new Date(post.scheduled_date);
        const weekStart = getStartOfWeek(postDate);
        const weekKey = weekStart.toISOString();
        
        if (!weekMap.has(weekKey)) {
          weekMap.set(weekKey, []);
        }
        weekMap.get(weekKey)!.push(post);
      }
    });

    const weeks: WeekData[] = Array.from(weekMap.entries())
      .map(([weekKey, posts]) => {
        const weekStart = new Date(weekKey);
        return {
          weekStart,
          weekLabel: formatWeekLabel(weekStart),
          posts: posts.sort((a, b) => 
            new Date(a.scheduled_date + ' ' + (a.scheduled_time || '00:00')).getTime() - 
            new Date(b.scheduled_date + ' ' + (b.scheduled_time || '00:00')).getTime()
          )
        };
      })
      .sort((a, b) => a.weekStart.getTime() - b.weekStart.getTime());

    const queryDuration = Date.now() - startTime;

    return NextResponse.json({
      session: {
        ...session,
        client_name: clientData?.name ?? null,
        client_logo_url: clientData?.logo_url ?? null,
      },
      weeks,
      total_posts: allPosts.length,
      performance: {
        queryDuration,
        optimized: queryDuration < 2000
      }
    });
  } catch (error) {
    logger.error('❌ Error in approval posts by token API:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

