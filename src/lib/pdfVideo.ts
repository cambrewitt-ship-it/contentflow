/**
 * Video posts in PDF exports (server only).
 *
 * A PDF can't play video, so a video post is drawn as a still frame with a play
 * button over it and a small "View Video in Content Portal" link underneath.
 */
import { GState, type jsPDF } from 'jspdf';
import { getVideoFrameJpeg } from '@/lib/emailMedia';
import { isVideoUrl } from '@/lib/videoUtils';

export const VIDEO_PORTAL_LABEL = 'View Video in Content Portal';

/** Height (mm) the portal link takes up below a video tile. */
export const VIDEO_LABEL_HEIGHT = 5;

export function isVideoMedia(url: string | null | undefined, mimeType?: string | null): boolean {
  if (!url) return false;
  if (mimeType) return mimeType.startsWith('video/');
  return isVideoUrl(url);
}

/** A still frame of the video as a `data:image/jpeg` URL for jsPDF, or null. */
export async function getVideoFrameDataUrl(videoUrl: string): Promise<string | null> {
  const frame = await getVideoFrameJpeg(videoUrl);
  return frame ? `data:image/jpeg;base64,${frame.toString('base64')}` : null;
}

/** Link to the post in the client's content portal, or null without a portal token. */
export function portalPostUrl(appUrl: string, portalToken: string | null | undefined, postId: string): string | null {
  return portalToken ? `${appUrl}/portal/${portalToken}?post=${encodeURIComponent(postId)}` : null;
}

/** Centred play button over a tile at (x, y, w, h). */
export function drawPlayButton(doc: jsPDF, x: number, y: number, w: number, h: number): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.max(5, Math.min(11, Math.min(w, h) * 0.14));
  const t = r * 0.45;

  doc.saveGraphicsState();
  doc.setGState(new GState({ opacity: 0.55 }));
  doc.setFillColor(0, 0, 0);
  doc.circle(cx, cy, r, 'F');
  doc.restoreGraphicsState();

  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.5);
  doc.circle(cx, cy, r, 'S');
  doc.setFillColor(255, 255, 255);
  doc.triangle(cx - t * 0.6, cy - t, cx - t * 0.6, cy + t, cx + t, cy, 'F');
}

/** Dark tile with a play button, for a video whose frame couldn't be read. */
export function drawVideoPlaceholder(doc: jsPDF, x: number, y: number, w: number, h: number): void {
  doc.setFillColor(15, 23, 42);
  doc.rect(x, y, w, h, 'F');
  drawPlayButton(doc, x, y, w, h);
}

/**
 * Small "View Video in Content Portal" text centred under a video tile; a
 * clickable link when there's a portal URL. `y` is the text baseline.
 */
export function drawVideoPortalLabel(doc: jsPDF, centerX: number, y: number, url: string | null): void {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235);
  const width = doc.getTextWidth(VIDEO_PORTAL_LABEL);
  const x = centerX - width / 2;
  doc.text(VIDEO_PORTAL_LABEL, x, y);
  if (url) {
    doc.setDrawColor(37, 99, 235);
    doc.setLineWidth(0.15);
    doc.line(x, y + 0.6, x + width, y + 0.6);
    doc.link(x, y - 3, width, 4.2, { url });
  }
}
