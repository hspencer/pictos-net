/**
 * IndexedDB Service — primary persistence layer for pictos-net
 *
 * v7 schema:
 *   rows             — RowData metadata WITHOUT binary fields (bitmap, rawSvg, structuredSvg)
 *   bitmaps          — { libraryId, id, bitmap: base64 data URL } — keyPath: ['libraryId', 'id']
 *   svgs_by_library  — { libraryId, id, rawSvg?, structuredSvg? } — keyPath: ['libraryId', 'id']
 *   svgs             — legacy v1–v6 SVG store keyed by row id; read only by the v7 copy
 *
 * v4 → v5: bitmaps keyPath changed from 'id' to ['libraryId', 'id'] (async migration —
 *   was buggy; the async getAll() inside onupgradeneeded could hang the upgrade
 *   transaction, blocking all IDB operations indefinitely).
 * v5 → v6: synchronous recreation of bitmaps store to fix any corrupt/missing
 *   state left by the broken v5 migration. Existing bitmap entries are dropped
 *   (they are re-fetched from template JSON via the sourceTemplate recovery path).
 * v6 → v7: SVGs move to a store keyed by ['libraryId', 'id']. Keyed by row id alone,
 *   libraries sharing row ids (a template loaded twice, a duplicate, a restored
 *   backup) overwrote and deleted each other's SVGs. Entries are copied; the
 *   legacy store is kept untouched as a rollback source.
 *
 * Row metadata lives in library_rows (one record per library); localStorage keeps
 * the library index, config, sequences and boards.
 */

const DB_NAME = 'pictonet_storage';
const DB_VERSION = 8;
const STORE_ROWS = 'rows';
const STORE_BITMAPS = 'bitmaps';
const STORE_SVGS = 'svgs_by_library';
const STORE_LIBRARY_ROWS = 'library_rows'; // one record per library: { libraryId, rows }
const LEGACY_STORE_SVGS = 'svgs';

interface BitmapEntry {
  id: string;
  bitmap: string;
  timestamp: number;
  libraryId: string;
}

interface SvgEntry {
  id: string;
  rawSvg?: string;
  structuredSvg?: string;
  timestamp: number;
  libraryId: string;
}

let dbInstance: IDBDatabase | null = null;

// ─── DB init ────────────────────────────────────────────────────────────────

export const initDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    if (dbInstance) {
      resolve(dbInstance);
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    // Another tab holds a connection with an older schema version: the open
    // request stalls with neither success nor error, which used to hang every
    // IDB consumer (and with it the bitmap recovery path) silently. Reject so
    // callers fall back / log, instead of waiting forever.
    request.onblocked = () => {
      console.error('[IDB] upgrade blocked — another tab holds an older connection. Close other app tabs.');
      reject(new Error('IndexedDB upgrade blocked by another open tab'));
    };

    request.onerror = () => {
      console.error('IndexedDB error:', request.error);
      reject(request.error);
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      // Counterpart of onblocked: when ANOTHER tab requests a version upgrade,
      // close this connection so that tab's upgrade can proceed. Next call in
      // this tab reopens at the new version.
      dbInstance.onversionchange = () => {
        dbInstance?.close();
        dbInstance = null;
      };
      dbInstance.onclose = () => { dbInstance = null; };
      resolve(request.result);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const transaction = (event.target as IDBOpenDBRequest).transaction!;
      const oldVersion = event.oldVersion;

      // ── v3 → v4: add libraryId index to svgs store ──────────────────────────
      if (oldVersion >= 1 && oldVersion < 4 && db.objectStoreNames.contains(LEGACY_STORE_SVGS)) {
        const svgStore = transaction.objectStore(LEGACY_STORE_SVGS);
        if (!svgStore.indexNames.contains('libraryId')) {
          svgStore.createIndex('libraryId', 'libraryId', { unique: false });
        }
        const svgCursor = svgStore.openCursor();
        svgCursor.onsuccess = (e) => {
          const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
          if (!cursor) return;
          if (!cursor.value.libraryId) {
            cursor.update({ ...cursor.value, libraryId: 'migrated' });
          }
          cursor.continue();
        };
      }

      // ── v4/v5 → v6: recreate bitmaps with compound keyPath ─────────────────
      // v5's migration used async getAll() inside onupgradeneeded which could
      // hang the upgrade transaction forever, blocking all IDB operations.
      // v6 fixes this by always recreating the bitmaps store synchronously.
      // Existing bitmap entries are dropped — template bitmaps are re-fetched
      // via the sourceTemplate recovery path on next library open.
      if (oldVersion < 6) {
        if (db.objectStoreNames.contains(STORE_BITMAPS)) {
          db.deleteObjectStore(STORE_BITMAPS);
        }
        const bitmapStore = db.createObjectStore(STORE_BITMAPS, { keyPath: ['libraryId', 'id'] });
        bitmapStore.createIndex('timestamp', 'timestamp', { unique: false });
        bitmapStore.createIndex('libraryId', 'libraryId', { unique: false });
      }

      // ── v6 → v7 and fresh databases: SVGs keyed by ['libraryId', 'id'] ──────
      // Copied with a cursor and request callbacks inside this upgrade
      // transaction (the v4 pattern; no promises, which is what hung v5).
      // Entries without a library keep the v4 placeholder 'migrated'.
      if (!db.objectStoreNames.contains(STORE_SVGS)) {
        const store = db.createObjectStore(STORE_SVGS, { keyPath: ['libraryId', 'id'] });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('libraryId', 'libraryId', { unique: false });
        if (db.objectStoreNames.contains(LEGACY_STORE_SVGS)) {
          const legacyCursor = transaction.objectStore(LEGACY_STORE_SVGS).openCursor();
          legacyCursor.onsuccess = (e) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
            if (!cursor) return;
            store.put({ ...cursor.value, libraryId: cursor.value.libraryId || 'migrated' });
            cursor.continue();
          };
        }
      }

      // ── Fresh stores (new database or missing stores) ─────────────────────

      // v8: row metadata moves out of localStorage (5 MB cap shared by every library)
      if (!db.objectStoreNames.contains(STORE_LIBRARY_ROWS)) {
        db.createObjectStore(STORE_LIBRARY_ROWS, { keyPath: 'libraryId' });
      }

      if (!db.objectStoreNames.contains(STORE_ROWS)) {
        const store = db.createObjectStore(STORE_ROWS, { keyPath: 'id' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
  });
};

// ─── Library rows (metadata, no binaries) ────────────────────────────────────

const libraryRowsTx = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest | void): Promise<T> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_LIBRARY_ROWS], mode);
    const req = run(tx.objectStore(STORE_LIBRARY_ROWS));
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

