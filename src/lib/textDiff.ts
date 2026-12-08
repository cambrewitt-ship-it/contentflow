/**
 * Word-level diff for captions: what was deleted and what was added between two versions.
 * Browser-safe (used by the post history panel and in alert text).
 */

export type DiffPart = { type: 'same' | 'added' | 'removed'; text: string };

// Words, runs of whitespace, and single punctuation marks/emoji are separate tokens
const TOKEN = /\s+|[\p{L}\p{N}_'’#@-]+|[^\s]/gu;

function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

/** Larger inputs fall back to a whole-text replace rather than an O(n·m) table. */
const MAX_CELLS = 4_000_000;

export function diffWords(before: string | null | undefined, after: string | null | undefined): DiffPart[] {
  const a = tokenize(before ?? '');
  const b = tokenize(after ?? '');

  // Trim the shared start and end first: most edits touch a small part of the caption
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const parts: DiffPart[] = [];
  const push = (type: DiffPart['type'], text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };

  push('same', a.slice(0, start).join(''));

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  if (n * m > MAX_CELLS) {
    push('removed', midA.join(''));
    push('added', midB.join(''));
  } else if (n > 0 || m > 0) {
    // Longest common subsequence table, filled from the end
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * width + j + 1] + 1
            : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        push('same', midA[i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
        push('removed', midA[i++]);
      } else {
        push('added', midB[j++]);
      }
    }
    while (i < n) push('removed', midA[i++]);
    while (j < m) push('added', midB[j++]);
  }

  push('same', a.slice(endA).join(''));
  return tidy(parts);
}

/**
 * A whitespace-only "same" between two changes reads as noise ("deleted X" " " "added Y");
 * fold it into the neighbouring changes so a replaced phrase shows as one removal + one addition.
 */
function tidy(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k];
    const prev = out[out.length - 1];
    const next = parts[k + 1];
    if (p.type === 'same' && /^\s+$/.test(p.text) && prev && prev.type !== 'same' && next && next.type !== 'same') {
      // Attach the space to both sides so each reads naturally
      const removedIdx = prev.type === 'removed' ? out.length - 1 : out.length - 2;
      if (out[removedIdx]?.type === 'removed') out[removedIdx].text += p.text;
      const addedIdx = prev.type === 'added' ? out.length - 1 : -1;
      if (addedIdx >= 0) out[addedIdx].text += p.text;
      else if (next.type === 'added') next.text = p.text + next.text;
      continue;
    }
    if (prev && prev.type === p.type) prev.text += p.text;
    else out.push({ ...p });
  }
  return out;
}

/** Plain-English summary of a diff for alerts: `deleted "X"; added "Y"`. */
export function summarizeDiff(parts: DiffPart[], maxItems = 3, maxLength = 60): string {
  const clip = (s: string) => {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > maxLength ? `${t.slice(0, maxLength - 1)}…` : t;
  };
  const items = parts
    .filter((p) => p.type !== 'same' && p.text.trim())
    .map((p) => `${p.type === 'added' ? 'added' : 'deleted'} "${clip(p.text)}"`);
  if (items.length === 0) return 'no wording changes';
  const shown = items.slice(0, maxItems).join('; ');
  return items.length > maxItems ? `${shown}; and ${items.length - maxItems} more change${items.length - maxItems === 1 ? '' : 's'}` : shown;
}
