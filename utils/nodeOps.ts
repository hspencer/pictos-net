/**
 * Pure node operations for the path editor: move with handles, mirrored
 * handles, shape-preserving delete, insert at a point, explode, cut and
 * collinear-node optimisation. All take and return ParsedNode[] (absolute
 * coordinates, as parsePathToNodes gives them) and never mutate their input.
 */
import { classifyAnchors, insertNodeAtSegment, type ParsedNode, type Point } from './pathParser.ts';

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const len = (a: Point) => Math.hypot(a.x, a.y);
const dist = (a: Point, b: Point) => len(sub(a, b));
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

const clone = (nodes: ParsedNode[]): ParsedNode[] => nodes.map(n => ({
    ...n, anchor: { ...n.anchor }, cp1: n.cp1 && { ...n.cp1 }, cp2: n.cp2 && { ...n.cp2 },
}));
const finish = (nodes: ParsedNode[]): ParsedNode[] => {
    nodes.forEach((n, i) => { n.index = i; });
    return classifyAnchors(nodes);
};

export interface Subpath { start: number; end: number; closed: boolean }

/** Index ranges (end inclusive) of each subpath; a closed one ends with its Z node. */
export function subpaths(nodes: ParsedNode[]): Subpath[] {
    const out: Subpath[] = [];
    nodes.forEach((n, i) => {
        if (n.command === 'M' || out.length === 0) out.push({ start: i, end: i, closed: false });
        const s = out[out.length - 1];
        s.end = i;
        if (n.command === 'Z') s.closed = true;
    });
    return out;
}

const subpathOf = (nodes: ParsedNode[], i: number) => subpaths(nodes).find(s => i >= s.start && i <= s.end)!;

/** Index of the anchor a segment starts from (the node before it). */
const prevAnchor = (nodes: ParsedNode[], i: number) => (i > 0 && nodes[i].command !== 'M' ? i - 1 : -1);

/** Closed subpaths whose last anchor sits on the start: that pair is one point on screen. */
function closingTwin(nodes: ParsedNode[], i: number): number {
    const s = subpathOf(nodes, i);
    if (!s.closed || s.end - 1 <= s.start) return -1;
    const last = s.end - 1;
    if (dist(nodes[last].anchor, nodes[s.start].anchor) > 1e-6) return -1;
    return i === s.start ? last : i === last ? s.start : -1;
}

// ── Move ─────────────────────────────────────────────────────────────────────

/** Moves the selected anchors by d; each anchor carries the handles that meet at it. */
export function moveNodes(nodes: ParsedNode[], selected: Iterable<number>, d: Point): ParsedNode[] {
    const sel = new Set<number>();
    for (const i of selected) {
        if (!nodes[i] || nodes[i].command === 'Z') continue;
        sel.add(i);
        const twin = closingTwin(nodes, i);
        if (twin >= 0) sel.add(twin);
    }
    const out = clone(nodes);
    out.forEach((n, j) => {
        if (n.command === 'Z') return;
        if (sel.has(j)) n.anchor = add(n.anchor, d);
        const p = prevAnchor(nodes, j);
        if (n.command === 'C') {
            if (sel.has(j) && n.cp2) n.cp2 = add(n.cp2, d);
            if (p >= 0 && sel.has(p) && n.cp1) n.cp1 = add(n.cp1, d);
        } else if (n.command === 'Q' && sel.has(j) && p >= 0 && sel.has(p) && n.cp1) {
            n.cp1 = n.cp2 = add(n.cp1, d);
        }
    });
    for (const s of subpaths(out)) if (s.closed) out[s.end].anchor = { ...out[s.start].anchor };
    return finish(out);
}

// ── Handles ──────────────────────────────────────────────────────────────────

/**
 * Sets one handle (node j's cp1 or cp2) to p. With mirror, the handle on the
 * other side of the same anchor turns to stay collinear, keeping its length.
 */
