import { NextResponse } from 'next/server';
import { isValidMediaData, base64ToBlob } from '../../../../lib/blobUpload';
import logger from '@/lib/logger';
import { uploadBufferToLate, LateUploadError, isVideoMediaUrl, getRemoteMediaInfo, shouldPassByUrl } from '@/lib/lateMedia';

// Configure route to accept larger payloads for video uploads
export const runtime = 'nodejs';
export const maxDuration = 300; // Large videos are downloaded and re-uploaded to Zernio

export async function POST(request: Request) {
  // VERSION 2 - WITH COMPRESSION - If you see this, the new code is running
  console.log('🟢🟢🟢 [upload-media] VERSION 2 WITH COMPRESSION - POST request received');

  try {
    const body = await request.json();
    const { imageBlob } = body;

    console.log('🔵 [upload-media] Request body parsed', {
      hasImageBlob: !!imageBlob,
      imageBlobType: typeof imageBlob,
      imageBlobLength: imageBlob?.length || 0,
      imageBlobStart: typeof imageBlob === 'string' ? imageBlob.substring(0, 100) : 'not a string'
    });

    logger.info('Upload-media request received', {
      hasImageBlob: !!imageBlob,
      imageBlobType: typeof imageBlob,
      imageBlobLength: imageBlob?.length || 0,
      imageBlobPrefix: imageBlob?.substring?.(0, 50) || 'N/A'
    });

    if (!imageBlob) {
      logger.error('No imageBlob provided in request body');
      return NextResponse.json({ error: 'No image data provided' }, { status: 400 });
    }

    // Check if this is already a LATE media URL - if so, skip upload and return it directly
    if (typeof imageBlob === 'string' && imageBlob.includes('getlate.dev')) {
      logger.info('Image is already a LATE media URL, returning directly', {
        url: imageBlob.substring(0, 100)
      });
      return NextResponse.json({ lateMediaUrl: imageBlob });
    }

    // Validate media data (supports both blob URLs and base64, images and videos)
    const validation = isValidMediaData(imageBlob);
    logger.info('Media validation result', validation);

    if (!validation.isValid) {
      logger.error('Media validation failed:', validation);
      return NextResponse.json({
        error: 'Invalid media data - must be blob URL or base64 (image or video)',
        validation
      }, { status: 400 });
    }

    let buffer: Buffer;
    let detectedMimeType: string | null = null;

    if (validation.type === 'blob') {
      // Fetch media from blob URL or HTTPS URL
      logger.info('Fetching media from URL', { url: imageBlob.substring(0, 100) });

      // A video (or anything too big to be a photo) in public storage goes to Zernio by its URL.
      // Decided with HEAD first, so it's never downloaded: downloading and re-uploading a few
      // hundred MB outlasts the function (504 FUNCTION_INVOCATION_TIMEOUT, B-062) or runs it out
      // of memory (B-058).
      if (/^https:\/\//i.test(imageBlob)) {
        const info = await getRemoteMediaInfo(imageBlob);
        if (shouldPassByUrl(imageBlob, info)) {
          const isVideoByType = !(info.contentType ?? '').toLowerCase().startsWith('image/');
          logger.info('Large file or video by URL: handing Zernio the public URL instead of re-hosting it', {
            url: imageBlob.substring(0, 100),
            size: info.size,
            contentType: info.contentType,
          });
          return NextResponse.json({ lateMediaUrl: imageBlob, mediaType: isVideoByType || isVideoMediaUrl(imageBlob) ? 'video' : 'image' });
        }
      }

      try {
        const response = await fetch(imageBlob, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) {
          logger.error('Failed to fetch media from URL', {
            status: response.status,
            statusText: response.statusText,
            url: imageBlob.substring(0, 100)
          });
          return NextResponse.json({
            error: 'Failed to fetch media from URL',
            status: response.status,
            statusText: response.statusText
          }, { status: 400 });
        }

        // Get MIME type from response headers
        detectedMimeType = response.headers.get('content-type');
        logger.info('Detected content-type from URL', {
          contentType: detectedMimeType,
          contentLength: response.headers.get('content-length'),
        });

        // Videos already in public storage go to Zernio by URL (it accepts any public HTTPS
        // URL). Downloading one into this function to re-host it can run it out of memory,
        // which kills it before any error handling runs (the browser gets an HTML 500 page).
        if (
          /^https:\/\//i.test(imageBlob) &&
          (detectedMimeType?.toLowerCase().startsWith('video/') || isVideoMediaUrl(imageBlob))
        ) {
          await response.body?.cancel().catch(() => {});
          logger.info('Video by URL: handing Zernio the public URL instead of re-hosting it', {
            url: imageBlob.substring(0, 100),
          });
          return NextResponse.json({ lateMediaUrl: imageBlob, mediaType: 'video' });
        }

        const arrayBuffer = await response.arrayBuffer();
        buffer = Buffer.from(arrayBuffer);
        logger.info('Successfully fetched media', { bufferSize: buffer.length });
      } catch (fetchError) {
        logger.error('Error fetching media URL', {
          error: fetchError instanceof Error ? fetchError.message : String(fetchError),
          url: imageBlob.substring(0, 100)
        });
        return NextResponse.json({
          error: 'Error fetching media from URL',
          details: fetchError instanceof Error ? fetchError.message : String(fetchError)
        }, { status: 400 });
      }
    } else {
      // Handle base64 (supports both images and videos)
      const base64Data = imageBlob.replace(/^data:(image|video)\/[^;]+;base64,/, '');
      buffer = Buffer.from(base64Data, 'base64');
      // Extract MIME type from the data URL
      detectedMimeType = imageBlob.match(/data:([^;]+)/)?.[1] || null;
    }

    // Determine appropriate content type and filename extension
    const isVideo = validation.mediaType === 'video' || detectedMimeType?.startsWith('video/');

    // Use detected MIME type or fall back to defaults
    const mimeType = detectedMimeType || (isVideo ? 'video/mp4' : 'image/jpeg');

    try {
      const mediaUrl = await uploadBufferToLate(buffer, mimeType, !!isVideo);
      logger.info('Upload successful, returning lateMediaUrl', { mediaUrl: mediaUrl.substring(0, 100) });
      return NextResponse.json({ lateMediaUrl: mediaUrl, mediaType: isVideo ? 'video' : 'image' });
    } catch (uploadError) {
      // Zernio accepts any publicly reachable HTTPS URL: if re-hosting a video failed, post it from our storage
      if (isVideo && validation.type === 'blob' && /^https:\/\//i.test(imageBlob) && isVideoMediaUrl(imageBlob)) {
        logger.warn('Re-hosting video on LATE failed, returning the public URL instead', {
          error: uploadError instanceof Error ? uploadError.message : String(uploadError),
        });
        return NextResponse.json({ lateMediaUrl: imageBlob, mediaType: 'video' });
      }
      if (uploadError instanceof LateUploadError) {
        return NextResponse.json(
          { error: uploadError.message, details: uploadError.details },
          { status: uploadError.status }
        );
      }
      throw uploadError;
    }

  } catch (error) {
    console.error('🔴 [upload-media] CATCH BLOCK ERROR:', error);
    console.error('🔴 [upload-media] Error message:', error instanceof Error ? error.message : String(error));
    console.error('🔴 [upload-media] Error stack:', error instanceof Error ? error.stack : 'no stack');

    logger.error('Upload error:', {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    });
    return NextResponse.json({
      error: 'Failed to upload media',
      details: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}
