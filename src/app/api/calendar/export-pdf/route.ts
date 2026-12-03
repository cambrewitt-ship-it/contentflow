import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import sizeOf from 'image-size';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createSupabaseWithToken } from '@/lib/supabaseServer';
import { drawStoryImageTag, drawStoryLabel } from '@/lib/pdfStory';
import { isStory } from '@/lib/postFormat';
import { getRequestAppUrl } from '@/lib/requestAppUrl';
import {
  VIDEO_LABEL_HEIGHT,
  drawPlayButton,
  drawVideoPlaceholder,
  drawVideoPortalLabel,
  getVideoFrameDataUrl,
  isVideoMedia,
  portalPostUrl,
} from '@/lib/pdfVideo';

// Helper function to load font files from filesystem
function loadFont(fontFileName: string): string {
  try {
    const fontPath = join(process.cwd(), 'src', 'app', 'api', 'calendar', 'fonts', fontFileName);
    const fontContent = readFileSync(fontPath, 'utf-8');
    // Extract the base64 string from the export statement
    // Handles: export const FontName = 'base64string';
    const match = fontContent.match(/export const \w+\s*=\s*'([^']+)';/s);
    if (match && match[1]) {
      return match[1];
    }
    throw new Error(`Could not extract font data from ${fontFileName}. File may be corrupted or in wrong format.`);
  } catch (error) {
    console.error(`Error loading font ${fontFileName}:`, error);
    // Re-throw with more context
    if (error instanceof Error) {
      throw new Error(`Failed to load font ${fontFileName}: ${error.message}`);
    }
    throw error;
  }
}

// Helper function to fetch image as base64
async function fetchImageAsBase64(imageUrl: string): Promise<string | null> {
  try {
    // Already base64 data URL
    if (imageUrl.startsWith('data:image')) {
      return imageUrl;
    }

    // Fetch HTTP/HTTPS URLs and convert to base64
    if (imageUrl.startsWith('http')) {
      const response = await fetch(imageUrl);
      if (!response.ok) {
        console.error('Failed to fetch image:', imageUrl);
        return null;
      }
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const base64 = buffer.toString('base64');
      
      // Detect image type from URL or content
      let mimeType = 'image/jpeg';
      if (imageUrl.toLowerCase().endsWith('.png')) {
        mimeType = 'image/png';
      } else if (imageUrl.toLowerCase().endsWith('.gif')) {
        mimeType = 'image/gif';
      } else if (imageUrl.toLowerCase().endsWith('.webp')) {
        mimeType = 'image/webp';
      }
      
      return `data:${mimeType};base64,${base64}`;
    }

    return null;
  } catch (error) {
    console.error('Error fetching image:', error);
    return null;
  }
}

// Helper function to get image dimensions from base64
async function getImageDimensions(base64: string): Promise<{ width: number; height: number }> {
  try {
    // Extract base64 data
    const base64Data = base64.split(',')[1] || base64;
    const buffer = Buffer.from(base64Data, 'base64');
    
    // Use image-size library for reliable dimension detection
    const dimensions = sizeOf(buffer);
    
    if (dimensions.width && dimensions.height) {
      return { width: dimensions.width, height: dimensions.height };
    }
    
    // Fallback to default if detection fails
    return { width: 1080, height: 1080 };
  } catch (error) {
    console.error('Error getting image dimensions:', error);
    return { width: 1080, height: 1080 };
  }
}

// Helper function to check if text contains emojis or special Unicode characters
function hasEmojiOrUnicode(text: string): boolean {
  if (!text) return false;
  // Check for emojis and common Unicode characters beyond ASCII
  return /[^\x00-\x7F]/.test(text);
}

// Helper function to clean text for PDF (keep emojis, remove only problematic characters)
function cleanTextForPDF(text: string): string {
  if (!text) return '';
  
  // Only remove characters that cause rendering issues
  // Keep emojis and most Unicode characters
  return text
    .replace(/[\uFFFD]/g, '')  // Remove replacement character
    .trim();
}

