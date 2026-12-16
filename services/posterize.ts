/**
 * Flatten a bitmap before tracing: k-means palette of `k` colours, then a 3×3
 * majority filter on the palette labels. Texture grain, paper noise and
 * anti-aliasing fringes otherwise become hundreds of tiny paths in VTracer.
 * `fringe` > 0 also dissolves antialias bands up to about that many pixels wide
 * (see absorbFringes). Alpha is copied unchanged. Used in: vtracerService.prepareForTrace.
 */
export function posterize(src: Uint8ClampedArray, w: number, h: number, k: number, passes = 2, fringe = 0): Uint8ClampedArray {
    const n = w * h;
    // Lloyd's k-means on a strided sample (≤ 16k pixels): fast and deterministic.
    // On a grid: one stride over the whole buffer lands on the same few columns when
    // the width is a multiple of it, and misses whatever lies between them.
    const step = Math.max(1, Math.floor(Math.sqrt(n / 16384)));
    const sample: number[] = [];
    for (let y = step >> 1; y < h; y += step) for (let x = step >> 1; x < w; x += step) {
        const i = (y * w + x) * 4;
        sample.push(src[i], src[i + 1], src[i + 2]);
    }
    const m = sample.length / 3;
    const dist = (a: ArrayLike<number>, ai: number, b: ArrayLike<number>, bi: number) =>
        (a[ai] - b[bi]) ** 2 + (a[ai + 1] - b[bi + 1]) ** 2 + (a[ai + 2] - b[bi + 2]) ** 2;

    // Farthest-point init keeps small but distinct accents (a red dot) as their own colour.
    let centres: number[] = [sample[0], sample[1], sample[2]];
    const nearest = new Float64Array(m).fill(Infinity);
    while (centres.length / 3 < k) {
        const c = centres.length - 3;
        let far = 0;
        for (let s = 0; s < m; s++) {
            nearest[s] = Math.min(nearest[s], dist(sample, s * 3, centres, c));
            if (nearest[s] > nearest[far]) far = s;
        }
        if (nearest[far] === 0) break; // fewer distinct colours than k
        centres.push(sample[far * 3], sample[far * 3 + 1], sample[far * 3 + 2]);
    }
    let kk = centres.length / 3;
    const closest = (data: ArrayLike<number>, i: number) => {
        let best = 0, bd = Infinity;
        for (let c = 0; c < kk; c++) { const d = dist(data, i, centres, c * 3); if (d < bd) { bd = d; best = c; } }
        return best;
    };
    for (let iter = 0; iter < 12; iter++) {
        const sum = new Float64Array(kk * 4);
        for (let s = 0; s < m; s++) {
            const c = closest(sample, s * 3);
            sum[c * 4] += sample[s * 3]; sum[c * 4 + 1] += sample[s * 3 + 1]; sum[c * 4 + 2] += sample[s * 3 + 2]; sum[c * 4 + 3]++;
        }
        const next = centres.map((v, i) => { const c = Math.floor(i / 3); return sum[c * 4 + 3] ? sum[c * 4 + i % 3] / sum[c * 4 + 3] : v; });
        if (next.every((v, i) => Math.abs(v - centres[i]) < 0.5)) { centres = next; break; }
        centres = next;
    }

    if (fringe > 0) {
        // Join tones under 20 apart (of 441): two blacks of one flat area trace as patches.
        // A pale panel on white is about 24 apart and stays.
        const size = new Array(kk).fill(0);
        for (let s = 0; s < m; s++) size[closest(sample, s * 3)]++;
        for (;;) {
            let best = Infinity, p = 0, q = 0;
            for (let a = 0; a < kk; a++) for (let b = 0; b < a; b++) { const d = dist(centres, a * 3, centres, b * 3); if (d < best) { best = d; p = b; q = a; } }
            if (kk < 2 || best >= 20 ** 2) break;
            const total = size[p] + size[q] || 1;
            for (let c = 0; c < 3; c++) centres[p * 3 + c] = (centres[p * 3 + c] * size[p] + centres[q * 3 + c] * size[q]) / total;
            size[p] += size[q];
            centres.splice(q * 3, 3); size.splice(q, 1); kk--;
        }
    }

    let labels = new Uint8Array(n);
    for (let i = 0; i < n; i++) labels[i] = closest(src, i * 4);
    if (fringe > 0) labels = absorbFringes(labels, src, centres, w, h, fringe);

    // Majority filter: a pixel takes the most frequent label of its 3×3 window (ties keep its own).
    const counts = new Uint16Array(kk);
    for (let p = 0; p < passes; p++) {
        const out = new Uint8Array(n);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            counts.fill(0);
            for (let dy = -1; dy <= 1; dy++) {
                const yy = Math.min(h - 1, Math.max(0, y + dy));
                for (let dx = -1; dx <= 1; dx++) counts[labels[yy * w + Math.min(w - 1, Math.max(0, x + dx))]]++;
            }
            let best = labels[y * w + x];
            for (let c = 0; c < kk; c++) if (counts[c] > counts[best]) best = c;
            out[y * w + x] = best;
        }
        labels = out;
    }

    const dst = new Uint8ClampedArray(src.length);
    for (let i = 0; i < n; i++) {
        const c = labels[i] * 3;
        dst[i * 4] = centres[c]; dst[i * 4 + 1] = centres[c + 1]; dst[i * 4 + 2] = centres[c + 2]; dst[i * 4 + 3] = src[i * 4 + 3];
    }
    return dst;
}

