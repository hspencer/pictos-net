import test from 'node:test';
import assert from 'node:assert/strict';
import { posterize } from './posterize.ts';

test('posterize flattens grain to the palette and removes isolated specks', () => {
    // Left half white, right half red, with ±12 grain and isolated black specks.
    const w = 40, h = 20, px = new Uint8ClampedArray(w * h * 4);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 - 0.5) * 24;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const base = x < w / 2 ? [250, 250, 250] : [200, 30, 30];
        const speck = (x * 7 + y * 13) % 53 === 0;
        for (let c = 0; c < 3; c++) px[i + c] = speck ? 0 : base[c] + rnd();
        px[i + 3] = 255;
    }
    const out = posterize(px, w, h, 3);
    const colours = new Set<string>();
    for (let i = 0; i < out.length; i += 4) colours.add(`${out[i]},${out[i + 1]},${out[i + 2]}`);
    assert.ok(colours.size <= 2, `specks survived: ${[...colours].join(' ')}`);
    const at = (x: number, y: number) => out[(y * w + x) * 4];
    assert.ok(at(5, 10) > 230 && at(35, 10) > 180 && out[(10 * w + 35) * 4 + 1] < 60, 'regions keep their colour');
    assert.equal(out[3], 255);
});

test('an antialias band dissolves into its two sides; a thin dark line stays', () => {
    // White | 3 px grey band | black, plus a 2 px black line alone on the white.
    const w = 60, h = 30, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = x === 10 || x === 11 ? 0 : x < 30 ? 255 : x < 33 ? [190, 128, 60][x - 30] : x < 57 ? 0 : 255;
        px.set([v, v, v, 255], (y * w + x) * 4);
    }
    // A halo two pixels wide beside the line, almost white.
    for (let y = 0; y < h; y++) for (const x of [12, 13]) px.set([239, 239, 239, 255], (y * w + x) * 4);
    const out = posterize(px, w, h, 6, 0, 4);
    const row = Array.from({ length: w }, (_, x) => out[(15 * w + x) * 4]);
    assert.equal(new Set(row).size, 2, `tones left: ${[...new Set(row)]}`);
    assert.ok(row[10] < 20 && row[11] < 20, 'line survives');
});

test('a small dot split in two near-equal dark tones stays a dot', () => {
    const w = 60, h = 60, px = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = y > 45 ? 40 : Math.hypot(x - 20, y - 20) < 3 ? (x < 20 ? 40 : 52) : 235;
        px.set([v, v, v, 255], (y * w + x) * 4);
    }
    const out = posterize(px, w, h, 3, 2, 6);
    let dark = 0;
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) if (out[(y * w + x) * 4] < 80) dark++;
    assert.ok(dark >= 20, `${dark} dark pixels left`);
});

test('a small colour between the old sampling columns gets its own palette entry', () => {
    // 1024 wide: one stride of 64 over the buffer only ever looked at 16 columns.
    const w = 1024, h = 1024, px = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (x > 600) px.set([190, 110, 70, 255], (y * w + x) * 4);
        if (x > 70 && x < 120 && y > 200 && y < 260) px.set([228, 157, 117, 255], (y * w + x) * 4);
    }
    const out = posterize(px, w, h, 10, 2, 6), i = (230 * w + 95) * 4;
    assert.deepEqual([...out.slice(i, i + 3)], [228, 157, 117]);
});