export function dragHandle(nodes: ParsedNode[], j: number, which: 'cp1' | 'cp2', p: Point, mirror: boolean): ParsedNode[] {
    const out = clone(nodes);
    const n = out[j];
    if (!n) return out;
    if (n.command === 'Q') { n.cp1 = { ...p }; n.cp2 = { ...p }; return finish(out); }
    n[which] = { ...p };
    if (mirror) {
        const a = which === 'cp2' ? j : prevAnchor(out, j);
        const partner = which === 'cp2' ? out[j + 1] : out[a];
        const key = which === 'cp2' ? 'cp1' : 'cp2';
        const h = partner && partner.command === 'C' ? partner[key] : undefined;
        if (a >= 0 && h) {
            const A = out[a].anchor;
            const dir = sub(A, p), l = len(dir);
            if (l > 1e-9) partner[key] = add(A, mul(dir, dist(h, A) / l));
        }
    }
    return finish(out);
}

// ── Delete ───────────────────────────────────────────────────────────────────

const qToC = (p0: Point, n: ParsedNode): ParsedNode => ({
    ...n, command: 'C', cp1: lerp(p0, n.cp1!, 2 / 3), cp2: lerp(n.anchor, n.cp1!, 2 / 3),
});

function deleteOne(nodes: ParsedNode[], i: number): ParsedNode[] {
    const n = nodes[i];
    if (!n || n.command === 'Z') return nodes;
    const s = subpathOf(nodes, i);
    let out = [...nodes];
    if (n.command === 'M') {
        const next = out[i + 1];
        if (next && next.command !== 'M' && next.command !== 'Z') {
            out[i + 1] = { ...next, command: 'M', cp1: undefined, cp2: undefined };
        }
        out.splice(i, 1);
    } else {
        const p = prevAnchor(out, i);
        let next = out[i + 1];
        if (p >= 0 && next && ['L', 'C', 'Q'].includes(next.command)) {
            const P0 = out[p].anchor, P3 = next.anchor;
            const cur = n.command === 'Q' ? qToC(P0, n) : n;
            if (next.command === 'Q') next = qToC(n.anchor, next);
            if (cur.command === 'C' || next.command === 'C') {
                // One cubic keeping both outer tangents; handles stretch with the span they now cover.
                const L1 = dist(P0, n.anchor) || 1, L2 = dist(n.anchor, P3) || 1, k = (L1 + L2);
                const cp1 = cur.command === 'C' ? add(P0, mul(sub(cur.cp1!, P0), Math.min(3, k / L1))) : lerp(P0, P3, 1 / 3);
                const cp2 = next.command === 'C' ? add(P3, mul(sub(next.cp2!, P3), Math.min(3, k / L2))) : lerp(P3, P0, 1 / 3);
                out[i + 1] = { ...next, command: 'C', cp1, cp2 };
            }
        }
        out.splice(i, 1);
    }
    // A subpath left with a single anchor draws nothing: drop it.
    const anchors = out.slice(s.start, s.end).filter(x => x.command !== 'Z').length;
    if (anchors < 2) out.splice(s.start, s.end - s.start);
    return out;
}

/** Deletes anchors so the curve on each side keeps its shape as far as one segment can. */
export function deleteNodes(nodes: ParsedNode[], indices: Iterable<number>): ParsedNode[] {
    let out = clone(nodes);
    for (const i of [...new Set(indices)].sort((a, b) => b - a)) out = deleteOne(out, i);
    return finish(out);
}

// ── Insert ───────────────────────────────────────────────────────────────────

export function pointOn(p0: Point, n: ParsedNode, t: number): Point {
    if (n.command === 'C' && n.cp1 && n.cp2) {
        const u = 1 - t;
        return add(add(mul(p0, u * u * u), mul(n.cp1, 3 * u * u * t)), add(mul(n.cp2, 3 * u * t * t), mul(n.anchor, t * t * t)));
    }
    if (n.command === 'Q' && n.cp1) {
        const u = 1 - t;
        return add(add(mul(p0, u * u), mul(n.cp1, 2 * u * t)), mul(n.anchor, t * t));
    }
    return lerp(p0, n.anchor, t);
}

