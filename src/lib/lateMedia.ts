import logger from '@/lib/logger';

// Maximum size for LATE API uploads (3.5MB to have some buffer)
export const MAX_LATE_SIZE = 3.5 * 1024 * 1024;

/**
 * Compress an image buffer by reducing quality progressively
 * Uses a simple approach: convert to JPEG with reduced quality
 */
export async function compressImageBuffer(
  buffer: Buffer,
  mimeType: string,
  targetSize: number = MAX_LATE_SIZE
): Promise<{ buffer: Buffer; mimeType: string }> {
  // If already small enough, return as-is
  if (buffer.length <= targetSize) {
    return { buffer, mimeType };
  }

  const originalSize = buffer.length;
  logger.info('Compressing oversized image', {
    originalSize: `${(originalSize / (1024 * 1024)).toFixed(2)}MB`,
    targetSize: `${(targetSize / (1024 * 1024)).toFixed(2)}MB`
  });

  // Try to dynamically import sharp for best compression
  try {
    const sharp = (await import('sharp')).default;

    // Calculate target quality based on how much we need to compress
    const ratio = targetSize / originalSize;
    let quality = Math.max(30, Math.min(85, Math.floor(ratio * 100)));

    // Get image metadata
    const metadata = await sharp(buffer).metadata();
    const originalWidth = metadata.width || 1920;
    const originalHeight = metadata.height || 1080;

    // If image is very large, also resize it
    let maxDimension = Math.max(originalWidth, originalHeight);
    if (originalSize > 8 * 1024 * 1024) {
      maxDimension = 1200; // Very large images: resize to 1200px max
      quality = Math.max(60, quality);
    } else if (originalSize > 5 * 1024 * 1024) {
      maxDimension = 1600; // Large images: resize to 1600px max
      quality = Math.max(70, quality);
    } else {
      maxDimension = 1920; // Keep reasonable size
    }

    // Progressive compression attempts
    const attempts = [
      { maxDim: maxDimension, quality: quality },
      { maxDim: 1400, quality: 70 },
      { maxDim: 1200, quality: 60 },
      { maxDim: 1000, quality: 50 },
      { maxDim: 800, quality: 40 },
    ];

    for (const attempt of attempts) {
      const compressed = await sharp(buffer)
        .resize(attempt.maxDim, attempt.maxDim, {
          fit: 'inside',
          withoutEnlargement: true
        })
        .jpeg({ quality: attempt.quality, progressive: true })
        .toBuffer();

      logger.info('Compression attempt', {
        maxDim: attempt.maxDim,
        quality: attempt.quality,
        resultSize: `${(compressed.length / (1024 * 1024)).toFixed(2)}MB`
      });

      if (compressed.length <= targetSize) {
        logger.info('Image compressed successfully', {
          originalSize: `${(originalSize / (1024 * 1024)).toFixed(2)}MB`,
          compressedSize: `${(compressed.length / (1024 * 1024)).toFixed(2)}MB`,
          reduction: `${((1 - compressed.length / originalSize) * 100).toFixed(1)}%`
        });
        return { buffer: compressed, mimeType: 'image/jpeg' };
      }
    }

    // Return the smallest we could get
    const finalCompressed = await sharp(buffer)
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 35, progressive: true })
      .toBuffer();

    logger.warn('Could not compress to target size, using best effort', {
      finalSize: `${(finalCompressed.length / (1024 * 1024)).toFixed(2)}MB`
    });

    return { buffer: finalCompressed, mimeType: 'image/jpeg' };

  } catch (sharpError) {
    // Sharp not available - try basic compression by just returning the buffer
    // The LATE API might still accept it or we'll get a proper error
    logger.warn('Sharp not available for compression, proceeding with original image', {
      error: sharpError instanceof Error ? sharpError.message : String(sharpError)
    });
    return { buffer, mimeType };
  }
}

export class LateUploadError extends Error {
  constructor(message: string, public status: number, public details?: string) {
    super(message);
    this.name = 'LateUploadError';
  }
}

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
  avi: 'video/x-msvideo',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
};
const PRESIGN_CONTENT_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  ...Object.values(VIDEO_EXT_TO_MIME), 'video/avi',
]);

