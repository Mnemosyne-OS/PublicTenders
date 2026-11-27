import { dateInName, matchPrompt, parseMatches, parseMemory, parsePieces, pickRulesFile, piecesPrompt, placePieces, RULES_CHARS, type Piece } from './pieces';
import { draftFile, draftName, draftPrompt, markersIn } from './drafts';
import type { Tender } from './boamp';

const TENDER: Tender = { id: '26-1', title: 'Nettoyage des écoles', buyer: 'Ville de Lyon', departements: [], kinds: [], descriptors: [], deadline: '2026-12-07T11:00:00+00:00' };
const KBIS: Piece = { id: 'kbis', name: 'Extrait Kbis', group: 'candidature', validityMonths: 3 };
const DC1: Piece = { id: 'dc1', name: 'DC1', group: 'candidature' };
const MEMO: Piece = { id: 'memoire', name: 'Mémoire technique', group: 'offre' };

describe('the documents a tender asks for (doc 254 lot 3)', () => {
  it('finds the rules file by its name, else the first document', () => {
    expect(pickRulesFile(['fiche.json', 'CCTP.pdf', 'RC_2026-12.pdf'])).toBe('RC_2026-12.pdf');
    expect(pickRulesFile(['Reglement de la consultation.docx', 'AE.pdf'])).toBe('Reglement de la consultation.docx');
    expect(pickRulesFile(['fiche.json', 'analyse.json'])).toBeNull();
    expect(pickRulesFile(['CCAP.pdf'])).toBe('CCAP.pdf');
  });

  it('bounds the rules a call reads', () => {
    expect(piecesPrompt(TENDER, 'x'.repeat(RULES_CHARS * 2), 'fr').length).toBeLessThan(RULES_CHARS + 2000);
  });

  it('reads the list the model gives, piece by piece, with a stable id', () => {
    const { pieces, cut } = parsePieces('Voici : {"pieces":[{"name":"Extrait Kbis","group":"candidature","validityMonths":3},{"name":"Mémoire technique","group":"offre"},{"name":"Mémoire technique","group":"weird","validityMonths":900},{"group":"offre"}]}');
    expect(cut).toBe(false);
    expect(pieces.map((p) => p.id)).toEqual(['extrait-kbis', 'memoire-technique', 'memoire-technique-2']);
    expect(pieces[2]!.group).toBe('autre');
    expect(pieces[2]!.validityMonths).toBeUndefined();
  });

  it('says NO_PIECES when the answer lists nothing, NOT_JSON when it is prose', () => {
    expect(() => parsePieces('{"pieces":[]}')).toThrow('NO_PIECES');
    expect(() => parsePieces('Je ne sais pas.')).toThrow('NOT_JSON');
  });

  it('keeps what was complete in an answer cut by the token limit, and says it', () => {
    const { pieces, cut } = parsePieces('{"pieces":[{"name":"DC1","group":"candidature"},{"name":"DC2","gro');
    expect(cut).toBe(true);
    // DC2's name was complete when the text stopped: it stays, its group (cut) becomes « autre ».
    expect(pieces.map((p) => [p.name, p.group])).toEqual([['DC1', 'candidature'], ['DC2', 'autre']]);
  });
});