// Helper function to format date
function formatDate(dateString: string): string {
  if (!dateString || dateString === 'No Date') return 'No Date';
  
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { 
      weekday: 'long',
      year: 'numeric', 
      month: 'long', 
      day: 'numeric' 
    });
  } catch {
    return dateString;
  }
}

// Helper function to format time
function formatTime(timeString: string): string {
  if (!timeString) return '';
  
  const timeParts = timeString.split(':');
  const hours = parseInt(timeParts[0]);
  const minutes = timeParts[1] || '00';
  
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 || 12;
  
  return `${hour12}:${minutes} ${ampm}`;
}

// Helper function to format post date as "Sun 16th Nov"
function formatPostDate(dateString: string): string {
  if (!dateString || dateString === 'No Date') return 'No Date';
  
  try {
    const date = new Date(dateString);
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    const dayName = dayNames[date.getDay()];
    const day = date.getDate();
    const month = monthNames[date.getMonth()];
    
    // Add ordinal suffix (st, nd, rd, th)
    let suffix = 'th';
    if (day === 1 || day === 21 || day === 31) {
      suffix = 'st';
    } else if (day === 2 || day === 22) {
      suffix = 'nd';
    } else if (day === 3 || day === 23) {
      suffix = 'rd';
    }
    
    return `${dayName} ${day}${suffix} ${month}`;
  } catch {
    return dateString;
  }
}

interface LogoData {
  base64: string;
  dims: { width: number; height: number };
  format: 'JPEG' | 'PNG' | 'WEBP';
}

// Helper function to add header with logos to a page (uses pre-fetched logo data)
function addHeaderWithLogos(
  doc: jsPDF,
  pageWidth: number,
  clientLogo: LogoData | null,
  companyLogo: LogoData | null,
  pdfTitle: string,
  clientName: string
): number {
  const logoMaxHeight = 20; // 20mm max height (slightly bigger)
  const logoTopMargin = 5; // 5mm from top
  const logoSideMargin = 15; // 15mm from sides

  // Add client logo (top left)
  if (clientLogo) {
    try {
      const clientAspectRatio = clientLogo.dims.width / clientLogo.dims.height;
      let clientLogoWidth = logoMaxHeight * clientAspectRatio;
      let clientLogoHeight = logoMaxHeight;

      if (clientLogoWidth > (pageWidth / 2) - logoSideMargin) {
        clientLogoWidth = (pageWidth / 2) - logoSideMargin;
        clientLogoHeight = clientLogoWidth / clientAspectRatio;
      }

      doc.addImage(clientLogo.base64, clientLogo.format, logoSideMargin, logoTopMargin, clientLogoWidth, clientLogoHeight);
    } catch (error) {
      console.error('Error adding client logo to PDF:', error);
    }
  }

  // Add company logo (top right)
  if (companyLogo) {
    try {
      const companyAspectRatio = companyLogo.dims.width / companyLogo.dims.height;
      let companyLogoWidth = logoMaxHeight * companyAspectRatio;
      let companyLogoHeight = logoMaxHeight;

      if (companyLogoWidth > (pageWidth / 2) - logoSideMargin) {
        companyLogoWidth = (pageWidth / 2) - logoSideMargin;
        companyLogoHeight = companyLogoWidth / companyAspectRatio;
      }

      doc.addImage(companyLogo.base64, companyLogo.format, pageWidth - logoSideMargin - companyLogoWidth, logoTopMargin, companyLogoWidth, companyLogoHeight);
    } catch (error) {
      console.error('Error adding company logo to PDF:', error);
    }
  }
  
  // Add title and client name centered on same level as logos
  // Calculate vertical center of logo area for alignment
  const logoCenterY = logoTopMargin + (logoMaxHeight / 2);
  
  // Position title and client name to align with logo vertical center
  // Text Y position in jsPDF is the baseline, so we adjust to center the text block
  doc.setFontSize(24);
  doc.setFont('Poppins', 'bold');
  doc.setTextColor(0, 0, 0);
  // Center the title text block with the logo center
  const titleY = logoCenterY - 2; // Position title slightly above center
  doc.text(pdfTitle, pageWidth / 2, titleY, { align: 'center' });
  
  // Position client name just below title, still aligned with logo area
  doc.setFontSize(16);
  doc.setFont('PoppinsLight', 'normal');
  const clientNameY = logoCenterY + 6; // Position client name below title
  doc.text(clientName, pageWidth / 2, clientNameY, { align: 'center' });
  
  // Add line separator below logos and text with spacing above
  const separatorY = Math.max(logoTopMargin + logoMaxHeight, clientNameY) + 10;
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.5);
  doc.line(logoSideMargin, separatorY, pageWidth - logoSideMargin, separatorY);
  
  // Return the Y position after the header (separator + spacing)
  return separatorY + 2;
}