export const getAllLibraryRows = async (): Promise<Map<string, object[]>> => {
  const records = await libraryRowsTx<{ libraryId: string; rows: object[] }[]>('readonly', s => s.getAll());
  return new Map((records || []).map(r => [r.libraryId, r.rows]));
};

export const getLibraryRows = async (libraryId: string): Promise<object[] | undefined> =>
  (await libraryRowsTx<{ rows: object[] } | undefined>('readonly', s => s.get(libraryId)))?.rows;

export const putLibraryRows = (libraryId: string, rows: object[]): Promise<void> =>
  libraryRowsTx('readwrite', s => s.put({ libraryId, rows }));

export const deleteLibraryRows = (libraryId: string): Promise<void> =>
  libraryRowsTx('readwrite', s => s.delete(libraryId));

// ─── Rows ────────────────────────────────────────────────────────────────────

/**
 * Save all rows atomically (clears existing, then writes all).
 * Rows must not include binary fields (bitmap, rawSvg, structuredSvg).
 */
export const saveRows = async (rows: object[]): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ROWS], 'readwrite');
    const store = transaction.objectStore(STORE_ROWS);

    const clearReq = store.clear();
    clearReq.onsuccess = () => {
      const now = Date.now();
      rows.forEach((row: any) => {
        store.put({ ...row, timestamp: now });
      });
    };
    clearReq.onerror = () => reject(clearReq.error);

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
};

/**
 * Get all rows from IndexedDB (without binary fields).
 */
export const getAllRows = async (): Promise<object[]> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ROWS], 'readonly');
    const store = transaction.objectStore(STORE_ROWS);
    const request = store.getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
};

/**
 * Delete a single row by id.
 */
export const deleteRow = async (id: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ROWS], 'readwrite');
    const store = transaction.objectStore(STORE_ROWS);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

/**
 * Clear all rows (used by clearAll).
 */
export const clearAllRows = async (): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_ROWS], 'readwrite');
    const store = transaction.objectStore(STORE_ROWS);
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

// ─── Bitmaps ─────────────────────────────────────────────────────────────────

/**
 * Compress a PNG data-URL to JPEG for storage.
 * Skips if the bitmap is already JPEG.
 */
const compressForStorage = (dataUrl: string, quality = 0.75): Promise<string> => {
  if (dataUrl.startsWith('data:image/jpeg')) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(dataUrl); return; }
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

/**
 * Save all bitmaps atomically in a single transaction.
 * Compresses PNG bitmaps to JPEG 0.75 before writing to save storage space.
 */
export const saveBitmapsBatch = async (entries: { id: string; bitmap: string; libraryId: string }[]): Promise<void> => {
  if (entries.length === 0) return;
  const compressed = await Promise.all(
    entries.map(async ({ id, bitmap, libraryId }) => ({
      id,
      bitmap: await compressForStorage(bitmap),
      libraryId,
    }))
  );
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readwrite');
    const store = transaction.objectStore(STORE_BITMAPS);
    const now = Date.now();
    compressed.forEach(({ id, bitmap, libraryId }) => {
      store.put({ id, bitmap, timestamp: now, libraryId } as BitmapEntry);
    });
    transaction.oncomplete = () => resolve();
    // A full disk aborts at commit without an error event; openLibrary waits on this promise.
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
};

