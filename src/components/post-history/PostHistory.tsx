'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, History, Loader2, Send, ShieldAlert } from 'lucide-react';
import { diffWords, type DiffPart } from '@/lib/textDiff';

/**
 * A calendar post's change history (migrations/042): who changed what and exactly when,
 * caption diffs (deleted text struck through in red, added text in green), every send to
 * Zernio with the exact copy sent, and a warning when the copy that went out is older than
 * the calendar's.
 */

interface Version {
  id: string;
  event: 'created' | 'edited' | 'sent' | 'zernio_updated' | 'zernio_update_failed' | 'send_blocked';
  caption_version: number | null;
  caption: string | null;
  previous_caption: string | null;
  changed_fields: string[] | null;
  snapshot: Record<string, unknown> | null;
  previous: Record<string, unknown> | null;
  actor_type: string;
  actor_name: string | null;
  note: string | null;
  created_at: string;
}

interface Current {
  caption: string;
  caption_version: number | null;
  sent_caption: string | null;
  sent_caption_version: number | null;
  sent_at: string | null;
  sent_by_name: string | null;
  caption_changed_after_send: boolean;
  late_status: string | null;
}

interface Props {
  postId: string;
  getAccessToken: () => string | null;
  /** Changes when the post changes (e.g. its caption), so the history reloads. */
  refreshKey?: string | number;
}

const STATUS_LABELS: Record<string, string> = {
  approved: 'Approved',
  rejected: 'Rejected',
  needs_attention: 'Needs changes',
  pending: 'Pending',
  draft: 'Draft',
};

export function actorText(type: string, name: string | null): string {
  const n = name?.trim();
  switch (type) {
    case 'approval_link':
      return n ? `${n} (approval link)` : 'Client (approval link)';
    case 'portal':
    case 'client':
      return n ? `${n} (client portal)` : 'Client (portal)';
    case 'agency':
      return n || 'Your team';
    case 'system':
      return n || 'ContentFlow';
    default:
      return n || 'Unknown (not recorded)';
  }
}