/**
 * An antialiased edge between two colours shows intermediate tones; the palette
 * turns them into a thin band that traces as noise beside every outline. A patch
 * is such a band when it is thin everywhere and its colour lies between two
 * colours it touches. Its pixels go to the nearest solid colour close by, which
 * puts the edge where the tones cross the midpoint. A thin line drawn on purpose
 * is darker (or lighter) than both sides, so it is not between them and stays.
 * A thin patch all but the same as a neighbour (JPEG halo on white) takes its tone.
 */
function absorbFringes(labels: Uint8Array, src: Uint8ClampedArray, centres: number[], w: number, h: number, width: number): Uint8Array<ArrayBuffer> {
    const n = w * h, kk = centres.length / 3;
    const r = Math.max(1, Math.round(width / 2));

    // core[i]: the (2r+1)² square around i is all one label. Run lengths make it O(n).
    const run = new Uint16Array(n), core = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
        let start = 0;
        for (let x = 1; x <= w; x++) if (x === w || labels[y * w + x] !== labels[y * w + start]) {
            for (let j = start; j < x; j++) run[y * w + j] = Math.min(start === 0 ? r : j - start, x === w ? r : x - 1 - j, r);
            start = x;
        }
    }
    for (let x = 0; x < w; x++) for (let y = 0, streak = 0; y < h + r; y++) {
        const yy = Math.min(y, h - 1), i = yy * w + x;
        if (run[i] < r) streak = 0;
        else streak = y > 0 && labels[i] === labels[Math.max(0, yy - 1) * w + x] ? streak + 1 : y === 0 ? r + 1 : 1;
        if (streak >= 2 * r + 1 && y - r >= 0) core[(y - r) * w + x] = 1;
    }

    // Between test for every colour triple: c close to the segment a–b, away from its ends.
    const between = new Uint8Array(kk * kk * kk);
    for (let c = 0; c < kk; c++) for (let a = 0; a < kk; a++) for (let b = 0; b < a; b++) {
        if (a === c || b === c) continue;
        let ab2 = 0, acab = 0;
        for (let q = 0; q < 3; q++) { const d = centres[b * 3 + q] - centres[a * 3 + q]; ab2 += d * d; acab += d * (centres[c * 3 + q] - centres[a * 3 + q]); }
        const t = acab / ab2;
        if (t < 0.05 || t > 0.95) continue;
        let off = 0;
        for (let q = 0; q < 3; q++) off += (centres[a * 3 + q] + t * (centres[b * 3 + q] - centres[a * 3 + q]) - centres[c * 3 + q]) ** 2;
        if (off < Math.max(30 ** 2, 0.04 * ab2)) between[(c * kk + a) * kk + b] = between[(c * kk + b) * kk + a] = 1;
    }

    // alike[c, a]: under ~30 of 441 apart, a tone nobody can tell from its neighbour in a thin band.
    const alike = new Uint8Array(kk * kk);
    for (let c = 0; c < kk; c++) for (let a = 0; a < kk; a++) {
        let d = 0;
        for (let q = 0; q < 3; q++) d += (centres[a * 3 + q] - centres[c * 3 + q]) ** 2;
        if (a !== c && d < 30 ** 2) alike[c * kk + a] = 1;
    }

    const used = new Uint32Array(kk), out = new Uint8Array(labels), reach = width + 1;
    for (let i = 0; i < n; i++) used[labels[i]]++;
    const seen = new Uint8Array(n), loose = new Uint8Array(n), stack = new Int32Array(n), touch = new Uint32Array(kk);
    for (let s = 0; s < n; s++) {
        if (seen[s]) continue;
        const c = labels[s];
        let top = 1, size = 0, solid = false, contact = 0;
        stack[0] = s; seen[s] = 1; touch.fill(0);
        // The stack doubles as the member list: entries below `size` are done.
        while (size < top) {
            const i = stack[size++], x = i % w;
            if (core[i]) solid = true;
            for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < n ? i + w : -1]) {
                if (j < 0) continue;
                if (labels[j] !== c) { touch[labels[j]]++; contact++; }
                else if (!seen[j]) { seen[j] = 1; stack[top++] = j; }
            }
        }
        if (solid) continue;
        // Nearly its neighbour's tone: take that tone. Only towards the more used one,
        // or two halves of a small dot would each give way to the other.
        let twin = -1;
        for (let a = 0; a < kk; a++) if (alike[c * kk + a] && used[a] > used[c] && touch[a] >= contact * 0.1 && (twin < 0 || touch[a] > touch[twin])) twin = a;
        if (twin >= 0) { for (let m = 0; m < size; m++) out[stack[m]] = twin; continue; }
        let band = false;
        for (let a = 0; a < kk && !band; a++) if (touch[a] >= contact * 0.1) {
            for (let b = 0; b < a && !band; b++) if (touch[b] >= contact * 0.1) band = between[(c * kk + a) * kk + b] === 1;
        }
        if (band) for (let m = 0; m < size; m++) loose[stack[m]] = 1;
    }

    for (let i = 0; i < n; i++) if (loose[i]) {
        const x = i % w, y = (i - x) / w;
        let best = Infinity;
        for (let yy = Math.max(0, y - reach); yy <= Math.min(h - 1, y + reach); yy++) for (let xx = Math.max(0, x - reach); xx <= Math.min(w - 1, x + reach); xx++) {
            const j = yy * w + xx;
            if (loose[j]) continue;
            const c = labels[j] * 3;
            const d = (src[i * 4] - centres[c]) ** 2 + (src[i * 4 + 1] - centres[c + 1]) ** 2 + (src[i * 4 + 2] - centres[c + 2]) ** 2;
            if (d < best) { best = d; out[i] = labels[j]; }
        }
    }
    return out;
}