/** Parameter t of the point on segment j (the one ending at node j) closest to pt. */
export function nearestT(nodes: ParsedNode[], j: number, pt: Point): number {
    const p = prevAnchor(nodes, j);
    if (p < 0) return 0.5;
    const p0 = nodes[p].anchor, n = nodes[j];
    let best = 0.5, bestD = Infinity;
    const scan = (from: number, to: number, steps: number) => {
        for (let k = 0; k <= steps; k++) {
            const t = from + (to - from) * k / steps;
            const d = dist(pointOn(p0, n, t), pt);
            if (d < bestD) { bestD = d; best = t; }
        }
    };
    scan(0, 1, 64);
    scan(Math.max(0, best - 1 / 64), Math.min(1, best + 1 / 64), 32);
    return Math.min(0.98, Math.max(0.02, best));
}

/** Splits segment j at t without changing the drawing; returns the nodes and the new anchor's index. */
export function insertNode(nodes: ParsedNode[], j: number, t: number): { nodes: ParsedNode[]; index: number } {
    const p = prevAnchor(nodes, j);
    if (p < 0 || nodes[j].command === 'A') return { nodes, index: -1 };
    let out = clone(nodes);
    if (out[j].command === 'Z') {
        out.splice(j, 0, { index: 0, command: 'L', anchor: lerp(out[p].anchor, out[j].anchor, t), kind: 'anchor-corner' });
        return { nodes: finish(out), index: j };
    }
    if (out[j].command === 'Q') out[j] = qToC(out[p].anchor, out[j]);
    out = insertNodeAtSegment(out, p, t);
    return { nodes: finish(out), index: j };
}

// ── Explode and cut ──────────────────────────────────────────────────────────

const polygon = (nodes: ParsedNode[]) => nodes.filter(n => n.command !== 'Z').map(n => n.anchor);
const area = (pts: Point[]) => Math.abs(pts.reduce((s, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return s + p.x * q.y - q.x * p.y;
}, 0)) / 2;
function inside(pt: Point, poly: Point[]): boolean {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
}

/**
 * One piece per outer subpath. A closed subpath inside an odd number of others
 * is a hole and travels with its smallest container, so letters like "o" survive.
 */
export function explode(nodes: ParsedNode[]): ParsedNode[][] {
    const parts = subpaths(nodes).map(s => ({ ...s, nodes: nodes.slice(s.start, s.end + 1) }));
    const polys = parts.map(p => polygon(p.nodes));
    const containers = parts.map((p, i) => p.closed
        ? parts.map((_, j) => j).filter(j => j !== i && parts[j].closed && inside(polys[i][0], polys[j]))
        : []);
    const owner = parts.map((_, i) => {
        if (containers[i].length % 2 === 0) return i;
        return containers[i].reduce((a, b) => (area(polys[a]) <= area(polys[b]) ? a : b));
    });
    const pieces = new Map<number, ParsedNode[]>();
    parts.forEach((p, i) => {
        let o = owner[i];
        while (owner[o] !== o) o = owner[o];
        pieces.set(o, [...(pieces.get(o) ?? []), ...p.nodes]);
    });
    return [...pieces.values()].map(ns => finish(clone(ns)));
}

/**
 * Cuts at the selected anchors. Two anchors on a closed subpath: a straight cut
 * between them makes two closed shapes. Anchors on an open subpath: it breaks
 * there into open pieces. The first piece keeps the path's other subpaths.
 * Returns null when the selection does not describe a cut.
 */