export async function POST(request: NextRequest) {
  try {
    // Check authorization
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Unauthorized - Missing token' },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7);
    const userSupabase = createSupabaseWithToken(token);
    
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
    
    // Get authenticated user
    const { data: { user }, error: userError } = await userSupabase.auth.getUser();
    if (userError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized - Invalid token' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { postIds, clientId, pdfTitle = 'Content Calendar', pdfFileName } = body;

    if (!postIds || !Array.isArray(postIds) || postIds.length === 0) {
      return NextResponse.json(
        { error: 'Post IDs are required' },
        { status: 400 }
      );
    }

    if (!clientId) {
      return NextResponse.json(
        { error: 'Client ID is required' },
        { status: 400 }
      );
    }

    // Fetch client data with logo
    const { data: client, error: clientError } = await supabase
      .from('clients')
      .select('name, logo_url, portal_token')
      .eq('id', clientId)
      .single();

    if (clientError || !client) {
      console.error('Error fetching client:', clientError);
      return NextResponse.json(
        { error: 'Client not found' },
        { status: 404 }
      );
    }

    // Fetch user profile for company logo
    const { data: userProfile, error: profileError } = await userSupabase
      .from('user_profiles')
      .select('company_logo_url')
      .eq('id', user.id)
      .single();

    const companyLogoUrl = userProfile?.company_logo_url || null;
    const clientLogoUrl = client.logo_url || null;

    // Fetch posts data
    const { data: posts, error: postsError } = await supabase
      .from('calendar_scheduled_posts')
      .select('*')
      .in('id', postIds)
      .eq('client_id', clientId)
      .order('scheduled_date', { ascending: true })
      .order('scheduled_time', { ascending: true });

    if (postsError || !posts || posts.length === 0) {
      console.error('Error fetching posts:', postsError);
      return NextResponse.json(
        { error: 'Posts not found' },
        { status: 404 }
      );
    }

    // Pre-fetch all images in parallel (logos + post images)
    const fetchLogoData = async (url: string | null): Promise<LogoData | null> => {
      if (!url) return null;
      const base64 = await fetchImageAsBase64(url);
      if (!base64) return null;
      const dims = await getImageDimensions(base64);
      let format: 'JPEG' | 'PNG' | 'WEBP' = 'JPEG';
      if (base64.includes('image/png')) format = 'PNG';
      else if (base64.includes('image/webp')) format = 'WEBP';
      return { base64, dims, format };
    };

    // Videos can't go in a PDF: use a still frame (drawn with a play button) instead
    const videoPostIds = new Set(posts.filter(p => isVideoMedia(p.image_url)).map(p => p.id as string));
    const [clientLogo, companyLogo, ...postImageBase64s] = await Promise.all([
      fetchLogoData(clientLogoUrl),
      fetchLogoData(companyLogoUrl),
      ...posts.map(p => {
        const url = p.image_url as string | null;
        if (!url) return Promise.resolve(null);
        return videoPostIds.has(p.id) ? getVideoFrameDataUrl(url) : fetchImageAsBase64(url);
      }),
    ]);
    const appUrl = getRequestAppUrl(request);

    // Map post ID -> pre-fetched base64 for O(1) lookup in render loop
    const postImageMap = new Map<string, string | null>();
    posts.forEach((post, i) => {
      postImageMap.set(post.id, postImageBase64s[i] ?? null);
    });

    // Create PDF document
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });

    // Add Unicode font support for emojis
    const NotoSansRegular = loadFont('NotoSans-Regular.js');
    doc.addFileToVFS('NotoSans-Regular.ttf', NotoSansRegular);
    doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');

    // Add Poppins fonts
    const PoppinsBold = loadFont('Poppins-Bold.js');
    doc.addFileToVFS('Poppins-Bold.ttf', PoppinsBold);
    doc.addFont('Poppins-Bold.ttf', 'Poppins', 'bold');

    const PoppinsLight = loadFont('Poppins-Light.js');
    doc.addFileToVFS('Poppins-Light.ttf', PoppinsLight);
    doc.addFont('Poppins-Light.ttf', 'PoppinsLight', 'normal');

    // Use Helvetica by default for proper spacing (switch to NotoSans when emojis detected)
    doc.setFont('helvetica', 'normal');

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();

    // Add header with logos on first page and get the Y position after header
    const headerHeight = addHeaderWithLogos(doc, pageWidth, clientLogo, companyLogo, pdfTitle, client.name);
    let yPosition = headerHeight;

    // Group posts by date
    const postsByDate: { [key: string]: typeof posts } = {};
    posts.forEach(post => {
      const dateKey = post.scheduled_date || 'No Date';
      if (!postsByDate[dateKey]) {
        postsByDate[dateKey] = [];
      }
      postsByDate[dateKey].push(post);
    });

    // Layout constants for 3-column layout (centered)
    const columnGap = 10; // Gap between columns (increased from 5)
    const columnWidth = 75; // Fixed column width in mm (increased from 60)
    const totalColumnsWidth = (3 * columnWidth) + (2 * columnGap); // Total width of all 3 columns + gaps
    
    // Calculate start position so middle column is centered on page
    // Middle column center = startX + columnWidth + columnGap + columnWidth/2
    // We want this to equal pageWidth / 2
    // So: startX = pageWidth / 2 - 1.5 * columnWidth - columnGap
    const startX = (pageWidth / 2) - (1.5 * columnWidth) - columnGap;
    
    const maxImageWidth = columnWidth - 4; // Image width fits within column with small padding (2mm on each side)
    const maxImageHeight = 110; // Maximum height in mm (increased from 90 to accommodate larger images)

    // Flatten all posts to track total count and check if we have more posts
    const allPosts: Array<{ post: typeof posts[0]; date: string }> = [];
    for (const [date, datePosts] of Object.entries(postsByDate)) {
      for (const post of datePosts) {
        allPosts.push({ post, date });
      }
    }
    const totalPosts = allPosts.length;

    // Track column position across all dates (0, 1, or 2)
    let currentColumn = 0;
    let rowStartY = yPosition; // Track the Y position where the current row started
    let rowMaxHeight = 0; // Track the maximum height in the current row
    let currentPostIndex = 0;
    let currentDate = '';
    let pageStartHeaderY = headerHeight; // Track header Y for current page
    let estimatedPostHeight = 100; // Dynamic estimate that improves as we render posts
    
    // Helper function to calculate centered Y position for posts on a page
    const calculateCenteredY = (headerY: number, contentHeight: number): number => {
      const bottomMargin = 15; // Space for page numbers at bottom
      const availableHeight = pageHeight - headerY - bottomMargin;
      // Center the content vertically
      return headerY + (availableHeight - contentHeight) / 2;
    };

    // Render all posts
    for (const { post, date } of allPosts) {
      currentPostIndex++;
      const isLastPost = currentPostIndex === totalPosts;
      
      // If we've filled 3 columns (3 posts), always start a new page
      if (currentColumn >= 3) {
        doc.addPage();
        // Add header with logos on new page and get the Y position after header
        const newHeaderHeight = addHeaderWithLogos(doc, pageWidth, clientLogo, companyLogo, pdfTitle, client.name);
        pageStartHeaderY = newHeaderHeight;
        // Start with header position, will center after we know actual content height
        rowStartY = newHeaderHeight;
        yPosition = rowStartY;
        rowMaxHeight = 0;
        currentColumn = 0;
      }
      
      // Check if we need a new page (only at start of new row/page)
      if (currentColumn === 0 && yPosition > pageHeight - 40) {
        doc.addPage();
        // Add header with logos on new page and get the Y position after header
        const newHeaderHeight = addHeaderWithLogos(doc, pageWidth, clientLogo, companyLogo, pdfTitle, client.name);
        pageStartHeaderY = newHeaderHeight;
        // Start with header position, will center after we know actual content height
        rowStartY = newHeaderHeight;
        yPosition = rowStartY;
        currentColumn = 0;
        rowMaxHeight = 0;
      }
      
      // On first post of a page, adjust vertical centering based on estimated height
      if (currentColumn === 0) {
        const centeredY = calculateCenteredY(pageStartHeaderY, estimatedPostHeight);
        // Clamp so content never starts above (or too close to) the header separator
        const minY = pageStartHeaderY + 5;
        rowStartY = Math.max(minY, centeredY - 15);
        yPosition = rowStartY;
      }

      // Track current date (no longer displaying date header on left)
      if (date !== currentDate) {
        currentDate = date;
      }
      
      // Calculate column X position explicitly for each column (centered layout)
      // Column 0: startX
      // Column 1: startX + columnWidth + columnGap (this should be centered)
      // Column 2: startX + 2*columnWidth + 2*columnGap
      let columnX: number;
      if (currentColumn === 0) {
        columnX = startX;
      } else if (currentColumn === 1) {
        columnX = startX + columnWidth + columnGap;
      } else if (currentColumn === 2) {
        columnX = startX + (2 * columnWidth) + (2 * columnGap);
      } else {
        // Fallback - should not reach here
        columnX = startX;
        currentColumn = 0;
      }
        
        const startY = rowStartY;
        const columnCenterX = columnX + columnWidth / 2;
        const imageY = startY + 5; // Position image below date/time

        // Ensure image doesn't exceed column width
        const effectiveMaxImageWidth = Math.min(maxImageWidth, columnWidth - 4);

        // Try to add image
        let imageAdded = false;
        let actualImageWidth = effectiveMaxImageWidth;
        let actualImageHeight = effectiveMaxImageWidth; // Default to square
        // imageX starts centred for the default square size; updated once actual dimensions are known
        let imageX = columnCenterX - effectiveMaxImageWidth / 2;

        const isVideo = videoPostIds.has(post.id);

        if (post.image_url) {
          try {
            const imageBase64 = postImageMap.get(post.id) ?? null;
            if (imageBase64) {
              // Get actual image dimensions
              const imageDimensions = await getImageDimensions(imageBase64);
              const aspectRatio = imageDimensions.width / imageDimensions.height;

              // Calculate scaled dimensions while preserving aspect ratio
              if (aspectRatio > 1) {
                // Landscape orientation
                actualImageWidth = effectiveMaxImageWidth;
                actualImageHeight = effectiveMaxImageWidth / aspectRatio;
              } else if (aspectRatio < 1) {
                // Portrait orientation
                actualImageHeight = Math.min(maxImageHeight, effectiveMaxImageWidth / aspectRatio);
                actualImageWidth = actualImageHeight * aspectRatio;
              } else {
                // Square (aspect ratio = 1)
                actualImageWidth = effectiveMaxImageWidth;
                actualImageHeight = effectiveMaxImageWidth;
              }

              // Centre image horizontally within its column
              imageX = columnCenterX - actualImageWidth / 2;

              // Determine image format
              let format: 'JPEG' | 'PNG' | 'WEBP' = 'JPEG';
              if (imageBase64.includes('image/png')) {
                format = 'PNG';
              } else if (imageBase64.includes('image/webp')) {
                format = 'WEBP';
              }

              // Add post date and time at the top of each post, centered with the column
              const postDateY = startY;
              doc.setFontSize(12);
              doc.setFont('helvetica', 'bold');
              doc.setTextColor(0, 0, 0);

              const postDateText = formatPostDate(post.scheduled_date || 'No Date');
              const postTimeText = post.scheduled_time ? formatTime(post.scheduled_time) : '';
              const dateTimeText = postTimeText ? `${postDateText} ${postTimeText}` : postDateText;

              doc.text(dateTimeText, columnCenterX, postDateY, { align: 'center' });

              doc.addImage(imageBase64, format, imageX, imageY, actualImageWidth, actualImageHeight);
              if (isVideo) drawPlayButton(doc, imageX, imageY, actualImageWidth, actualImageHeight);
              imageAdded = true;
            }
          } catch (error) {
            console.error('Error adding image to PDF:', error);
            const postDateY = startY;
            doc.setFontSize(12);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            const postDateText = formatPostDate(post.scheduled_date || 'No Date');
            const postTimeText = post.scheduled_time ? formatTime(post.scheduled_time) : '';
            const dateTimeText = postTimeText ? `${postDateText} ${postTimeText}` : postDateText;
            doc.text(dateTimeText, columnCenterX, postDateY, { align: 'center' });
            doc.setFillColor(240, 240, 240);
            doc.rect(imageX, imageY, actualImageWidth, actualImageHeight, 'F');
            doc.setFontSize(8);
            doc.setTextColor(150, 150, 150);
            doc.text('Image', columnCenterX, imageY + actualImageHeight / 2, { align: 'center' });
          }
        }

        if (!imageAdded) {
          const postDateY = startY;
          doc.setFontSize(12);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(0, 0, 0);
          const postDateText = formatPostDate(post.scheduled_date || 'No Date');
          const postTimeText = post.scheduled_time ? formatTime(post.scheduled_time) : '';
          const dateTimeText = postTimeText ? `${postDateText} ${postTimeText}` : postDateText;
          doc.text(dateTimeText, columnCenterX, postDateY, { align: 'center' });
          if (isVideo) {
            drawVideoPlaceholder(doc, imageX, imageY, actualImageWidth, actualImageHeight);
          } else {
            doc.setFillColor(240, 240, 240);
            doc.rect(imageX, imageY, actualImageWidth, actualImageHeight, 'F');
            doc.setFontSize(8);
            doc.setTextColor(150, 150, 150);
            doc.text('No Image', columnCenterX, imageY + actualImageHeight / 2, { align: 'center' });
          }
        }

        // Post details (below image)
        // Ensure text width exactly matches the actual image width
        const textX = imageX;
        const textWidth = actualImageWidth; // Text width matches image width exactly
        let textY = imageY + actualImageHeight + 4; // Position text below image

        // Stories: tag on the image + a label line, so the plan shows what goes out as a Story
        const storyPost = isStory(post);
        if (storyPost) {
          drawStoryImageTag(doc, imageX, imageY);
          textY += drawStoryLabel(doc, textX, textY);
        }

        if (isVideo) {
          drawVideoPortalLabel(doc, columnCenterX, textY + 1, portalPostUrl(appUrl, client.portal_token, post.id));
          textY += VIDEO_LABEL_HEIGHT - 2;
        }

        // Platform only (time removed)
        doc.setFontSize(10); // Slightly smaller font for 3-column layout
        doc.setTextColor(0, 0, 0);
        
        let detailsText = '';
        if (post.platform) {
          const cleanPlatform = cleanTextForPDF(post.platform);
          detailsText = cleanPlatform;
        }
        
        // Use NotoSans if text contains emojis/Unicode, otherwise use Helvetica for better spacing
        if (detailsText && hasEmojiOrUnicode(detailsText)) {
          doc.setFont('NotoSans', 'bold');
        } else {
          doc.setFont('helvetica', 'bold');
        }
        
        if (detailsText) {
          doc.text(detailsText, textX, textY + 4);
          textY += 6;
        }

        // Caption
        doc.setTextColor(60, 60, 60);
        
        const noCaption = storyPost ? 'No caption needed for a Story' : 'No caption';
        const rawCaption = post.caption || noCaption;
        const cleanedCaption = cleanTextForPDF(rawCaption);
        const captionText = cleanedCaption || noCaption;
        
        // Use NotoSans if text contains emojis/Unicode, otherwise use Helvetica for better spacing
        if (hasEmojiOrUnicode(captionText)) {
          doc.setFont('NotoSans', 'normal');
        } else {
          doc.setFont('helvetica', 'normal');
        }

        // Dynamic font sizing based on caption length
        // If caption is over 150 characters, reduce font size to ensure it fits
        let captionFontSize = 12; // Default font size
        const lengthThreshold = 150; // Character count threshold
        
        if (captionText.length > lengthThreshold) {
          // Reduce font size proportionally based on how much over the threshold
          // More aggressive scaling for longer captions
          // Scale from 12px down to 7px for very long captions (500+ chars)
          const excessChars = captionText.length - lengthThreshold;
          
          if (excessChars <= 100) {
            // 150-250 chars: reduce from 12px to 10px
            captionFontSize = 12 - (excessChars / 100) * 2;
          } else if (excessChars <= 200) {
            // 250-350 chars: reduce from 10px to 8.5px
            captionFontSize = 10 - ((excessChars - 100) / 100) * 1.5;
          } else {
            // 350+ chars: reduce from 8.5px to 7px (minimum)
            captionFontSize = 8.5 - Math.min((excessChars - 200) / 150, 1) * 1.5;
          }
          
          captionFontSize = Math.max(captionFontSize, 7); // Don't go below 7px
        }
        
        doc.setFontSize(captionFontSize);

        // Split caption text to fit exactly within the image width
        const captionLines = doc.splitTextToSize(captionText, textWidth);
        
        // Calculate line height based on font size (proportional spacing)
        const lineHeight = captionFontSize * 0.35; // Approximately 4mm for 12pt font
        
        doc.text(captionLines, textX, textY + 4);
        textY += captionLines.length * lineHeight + 2;

        // Calculate box height based on actual image height
        const boxHeight = Math.max(actualImageHeight + 10, textY - startY + 5);
        
        // Track the maximum height in this row
        rowMaxHeight = Math.max(rowMaxHeight, boxHeight);
        
        // After first post is rendered, update estimate for better centering on future pages
        if (currentColumn === 0) {
          // Use actual height of first post as better estimate for future pages
          estimatedPostHeight = boxHeight;
        }

        // Post border removed - no outline around posts

        // Move to next column
        currentColumn++;
        
        // If we've filled 3 columns (3 posts), prepare for new page on next iteration
        // The new page will be created at the start of the next loop iteration
        // This ensures exactly 3 posts per page maximum
    }

    // Add page numbers to all pages
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(150, 150, 150);
      doc.text(
        `Page ${i} of ${pageCount}`,
        pageWidth / 2,
        pageHeight - 10,
        { align: 'center' }
      );
    }

    // Generate PDF as buffer
    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

    // Generate filename - use provided filename or default
    const fileName = pdfFileName 
      ? (pdfFileName.endsWith('.pdf') ? pdfFileName : `${pdfFileName}.pdf`)
      : `content-calendar-${new Date().toISOString().split('T')[0]}.pdf`;

    // Return PDF as response
    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    console.error('Error generating PDF:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate PDF' },
      { status: 500 }
    );
  }
}

