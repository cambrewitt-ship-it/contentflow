const VIDEO_EXTENSIONS = /\.(mp4|mov|avi|webm|mkv|m4v|ogv|flv)(\?.*)?$/i;

export function isVideoUrl(url: string): boolean {
  return VIDEO_EXTENSIONS.test(url);
}

/**
 * The URL to put in a <video> for viewing. Videos in our own storage go through
 * /api/media/playable, which serves an H.264 copy when the upload is one most
 * Windows browsers can't play (iPhone HEVC .mov). Keeps any #t= media fragment.
 * Use the original URL (not this) for publishing and downloads.
 */
export function playableVideoSrc(url: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const [plain, fragment] = url.split('#');
  if (!base || !plain.startsWith(`${base.replace(/\/$/, '')}/storage/v1/object/public/media/`)) return url;
  return `/api/media/playable?src=${encodeURIComponent(plain)}${fragment ? `#${fragment}` : ''}`;
}

export function extractVideoThumbnail(source: File | string): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    if (!context) {
      reject(new Error('Could not get canvas context'));
      return;
    }

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    if (typeof source === 'string') {
      video.crossOrigin = 'anonymous';
    }

    let objectUrl: string | null = null;

    video.onloadedmetadata = () => {
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 360;
      video.currentTime = 0;
    };

    video.onseeked = () => {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const thumbnail = canvas.toDataURL('image/jpeg', 0.8);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(thumbnail);
    };

    video.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load video'));
    };

    if (typeof source === 'string') {
      video.src = source;
    } else {
      objectUrl = URL.createObjectURL(source);
      video.src = objectUrl;
    }
  });
}
