/**
 * libraryService.ts
 *
 * localStorage CRUD for the multi-library system, plus the media helpers that
 * pair it with IndexedDB. No React hooks — safe to call from anywhere.
 *
 * Row metadata lives in IndexedDB (library_rows); bitmap, rawSvg and structuredSvg live in
 * IndexedDB keyed by (libraryId, rowId). Every operation that copies a library
 * out of or into storage (export, backup, import, duplicate) carries both.
 *
 * Storage key layout:
 *   pictonet_libraries          — LibraryMeta[]  (index)
 *   pictonet_active_lib         — string          (active library id)
 *   pictonet_lib_{id}_config    — GlobalConfig
 *   pictonet_lib_{id}_seqs      — Sequence[]
 *   pictonet_lib_{id}_boards    — Board[]
 *
 * Legacy keys (read-only, only used by migration):
 *   pictonet_lib_{id}_meta      — RowData[]       (moved to IndexedDB on start)
 *   pictonet_v19_storage        — old single-library RowData[]
 *   pictonet_v19_config         — old single-library GlobalConfig
 */

import JSZip from 'jszip';
import type { RowData, GlobalConfig, LibraryMeta, Sequence, Board } from '../types';
import { DEFAULT_NLU_MODEL, DEFAULT_GENERATION_MODEL, DEFAULT_PHASE5_MODEL } from '../types';
import { rekeyBoardsForLibrary } from './libraryTransferService';
import * as IndexedDBService from './indexedDBService';
import { translations } from '../locales';
import { getLocale } from '../hooks/useTranslation';

/** Names given to new libraries, in the interface language. */
const names = () => translations[getLocale()].libraryNames;

// ── Storage keys ────────────────────────────────────────────────────────────

export const LIBRARIES_INDEX_KEY = 'pictonet_libraries';
export const ACTIVE_LIBRARY_KEY  = 'pictonet_active_lib';
export const libMetaKey   = (id: string) => `pictonet_lib_${id}_meta`;
export const libConfigKey = (id: string) => `pictonet_lib_${id}_config`;
export const libSeqsKey      = (id: string) => `pictonet_lib_${id}_seqs`;
export const libBoardsKey    = (id: string) => `pictonet_lib_${id}_boards`;
export const libPreviewsKey  = (id: string) => `pictonet_lib_${id}_previews`;

// Legacy keys — used only by needsMigration() and migrateFromSingleLibrary()
export const LEGACY_STORAGE_KEY = 'pictonet_v19_storage';
export const LEGACY_CONFIG_KEY  = 'pictonet_v19_config';

// ── Default config ──────────────────────────────────────────────────────────

const DEFAULT_CONFIG: Partial<GlobalConfig> = {
  lang: 'es-419',
  license: 'cc-by-sa',
  visualStylePrompt: '',
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function sanitizeFilename(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80);
}

function stripBinaryFields(rows: RowData[]): RowData[] {
  return rows.map(({ bitmap: _b, rawSvg: _r, structuredSvg: _s, ...meta }) => meta as RowData);
}


// ── Index CRUD ──────────────────────────────────────────────────────────────

