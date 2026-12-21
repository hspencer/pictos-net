import type { GlobalConfig, RowData } from '../types';
import { validBitmap, validRawSvg, validStructuredSvg } from '../utils/rowArtifacts.ts';

/**
 * Publishes a library in the community catalogue (pictos-uploader) without
 * leaving PICTOS. Spec: specs/community-sharing.allium. The catalogue validates
 * everything again and decides which published library this one corresponds to.
 */

// One origin for the API (it is the one the CSP allows); both addresses serve the same pages.
const API = 'https://librerias.pictos.net';
export const CATALOGUE_ES = API;
export const CATALOGUE_EN = 'https://libraries.pictos.net';
export const TRAINING_TERMS_VERSION = 'v1';
// The catalogue decides pictograms and bytes per file (/api/config); the margin holds the settings and the JSON wrapper.
export interface PartLimits { maxImages: number; maxBytes: number }
const PART_MARGIN_BYTES = 100_000;
const FALLBACK_LIMITS: PartLimits = { maxImages: 100, maxBytes: 15_000_000 - PART_MARGIN_BYTES }; // if the catalogue does not answer

export interface PublishedVersion {
  id: string; name: string; author: string; license: string; language: string; context: string;
  geographicContext?: string; count: number; revision: number; updatedAt: string; phrases: string[];
}
export interface VersionLookup { match: PublishedVersion | null; namesakes: { id: string; name: string; author: string }[] }
export type CatalogueReason = 'version-exists' | 'version-changed' | 'version-same' | 'quota' | 'network' | 'rejected';

export class CatalogueError extends Error {
  reason: CatalogueReason;
  constructor(reason: CatalogueReason, message = '') { super(message); this.reason = reason; }
}

async function call<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(API + path, options); }
  catch { throw new CatalogueError('network'); }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data as T;
  if (response.status === 429) throw new CatalogueError('quota');
  if (response.status >= 500) throw new CatalogueError('network');
  throw new CatalogueError(data.reason ?? 'rejected', data.error ?? '');
}

/** The permanent page of a published library. */
export const libraryPage = (id: string, catalogue = API) => `${catalogue}/biblioteca/${id}`;
export const publishedId = (url?: string) => /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(url ?? '')?.[0];

export const isShareable = (r: RowData) => !!(validBitmap(r) || validStructuredSvg(r) || validRawSvg(r));

/** Rows with an image, without the artifacts their author discarded. */
export const shareableRows = (rows: RowData[]): RowData[] => rows.filter(isShareable).map(r => ({
  ...r, bitmap: validBitmap(r), rawSvg: validRawSvg(r), structuredSvg: validStructuredSvg(r),
}));

export function splitParts(rows: RowData[], { maxImages, maxBytes }: PartLimits = FALLBACK_LIMITS): RowData[][] {
  const parts: RowData[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = new Blob([JSON.stringify(row)]).size + 1;
    const current = parts[parts.length - 1];
    if (!current || current.length >= maxImages || bytes + size > maxBytes) { parts.push([row]); bytes = size; }
    else { current.push(row); bytes += size; }
  }
  return parts;
}

/** Pictograms and bytes one published file may hold, as the catalogue says now. */
export const partLimits = (): Promise<PartLimits> => call<PartLimits>('/api/config').then(c => ({ maxImages: c.maxImages, maxBytes: c.maxBytes - PART_MARGIN_BYTES }), () => FALLBACK_LIMITS);

export const findPublished = (config: GlobalConfig, name: string, previousId?: string) => call<VersionLookup>('/api/versions?' + new URLSearchParams({
  name, author: config.credits ?? '', lang: config.lang ?? '', ...(previousId ? { previous: previousId } : {}),
}));

/** Publishes one file and returns its permanent id; `replace` names the exact version it takes the place of. */
export async function publishPart(config: GlobalConfig, name: string, rows: RowData[], replace?: { id: string; revision: number }): Promise<string> {
  const file = new Blob([JSON.stringify({ schemaVersion: 3, type: 'library_dump', timestamp: new Date().toISOString(), name, config: { ...config, name }, rows })], { type: 'application/json' });
  const json = { 'Content-Type': 'application/json' };
  const ticket = await call<{ id: string; token: string; url: string; fields: Record<string, string> }>('/api/uploads/ticket', { method: 'POST', headers: json, body: JSON.stringify({ mode: 'json', bytes: file.size }) });
  const form = new FormData();
  Object.entries(ticket.fields).forEach(([key, value]) => form.append(key, value));
  form.append('file', file, 'library.json');
  const uploaded = await fetch(ticket.url, { method: 'POST', body: form }).catch(() => null);
  if (!uploaded?.ok) throw new CatalogueError('network');
  const complete = () => call<{ id: string }>(`/api/uploads/${ticket.id}/complete`, {
    method: 'POST', headers: { ...json, 'X-Upload-Token': ticket.token },
    body: JSON.stringify({ terms: TRAINING_TERMS_VERSION, ...(replace ? { replace: { id: replace.id, revision: replace.revision } } : {}) }),
  });
  // Completing is idempotent: a lost answer is asked for again, never published twice.
  try { return (await complete()).id; }
  catch (e) { if (e instanceof CatalogueError && e.reason === 'network') return (await complete()).id; throw e; }
}

const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || value.trim();

/** What the new version changes, for the person to decide. The catalogue keeps 300 characters per phrase. */
export function compareWithPublished(published: PublishedVersion, config: GlobalConfig, rows: RowData[]) {
  const index = (phrases: string[]) => new Map(phrases.map(p => [plain(p.slice(0, 300)), p.trim().slice(0, 300)]));
  const before = index(published.phrases), after = index(rows.map(r => r.UTTERANCE));
  const licence = (value: string) => value.toLowerCase().replace(/[^a-z0]+/g, '');
  const changed: { field: 'credits' | 'licence' | 'place' | 'context'; before: string; after: string }[] = [];
  const add = (field: typeof changed[number]['field'], a = '', b = '', same = a.trim() === b.trim()) => { if (!same) changed.push({ field, before: a, after: b }); };
  add('credits', published.author, config.credits);
  add('licence', published.license, config.license, licence(published.license) === licence(config.license ?? ''));
  add('place', published.geographicContext, config.geoContext?.region);
  add('context', published.context, config.domainContext);
  return {
    added: [...after].filter(([key]) => !before.has(key)).map(([, p]) => p),
    removed: [...before].filter(([key]) => !after.has(key)).map(([, p]) => p),
    changed,
  };
}