describe('what the company folder has', () => {
  const files = ['Kbis_2026-10-01.pdf', 'kbis-ancien.pdf', 'Memoire-type.docx'];

  it('keeps a match only to a file that exists, once', () => {
    const m = parseMatches('{"matches":[{"pieceId":"kbis","file":"Kbis_2026-10-01.pdf"},{"pieceId":"memoire","file":"Kbis_2026-10-01.pdf"},{"pieceId":"dc1","file":"invented.pdf"},{"pieceId":"nope","file":"Memoire-type.docx"}]}', [KBIS, DC1, MEMO], files);
    expect(m).toEqual([
      { pieceId: 'kbis', file: 'Kbis_2026-10-01.pdf' },
      { pieceId: 'dc1', file: null },
      { pieceId: 'memoire', file: null },
    ]);
  });

  it('asks by file names only, never their content', () => {
    expect(matchPrompt([KBIS], files)).toContain('- Kbis_2026-10-01.pdf');
  });

  it('reads the dates people write in file names', () => {
    expect(dateInName('Kbis_2026-10-01.pdf')).toEqual(new Date(2026, 9, 1));
    expect(dateInName('attestation URSSAF 14-05-2026.pdf')).toEqual(new Date(2026, 4, 14));
    expect(dateInName('attestation_fiscale_05-2026.pdf')).toEqual(new Date(2026, 4, 1));
    expect(dateInName('kbis.pdf')).toBeNull();
  });

  it('puts each piece in one column: found, to update (old or undated), missing', () => {
    const deadline = new Date(2026, 11, 7);
    const placed = placePieces(
      [KBIS, { ...KBIS, id: 'kbis-old' }, { ...KBIS, id: 'kbis-undated' }, DC1, MEMO],
      [
        { pieceId: 'kbis', file: 'Kbis_2026-10-01.pdf' },
        { pieceId: 'kbis-old', file: 'Kbis_2026-01-01.pdf' },
        { pieceId: 'kbis-undated', file: 'kbis.pdf' },
        { pieceId: 'dc1', file: 'DC1.pdf' },
        { pieceId: 'memoire', file: null },
      ],
      [{ pieceId: 'memoire', found: 'Un mémoire de 2025 pour Villeurbanne.' }],
      deadline,
    );
    expect(placed.map((p) => [p.piece.id, p.column, p.reason])).toEqual([
      ['kbis', 'found', undefined],
      ['kbis-old', 'update', 'old'],
      ['kbis-undated', 'update', 'undated'],
      ['dc1', 'found', undefined],
      ['memoire', 'missing', undefined],
    ]);
    expect(placed[4]!.memory).toBe('Un mémoire de 2025 pour Villeurbanne.');
  });

  it('keeps a memory hit only for a piece asked about, once', () => {
    expect(parseMemory('{"hits":[{"pieceId":"memoire","found":"A"},{"pieceId":"memoire","found":"B"},{"pieceId":"x","found":"C"},{"pieceId":"dc1","found":"  "}]}', [MEMO, DC1])).toEqual([{ pieceId: 'memoire', found: 'A' }]);
  });
});

describe('the drafts (doc 254 lot 4)', () => {
  it('asks never to invent, and to mark the memory passages', () => {
    const p = draftPrompt('letter', TENDER, [], 'RC', 'fr');
    expect(p).toContain('[À COMPLÉTER]');
    expect(p).toContain('[S1]');
    expect(draftPrompt('memo', TENDER, [], 'RC', 'en')).toContain('[TO FILL IN]');
  });

  it('resolves each marker to its source, and says one the host did not give', () => {
    const file = draftFile({ kind: 'letter', text: 'Nous avons fait X [S2]. Et Y [S1][S2]. Et Z [S9].', sources: ['a.md', 'b.pdf'], tender: TENDER, writtenAt: 'now', banner: 'BROUILLON', sourcesTitle: 'Sources', unknownSource: '(aucune)' });
    expect(markersIn('x [S2] y [S1] [S2]')).toEqual([2, 1]);
    expect(file.startsWith('> BROUILLON')).toBe(true);
    expect(file).toContain('- [S2] b.pdf');
    expect(file).toContain('- [S1] a.md');
    expect(file).toContain('- [S9] (aucune)');
  });

  it('never overwrites a draft: a new name when the day already has one', () => {
    expect(draftName('letter', '2026-11-25', [])).toBe('lettre-candidature-2026-11-25.md');
    expect(draftName('memo', '2026-11-25', ['memoire-technique-2026-11-25.md'])).toBe('memoire-technique-2026-11-25-2.md');
  });
});
