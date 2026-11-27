/**
 * The drafts of an answer (doc 254 lot 4): the application letter and the
 * technical memo, written from the notice, the pieces found and the person's
 * memory. Nothing is sent: the files land in the notice's `brouillons/`
 * folder, marked as drafts, with their sources, for the person to rewrite.
 *
 * Each sentence that leans on the memory carries a marker [S1], [S2]… that
 * the file's « Sources » section resolves to the host's source list. A marker
 * the list does not have is shown as such, never silently dropped.
 */
import type { Tender } from './boamp';
import type { Placed } from './pieces';

export const DRAFT_KINDS = ['letter', 'memo'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

const LANG_NAMES: Record<string, string> = { fr: 'French', en: 'English', es: 'Spanish' };
/** What the draft writes where a fact is unknown, in its own language. */
export const TO_FILL: Record<string, string> = { fr: '[À COMPLÉTER]', en: '[TO FILL IN]', es: '[POR COMPLETAR]' };

const ASK: Record<DraftKind, string> = {
  letter:
    'Write the application letter of a company answering this public tender: who the company is, why it applies, the documents enclosed. About 300 words.',
  memo:
    'Write the outline of the technical memo of a company answering this public tender: understanding of the need, method, team and means, references, schedule, quality. Headings and short paragraphs, about 800 words.',
};

export function draftPrompt(kind: DraftKind, tender: Tender, placed: readonly Placed[], rulesExcerpt: string, lang: string): string {
  const found = placed.filter((p) => p.column !== 'missing').map((p) => `- ${p.piece.name}${p.file ? ` (${p.file})` : ''}`);
  const fromMemory = placed.filter((p) => p.memory).map((p) => `- ${p.piece.name}: ${p.memory}`);
  return [
    ASK[kind],
    `Write in ${LANG_NAMES[lang] ?? 'English'}, in Markdown.`,
    `Use ONLY facts from the memory provided and the lists below. Never invent a figure, a name, a date or a reference: where one is needed and unknown, write ${TO_FILL[lang] ?? TO_FILL.en}.`,
    'After each sentence that uses the memory, put the number of the memory passage it comes from, as [S1], [S2]… in the order the passages were given.',
    '',
    `Tender: ${tender.title}`,
    tender.buyer ? `Buyer: ${tender.buyer}` : '',
    tender.deadline ? `Deadline: ${tender.deadline}` : '',
    '',
    'Documents the company has:',
    ...(found.length ? found : ['- (none listed)']),
    '',
    'What the memory holds for the missing ones:',
    ...(fromMemory.length ? fromMemory : ['- (nothing)']),
    '',
    'Excerpt of the tender rules:',
    rulesExcerpt.slice(0, 6000),
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');
}

/** The markers [S1]… a draft uses, in order of first use. */
export function markersIn(text: string): number[] {
  const seen: number[] = [];
  for (const m of text.matchAll(/\[S(\d{1,3})\]/g)) {
    const n = Number(m[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/** The file written: a draft banner, the text, then each marker resolved to its source (or said unknown). */
export function draftFile(opts: { kind: DraftKind; text: string; sources: readonly string[]; tender: Tender; writtenAt: string; banner: string; sourcesTitle: string; unknownSource: string }): string {
  const lines = [`> ${opts.banner}`, '', opts.text.trim(), '', `## ${opts.sourcesTitle}`, ''];
  const used = markersIn(opts.text);
  for (const n of used) lines.push(`- [S${n}] ${opts.sources[n - 1] ?? opts.unknownSource}`);
  if (used.length === 0) lines.push('- —');
  lines.push('', `<!-- ${opts.tender.source === 'ted' ? 'TED' : 'BOAMP'} ${opts.tender.id} · ${opts.writtenAt} -->`, '');
  return lines.join('\n');
}

/** `lettre-candidature-2026-11-25.md`: a new name each day, so a draft the person edited is never overwritten by a later one of another day. */
export function draftName(kind: DraftKind, day: string, taken: readonly string[]): string {
  const base = `${kind === 'letter' ? 'lettre-candidature' : 'memoire-technique'}-${day}`;
  let name = `${base}.md`;
  for (let i = 2; taken.includes(name); i++) name = `${base}-${i}.md`;
  return name;
}
