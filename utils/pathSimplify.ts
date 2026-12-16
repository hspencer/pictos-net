/**
 * Shape-preserving simplify: describe the same drawing with fewer nodes.
 * Lengths below are in units of tol (1 = a pixel of a 1024 tracing).
 *
 * 1. Sample each subpath as drawn (curves included), not just its anchors.
 * 2. Keep corners: points where the direction turns sharply AND does so within
 *    a very short stretch. A small rounded end turns gradually: not a corner.
 * 3. Between corners, smooth out the staircase left by tracing pixels.
 * 4. Straight stretches become one line each; what is left between them is
 *    fitted with cubic Béziers (Schneider) that leave the lines tangentially,
 *    so straight sides do not bow and rounded ends stay round.
 * 5. Check: the result must stay within 2·tol of the original everywhere, or
 *    that subpath is kept as it was. Arcs are never touched.
 */
import { parsePathToNodes, serializeNodesToPath, classifyAnchors, type ParsedNode, type Point } from './pathParser.ts';
import { pointOn, subpaths } from './nodeOps.ts';

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const len = (a: Point) => Math.hypot(a.x, a.y);
const dist = (a: Point, b: Point) => len(sub(a, b));
const unit = (a: Point): Point => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : { x: 0, y: 0 }; };

type Bez = [Point, Point, Point, Point];

const bez = (b: Bez, t: number): Point => {
    const u = 1 - t;
    return add(add(mul(b[0], u * u * u), mul(b[1], 3 * u * u * t)), add(mul(b[2], 3 * u * t * t), mul(b[3], t * t * t)));
};
const bezD1 = (b: Bez, t: number): Point => {
    const u = 1 - t;
    return add(add(mul(sub(b[1], b[0]), 3 * u * u), mul(sub(b[2], b[1]), 6 * u * t)), mul(sub(b[3], b[2]), 3 * t * t));
};
const bezD2 = (b: Bez, t: number): Point =>
    add(mul(add(sub(b[2], mul(b[1], 2)), b[0]), 6 * (1 - t)), mul(add(sub(b[3], mul(b[2], 2)), b[1]), 6 * t));

// ── Schneider fit ────────────────────────────────────────────────────────────

function chordParams(pts: Point[]): number[] {
    const u = [0];
    for (let i = 1; i < pts.length; i++) u.push(u[i - 1] + dist(pts[i], pts[i - 1]));
    const total = u[u.length - 1] || 1;
    return u.map(v => v / total);
}

function generate(pts: Point[], u: number[], t1: Point, t2: Point): Bez {
    const first = pts[0], last = pts[pts.length - 1];
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i < pts.length; i++) {
        const t = u[i], s = 1 - t;
        const b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
        const a1 = mul(t1, b1), a2 = mul(t2, b2);
        c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2);
        const tmp = sub(pts[i], add(mul(first, b0 + b1), mul(last, b2 + b3)));
        x0 += dot(a1, tmp); x1 += dot(a2, tmp);
    }
    const det = c00 * c11 - c01 * c01;
    let alpha1 = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det;
    let alpha2 = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det;
    const seg = dist(first, last), eps = 1e-6 * seg;
    if (alpha1 < eps || alpha2 < eps) alpha1 = alpha2 = seg / 3;
    return [first, add(first, mul(t1, alpha1)), add(last, mul(t2, alpha2)), last];
}

function maxError(pts: Point[], b: Bez, u: number[]): { err: number; at: number } {
    let err = 0, at = Math.floor(pts.length / 2);
    for (let i = 1; i < pts.length - 1; i++) {
        const d = dist(bez(b, u[i]), pts[i]);
        if (d > err) { err = d; at = i; }
    }
    return { err, at };
}

function reparam(pts: Point[], b: Bez, u: number[]): number[] {
    return u.map((t, i) => {
        const d = sub(bez(b, t), pts[i]), d1 = bezD1(b, t), d2 = bezD2(b, t);
        const den = dot(d1, d1) + dot(d, d2);
        return den === 0 ? t : Math.min(1, Math.max(0, t - dot(d, d1) / den));
    });
}