// True when a media URL points at a video file (by its path's extension)
export function isVideoMediaUrl(url: string): boolean {
  try {
    return /\.(mp4|mov|webm|m4v|avi|mpeg|mpg)$/i.test(new URL(url).pathname);
  } catch {
    return /\.(mp4|mov|webm|m4v|avi|mpeg|mpg)(\?|#|$)/i.test(url);
  }
}

// Zernio's presign only takes specific MIME types (no octet-stream etc.)
function presignContentType(mimeType: string, isVideo: boolean): string {
  const clean = mimeType.split(';')[0].trim().toLowerCase();
  if (PRESIGN_CONTENT_TYPES.has(clean)) return clean;
  return isVideo ? 'video/mp4' : 'image/jpeg';
}

function extensionFor(contentType: string, isVideo: boolean): string {
  const fromVideo = Object.entries(VIDEO_EXT_TO_MIME).find(([, mime]) => mime === contentType)?.[0];
  if (fromVideo) return fromVideo;
  const sub = contentType.split('/')[1];
  if (sub === 'jpeg' || sub === 'jpg') return 'jpg';
  return sub || (isVideo ? 'mp4' : 'jpg');
}

/**
 * Uploads a file of any size (up to 5GB) to Zernio: POST /v1/media/presign, then PUT the bytes
 * straight to storage. The direct multipart /v1/media upload only takes ~4.5MB, so videos must go
 * this way.
 */
export async function uploadBufferToLateViaPresign(
  buffer: Buffer,
  inputMimeType: string,
  isVideo: boolean
): Promise<string> {
  const contentType = presignContentType(inputMimeType, isVideo);
  const filename = `${isVideo ? 'video' : 'image'}-${Date.now()}.${extensionFor(contentType, isVideo)}`;

  const presignResponse = await fetch('https://getlate.dev/api/v1/media/presign', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.LATE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ filename, contentType, size: buffer.length }),
  });
  if (!presignResponse.ok) {
    const text = await presignResponse.text().catch(() => '');
    logger.error('LATE presign failed', { status: presignResponse.status, text: text.slice(0, 300) });
    throw new LateUploadError('Media upload failed', 502, `Could not get an upload URL (${presignResponse.status}): ${text.slice(0, 200)}`);
  }
  const { uploadUrl, publicUrl } = (await presignResponse.json()) as { uploadUrl?: string; publicUrl?: string };
  if (!uploadUrl || !publicUrl) {
    throw new LateUploadError('Media upload failed', 502, 'Upload URL missing from presign response');
  }

  const putResponse = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: new Uint8Array(buffer),
  });
  if (!putResponse.ok) {
    const text = await putResponse.text().catch(() => '');
    logger.error('LATE presigned PUT failed', { status: putResponse.status, text: text.slice(0, 300) });
    throw new LateUploadError('Media upload failed', 502, `Upload to storage failed (${putResponse.status})`);
  }

  logger.info('Uploaded media to LATE via presign', { size: buffer.length, contentType, publicUrl: publicUrl.slice(0, 100) });
  return publicUrl;
}