export function getLibraryIndex(): LibraryMeta[] {
  try {
    const raw = localStorage.getItem(LIBRARIES_INDEX_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as LibraryMeta[];
  } catch {
    return [];
  }
}

export function saveLibraryIndex(index: LibraryMeta[]): void {
  localStorage.setItem(LIBRARIES_INDEX_KEY, JSON.stringify(index));
}

// ── Library CRUD ─────────────────────────────────────────────────────────────

export function createLibrary(name: string, initialConfig?: Partial<GlobalConfig>): LibraryMeta {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const meta: LibraryMeta = {
    id,
    name,
    createdAt: now,
    modifiedAt: now,
    pictogramCount: 0,
    sequenceCount: 0,
    language: initialConfig?.lang,
  };

  const index = getLibraryIndex();
  index.unshift(meta);
  saveLibraryIndex(index);

  const config: Partial<GlobalConfig> = {
    ...DEFAULT_CONFIG,
    ...initialConfig,
    name,
  };
  localStorage.setItem(libConfigKey(id), JSON.stringify(config));
  rowCache.set(id, []);
  localStorage.setItem(libSeqsKey(id), JSON.stringify([]));
  localStorage.setItem(libBoardsKey(id), JSON.stringify([]));

  return meta;
}

export function updateLibraryMeta(id: string, patch: Partial<LibraryMeta>): void {
  const index = getLibraryIndex();
  const i = index.findIndex(l => l.id === id);
  if (i === -1) return;
  index[i] = { ...index[i], ...patch };
  saveLibraryIndex(index);
}

export function deleteLibrary(id: string): void {
  const index = getLibraryIndex().filter(l => l.id !== id);
  saveLibraryIndex(index);

  // Remove all scoped keys for this library
  rowCache.delete(id);
  IndexedDBService.deleteLibraryRows(id).catch(() => {});
  localStorage.removeItem(libMetaKey(id));
  localStorage.removeItem(libConfigKey(id));
  localStorage.removeItem(libSeqsKey(id));
  localStorage.removeItem(libBoardsKey(id));

  // Remove previews thumbnail cache
  localStorage.removeItem(libPreviewsKey(id));

  // Remove active pointer if it pointed at this library
  if (localStorage.getItem(ACTIVE_LIBRARY_KEY) === id) {
    localStorage.removeItem(ACTIVE_LIBRARY_KEY);
  }
}

export async function duplicateLibrary(sourceId: string): Promise<LibraryMeta> {
  const index = getLibraryIndex();
  const source = index.find(l => l.id === sourceId);
  const sourceName = source?.name ?? names().untitled;

  const rows = await getLibraryRowsWithMedia(sourceId);
  const config = getLibraryConfig(sourceId);
  const seqs = getLibrarySequences(sourceId);
  const boards = getLibraryBoards(sourceId);

  const newMeta = createLibrary(`${sourceName} (${names().copy})`, config ?? undefined);

  // Overwrite with proper data (createLibrary already wrote empty rows/seqs/boards)
  saveLibraryRows(newMeta.id, rows);
  await saveLibraryMedia(newMeta.id, rows);
  saveLibrarySequences(newMeta.id, seqs);
  saveLibraryBoards(newMeta.id, boards.map(b => ({ ...b, libraryId: newMeta.id })));
  updateLibraryMeta(newMeta.id, {
    pictogramCount: rows.length,
    sequenceCount: seqs.length,
    boardCount: boards.length,
  });

  return newMeta;
}

// ── Row data ─────────────────────────────────────────────────────────────────

// Row metadata lives in IndexedDB; this cache keeps reads synchronous for the
// callers that switch libraries in one React batch. Filled by hydrateLibraryRows()
// before the app reads any library.
// Opening a library re-reads its record (loadLibraryRows): another tab may have written it.
const rowCache = new Map<string, RowData[]>();
let rowsHydrated = false;

/** Load every library's rows from IndexedDB and move any left in localStorage. */
export async function hydrateLibraryRows(): Promise<void> {
  const stored = await IndexedDBService.getAllLibraryRows();
  for (const [id, rows] of stored) rowCache.set(id, rows as RowData[]);
  const known = new Set(getLibraryIndex().map(l => l.id));
  const legacyKeys = Object.keys(localStorage).filter(k => /^pictonet_lib_.+_meta$/.test(k));
  for (const key of legacyKeys) {
    const id = key.slice('pictonet_lib_'.length, -'_meta'.length);
    if (known.has(id) && !rowCache.has(id)) {
      let rows: RowData[];
      try { rows = JSON.parse(localStorage.getItem(key) || '[]'); } catch { continue; }
      await IndexedDBService.putLibraryRows(id, rows);
      rowCache.set(id, rows);
    }
    localStorage.removeItem(key); // migrated, or orphaned by a deleted library
  }
  rowsHydrated = true;
}

export function getLibraryRows(id: string): RowData[] {
  return rowCache.get(id) ?? [];
}

/**
 * Rows of one library as stored now. Throws when they cannot be read, or when the
 * library is listed with pictograms but has no record: opening it as empty would
 * make the next save overwrite what is there.
 */
export async function loadLibraryRows(id: string): Promise<RowData[]> {
  if (!rowsHydrated) await hydrateLibraryRows();
  const stored = await IndexedDBService.getLibraryRows(id);
  if (stored) rowCache.set(id, stored as RowData[]);
  else if (!rowCache.has(id) && getLibraryIndex().find(l => l.id === id)?.pictogramCount) {
    throw new Error(`no stored rows for library ${id}`);
  }
  return getLibraryRows(id);
}

export function saveLibraryRows(id: string, rows: RowData[]): void {
  const meta = stripBinaryFields(rows);
  rowCache.set(id, meta);
  // Never persist before hydration: an empty cache would overwrite stored rows.
  if (!rowsHydrated) { console.error('[library] rows not loaded from IndexedDB; save skipped'); return; }
  IndexedDBService.putLibraryRows(id, meta)
    .catch(err => console.error(`[library] could not save rows of ${id}`, err));
}

// ── Media (IndexedDB) ────────────────────────────────────────────────────────

type SvgMap = Map<string, { rawSvg?: string; structuredSvg?: string }>;

/** Attach IndexedDB media to row metadata; a field missing or empty in IDB keeps the row's value. */
export function mergeLibraryMedia(rows: RowData[], bitmaps: Map<string, string>, svgs: SvgMap): RowData[] {
  return rows.map(row => ({
    ...row,
    bitmap: bitmaps.get(row.id) || row.bitmap,
    rawSvg: svgs.get(row.id)?.rawSvg || row.rawSvg,
    structuredSvg: svgs.get(row.id)?.structuredSvg || row.structuredSvg,
  }));
}

export async function getLibraryRowsWithMedia(id: string): Promise<RowData[]> {
  const [bitmaps, svgs] = await Promise.all([
    IndexedDBService.getAllBitmapsForLibrary(id),
    IndexedDBService.getAllSvgsForLibrary(id),
  ]);
  return mergeLibraryMedia(getLibraryRows(id), bitmaps, svgs);
}

async function saveLibraryMedia(libraryId: string, rows: RowData[]): Promise<void> {
  await IndexedDBService.saveBitmapsBatch(
    rows.filter(r => r.bitmap).map(r => ({ id: r.id, bitmap: r.bitmap!, libraryId })),
  );
  await Promise.all(rows
    .filter(r => r.rawSvg || r.structuredSvg)
    .map(r => IndexedDBService.saveSvgs(r.id, { rawSvg: r.rawSvg, structuredSvg: r.structuredSvg }, libraryId)));
}

// ── Config ───────────────────────────────────────────────────────────────────

export function getLibraryConfig(id: string): GlobalConfig | null {
  try {
    const raw = localStorage.getItem(libConfigKey(id));
    if (!raw) return null;
    return JSON.parse(raw) as GlobalConfig;
  } catch {
    return null;
  }
}

// A model equal to its phase default is not stored, so the library follows
// the default of whichever version opens it (user decision 2026-10-30).
const MODEL_DEFAULTS: Partial<Record<keyof GlobalConfig, string>> = {
  comprenderModel: DEFAULT_NLU_MODEL,
  componerModel: DEFAULT_NLU_MODEL,
  generationModel: DEFAULT_GENERATION_MODEL,
  phase5Model: DEFAULT_PHASE5_MODEL,
};

export function saveLibraryConfig(id: string, config: GlobalConfig): void {
  const stored: Partial<GlobalConfig> = { ...config };
  for (const [field, model] of Object.entries(MODEL_DEFAULTS)) {
    if (stored[field as keyof GlobalConfig] === model) delete stored[field as keyof GlobalConfig];
  }
  localStorage.setItem(libConfigKey(id), JSON.stringify(stored));
}

// ── Sequences ────────────────────────────────────────────────────────────────

export function getLibrarySequences(id: string): Sequence[] {
  try {
    const raw = localStorage.getItem(libSeqsKey(id));
    if (!raw) return [];
    return JSON.parse(raw) as Sequence[];
  } catch {
    return [];
  }
}

export function saveLibrarySequences(id: string, seqs: Sequence[]): void {
  localStorage.setItem(libSeqsKey(id), JSON.stringify(seqs));
}

// ── Boards ───────────────────────────────────────────────────────────────────

export function getLibraryBoards(id: string): Board[] {
  try {
    const raw = localStorage.getItem(libBoardsKey(id));
    if (!raw) return [];
    return JSON.parse(raw) as Board[];
  } catch {
    return [];
  }
}

export function saveLibraryBoards(id: string, boards: Board[]): void {
  localStorage.setItem(libBoardsKey(id), JSON.stringify(boards));
}

// ── Export / Import ──────────────────────────────────────────────────────────

export async function exportLibraryJson(id: string): Promise<string> {
  const index = getLibraryIndex();
  const meta = index.find(l => l.id === id);
  const rows = await getLibraryRowsWithMedia(id);
  const config = getLibraryConfig(id);
  const sequences = getLibrarySequences(id);
  const boards = getLibraryBoards(id);

  return JSON.stringify({
    id,
    name: meta?.name ?? '',
    createdAt: meta?.createdAt ?? new Date().toISOString(),
    modifiedAt: meta?.modifiedAt ?? new Date().toISOString(),
    config,
    rows,
    sequences,
    boards,
  }, null, 2);
}

/**
 * Canonical URL of a library published in librerias.pictos.net, or null.
 * `?lib=` arrives from any link on the web, so only catalogue files are accepted.
 */
export function publishedLibraryUrl(value: string): string | null {
  const match = /^https:\/\/(?:librerias|libraries)\.pictos\.net(\/files\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json)$/i.exec(value);
  return match && `https://librerias.pictos.net${match[1].toLowerCase()}`;
}

export async function importLibraryJson(json: string): Promise<LibraryMeta> {
  const data = JSON.parse(json) as {
    name?: string;
    config?: Partial<GlobalConfig>;
    rows?: RowData[];
    sequences?: Sequence[];
    boards?: Board[];
    createdAt?: string;
    modifiedAt?: string;
  };

  const existingNames = new Set(getLibraryIndex().map(l => l.name));
  const baseName = data.name || (data.config as any)?.name || names().importedLibrary;
  const name = existingNames.has(baseName) ? `${baseName} (${names().imported})` : baseName;

  const meta = createLibrary(name, data.config);

  if (Array.isArray(data.rows)) {
    saveLibraryRows(meta.id, data.rows);
    await saveLibraryMedia(meta.id, data.rows);
    updateLibraryMeta(meta.id, { pictogramCount: data.rows.length });
  }

  if (Array.isArray(data.sequences)) {
    const reKeyed = data.sequences.map(seq => ({ ...seq, libraryId: meta.id }));
    saveLibrarySequences(meta.id, reKeyed);
    updateLibraryMeta(meta.id, { sequenceCount: data.sequences.length });
  }

  if (Array.isArray(data.boards)) {
    const reKeyed = rekeyBoardsForLibrary(data.boards, meta.id);
    saveLibraryBoards(meta.id, reKeyed);
    updateLibraryMeta(meta.id, { boardCount: data.boards.length });
  }

  return meta;
}

export async function backupAllLibraries(): Promise<Blob> {
  const index = getLibraryIndex();
  const zip = new JSZip();
  const used = new Set<string>();

  for (const lib of index) {
    const json = await exportLibraryJson(lib.id);
    const base = sanitizeFilename(lib.name) || lib.id;
    // Libraries may share a name; the id keeps one from replacing the other.
    zip.file(used.has(base) ? `${base}-${lib.id}.json` : `${base}.json`, json);
    used.add(base);
  }

  return zip.generateAsync({ type: 'blob' });
}

export function backupFilename(): string {
  return `PICTOS-Libraries-${new Date().toISOString().slice(0, 10)}.zip`;
}

// ── Migration ────────────────────────────────────────────────────────────────

export function needsMigration(): boolean {
  const hasLegacy = localStorage.getItem(LEGACY_STORAGE_KEY) !== null;
  const hasIndex  = localStorage.getItem(LIBRARIES_INDEX_KEY) !== null;
  return hasLegacy && !hasIndex;
}

export function migrateFromSingleLibrary(): LibraryMeta {
  // Read legacy data
  let legacyRows: RowData[] = [];
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) legacyRows = JSON.parse(raw) as RowData[];
  } catch { /* ignore */ }

  let legacyConfig: Partial<GlobalConfig> = {};
  try {
    const raw = localStorage.getItem(LEGACY_CONFIG_KEY);
    if (raw) legacyConfig = JSON.parse(raw) as Partial<GlobalConfig>;
  } catch { /* ignore */ }

  const name = (legacyConfig as GlobalConfig).name || names().mine;
  const meta = createLibrary(name, legacyConfig);

  saveLibraryRows(meta.id, legacyRows);
  updateLibraryMeta(meta.id, { pictogramCount: legacyRows.length });

  // Note: legacy keys are NOT deleted here.
  // App.tsx will handle the IDB 'migrated' → real id renaming.
  // Legacy keys serve as a fallback if migration is interrupted.

  return meta;
}

// ── Preview thumbnails ────────────────────────────────────────────────────────
// Stores up to 3 tiny JPEG data URLs generated from the library's first rows.
// Updated asynchronously on save; stale previews are fine — home screen only.

export function getLibraryPreviews(id: string): string[] {
  try {
    const raw = localStorage.getItem(libPreviewsKey(id));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLibraryPreviews(id: string, thumbnails: string[]): void {
  try {
    localStorage.setItem(libPreviewsKey(id), JSON.stringify(thumbnails.slice(0, 3)));
  } catch {
    // Quota exceeded — previews are cosmetic, never block a save
  }
}
