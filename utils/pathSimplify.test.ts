/**
 * Tests for the shape-preserving simplify (pathSimplify).
 * Run with: npm test (node --test with type stripping).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePathToNodes } from './pathParser.ts';
import { simplifyPath } from './pathSimplify.ts';

const anchors = (d: string) => parsePathToNodes(d).filter(n => n.command !== 'Z');
const poly = (pts: number[][], close = true) => 'M' + pts.map(p => p.map(v => v.toFixed(2)).join(',')).join(' L') + (close ? ' Z' : '');

test('a traced square keeps its four sharp corners and straight sides', () => {
    const pts: number[][] = [];
    for (let i = 0; i < 20; i++) pts.push([i * 10, 0]);
    for (let i = 0; i < 20; i++) pts.push([200, i * 10]);
    for (let i = 0; i < 20; i++) pts.push([200 - i * 10, 200]);
    for (let i = 0; i < 20; i++) pts.push([0, 200 - i * 10]);
    const { d } = simplifyPath(poly(pts));
    const a = anchors(d);
    assert.equal(a.length, 4);
    for (const c of [[0, 0], [200, 0], [200, 200], [0, 200]]) assert.ok(a.some(n => n.anchor.x === c[0] && n.anchor.y === c[1]), `corner ${c}`);
    assert.ok(parsePathToNodes(d).every(n => n.command !== 'C'));
});

test('a traced circle becomes a few smooth curves on the same outline', () => {
    const pts = Array.from({ length: 96 }, (_, k) => [512 + 200 * Math.cos(k * Math.PI / 48), 512 + 200 * Math.sin(k * Math.PI / 48)]);
    const { d, saved } = simplifyPath(poly(pts), 1);
    const nodes = parsePathToNodes(d);
    assert.ok(saved > 80, `saved ${saved}`);
    assert.ok(nodes.filter(n => n.kind === 'anchor-asymm').length <= 1, 'no corners on a circle');
    for (const n of nodes) if (n.command !== 'Z') assert.ok(Math.abs(Math.hypot(n.anchor.x - 512, n.anchor.y - 512) - 200) < 2);
});

test('a half disc keeps the two corners where the arc meets the straight edge', () => {
    const pts = Array.from({ length: 33 }, (_, k) => [300 + 200 * Math.cos(Math.PI * k / 32), 300 - 200 * Math.sin(Math.PI * k / 32)]);
    const { d } = simplifyPath(poly(pts), 1);
    const a = anchors(d);
    assert.ok(a.some(n => Math.abs(n.anchor.x - 500) < 1e-6 && Math.abs(n.anchor.y - 300) < 1e-6));
    assert.ok(a.some(n => Math.abs(n.anchor.x - 100) < 1e-6 && Math.abs(n.anchor.y - 300) < 1e-6));
    assert.ok(a.length < 12);
});

test('clean Bézier drawings are left as they are', () => {
    const circle = 'M100,50 C100,77.6 77.6,100 50,100 C22.4,100 0,77.6 0,50 C0,22.4 22.4,0 50,0 C77.6,0 100,22.4 100,50 Z';
    assert.equal(simplifyPath(circle, 0.5).saved, 0);
    assert.equal(simplifyPath(circle, 0.5).d, circle);
});

test('a serrated rounded bar keeps straight sides and round ends', () => {
    const pts: number[][] = [];
    const cap = (cx: number, from: number) => { for (let a = from; a <= from + 180; a += 12) pts.push([cx + 6 * Math.cos(a * Math.PI / 180), 106 + 6 * Math.sin(a * Math.PI / 180)]); };
    for (let x = 106; x <= 154; x++) pts.push([x, 100 + (x % 5 === 0 ? 0.4 : 0)]);
    cap(154, -90);
    for (let x = 154; x >= 106; x--) pts.push([x, 112 - (x % 7 === 0 ? 0.4 : 0)]);
    cap(106, 90);
    const nodes = parsePathToNodes(simplifyPath(poly(pts), 1).d).filter(n => n.command !== 'Z');
    assert.ok(nodes.length <= 8, `${nodes.length} nodes`);
    assert.ok(nodes.some(n => n.command === 'L') && nodes.some(n => n.command === 'C'), 'lines and curves');
});