// Compresses oversized images, uploads to LATE's media endpoint and returns the hosted URL
export async function uploadBufferToLate(
  input: Buffer,
  inputMimeType: string,
  isVideo: boolean
): Promise<string> {
  let buffer = input;
  let mimeType = inputMimeType;

  if (!isVideo && buffer.length > MAX_LATE_SIZE) {
    const actualSizeMB = (buffer.length / (1024 * 1024)).toFixed(2);
    logger.info(`Image exceeds LATE API limit (${actualSizeMB}MB), compressing...`);
    const compressed = await compressImageBuffer(buffer, mimeType, MAX_LATE_SIZE);
    buffer = compressed.buffer;
    mimeType = compressed.mimeType;
    logger.info(`Image compressed from ${actualSizeMB}MB to ${(buffer.length / (1024 * 1024)).toFixed(2)}MB`);
  }

  // Videos (and anything still over the direct-upload limit) go through presign + PUT
  if (isVideo || buffer.length > MAX_LATE_SIZE) {
    return uploadBufferToLateViaPresign(buffer, mimeType, isVideo);
  }

  const extension = mimeType.split('/')[1] || (isVideo ? 'mp4' : 'jpg');
  const filename = isVideo ? `video.${extension}` : `image.${extension}`;

  logger.info('Preparing upload to LATE', { mimeType, extension, filename, bufferSize: buffer.length });

  const formData = new FormData();
  formData.append('files', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);

  const response = await fetch('https://getlate.dev/api/v1/media', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.LATE_API_KEY}` },
    body: formData,
  });

  logger.info('LATE API response status', { status: response.status, ok: response.ok });

  if (!response.ok) {
    let errorText = '';
    try {
      errorText = await response.text();
    } catch (textError) {
      errorText = `Failed to read error response: ${textError}`;
    }
    logger.error('LATE upload error:', errorText);

    if (response.status === 413 || errorText.includes('Too Large') || errorText.includes('PAYLOAD_TOO_LARGE')) {
      throw new LateUploadError(
        'Image upload failed',
        413,
        'The image could not be uploaded even after compression. Please try with a different image.'
      );
    }
    throw new LateUploadError('LATE upload failed', 502, errorText || 'Unknown error from LATE API');
  }

  const data = await response.json();
  logger.info('LATE API response data', {
    dataKeys: Object.keys(data),
    rawData: JSON.stringify(data).substring(0, 500),
  });

  const mediaUrl: string | undefined =
    data.files?.[0]?.url ?? data.url ?? data.mediaUrl ?? data.media?.url;
  if (!mediaUrl) {
    logger.error('Unexpected LATE API response structure', { data });
    throw new LateUploadError(
      'Unexpected response structure from LATE API',
      502,
      JSON.stringify(data).substring(0, 200)
    );
  }
  return mediaUrl;
}

// Only fetch server-side from our own storage hosts; anything else is handed to LATE by URL
function isTrustedMediaHost(url: URL): boolean {
  const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname : null;
  return (
    url.protocol === 'https:' &&
    (url.hostname === supabaseHost || url.hostname.endsWith('.public.blob.vercel-storage.com'))
  );
}

export type RemoteMediaInfo = { size: number | null; contentType: string | null };

/**
 * Size and type of a hosted file without downloading it: HEAD, then a 1-byte range GET for hosts
 * that don't answer HEAD with a length. Never reads the body, so it's safe for a 1GB video.
 */
export async function getRemoteMediaInfo(url: string, fetchImpl: typeof fetch = fetch): Promise<RemoteMediaInfo> {
  try {
    const head = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    const length = Number(head.headers.get('content-length'));
    if (head.ok && Number.isFinite(length) && length > 0) {
      return { size: length, contentType: head.headers.get('content-type') };
    }
    const ranged = await fetchImpl(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    const total = Number(ranged.headers.get('content-range')?.split('/')[1]);
    await ranged.body?.cancel().catch(() => {});
    return {
      size: Number.isFinite(total) && total > 0 ? total : null,
      contentType: head.headers.get('content-type') || ranged.headers.get('content-type'),
    };
  } catch (error) {
    logger.warn('Could not read media size', { url: url.slice(0, 120), error: String(error) });
    return { size: null, contentType: null };
  }
}

/**
 * Anything bigger than this is never downloaded into a function to re-host it, whatever its
 * type says: photos are compressed in the browser before upload, so only videos get this big.
 * Downloading and re-uploading a few hundred MB outlasts the function (504, B-062).
 */
export const MAX_REHOST_BYTES = 30 * 1024 * 1024;

/**
 * True when a hosted file should go to Zernio by its URL rather than be downloaded and re-hosted:
 * it's a video (by extension or Content-Type), or it's too big to be one of our photos.
 */
export function shouldPassByUrl(url: string, info: RemoteMediaInfo): boolean {
  if (isVideoMediaUrl(url)) return true;
  if ((info.contentType ?? '').toLowerCase().startsWith('video/')) return true;
  return info.size != null && info.size > MAX_REHOST_BYTES;
}

// Turns a stored media URL into a LATE media item, re-hosting it on LATE when it's a photo in our storage
export async function toLateMediaItem(
  mediaUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ type: 'image' | 'video'; url: string }> {
  const parsed = new URL(mediaUrl);
  const looksLikeVideo = isVideoMediaUrl(mediaUrl);

  if (parsed.hostname.endsWith('getlate.dev') || !isTrustedMediaHost(parsed)) {
    return { type: looksLikeVideo ? 'video' : 'image', url: mediaUrl };
  }

  // Videos go to Zernio straight from our public storage: re-hosting means holding the whole
  // file in memory and re-uploading it, which can crash or time out the function (B-058, B-062).
  // Checked with HEAD first, so a video is never downloaded here.
  const info = looksLikeVideo ? { size: null, contentType: null } : await getRemoteMediaInfo(mediaUrl, fetchImpl);
  if (shouldPassByUrl(mediaUrl, info)) {
    const isVideo = looksLikeVideo || !(info.contentType ?? '').toLowerCase().startsWith('image/');
    return { type: isVideo ? 'video' : 'image', url: mediaUrl };
  }

  const response = await fetchImpl(mediaUrl, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new LateUploadError('Failed to fetch media from URL', 400, `${response.status} ${response.statusText}`);
  }
  const contentType = response.headers.get('content-type') || '';
  if (contentType.toLowerCase().startsWith('video/')) {
    await response.body?.cancel().catch(() => {});
    return { type: 'video', url: mediaUrl };
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const url = await uploadBufferToLate(buffer, contentType || 'image/jpeg', false);
  return { type: 'image', url };
}