const isLine = (b: Bez) => b[1] === b[0] && b[2] === b[3];

function fit(pts: Point[], t1: Point, t2: Point, tol: number, depth = 0): Bez[] {
    // A straight stretch inside a curved run stays a line.
    const a = pts[0], z = pts[pts.length - 1], chord = sub(z, a), l2 = dot(chord, chord);
    if (pts.length > 2 && l2 > 1e-12 && pts.every(p => {
        const t = Math.min(1, Math.max(0, dot(sub(p, a), chord) / l2));
        return dist(p, add(a, mul(chord, t))) <= tol;
    })) return [[a, a, z, z]];
    if (pts.length === 2) {
        const l = dist(pts[0], pts[1]) / 3;
        return [[pts[0], add(pts[0], mul(t1, l)), add(pts[1], mul(t2, l)), pts[1]]];
    }
    let u = chordParams(pts);
    let b = generate(pts, u, t1, t2);
    let { err, at } = maxError(pts, b, u);
    if (err <= tol) return [b];
    if (err <= tol * 4) {
        for (let k = 0; k < 6; k++) {
            u = reparam(pts, b, u);
            b = generate(pts, u, t1, t2);
            ({ err, at } = maxError(pts, b, u));
            if (err <= tol) return [b];
        }
    }
    if (depth > 12) return [b];
    at = Math.min(pts.length - 2, Math.max(1, at));
    const center = unit(sub(pts[at - 1], pts[at + 1]));
    return [
        ...fit(pts.slice(0, at + 1), t1, center, tol, depth + 1),
        ...fit(pts.slice(at), mul(center, -1), t2, tol, depth + 1),
    ];
}

// ── Sampling and corners ─────────────────────────────────────────────────────

/** Points along a subpath as drawn; anchorAt[k] = sample index of anchor k. */
function sample(own: ParsedNode[], step: number): { pts: Point[]; anchorAt: number[] } {
    const pts: Point[] = [{ ...own[0].anchor }];
    const anchorAt = [0];
    for (let i = 1; i < own.length; i++) {
        const n = own[i], p0 = own[i - 1].anchor;
        const approx = n.command === 'C' && n.cp1 && n.cp2
            ? dist(p0, n.cp1) + dist(n.cp1, n.cp2) + dist(n.cp2, n.anchor)
            : dist(p0, n.anchor);
        const k = Math.max(1, Math.ceil(approx / step));
        for (let j = 1; j <= k; j++) pts.push(pointOn(p0, n, j / k));
        anchorAt.push(pts.length - 1);
    }
    return { pts, anchorAt };
}

/** Samples `step` apart along the polyline, and where each anchor landed. Anchors
 *  stay exact: the nearest new sample takes the anchor's own position. */
function respace(pts: Point[], anchorAt: number[], step: number): { pts: Point[]; anchorAt: number[] } {
    const at = [0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + dist(pts[i], pts[i - 1]));
    const total = at[at.length - 1], n = Math.max(1, Math.round(total / step));
    const out: Point[] = [];
    for (let k = 0, i = 1; k <= n; k++) {
        const s = total * k / n;
        while (i < pts.length - 1 && at[i] < s) i++;
        const l = at[i] - at[i - 1];
        out.push(add(pts[i - 1], mul(sub(pts[i], pts[i - 1]), l > 0 ? (s - at[i - 1]) / l : 0)));
    }
    const where = anchorAt.map(a => Math.round(at[a] / (total || 1) * n));
    anchorAt.forEach((a, k) => { out[where[k]] = { ...pts[a] }; });
    return { pts: out, anchorAt: where };
}

/** Point at arc distance w from index i going in direction dir (±1), cyclic if loop. */
function walk(pts: Point[], i: number, dir: 1 | -1, w: number, loop: boolean): Point {
    let acc = 0, j = i;
    const n = pts.length;
    for (let steps = 0; steps < n; steps++) {
        const k = j + dir;
        const kk = loop ? (k + n) % n : k;
        if (kk < 0 || kk >= n) break;
        acc += dist(pts[j], pts[kk]);
        j = kk;
        if (acc >= w) break;
    }
    return pts[j];
}

