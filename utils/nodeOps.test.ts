/**
 * Tests for the path editor's node operations (nodeOps).
 * Run with: npm test (node --test with type stripping).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePathToNodes, serializeNodesToPath } from './pathParser.ts';
import { moveNodes, dragHandle, deleteNodes, insertNode, nearestT, explode, cutAtNodes, removeCollinear, setSmooth } from './nodeOps.ts';

const d = (s: string) => parsePathToNodes(s);
const str = (n: ReturnType<typeof d>) => serializeNodesToPath(n);

test('anchors are classified by the handles that meet at them', () => {
    const n = d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0');
    assert.equal(n[1].kind, 'anchor-smooth');
    assert.equal(n[0].kind, 'anchor-asymm');
    assert.equal(d('M0,0 L10,0 L10,10')[1].kind, 'anchor-corner');
});

test('moving an anchor carries the handles that meet at it, and its closing twin', () => {
    const n = moveNodes(d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0'), [1], { x: 5, y: 0 });
    assert.equal(str(n), 'M0,0 C0,10 15,20 25,20 C35,20 40,10 40,0');
    const closed = moveNodes(d('M0,0 L10,0 L10,10 L0,0 Z'), [0], { x: 1, y: 1 });
    assert.equal(str(closed), 'M1,1 L10,0 L10,10 L1,1 Z');
});

test('dragging a smooth handle turns the opposite one, keeping its length', () => {
    const n = dragHandle(d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0'), 1, 'cp2', { x: 20, y: 10 }, true);
    assert.deepEqual(n[2].cp1, { x: 20, y: 30 });
    const free = dragHandle(d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0'), 1, 'cp2', { x: 20, y: 10 }, false);
    assert.deepEqual(free[2].cp1, { x: 30, y: 20 });
});

test('deleting an anchor between curves keeps one curve with the outer tangents', () => {
    const n = deleteNodes(d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0'), [1]);
    assert.equal(n.length, 2);
    assert.equal(n[1].command, 'C');
    assert.equal(n[1].cp1!.x, 0);
    assert.equal(n[1].cp2!.x, 40);
    assert.equal(str(deleteNodes(d('M0,0 L10,0 L10,10 Z'), [1])), 'M0,0 L10,10 Z');
});

test('deleting the start anchor promotes the next one; a lone anchor disappears', () => {
    assert.equal(str(deleteNodes(d('M0,0 L10,0 L10,10 Z'), [0])), 'M10,0 L10,10 Z');
    assert.equal(str(deleteNodes(d('M0,0 L10,0 M50,50 L60,60'), [3])), 'M0,0 L10,0');
});

test('inserting at the clicked point splits the segment without changing the drawing', () => {
    const base = d('M0,0 L10,0 L10,10 Z');
    const t = nearestT(base, 1, { x: 3, y: 1 });
    const { nodes, index } = insertNode(base, 1, t);
    assert.equal(index, 1);
    assert.ok(Math.abs(nodes[1].anchor.x - 3) < 0.05 && nodes[1].anchor.y === 0);
    const closing = insertNode(base, 3, 0.5);
    assert.equal(str(closing.nodes), 'M0,0 L10,0 L10,10 L5,5 Z');
});

test('explode keeps holes with their container and separates the rest', () => {
    const pieces = explode(d('M0,0 L100,0 L100,100 L0,100 Z M40,40 L60,40 L60,60 L40,60 Z M200,0 L210,0 L210,10 Z'));
    assert.equal(pieces.length, 2);
    assert.equal(pieces[0].filter(n => n.command === 'M').length, 2);
    assert.equal(pieces[1].filter(n => n.command === 'M').length, 1);
});

test('two anchors of a closed shape cut it into two closed shapes', () => {
    const pieces = cutAtNodes(d('M0,0 L10,0 L10,10 L0,10 Z'), [0, 2])!;
    assert.equal(str(pieces[0]), 'M0,0 L10,0 L10,10 Z');
    assert.equal(str(pieces[1]), 'M10,10 L0,10 L0,0 Z');
    const open = cutAtNodes(d('M0,0 L10,0 L20,0 L30,5'), [2])!;
    assert.deepEqual(open.map(str), ['M0,0 L10,0 L20,0', 'M20,0 L30,5']);
    assert.equal(cutAtNodes(d('M0,0 L10,0 L10,10 Z'), [1]), null);
});

test('optimise removes collinear and repeated anchors and nothing else', () => {
    const r = removeCollinear(d('M0,0 L5,0 L10,0 L10,0 L10,10 C10,10 0,10 0,10 Z'));
    assert.equal(r.removed, 2);
    assert.equal(str(r.nodes), 'M0,0 L10,0 L10,10 C10,10 0,10 0,10 Z');
    const curve = d('M0,0 C0,10 10,20 20,20 C30,20 40,10 40,0');
    assert.equal(removeCollinear(curve).removed, 0);
    const straightC = removeCollinear(d('M0,0 C3,0 7,0 10,0 L20,0'));
    assert.equal(str(straightC.nodes), 'M0,0 L20,0');
});

test('smooth lines the handles up through the anchor; corner retracts them', () => {
    const smooth = setSmooth(d('M0,0 L10,10 L20,0'), [1], true);
    assert.equal(smooth[1].kind, 'anchor-smooth');
    assert.equal(smooth[1].cp2!.y, 10);
    assert.equal(smooth[2].cp1!.y, 10);
    const corner = setSmooth(smooth, [1], false);
    assert.equal(corner[1].kind, 'anchor-corner');
});

test('optimise removes a start point that sits mid-edge and cannot drift along a gentle arc', () => {
    const r = removeCollinear(d('M50,0 L100,0 L100,100 L0,100 L0,0 Z'));
    assert.equal(r.removed, 1);
    assert.equal(r.nodes.filter(n => n.command !== 'Z').length, 4);
    // 20 points on a very flat arc: each one alone is within tol of its neighbours' chord, the whole run is not.
    const arc = Array.from({ length: 21 }, (_, i) => `${i * 10},${(0.02 * (i - 10) ** 2).toFixed(3)}`);
    const flat = removeCollinear(d('M' + arc.join(' L')), 0.5);
    const kept = flat.nodes;
    for (let i = 0; i <= 20; i++) {
        const x = i * 10, y = 0.02 * (i - 10) ** 2;
        const seg = kept.findIndex(n => n.anchor.x >= x);
        const a = kept[Math.max(0, seg - 1)].anchor, b = kept[seg].anchor;
        const yy = a.x === b.x ? a.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
        assert.ok(Math.abs(yy - y) <= 0.5 + 1e-9, `point ${i} drifted ${Math.abs(yy - y)}`);
    }
    assert.ok(flat.removed > 5);
});
