import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// libraryService uses extensionless imports, so bundle it with a fake IndexedDB module.
const { outputFiles } = await build({
  entryPoints: ['services/libraryService.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  plugins: [{ name: 'fake-idb', setup(b) {
    b.onResolve({ filter: /indexedDBService$/ }, () => ({ path: 'idb', namespace: 'fake' }));
    b.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path }) => ({ contents: `module.exports = globalThis.${path === 'jszip' ? 'FakeZip' : 'fakeIdb'}` }));
    b.onResolve({ filter: /^jszip$/ }, () => ({ path: 'jszip', namespace: 'fake' }));
  } }],
});

const disk = new Map<string, object[]>([['a', [{ id: '1' }]]]);
let readable = false;
const read = async <T>(value: T): Promise<T> => { if (!readable) throw new Error('blocked'); return value; };
const store: Record<string, string> = { pictonet_libraries: JSON.stringify([
  { id: 'a', pictogramCount: 1 }, { id: 'b', pictogramCount: 2 }, { id: 'lost', pictogramCount: 3 }, { id: 'new', pictogramCount: 0 },
]) };
const files: Record<string, string> = {};
Object.assign(globalThis, {
  FakeZip: class {
    file(name: string, json: string) { files[name] = json; }
    generateAsync() { return {}; }
  },
  localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } },
  fakeIdb: {
    getAllBitmapsForLibrary: async () => new Map(),
    getAllSvgsForLibrary: async () => new Map(),
    getAllLibraryRows: () => read(new Map(disk)),
    getLibraryRows: (id: string) => read(disk.get(id)),
    putLibraryRows: async (id: string, rows: object[]) => { disk.set(id, rows); },
  },
});
const lib = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

test('a library is never opened as empty when its rows could not be read', async () => {
  await assert.rejects(lib.loadLibraryRows('a'), /blocked/);
  readable = true;
  assert.equal((await lib.loadLibraryRows('a')).length, 1, 'opening again retries the failed first read');
  disk.set('b', [{ id: '1' }, { id: '2' }]); // written by another tab after this one started
  assert.equal((await lib.loadLibraryRows('b')).length, 2);
  await assert.rejects(lib.loadLibraryRows('lost'), /no stored rows/);
  assert.deepEqual(await lib.loadLibraryRows('new'), []);
});

test('only catalogue files can be opened from a ?lib= link', () => {
  const file = '/files/ba600cdf-84a5-4bcc-9b53-f3c61f5391ee.json';
  const canonical = `https://librerias.pictos.net${file}`;
  assert.equal(lib.publishedLibraryUrl(canonical), canonical);
  assert.equal(lib.publishedLibraryUrl(`https://libraries.pictos.net${file}`), canonical);
  for (const bad of ['', file, `http://librerias.pictos.net${file}`, `https://librerias.pictos.net.evil.com${file}`,
    `https://evil.com/?${canonical}`, `${canonical}?x=1`, 'https://librerias.pictos.net/files/../api/config']) {
    assert.equal(lib.publishedLibraryUrl(bad), null, bad);
  }
});

test('a backup keeps every library, even when two share a name', async () => {
  store.pictonet_libraries = JSON.stringify([{ id: 'x', name: 'Casa' }, { id: 'y', name: 'Casa' }]);
  await lib.backupAllLibraries();
  assert.deepEqual(Object.values(files).map(json => JSON.parse(json).id), ['x', 'y']);
});