function turnAngle(pts: Point[], i: number, w: number, loop: boolean): number {
    const back = walk(pts, i, -1, w, loop), fwd = walk(pts, i, 1, w, loop);
    const a = unit(sub(pts[i], back)), b = unit(sub(fwd, pts[i]));
    if (len(a) === 0 || len(b) === 0) return 0;
    return Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
}

const CORNER = (35 * Math.PI) / 180;

/** Gaussian smoothing (sigma in samples). Open runs keep their two ends. */
function blur(pts: Point[], sigma: number, loop: boolean): Point[] {
    const n = pts.length, r = Math.ceil(sigma * 2.5);
    const g = Array.from({ length: r + 1 }, (_, k) => Math.exp(-(k * k) / (2 * sigma * sigma)));
    return pts.map((p, i) => {
        // Near an open end the window narrows, so the ends do not move.
        const m = loop ? Math.min(r, (n - 1) >> 1) : Math.min(r, i, n - 1 - i);
        let x = p.x * g[0], y = p.y * g[0], sum = g[0];
        for (let k = 1; k <= m; k++) {
            const a = pts[(i - k + n) % n], b = pts[(i + k) % n];
            x += (a.x + b.x) * g[k]; y += (a.y + b.y) * g[k]; sum += 2 * g[k];
        }
        return { x: x / sum, y: y / sum };
    });
}

/** Blur plus what a second blur takes away: noise goes, small circles keep their size. */
function smooth(pts: Point[], sigma: number, loop: boolean): Point[] {
    const once = blur(pts, sigma, loop), twice = blur(once, sigma, loop);
    return once.map((p, i) => add(p, sub(p, twice[i])));
}

/** Largest distance from pts[i..j] to the chord i–j. */
function chordError(pts: Point[], i: number, j: number): number {
    const a = pts[i], c = sub(pts[j], a), l = len(c) || 1;
    let err = 0;
    for (let k = i + 1; k < j; k++) err = Math.max(err, Math.abs((pts[k].x - a.x) * c.y - (pts[k].y - a.y) * c.x) / l);
    return err;
}

/** Straight stretches [i, j] of a run, longest first claimed, in order. */
function straights(pts: Point[], eps: number, minLen: number): [number, number][] {
    const n = pts.length;
    const found: [number, number][] = [];
    const isStraight = (i: number, j: number) => {
        if (chordError(pts, i, j) > eps) return false;
        // A shallow arc also hugs its chord, but its two halves point apart.
        const m = (i + j) >> 1, a = unit(sub(pts[m], pts[i])), b = unit(sub(pts[j], pts[m]));
        return Math.abs(a.x * b.y - a.y * b.x) < 0.05;
    };
    for (let i = 0; i < n - 1; i += 2) {
        // Grow by doubling, then bisect: the furthest end still straight.
        let lo = i, hi = i + 8;
        while (hi < n && isStraight(i, hi)) { lo = hi; hi = i + (hi - i) * 2; }
        hi = Math.min(hi, n);
        if (hi === n && lo < n - 1 && isStraight(i, n - 1)) lo = n - 1;
        while (lo > i && hi - lo > 1) { const m = (lo + hi) >> 1; if (isStraight(i, m)) lo = m; else hi = m; }
        if (lo > i && dist(pts[i], pts[lo]) >= minLen) found.push([i, lo]);
    }
    found.sort((a, b) => dist(pts[b[0]], pts[b[1]]) - dist(pts[a[0]], pts[a[1]]));
    const taken: [number, number][] = [];
    for (let [i, j] of found) {
        for (const [a, b] of taken) {
            if (i >= a && i < b) i = b;
            if (j > a && j <= b) j = a;
        }
        if (j <= i || taken.some(([a, b]) => i < b && j > a) || dist(pts[i], pts[j]) < minLen) continue;
        taken.push([i, j]);
    }
    taken.sort((a, b) => a[0] - b[0]);
    // Short straights that follow one another with a slight turn are the facets
    // of a curve traced as a polygon, not sides of the drawing.
    const dir = ([a, b]: [number, number]) => unit(sub(pts[b], pts[a]));
    const facet = (p: [number, number], q: [number, number] | undefined) => !!q
        && Math.min(Math.abs(q[0] - p[1]), Math.abs(p[0] - q[1])) <= 8 && dot(dir(p), dir(q)) > Math.cos(Math.PI / 9);
    return taken.filter((p, k) => dist(pts[p[0]], pts[p[1]]) >= 3.5 * minLen || !(facet(p, taken[k - 1]) || facet(p, taken[k + 1])));
}

