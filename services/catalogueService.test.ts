import test from 'node:test';
import assert from 'node:assert/strict';
import { compareWithPublished, publishedId, shareableRows, splitParts } from './catalogueService.ts';

const row = (i: number, extra = {}) => ({ id: `r${i}`, UTTERANCE: `Frase ${i}`, bitmap: 'data:image/png;base64,AAAA', ...extra }) as any;

test('parts keep the order and respect the image and byte limits', () => {
  const rows = Array.from({ length: 250 }, (_, i) => row(i));
  assert.deepEqual(splitParts(rows).map(p => p.length), [100, 100, 50]);
  assert.deepEqual(splitParts(rows, { maxImages: 500, maxBytes: 60_000_000 }).map(p => p.length), [250]);
  assert.deepEqual(splitParts(rows).flat(), rows);
  assert.deepEqual(splitParts([row(1), row(2), row(3)], { maxImages: 500, maxBytes: 10 }).map(p => p.length), [1, 1, 1]);
});
test('discarded images are not shared', () => {
  const shared = shareableRows([row(1), row(2, { bitmapDiscarded: true }), row(3, { bitmapDiscarded: true, rawSvg: '<svg/>' })]);
  assert.deepEqual(shared.map(r => [r.id, !!r.bitmap]), [['r1', true], ['r3', false]]);
});
test('the comparison ignores case, accents and how the licence is written', () => {
  const published = { author: 'A', license: 'CC BY-SA', context: 'x', geographicContext: 'Chile', phrases: ['Quiero café', 'Pan'] } as any;
  const result = compareWithPublished(published, { credits: 'A', license: 'cc-by-sa', domainContext: 'x', geoContext: { region: 'Perú' } } as any, [row(1, { UTTERANCE: 'quiero cafe' }), row(2, { UTTERANCE: 'Leche' })]);
  assert.deepEqual([result.added, result.removed, result.changed.map(c => c.field)], [['Leche'], ['Pan'], ['place']]);
});
test('the permanent id is read from page and file addresses', () => {
  const id = '5195a4db-4016-432b-a967-d7243160899e';
  for (const url of [`https://librerias.pictos.net/biblioteca/${id}`, `https://libraries.pictos.net/files/${id}.json`]) assert.equal(publishedId(url), id);
  assert.equal(publishedId(undefined), undefined);
});