export function formatExact(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function DiffText({ parts, className = '' }: { parts: DiffPart[]; className?: string }) {
  return (
    <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-800 ${className}`}>
      {parts.map((p, i) =>
        p.type === 'same' ? (
          <span key={i}>{p.text}</span>
        ) : p.type === 'removed' ? (
          <del key={i} className="rounded-sm bg-red-50 px-0.5 text-red-700 line-through decoration-red-400" title="Deleted">
            {p.text}
          </del>
        ) : (
          <ins key={i} className="rounded-sm bg-green-50 px-0.5 text-green-800 no-underline" title="Added">
            {p.text}
          </ins>
        )
      )}
    </p>
  );
}

function ChangeCounts({ parts }: { parts: DiffPart[] }) {
  const words = (type: DiffPart['type']) =>
    parts.filter((p) => p.type === type).reduce((n, p) => n + (p.text.trim() ? p.text.trim().split(/\s+/).length : 0), 0);
  const removed = words('removed');
  const added = words('added');
  return (
    <span className="text-[11px] text-gray-500">
      {removed > 0 && <span className="text-red-600">−{removed} word{removed === 1 ? '' : 's'}</span>}
      {removed > 0 && added > 0 && ' · '}
      {added > 0 && <span className="text-green-700">+{added} word{added === 1 ? '' : 's'}</span>}
    </span>
  );
}

function otherChanges(v: Version): string[] {
  const fields = v.changed_fields ?? [];
  const snap = v.snapshot ?? {};
  const prev = v.previous ?? {};
  const out: string[] = [];
  if (fields.includes('approval_status')) {
    const from = STATUS_LABELS[String(prev.approval_status ?? 'pending')] ?? String(prev.approval_status ?? 'none');
    const to = STATUS_LABELS[String(snap.approval_status ?? 'pending')] ?? String(snap.approval_status ?? 'none');
    out.push(`Status: ${from} → ${to}`);
  }
  if (fields.includes('schedule')) {
    const fmt = (date: unknown, time: unknown) => `${date ?? '—'} ${String(time ?? '').slice(0, 5)}`.trim();
    out.push(`Moved: ${fmt(prev.scheduled_date, prev.scheduled_time)} → ${fmt(snap.scheduled_date, snap.scheduled_time)}`);
  }
  if (fields.includes('media')) out.push('Changed the photo/video');
  if (fields.includes('platforms')) {
    const list = (x: unknown) => (Array.isArray(x) && x.length ? x.join(', ') : 'none');
    out.push(`Platforms: ${list(prev.target_platforms)} → ${list(snap.target_platforms)}`);
  }
  return out;
}

function Entry({ v }: { v: Version }) {
  const [showCopy, setShowCopy] = useState(false);
  const who = actorText(v.actor_type, v.actor_name);
  const when = formatExact(v.created_at);
  const captionChanged = v.event === 'edited' && (v.changed_fields ?? []).includes('caption');
  const parts = useMemo(
    () => (captionChanged ? diffWords(v.previous_caption, v.caption) : []),
    [captionChanged, v.previous_caption, v.caption]
  );

  let icon = <History className="h-3.5 w-3.5 text-blue-500" />;
  let title: string;
  let tone = 'border-gray-200';
  switch (v.event) {
    case 'created':
      title = v.note ? v.note : `${who} created the post`;
      break;
    case 'sent':
      icon = <Send className="h-3.5 w-3.5 text-blue-600" />;
      title = `${who} sent version ${v.caption_version ?? '?'} to Zernio`;
      tone = 'border-blue-200 bg-blue-50/40';
      break;
    case 'zernio_updated':
      icon = <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />;
      title = `Zernio updated to version ${v.caption_version ?? '?'}`;
      break;
    case 'zernio_update_failed':
      icon = <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />;
      title = `Zernio still has an older copy`;
      tone = 'border-amber-200 bg-amber-50/50';
      break;
    case 'send_blocked':
      icon = <ShieldAlert className="h-3.5 w-3.5 text-red-600" />;
      title = `Posting stopped: the caption had changed`;
      tone = 'border-red-200 bg-red-50/40';
      break;
    default:
      title = captionChanged ? `${who} edited the caption → version ${v.caption_version ?? '?'}` : `${who} made changes`;
  }

  return (
    <li className={`rounded-lg border px-3 py-2 ${tone}`}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-gray-800">{title}</p>
          <p className="text-[11px] text-gray-500">
            {v.event === 'created' && v.note ? '' : `${who} · `}
            {when}
          </p>
          {v.event !== 'created' && v.note && <p className="mt-1 text-xs text-gray-600">{v.note}</p>}
          {otherChanges(v).map((line) => (
            <p key={line} className="mt-1 text-xs text-gray-700">
              {line}
            </p>
          ))}
          {captionChanged && (
            <div className="mt-1.5 rounded-md border border-gray-100 bg-white p-2">
              <div className="mb-1">
                <ChangeCounts parts={parts} />
              </div>
              <DiffText parts={parts} />
            </div>
          )}
          {(v.event === 'sent' || v.event === 'created' || v.event === 'send_blocked') && v.caption && (
            <button
              type="button"
              onClick={() => setShowCopy((s) => !s)}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900"
            >
              {showCopy ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {v.event === 'send_blocked' ? 'Show the copy that was stopped' : 'Show this copy'}
            </button>
          )}
          {showCopy && v.caption && (
            <p className="mt-1 whitespace-pre-wrap break-words rounded-md border border-gray-100 bg-white p-2 text-sm text-gray-800">
              {v.caption}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

export function PostHistory({ postId, getAccessToken, refreshKey }: Props) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [setupMessage, setSetupMessage] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Collapsed by default so the post modal stays short; the header still shows the count
  const [open, setOpen] = useState(false);
  const [compareFrom, setCompareFrom] = useState<string>('');
  const [compareTo, setCompareTo] = useState<string>('');

  const load = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    try {
      const res = await fetch(`/api/posts/${postId}/history`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load history');
      setVersions(data.versions ?? []);
      setCurrent(data.current ?? null);
      setSetupMessage(data.setupRequired ? data.message : null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history');
    } finally {
      setLoading(false);
    }
  }, [postId, getAccessToken]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Distinct caption versions, for "compare any two"
  const captionVersions = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; caption: string }>();
    for (const v of versions) {
      if (v.caption === null || !(v.event === 'created' || (v.event === 'edited' && (v.changed_fields ?? []).includes('caption')))) continue;
      const key = v.id;
      seen.set(key, {
        key,
        label: `v${v.caption_version ?? '?'} · ${actorText(v.actor_type, v.actor_name)} · ${formatExact(v.created_at)}`,
        caption: v.caption,
      });
    }
    if (current?.sent_caption) {
      seen.set('sent', {
        key: 'sent',
        label: `Sent to Zernio (v${current.sent_caption_version ?? '?'})`,
        caption: current.sent_caption,
      });
    }
    return Array.from(seen.values());
  }, [versions, current]);

  const compareParts = useMemo(() => {
    const a = captionVersions.find((c) => c.key === compareFrom);
    const b = captionVersions.find((c) => c.key === compareTo);
    return a && b ? diffWords(a.caption, b.caption) : null;
  }, [captionVersions, compareFrom, compareTo]);

  const sentMismatch = !!current?.sent_caption && current.sent_caption.trim() !== (current.caption ?? '').trim();
  const sentParts = useMemo(
    () => (sentMismatch && current ? diffWords(current.sent_caption, current.caption) : []),
    [sentMismatch, current]
  );

  const newestFirst = [...versions].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, 6);

  return (
    <div className="space-y-3 border-t border-gray-100 pt-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left"
      >
        <History className="h-4 w-4 text-gray-400" />
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">
          History
          {versions.length > 0 && (
            <span className="ml-1.5 rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">{versions.length}</span>
          )}
        </p>
        <span className="ml-auto flex items-center gap-1.5 text-[11px] text-gray-500">
          {current?.caption_version ? <span>Current caption: version {current.caption_version}</span> : null}
          {open ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
        </span>
      </button>

      {!open ? (
        // Closed: only the warning that the sent copy is out of date, since it needs action
        !loading && sentMismatch ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex w-full items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-left"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
            <span className="text-xs font-medium text-amber-900">
              Sent to Zernio with version {current?.sent_caption_version ?? '?'} — the caption has changed since. Open history to see what changed.
            </span>
          </button>
        ) : null
      ) : loading ? (
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading history...
        </div>
      ) : error ? (
        <p className="text-xs text-red-600">{error}</p>
      ) : setupMessage ? (
        <p className="text-xs text-amber-700">{setupMessage}</p>
      ) : (
        <>
          {current?.sent_caption && (
            sentMismatch ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-amber-900">
                      Sent to Zernio with version {current.sent_caption_version ?? '?'} — the caption has changed since
                    </p>
                    <p className="text-xs text-amber-800">
                      Sent {current.sent_at ? formatExact(current.sent_at) : ''}
                      {current.sent_by_name ? ` by ${current.sent_by_name}` : ''}. Below: what changed from the sent copy
                      to the calendar&apos;s current copy (version {current.caption_version ?? '?'}). If the post has already
                      published, the live post has the sent copy.
                    </p>
                    <div className="mt-2 rounded-md border border-amber-200 bg-white p-2">
                      <DiffText parts={sentParts} />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-green-600" />
                <p className="text-xs text-green-900">
                  Sent to Zernio with this copy (version {current.sent_caption_version ?? current.caption_version ?? '?'})
                  {current.sent_at ? ` · ${formatExact(current.sent_at)}` : ''}
                  {current.sent_by_name ? ` · by ${current.sent_by_name}` : ''}
                </p>
              </div>
            )
          )}

          {versions.length === 0 ? (
            <p className="text-xs text-gray-500">No changes recorded yet.</p>
          ) : (
            <>
              <ul className="space-y-2">
                {shown.map((v) => (
                  <Entry key={v.id} v={v} />
                ))}
              </ul>
              {newestFirst.length > shown.length || showAll ? (
                <button
                  type="button"
                  onClick={() => setShowAll((s) => !s)}
                  className="text-xs font-medium text-blue-700 hover:text-blue-900"
                >
                  {showAll ? 'Show fewer' : `Show all ${newestFirst.length} changes`}
                </button>
              ) : null}
            </>
          )}

          {captionVersions.length >= 2 && (
            <div className="rounded-lg border border-gray-200 p-3">
              <p className="mb-2 text-xs font-semibold text-gray-700">Compare two versions</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={compareFrom}
                  onChange={(e) => setCompareFrom(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-gray-300 px-2 py-1 text-xs"
                  aria-label="Older version"
                >
                  <option value="">Older version…</option>
                  {captionVersions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select
                  value={compareTo}
                  onChange={(e) => setCompareTo(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-gray-300 px-2 py-1 text-xs"
                  aria-label="Newer version"
                >
                  <option value="">Newer version…</option>
                  {captionVersions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              {compareParts && (
                <div className="mt-2 rounded-md border border-gray-100 bg-white p-2">
                  <div className="mb-1">
                    <ChangeCounts parts={compareParts} />
                  </div>
                  <DiffText parts={compareParts} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