/** One run between corners: lines where it is straight, curves in between. */
function fitRun(run: Point[], tol: number, ends: { t1: Point; t2: Point } | null): Bez[] {
    const last = run.length - 1;
    const lines = straights(run, 0.35 * tol, 12 * tol).map(([i, j]) => {
        // The stretch reaches a little into the curves beside it; give that back.
        const trim = Math.min(Math.round(3 * tol / (dist(run[0], run[1]) || 1)), Math.floor((j - i) / 5));
        return [i === 0 ? 0 : i + trim, j === last ? last : j - trim] as [number, number];
    });
    const tangent = (i: number, dir: 1 | -1) => unit(sub(run[Math.min(last, Math.max(0, i + 3 * dir))], run[i]));
    const out: Bez[] = [];
    let at = 0, from = ends ? ends.t1 : null;
    for (const [i, j] of [...lines, [last, last] as [number, number]]) {
        const along = j > i ? unit(sub(run[j], run[i])) : null;
        if (i > at) {
            const t2 = along ? mul(along, -1) : ends ? ends.t2 : tangent(last, -1);
            out.push(...fit(run.slice(at, i + 1), from ?? tangent(at, 1), t2, tol));
        }
        if (along) { out.push([run[i], run[i], run[j], run[j]]); from = along; }
        at = j;
    }
    return out;
}

/** Every point of `a` has some point of `b` within r. Both densely sampled. */
function within(a: Point[], b: Point[], r: number): boolean {
    const grid = new Map<string, Point[]>();
    const cell = (v: number) => Math.floor(v / r);
    for (const p of b) { const k = `${cell(p.x)},${cell(p.y)}`; const g = grid.get(k); if (g) g.push(p); else grid.set(k, [p]); }
    return a.every(p => {
        for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
            if (grid.get(`${cell(p.x) + x},${cell(p.y) + y}`)?.some(q => dist(p, q) <= r)) return true;
        }
        return false;
    });
}

// ── Public ───────────────────────────────────────────────────────────────────