export function cutAtNodes(nodes: ParsedNode[], selected: number[]): ParsedNode[][] | null {
    const sel = [...new Set(selected)].filter(i => nodes[i] && nodes[i].command !== 'Z').sort((a, b) => a - b);
    if (sel.length === 0) return null;
    const s = subpathOf(nodes, sel[0]);
    if (sel.some(i => i < s.start || i > s.end)) return null;
    const rest = [...nodes.slice(0, s.start), ...nodes.slice(s.end + 1)];
    const own = clone(nodes.slice(s.start, s.end + 1));
    const local = sel.map(i => i - s.start);
    let pieces: ParsedNode[][];

    if (s.closed) {
        if (local.length !== 2) return null;
        const real = own.filter(n => n.command !== 'Z');
        const dup = real.length > 2 && dist(real[real.length - 1].anchor, real[0].anchor) < 1e-6;
        // Cyclic list: seg[k] arrives at anchor k; seg[0] is the closing segment.
        const count = dup ? real.length - 1 : real.length;
        const seg = (k: number): ParsedNode => k === 0
            ? (dup ? real[real.length - 1] : { index: 0, command: 'L', anchor: real[0].anchor, kind: 'anchor-corner' })
            : real[k];
        const at = (i: number) => (dup && i === real.length - 1 ? 0 : i);
        const [a, b] = local.map(at);
        if (a === b) return null;
        const piece = (from: number, to: number): ParsedNode[] => {
            const out: ParsedNode[] = [{ index: 0, command: 'M', anchor: { ...seg(from).anchor }, kind: 'anchor-corner' }];
            for (let k = (from + 1) % count; ; k = (k + 1) % count) {
                out.push({ ...seg(k) });
                if (k === to) break;
            }
            out.push({ index: 0, command: 'Z', anchor: { ...seg(from).anchor }, kind: 'anchor-close' });
            return out;
        };
        pieces = [piece(a, b), piece(b, a)];
    } else {
        const cuts = local.filter(i => i > 0 && i < own.length - 1);
        if (cuts.length === 0) return null;
        pieces = [];
        let from = 0;
        for (const c of [...cuts, own.length - 1]) {
            const part = own.slice(from, c + 1).map(n => ({ ...n }));
            part[0] = { ...part[0], command: 'M', cp1: undefined, cp2: undefined };
            pieces.push(part);
            from = c;
        }
    }
    pieces[0] = [...rest.slice(0, s.start), ...pieces[0], ...rest.slice(s.start)];
    return pieces.map(p => finish(clone(p)));
}

// ── Optimise ─────────────────────────────────────────────────────────────────

/** Distance from p to segment ab, and where along it p projects (0..1). */
function toSegment(p: Point, a: Point, b: Point): { d: number; t: number } {
    const ab = sub(b, a), l2 = ab.x * ab.x + ab.y * ab.y;
    if (l2 < 1e-12) return { d: dist(p, a), t: 0 };
    const t = ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2;
    return { d: dist(p, lerp(a, b, Math.min(1, Math.max(0, t)))), t };
}

const straight = (p0: Point, n: ParsedNode, tol: number) => n.command === 'L'
    || (n.command === 'C' && !!n.cp1 && !!n.cp2 && toSegment(n.cp1, p0, n.anchor).d <= tol && toSegment(n.cp2, p0, n.anchor).d <= tol);

/** A subpath as a list of anchors, each with the segment that arrives at it. */
interface Entry { node: ParsedNode; between: Point[] }

/**
 * Removes anchors that change nothing visible: repeated points and anchors in
 * the middle of a straight run. A run collapses only while every anchor already
 * removed from it stays within tol units of the new straight line, so long
 * nearly-straight runs cannot drift. Closed subpaths are treated as a loop, so
 * the start point goes too when it sits mid-edge.
 */
