/**
 * A kept notice (doc 254 lot 2): one folder per notice in a folder the person
 * chose, the way ProspectionCRM keeps one file per company (doc 198 §5). The
 * folder on disk is the source of truth; nothing lives only in the frame.
 *
 * Layout:
 *   <root>/avis/<key>/fiche.json   the notice as kept, its state, its dates
 *   <root>/avis/<key>/…            the tender documents the person drops (lot 3)
 *   <root>/avis/<key>/brouillons/  the drafts (lot 4)
 *   <root>/entreprise/…            the company's own documents (lot 3)
 *
 * `<key>` is `<source>-<id>` made safe for a folder name: a BOAMP id
 * (`26-108917`) or a TED publication number (`817747-2026`).
 */
import type { Tender } from './boamp';
import { parseNoticeDate } from './dates';

export const DOSSIER_STATUSES = ['study', 'answering', 'submitted', 'won', 'lost'] as const;
export type DossierStatus = (typeof DOSSIER_STATUSES)[number];

export const NOTICES_DIR = 'avis';
export const COMPANY_DIR = 'entreprise';
export const DRAFTS_DIR = 'brouillons';
export const FICHE_FILE = 'fiche.json';

export interface Dossier {
  version: 1;
  /** Folder name under `avis/`. */
  key: string;
  status: DossierStatus;
  tender: Tender;
  keptAt: string;
  updatedAt: string;
  /** When the deadline went into the host's Agenda. Absent = not there (no deadline, refused, or never asked). */
  agendaAt?: string;
}

/** The folder name of a notice: only letters, digits, `-` and `_`. Null when nothing safe is left. */
export function dossierKey(tender: Pick<Tender, 'id' | 'source'>): string | null {
  const id = tender.id.replace(/[^A-Za-z0-9_-]/g, '');
  if (!id || id.length > 60) return null;
  return `${tender.source === 'ted' ? 'ted' : 'boamp'}-${id}`;
}

export function isSafeKey(key: string): boolean {
  return /^(boamp|ted)-[A-Za-z0-9_-]{1,60}$/.test(key);
}

export function newDossier(tender: Tender, now: string): Dossier | null {
  const key = dossierKey(tender);
  if (!key) return null;
  return { version: 1, key, status: 'study', tender, keptAt: now, updatedAt: now };
}

/** A fiche read from disk, checked field by field. Null when it is not one. */
export function normalizeDossier(raw: unknown): Dossier | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const t = r.tender as Record<string, unknown> | undefined;
  if (typeof r.key !== 'string' || !isSafeKey(r.key)) return null;
  if (!t || typeof t !== 'object' || typeof t.id !== 'string' || typeof t.title !== 'string') return null;
  const status = (DOSSIER_STATUSES as readonly string[]).includes(r.status as string) ? (r.status as DossierStatus) : 'study';
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  const optional: Partial<Tender> = {};
  for (const k of ['buyer', 'published', 'deadline', 'procedure', 'family', 'familyLabel', 'url', 'folder', 'country', 'pdfUrl'] as const) {
    const v = str(t[k]);
    if (v !== undefined) optional[k] = v;
  }
  for (const k of ['regions', 'documents'] as const) {
    const v = strs(t[k]);
    if (v) optional[k] = v;
  }
  const tender: Tender = {
    id: t.id,
    title: t.title,
    ...optional,
    ...(t.source === 'ted' ? { source: 'ted' as const } : {}),
    ...(t.correction === true ? { correction: true as const } : {}),
    departements: Array.isArray(t.departements) ? (t.departements as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    kinds: Array.isArray(t.kinds) ? (t.kinds as unknown[]).filter((k): k is Tender['kinds'][number] => k === 'TRAVAUX' || k === 'SERVICES' || k === 'FOURNITURES') : [],
    descriptors: Array.isArray(t.descriptors) ? (t.descriptors as unknown[]).filter((x): x is string => typeof x === 'string') : [],
  };
  const keptAt = typeof r.keptAt === 'string' ? r.keptAt : '';
  const d: Dossier = { version: 1, key: r.key, status, tender, keptAt, updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : keptAt };
  if (typeof r.agendaAt === 'string') d.agendaAt = r.agendaAt;
  return d;
}

/**
 * The Agenda entry of a deadline: at the deadline itself, ringing a day
 * before. A BOAMP deadline carries its hour (UTC); a TED one is a day, set at
 * noon local so it never slides to the day before. Null without a deadline.
 */
export function agendaEvent(tender: Tender, title: string): { title: string; start: string; end: string; description?: string; alarmMinutesBefore: number } | null {
  if (!tender.deadline) return null;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(tender.deadline) ? new Date(`${tender.deadline}T12:00:00`) : new Date(tender.deadline);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 15 * 60_000);
  const local = (d: Date) => {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
  };
  return { title, start: local(start), end: local(end), ...(tender.url ? { description: tender.url } : {}), alarmMinutesBefore: 24 * 60 };
}

/** Kept notices, the closest open deadline first, then the ones already past. */
export function sortDossiers(list: readonly Dossier[], now = Date.now()): Dossier[] {
  const time = (d: Dossier) => (d.tender.deadline ? parseNoticeDate(d.tender.deadline).getTime() : Number.POSITIVE_INFINITY);
  // A bare TED day closes at the end of that day: it is still open until midnight.
  const end = (d: Dossier) => (d.tender.deadline && /^\d{4}-\d{2}-\d{2}$/.test(d.tender.deadline) ? time(d) + 86_400_000 : time(d));
  return [...list].sort((a, b) => {
    const ta = time(a);
    const tb = time(b);
    const pa = end(a) <= now ? 1 : 0;
    const pb = end(b) <= now ? 1 : 0;
    return pa - pb || ta - tb;
  });
}
