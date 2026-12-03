/**
 * Stories in PDF exports (server only): a "STORY" tag on the image and a label line
 * under it, so a printed/shared plan shows which items go out as Stories.
 */
import type { jsPDF } from 'jspdf';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isStory } from '@/lib/postFormat';

const SKY_600: [number, number, number] = [2, 132, 199];

/** Ids of the given calendar posts that are Stories; empty before migration 041 is run. */
export async function fetchStoryPostIds(supabase: SupabaseClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data, error } = await supabase.from('calendar_scheduled_posts').select('id, post_format').in('id', ids);
  if (error) return new Set();
  return new Set((data ?? []).filter((r) => isStory(r)).map((r) => r.id as string));
}

/** Small solid "STORY" pill in the top-left corner of an image tile at (x, y). */
export function drawStoryImageTag(doc: jsPDF, x: number, y: number): void {
  doc.saveGraphicsState();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  const w = doc.getTextWidth('STORY') + 5;
  doc.setFillColor(...SKY_600);
  doc.roundedRect(x + 2, y + 2, w, 5, 2.5, 2.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.text('STORY', x + 2 + w / 2, y + 5.6, { align: 'center' });
  doc.restoreGraphicsState();
}

/** Label line under the image; returns the height (mm) it used. */
export function drawStoryLabel(doc: jsPDF, x: number, y: number): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...SKY_600);
  doc.text('STORY  ·  Instagram / Facebook', x, y + 4);
  doc.setTextColor(0, 0, 0);
  return 6;
}