export function removeCollinear(nodes: ParsedNode[], tol = 0.5): { nodes: ParsedNode[]; removed: number } {
    let removed = 0;
    const out: ParsedNode[] = [];
    for (const s of subpaths(nodes)) {
        const own = clone(nodes.slice(s.start, s.end + 1));
        const real = own.filter(n => n.command !== 'Z');
        const closed = s.closed && real.length >= 3;
        let entries: Entry[];
        if (closed) {
            const dup = dist(real[real.length - 1].anchor, real[0].anchor) < 1e-6;
            const closing: ParsedNode = dup ? real[real.length - 1] : { index: 0, command: 'L', anchor: { ...real[0].anchor }, kind: 'anchor-corner' };
            entries = [{ node: closing, between: [] }, ...real.slice(1, dup ? -1 : undefined).map(node => ({ node, between: [] }))];
        } else {
            entries = real.map(node => ({ node, between: [] }));
        }
        const before = entries.length;
        let changed = true;
        while (changed && entries.length > (closed ? 3 : 2)) {
            changed = false;
            const n = entries.length;
            for (let k = closed ? 0 : 1; k < (closed ? n : n - 1); k++) {
                const prev = entries[(k - 1 + n) % n], cur = entries[k], nxt = entries[(k + 1) % n];
                const P0 = prev.node.anchor, P1 = cur.node.anchor, P2 = nxt.node.anchor;
                const zero = dist(P0, P1) < 1e-3 && straight(P0, cur.node, 1e-3);
                if (!zero) {
                    if (!straight(P0, cur.node, tol) || !straight(P1, nxt.node, tol)) continue;
                    const pts = [...cur.between, P1, ...nxt.between];
                    if (toSegment(P1, P0, P2).t <= 0 || toSegment(P1, P0, P2).t >= 1) continue;
                    if (pts.some(p => toSegment(p, P0, P2).d > tol)) continue;
                    nxt.node = { ...nxt.node, command: 'L', cp1: undefined, cp2: undefined };
                    nxt.between = pts;
                }
                entries.splice(k, 1);
                changed = true;
                break;
            }
        }
        removed += before - entries.length;
        if (closed) {
            const [first, ...rest] = entries;
            out.push({ index: 0, command: 'M', anchor: { ...first.node.anchor }, kind: 'anchor-corner' });
            out.push(...rest.map(e => e.node));
            if (first.node.command !== 'L') out.push(first.node);
            out.push({ index: 0, command: 'Z', anchor: { ...first.node.anchor }, kind: 'anchor-close' });
        } else {
            out.push(...entries.map(e => e.node));
            if (s.closed) out.push(own[own.length - 1]);
        }
    }
    return { nodes: finish(out), removed };
}

// ── Smooth / corner ──────────────────────────────────────────────────────────

/**
 * Smooth: the handles at each anchor line up along the direction from its
 * previous to its next anchor, a third of each neighbouring span long (straight
 * neighbours become curves). Corner: both handles retract into the anchor.
 */
export function setSmooth(nodes: ParsedNode[], indices: Iterable<number>, smooth: boolean): ParsedNode[] {
    const out = clone(nodes);
    for (const i of indices) {
        const n = out[i];
        if (!n || n.command === 'Z' || n.command === 'A') continue;
        const p = prevAnchor(out, i);
        const next = out[i + 1] && ['L', 'C', 'Q'].includes(out[i + 1].command) ? out[i + 1] : undefined;
        const A = n.anchor;
        if (!smooth) {
            if (n.command === 'C') n.cp2 = { ...A };
            if (next?.command === 'C') next.cp1 = { ...A };
            continue;
        }
        const from = p >= 0 ? out[p].anchor : A;
        const to = next ? next.anchor : A;
        const dir = sub(to, from), l = len(dir);
        if (l < 1e-9) continue;
        const u = mul(dir, 1 / l);
        if (p >= 0) {
            const P0 = out[p].anchor;
            if (n.command === 'Q') Object.assign(n, qToC(P0, n));
            if (n.command === 'L') { n.command = 'C'; n.cp1 = lerp(P0, A, 1 / 3); }
            n.cp2 = sub(A, mul(u, dist(P0, A) / 3));
        }
        if (next) {
            if (next.command === 'Q') Object.assign(next, qToC(A, next));
            if (next.command === 'L') { next.command = 'C'; next.cp2 = lerp(next.anchor, A, 1 / 3); }
            next.cp1 = add(A, mul(u, dist(A, next.anchor) / 3));
        }
    }
    return finish(out);
}
