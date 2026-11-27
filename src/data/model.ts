/**
 * The model and the memory, through the host (doc 254 lots 3 and 4).
 *
 * - reading a document the person put in a notice's folder: the host's own
 *   extractor (`reader.extractDocument`, PDF and DOCX, OCR when needed);
 *   a .txt or .md file is read as text;
 * - one inference per click (`model.infer`), on Mnemosyne's own model route,
 *   with its real cost (`reportCost`). Memory off, unless the step reads the
 *   memory: then only the vault the person named, and the host's sources come
 *   back with the answer;
 * - the vaults, by name, for the person to choose which one is the company's.
 *
 * Nothing here runs on its own: every call is a click, and the screen says
 * how many calls a click makes before it is made.
 */
import { readCostLines, type CostLine } from '../model/callCost';
import { sdk } from './host';

/** A local model on a small machine can take minutes for a long prompt; the first call may also wait on a permission dialog. */
const INFER_TIMEOUT_MS = 240_000;
/** OCR of a scanned 100-page rules document takes minutes on the host. */
const EXTRACT_TIMEOUT_MS = 300_000;
const IO_TIMEOUT_MS = 15_000;

export interface Inference {
  text: string;
  /**
   * Where each memory passage came from (a file path, else its reference, else the vault), in the
   * order the host injected them, NOT deduplicated: a draft's [S2] is the second passage.
   * Empty when memory was off.
   */
  sources: string[];
  cost: CostLine[] | null;
}

/** A call that failed may still have been billed: its error carries what the host said of its cost. */
export class InferFailure extends Error {
  constructor(code: string, readonly cost: CostLine[] | null) {
    super(code);
    this.name = 'InferFailure';
  }
}

export interface ModelHost {
  extractText(filePath: string): Promise<string>;
  infer(req: { prompt: string; maxTokens: number; vaultId?: string }): Promise<Inference>;
  vaults(): Promise<{ id: string; name: string }[]>;
}

async function extractText(filePath: string): Promise<string> {
  if (/\.(txt|md)$/i.test(filePath)) {
    const r = await sdk.invoke<{ success: boolean; content?: string; error?: string }>('dialog.readFile', { filePath }, IO_TIMEOUT_MS);
    if (!r?.success || typeof r.content !== 'string') throw new Error(r?.error ?? 'READ_FAILED');
    return r.content;
  }
  const r = await sdk.invoke<{ success: boolean; data?: { text?: string }; error?: string }>('reader.extractDocument', { filePath }, EXTRACT_TIMEOUT_MS);
  const text = r?.data?.text;
  if (!r?.success || typeof text !== 'string' || !text.trim()) throw new Error(r?.error ?? 'EMPTY_DOCUMENT');
  return text;
}

async function infer(req: { prompt: string; maxTokens: number; vaultId?: string }): Promise<Inference> {
  const res = await sdk.invoke<{
    success?: boolean; text?: string; response?: string; error?: string; cost?: unknown;
    ragSources?: { vault?: string; filePath?: string; sourceRef?: string }[];
  }>(
    'model.infer',
    {
      prompt: req.prompt,
      temperature: 0.2,
      maxTokens: req.maxTokens,
      reportCost: true,
      ...(req.vaultId ? { vaultIds: [req.vaultId] } : { disableRAG: true }),
    },
    INFER_TIMEOUT_MS,
  );
  const cost = readCostLines(res?.cost);
  const text = res?.text ?? res?.response;
  if (res?.success === false || typeof text !== 'string' || !text.trim()) throw new InferFailure(res?.error ?? 'EMPTY_ANSWER', cost);
  const sources = (res?.ragSources ?? []).map((s) => s?.filePath || s?.sourceRef || s?.vault || '?');
  return { text: text.trim(), sources, cost };
}

async function vaults(): Promise<{ id: string; name: string }[]> {
  const r = await sdk.invoke<{ success?: boolean; stats?: { vaultId?: string; displayName?: string }[] }>('vault.memoryStats', undefined, IO_TIMEOUT_MS);
  return (r?.stats ?? [])
    .filter((v): v is { vaultId: string; displayName?: string } => typeof v?.vaultId === 'string')
    .map((v) => ({ id: v.vaultId, name: v.displayName || v.vaultId }));
}

export const hostModel: ModelHost = { extractText, infer, vaults };