export const saveBitmap = async (id: string, bitmap: string, libraryId: string): Promise<void> => {
  const compressed = await compressForStorage(bitmap);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readwrite');
    const store = transaction.objectStore(STORE_BITMAPS);
    const request = store.put({ id, bitmap: compressed, timestamp: Date.now(), libraryId } as BitmapEntry);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

export const getBitmap = async (id: string, libraryId: string): Promise<string | null> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readonly');
    const store = transaction.objectStore(STORE_BITMAPS);
    const request = store.get([libraryId, id]);
    request.onsuccess = () => {
      const result = request.result as BitmapEntry | undefined;
      resolve(result?.bitmap || null);
    };
    request.onerror = () => reject(request.error);
  });
};

export const getAllBitmaps = async (): Promise<Map<string, string>> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readonly');
    const store = transaction.objectStore(STORE_BITMAPS);
    const request = store.getAll();
    request.onsuccess = () => {
      const entries = request.result as BitmapEntry[];
      const map = new Map<string, string>();
      entries.forEach(e => map.set(e.id, e.bitmap));
      resolve(map);
    };
    request.onerror = () => reject(request.error);
  });
};

export const getAllBitmapsForLibrary = async (libraryId: string): Promise<Map<string, string>> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readonly');
    const store = transaction.objectStore(STORE_BITMAPS);
    const index = store.index('libraryId');
    const request = index.getAll(libraryId);
    request.onsuccess = () => {
      const entries = request.result as BitmapEntry[];
      const map = new Map<string, string>();
      entries.forEach(e => map.set(e.id, e.bitmap));
      resolve(map);
    };
    request.onerror = () => reject(request.error);
  });
};

export const deleteBitmap = async (id: string, libraryId: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readwrite');
    const store = transaction.objectStore(STORE_BITMAPS);
    const request = store.delete([libraryId, id]);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

export const deleteBitmapsForLibrary = async (libraryId: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_BITMAPS], 'readwrite');
    const store = transaction.objectStore(STORE_BITMAPS);
    const index = store.index('libraryId');
    const request = index.openCursor(libraryId);
    request.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
};

// ─── SVGs ────────────────────────────────────────────────────────────────────

/**
 * Write SVG fields for a row. Both fields are written as passed — an
 * `undefined` value CLEARS the field on disk, it does not merge with the
 * existing entry. Callers that want to update just one field must read
 * the other one and pass it explicitly.
 *
 * (Previously this function merged undefined fields with the existing
 * entry, which made it impossible to delete an SVG once persisted: a
 * subsequent save with the field set to undefined silently resurrected
 * the old value. The only caller in the codebase passes both fields, so
 * removing the merge is safe.)
 */
export const saveSvgs = async (id: string, svgs: { rawSvg?: string; structuredSvg?: string }, libraryId: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_SVGS], 'readwrite');
    const store = transaction.objectStore(STORE_SVGS);
    const entry: SvgEntry = {
      id,
      timestamp: Date.now(),
      rawSvg: svgs.rawSvg,
      structuredSvg: svgs.structuredSvg,
      libraryId,
    };
    const putReq = store.put(entry);
    putReq.onsuccess = () => resolve();
    putReq.onerror = () => reject(putReq.error);
  });
};

export const getAllSvgsForLibrary = async (libraryId: string): Promise<Map<string, { rawSvg?: string; structuredSvg?: string }>> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_SVGS], 'readonly');
    const store = transaction.objectStore(STORE_SVGS);
    const index = store.index('libraryId');
    const request = index.getAll(libraryId);
    request.onsuccess = () => {
      const entries = request.result as SvgEntry[];
      const map = new Map<string, { rawSvg?: string; structuredSvg?: string }>();
      entries.forEach(e => map.set(e.id, { rawSvg: e.rawSvg, structuredSvg: e.structuredSvg }));
      resolve(map);
    };
    request.onerror = () => reject(request.error);
  });
};

export const deleteSvgs = async (id: string, libraryId: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_SVGS], 'readwrite');
    const store = transaction.objectStore(STORE_SVGS);
    const request = store.delete([libraryId, id]);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
};

export const deleteSvgsForLibrary = async (libraryId: string): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_SVGS], 'readwrite');
    const store = transaction.objectStore(STORE_SVGS);
    const index = store.index('libraryId');
    const request = index.openCursor(libraryId);
    request.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
};

// ─── Clear all ───────────────────────────────────────────────────────────────

/**
 * Clear all data from all stores (used by "delete all" action).
 */
export const clearAllData = async (): Promise<void> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const stores = [STORE_ROWS, STORE_BITMAPS, STORE_SVGS];
    if (db.objectStoreNames.contains(LEGACY_STORE_SVGS)) stores.push(LEGACY_STORE_SVGS);
    const transaction = db.transaction(stores, 'readwrite');
    stores.forEach(name => transaction.objectStore(name).clear());
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
};

/** @deprecated use clearAllData() */
export const clearAllBitmaps = clearAllData;

// ─── Storage estimate ────────────────────────────────────────────────────────

export const getStorageEstimate = async (): Promise<{ usage: number; quota: number } | null> => {
  if ('storage' in navigator && 'estimate' in navigator.storage) {
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage || 0, quota: estimate.quota || 0 };
  }
  return null;
};