/** Simplifies one closed or open subpath (no arcs). Returns null to keep it as is. */
function simplifySubpath(own: ParsedNode[], closed: boolean, tol: number): ParsedNode[] | null {
    let real = own.filter(n => n.command !== 'Z');
    if (real.some(n => n.command === 'A') || real.length < 3) return null;
    if (closed && dist(real[real.length - 1].anchor, real[0].anchor) > 1e-6) {
        real = [...real, { index: 0, command: 'L', anchor: { ...real[0].anchor }, kind: 'anchor-corner' }];
    }
    const raw = sample(real, 0.5 * tol);
    // Even spacing: window sizes and smoothing then mean the same everywhere.
    const step = tol;
    const { pts, anchorAt } = respace(raw.pts, raw.anchorAt, step);
    const ring = closed ? pts.slice(0, -1) : pts; // a loop's last sample repeats the first
    if (ring.length < 8) return null;
    const w = 4 * tol;

    // Corners among the original anchors, by turn angle over the window.
    const anchors = [...new Set((closed ? anchorAt.slice(0, -1) : anchorAt).map(i => (closed ? i % ring.length : i)))];
    const angle = anchors.map(i => turnAngle(ring, i, w, closed));
    const corners = anchors.filter((i, k) => {
        if (!closed && (k === 0 || k === anchors.length - 1)) return true;
        if (angle[k] < CORNER || turnAngle(ring, i, w / 2, closed) < 0.8 * angle[k]) return false;
        // Local maximum within the window: one corner per turn, not a cluster.
        return anchors.every((j, m) => m === k || angle[m] < angle[k] || (angle[m] === angle[k] && m > k)
            || dist(ring[j], ring[i]) > w);
    }).sort((a, b) => a - b);

    const SIGMA = 2.5;
    const out: ParsedNode[] = [];
    const runs: Bez[][] = [];
    const smoothJoin = closed && corners.length === 0;
    if (smoothJoin) {
        // No corner to start from: start in the middle of the longest straight side.
        const soft = smooth(ring, SIGMA, true);
        const side = straights([...soft, ...soft.slice(0, soft.length >> 1)], 0.35 * tol, 12 * tol)
            .reduce<[number, number] | null>((a, b) => (!a || b[1] - b[0] > a[1] - a[0] ? b : a), null);
        const at = side ? ((side[0] + side[1]) >> 1) % soft.length : 0;
        const run = [...soft.slice(at), ...soft.slice(0, at + 1)];
        const t = unit(sub(run[2], run[run.length - 3]));
        runs.push(fitRun(run, tol, { t1: t, t2: mul(t, -1) }));
    } else if (closed) {
        for (let k = 0; k < corners.length; k++) {
            const a = corners[k], b = corners[(k + 1) % corners.length];
            const run = b > a ? ring.slice(a, b + 1) : [...ring.slice(a), ...ring.slice(0, b + 1)];
            runs.push(fitRun(smooth(run, SIGMA, false), tol, null));
        }
    } else {
        for (let k = 0; k + 1 < corners.length; k++) runs.push(fitRun(smooth(pts.slice(corners[k], corners[k + 1] + 1), SIGMA, false), tol, null));
    }
    const beziers = runs.flat();
    if (smoothJoin && beziers.length > 2 && isLine(beziers[0]) && isLine(beziers[beziers.length - 1])) {
        // The side we started in the middle of: one line, not two.
        const tail = beziers.pop()!, head = beziers.shift()!;
        beziers.push([tail[0], tail[0], head[3], head[3]]);
    }
    out.push({ index: 0, command: 'M', anchor: { ...beziers[0][0] }, kind: 'anchor-corner' });
    for (const c of beziers) {
        out.push(isLine(c)
            ? { index: 0, command: 'L', anchor: { ...c[3] }, kind: 'anchor-corner' }
            : { index: 0, command: 'C', cp1: c[1], cp2: c[2], anchor: { ...c[3] }, kind: 'anchor-corner' });
    }
    if (closed) {
        if (out.length > 2 && out[out.length - 1].command === 'L') out.pop(); // Z draws the closing line
        out.push({ index: 0, command: 'Z', anchor: { ...out[0].anchor }, kind: 'anchor-close' });
    }

    // Optical check both ways, and only accept fewer nodes.
    const before = own.filter(n => n.command !== 'Z').length;
    const after = out.filter(n => n.command !== 'Z').length;
    if (after >= before) return null;
    const drawn = out.filter(n => n.command !== 'Z');
    if (closed && dist(drawn[drawn.length - 1].anchor, drawn[0].anchor) > 1e-6) {
        drawn.push({ index: 0, command: 'L', anchor: { ...drawn[0].anchor }, kind: 'anchor-corner' });
    }
    const result = sample(drawn, 0.5 * tol).pts;
    const ok = within(result, raw.pts, 2 * tol) && within(raw.pts, result, 2 * tol);
    return ok ? out : null;
}

/**
 * Same drawing, fewer nodes. tol is the allowed deviation in path units
 * (about 1 unit on a 1024 canvas is invisible at pictogram sizes).
 * Returns the new d and how many nodes it saved (0 = unchanged).
 */
export function simplifyPath(d: string, tol = 1): { d: string; saved: number } {
    const nodes = parsePathToNodes(d);
    const out: ParsedNode[] = [];
    let saved = 0;
    for (const s of subpaths(nodes)) {
        const own = nodes.slice(s.start, s.end + 1);
        const simple = simplifySubpath(own, s.closed, tol);
        if (simple) saved += own.length - simple.length;
        out.push(...(simple ?? own));
    }
    if (saved <= 0) return { d, saved: 0 };
    out.forEach((n, i) => { n.index = i; });
    return { d: serializeNodesToPath(classifyAnchors(out)), saved };
}
