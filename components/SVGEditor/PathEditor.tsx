/**
 * PathEditor — node editing overlay for one path, polygon, polyline or line.
 * Sits inside the viewport transform div, parallel to BoundingBox.
 *
 * Follows the usual vector-editor conventions:
 * - click an anchor selects it, Shift+click toggles, drag on empty space marquees
 *   (Shift adds); dragging moves every selected anchor with its handles
 * - click a segment selects its two anchors; double-click it inserts an anchor there
 * - double-click an anchor toggles smooth/corner
 * - smooth handles move in mirror; Alt breaks the symmetry; Shift snaps to 45°
 * - Delete/Backspace deletes, arrows nudge (Shift ×10), Cmd/Ctrl+A selects all,
 *   Escape clears the selection (a second Escape leaves), Enter leaves
 * Pure geometry lives in utils/nodeOps.ts.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSVGEditorStore } from '../../stores/svgEditorStore';
import { useTranslation } from '../../hooks/useTranslation';
import {
    parsePathToNodes,
    parsePolygonToNodes,
    parseLineToNodes,
    serializeNodesToPath,
    serializeNodesToPolygon,
    serializeNodesToLine,
    type ParsedNode,
    type Point,
} from '../../utils/pathParser';
import { deleteNodes, dragHandle, insertNode, moveNodes, nearestT } from '../../utils/nodeOps';

interface PathEditorProps {
    svgElement: SVGSVGElement;
    elementId: string;
}

// Screen-pixel sizes (converted to viewBox units at render time)
const ANCHOR_SIZE = 9;
const HANDLE_SIZE = 7;
const HIT_SIZE = 18;
const DRAG_THRESHOLD = 3;

const ANCHOR_FILL = '#ffffff';
const ANCHOR_STROKE = '#4f46e5';           // indigo-600
const SELECTED_FILL = '#4f46e5';
const SELECTED_STROKE = '#ffffff';
const HANDLE_FILL = '#ffffff';
const HANDLE_STROKE = '#6366f1';           // indigo-500
const OUTLINE = '#6366f1';
const HOVER_OUTLINE = '#f59e0b';           // amber-500
const DELETE_RING = '#ef4444';

function readNodes(svgDocument: string, elementId: string): ParsedNode[] {
    const el = new DOMParser().parseFromString(svgDocument, 'image/svg+xml').getElementById(elementId);
    if (!el) return [];
    const tag = el.tagName.toLowerCase();
    if (tag === 'path') return parsePathToNodes(el.getAttribute('d') ?? '');
    if (tag === 'polygon' || tag === 'polyline') return parsePolygonToNodes(el.getAttribute('points') ?? '');
    if (tag === 'line') {
        const n = (a: string) => parseFloat(el.getAttribute(a) || '0');
        return parseLineToNodes(n('x1'), n('y1'), n('x2'), n('y2'));
    }
    return [];
}

/** Snaps a vector to the nearest multiple of 45°, keeping its length. */
function snap45(v: Point): Point {
    const l = Math.hypot(v.x, v.y);
    const a = Math.round(Math.atan2(v.y, v.x) / (Math.PI / 4)) * (Math.PI / 4);
    return { x: Math.cos(a) * l, y: Math.sin(a) * l };
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement
    && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

type Drag =
    | { type: 'anchors'; base: ParsedNode[]; start: Point; client: Point; clicked: number; collapseOnClick: boolean; moved: boolean }
    | { type: 'handle'; base: ParsedNode[]; start: Point; client: Point; node: number; which: 'cp1' | 'cp2'; origin: Point; anchor: Point; smooth: boolean; moved: boolean };

export default function PathEditor({ svgElement, elementId }: PathEditorProps) {
    const { t } = useTranslation();
    const svgDocument = useSVGEditorStore(s => s.svgDocument);
    const updatePathData = useSVGEditorStore(s => s.updatePathData);
    const selectedNodeIndices = useSVGEditorStore(s => s.selectedNodeIndices);
    const setSelectedNodes = useSVGEditorStore(s => s.setSelectedNodes);
    const toggleNodeSmooth = useSVGEditorStore(s => s.toggleNodeSmooth);
    const exitPathEditMode = useSVGEditorStore(s => s.exitPathEditMode);
    const pathEditMode = useSVGEditorStore(s => s.pathEditMode);
    const pathEditTool = useSVGEditorStore(s => s.pathEditTool);
    const zoom = useSVGEditorStore(s => s.viewport.zoom);

    const [nodes, setNodes] = useState<ParsedNode[]>([]);
    const nodesRef = useRef<ParsedNode[]>([]);
    const [hoverNode, setHoverNode] = useState<number | null>(null);
    const [hoverSeg, setHoverSeg] = useState<number | null>(null);
    const [drag, setDrag] = useState<Drag | null>(null);
    const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number; additive: boolean } | null>(null);
    const overlayRef = useRef<SVGSVGElement>(null);

    const selected = useMemo(() => new Set(selectedNodeIndices), [selectedNodeIndices]);
    const isLine = pathEditMode?.elementType === 'line';

    const show = useCallback((next: ParsedNode[]) => { nodesRef.current = next; setNodes(next); }, []);

    // Re-read the element whenever the document changes (edits, undo, redo).
    useEffect(() => {
        const next = svgDocument ? readNodes(svgDocument, elementId) : [];
        show(next);
        const valid = selectedNodeIndices.filter(i => next[i] && next[i].command !== 'Z');
        if (valid.length !== selectedNodeIndices.length) setSelectedNodes(valid);
    }, [svgDocument, elementId]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Coordinates ──────────────────────────────────────────────────────────

    const element = () => svgElement.getElementById(elementId) as SVGGraphicsElement | null;

    /** Screen → element-local coordinates. */
    const toLocal = useCallback((x: number, y: number): Point => {
        const m = element()?.getScreenCTM?.() ?? svgElement.getScreenCTM();
        if (!m) return { x, y };
        const i = m.inverse();
        return { x: i.a * x + i.c * y + i.e, y: i.b * x + i.d * y + i.f };
    }, [svgElement, elementId]); // eslint-disable-line react-hooks/exhaustive-deps

    /** Element-local → overlay (root viewBox) coordinates. */
    const toOverlay = useCallback((p: Point): Point => {
        const m = element()?.getCTM?.();
        if (!m) return p;
        return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
    }, [svgElement, elementId]); // eslint-disable-line react-hooks/exhaustive-deps

    /** A step in root units → the same step in element-local units. */
    const rootStepToLocal = useCallback((dx: number, dy: number): Point => {
        const m = element()?.getCTM?.();
        if (!m) return { x: dx, y: dy };
        const det = m.a * m.d - m.b * m.c || 1;
        return { x: (m.d * dx - m.c * dy) / det, y: (-m.b * dx + m.a * dy) / det };
    }, [svgElement, elementId]); // eslint-disable-line react-hooks/exhaustive-deps

    const commit = useCallback((next: ParsedNode[]) => {
        const type = pathEditMode?.elementType;
        if (type === 'path') updatePathData(elementId, serializeNodesToPath(next));
        else if (type === 'polygon' || type === 'polyline') updatePathData(elementId, serializeNodesToPolygon(next));
        else if (type === 'line') updatePathData(elementId, serializeNodesToLine(next));
    }, [pathEditMode, elementId, updatePathData]);

    const removeNodes = useCallback((indices: number[]) => {
        if (isLine || indices.length === 0) return;
        commit(deleteNodes(nodesRef.current, indices));
        setSelectedNodes([]);
    }, [isLine, commit, setSelectedNodes]);

    const insertAt = useCallback((segment: number, clientX: number, clientY: number) => {
        if (isLine) return;
        const current = nodesRef.current;
        const { nodes: next, index } = insertNode(current, segment, nearestT(current, segment, toLocal(clientX, clientY)));
        if (index < 0) return;
        commit(next);
        setSelectedNodes([index]);
    }, [isLine, toLocal, commit, setSelectedNodes]);

    // ── Keyboard ─────────────────────────────────────────────────────────────

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTyping(e.target) || drag) return;
            const sel = useSVGEditorStore.getState().selectedNodeIndices;
            const mod = e.metaKey || e.ctrlKey;
            let handled = true;
            if (e.key === 'Delete' || e.key === 'Backspace') {
                removeNodes(sel);
            } else if (e.key.startsWith('Arrow') && sel.length > 0 && !mod) {
                const step = e.shiftKey ? 10 : 1;
                const v = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
                if (!v) return;
                commit(moveNodes(nodesRef.current, sel, rootStepToLocal(v[0], v[1])));
            } else if (mod && e.key.toLowerCase() === 'a') {
                setSelectedNodes(nodesRef.current.filter(n => n.command !== 'Z').map(n => n.index));
            } else if (e.key === 'Escape' && sel.length > 0) {
                setSelectedNodes([]);
            } else if (e.key === 'Enter') {
                exitPathEditMode();
            } else {
                handled = false;
            }
            if (handled) { e.preventDefault(); e.stopPropagation(); }
        };
        // Capture on window runs before the canvas' document listener, so a
        // handled key never also reaches the whole-object shortcuts.
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [drag, removeNodes, commit, rootStepToLocal, setSelectedNodes, exitPathEditMode]);

    // ── Pointer: anchors and handles ─────────────────────────────────────────

    const onAnchorDown = (e: React.MouseEvent, i: number) => {
        e.stopPropagation();
        e.preventDefault();
        if (e.button !== 0) return;
        if (pathEditTool === 'delete') { removeNodes([i]); return; }
        if (e.shiftKey) {
            const next = new Set(selected);
            if (next.has(i)) next.delete(i); else next.add(i);
            setSelectedNodes([...next].sort((a, b) => a - b));
            return;
        }
        const wasSelected = selected.has(i);
        if (!wasSelected) setSelectedNodes([i]);
        setDrag({
            type: 'anchors', base: nodesRef.current, start: toLocal(e.clientX, e.clientY), client: { x: e.clientX, y: e.clientY },
            clicked: i, collapseOnClick: wasSelected && selected.size > 1, moved: false,
        });
    };

    const onHandleDown = (e: React.MouseEvent, j: number, which: 'cp1' | 'cp2') => {
        e.stopPropagation();
        e.preventDefault();
        if (e.button !== 0) return;
        const base = nodesRef.current;
        const n = base[j];
        const point = n[which];
        if (!point) return;
        const a = which === 'cp2' ? j : j - 1;
        setDrag({
            type: 'handle', base, start: toLocal(e.clientX, e.clientY), client: { x: e.clientX, y: e.clientY }, node: j, which,
            origin: { ...point }, anchor: base[a].anchor, smooth: base[a].kind === 'anchor-smooth', moved: false,
        });
    };

    useEffect(() => {
        if (!drag) return;
        let moved = drag.moved;
        const onMove = (e: MouseEvent) => {
            if (!moved && Math.hypot(e.clientX - drag.client.x, e.clientY - drag.client.y) < DRAG_THRESHOLD) return;
            moved = true;
            const p = toLocal(e.clientX, e.clientY);
            let d = { x: p.x - drag.start.x, y: p.y - drag.start.y };
            if (drag.type === 'anchors') {
                if (e.shiftKey) d = snap45(d);
                show(moveNodes(drag.base, useSVGEditorStore.getState().selectedNodeIndices, d));
            } else {
                let target = { x: drag.origin.x + d.x, y: drag.origin.y + d.y };
                if (e.shiftKey) {
                    const v = snap45({ x: target.x - drag.anchor.x, y: target.y - drag.anchor.y });
                    target = { x: drag.anchor.x + v.x, y: drag.anchor.y + v.y };
                }
                show(dragHandle(drag.base, drag.node, drag.which, target, drag.smooth && !e.altKey));
            }
        };
        const onUp = () => {
            if (moved) commit(nodesRef.current);
            else if (drag.type === 'anchors' && drag.collapseOnClick) setSelectedNodes([drag.clicked]);
            setDrag(null);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
    }, [drag, toLocal, show, commit, setSelectedNodes]);

    // ── Pointer: segments ────────────────────────────────────────────────────

    const onSegmentDown = (e: React.MouseEvent, j: number) => {
        e.stopPropagation();
        e.preventDefault();
        if (e.button !== 0) return;
        if (pathEditTool === 'add') { insertAt(j, e.clientX, e.clientY); return; }
        if (e.detail >= 2) { insertAt(j, e.clientX, e.clientY); return; }
        const ends = [j - 1, nodes[j].command === 'Z' ? subpathStart(nodes, j) : j];
        const next = e.shiftKey ? new Set([...selected, ...ends]) : new Set(ends);
        setSelectedNodes([...next].sort((a, b) => a - b));
    };

    // ── Pointer: marquee on empty space ──────────────────────────────────────

    const overlayPoint = (e: { clientX: number; clientY: number }): Point | null => {
        const svg = overlayRef.current;
        const m = svg?.getScreenCTM();
        if (!svg || !m) return null;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const r = pt.matrixTransform(m.inverse());
        return { x: r.x, y: r.y };
    };

    const onOverlayDown = (e: React.MouseEvent) => {
        if (e.target !== overlayRef.current || e.button !== 0) return;
        const p = overlayPoint(e);
        if (p) setMarquee({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: e.shiftKey });
    };

    useEffect(() => {
        if (!marquee) return;
        const onMove = (e: MouseEvent) => {
            const p = overlayPoint(e);
            if (p) setMarquee(m => m && { ...m, x1: p.x, y1: p.y });
        };
        const onUp = () => {
            const x0 = Math.min(marquee.x0, marquee.x1), x1 = Math.max(marquee.x0, marquee.x1);
            const y0 = Math.min(marquee.y0, marquee.y1), y1 = Math.max(marquee.y0, marquee.y1);
            const hit = nodesRef.current.filter(n => {
                if (n.command === 'Z') return false;
                const o = toOverlay(n.anchor);
                return o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1;
            }).map(n => n.index);
            const base = marquee.additive ? useSVGEditorStore.getState().selectedNodeIndices : [];
            setSelectedNodes([...new Set([...base, ...hit])].sort((a, b) => a - b));
            setMarquee(null);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
    }, [marquee, toOverlay, setSelectedNodes]);

    // ── Sizes ────────────────────────────────────────────────────────────────

    const viewBox = svgElement.getAttribute('viewBox')
        || `0 0 ${svgElement.clientWidth || 100} ${svgElement.clientHeight || 100}`;
    const svgWidth = svgElement.clientWidth || 100;
    const svgHeight = svgElement.clientHeight || 100;
    const vbWidth = Number(viewBox.split(/[\s,]+/)[2]) || svgWidth;
    const iz = 1 / ((svgWidth / vbWidth) * zoom); // screen px → viewBox units

    if (nodes.length === 0) {
        return (
            <div className="absolute inset-0 z-20 flex items-center justify-center text-sm text-slate-400"
                style={{ width: svgWidth, height: svgHeight }}>
                {t('svgEditor.notEditableShape')}
            </div>
        );
    }

    // ── Render ───────────────────────────────────────────────────────────────

    const segmentD = (j: number): string | null => {
        const n = nodes[j];
        if (j === 0 || n.command === 'M') return null;
        const p0 = toOverlay(nodes[j - 1].anchor);
        const p1 = toOverlay(n.anchor);
        if (n.command === 'C' && n.cp1 && n.cp2) {
            const c1 = toOverlay(n.cp1), c2 = toOverlay(n.cp2);
            return `M${p0.x},${p0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p1.x},${p1.y}`;
        }
        if (n.command === 'Q' && n.cp1) {
            const c = toOverlay(n.cp1);
            return `M${p0.x},${p0.y} Q${c.x},${c.y} ${p1.x},${p1.y}`;
        }
        return `M${p0.x},${p0.y} L${p1.x},${p1.y}`;
    };

    // Handles shown: those of the selected anchors, their neighbours and the hovered one.
    const visible = new Set<number>();
    for (const i of selected) { visible.add(i); visible.add(i - 1); visible.add(i + 1); }
    if (hoverNode != null) visible.add(hoverNode);

    const handleEls: React.ReactNode[] = [];
    nodes.forEach((n, j) => {
        if (n.command !== 'C' && n.command !== 'Q') return;
        const pairs: Array<['cp1' | 'cp2', number]> = n.command === 'Q' ? [['cp1', j]] : [['cp1', j - 1], ['cp2', j]];
        for (const [which, a] of pairs) {
            const cp = n[which];
            if (!cp || !(visible.has(a) || (n.command === 'Q' && visible.has(j - 1)))) continue;
            const o = toOverlay(cp), A = toOverlay(nodes[a].anchor);
            handleEls.push(
                <g key={`h-${j}-${which}`}>
                    <line x1={A.x} y1={A.y} x2={o.x} y2={o.y} stroke={HANDLE_STROKE} strokeWidth={iz} pointerEvents="none" />
                    <circle cx={o.x} cy={o.y} r={(HIT_SIZE / 2) * iz} fill="transparent"
                        style={{ cursor: 'move' }} onMouseDown={e => onHandleDown(e, j, which)} />
                    <circle cx={o.x} cy={o.y} r={(HANDLE_SIZE / 2) * iz} fill={HANDLE_FILL}
                        stroke={HANDLE_STROKE} strokeWidth={1.25 * iz} pointerEvents="none" />
                </g>
            );
        }
    });

    const anchorEls = nodes.map(n => {
        if (n.command === 'Z') return null;
        const { index: i, kind } = n;
        const o = toOverlay(n.anchor);
        const isSel = selected.has(i);
        const doomed = pathEditTool === 'delete' && hoverNode === i;
        const r = (ANCHOR_SIZE / 2) * iz * (hoverNode === i ? 1.25 : 1);
        const fill = isSel ? SELECTED_FILL : ANCHOR_FILL;
        const stroke = doomed ? DELETE_RING : isSel ? SELECTED_STROKE : ANCHOR_STROKE;
        const sw = (doomed ? 2.5 : 1.5) * iz;
        const shape = kind === 'anchor-smooth'
            ? <circle cx={o.x} cy={o.y} r={r} fill={fill} stroke={stroke} strokeWidth={sw} pointerEvents="none" />
            : kind === 'anchor-asymm'
                ? <polygon points={`${o.x},${o.y - r * 1.2} ${o.x + r * 1.2},${o.y} ${o.x},${o.y + r * 1.2} ${o.x - r * 1.2},${o.y}`}
                    fill={fill} stroke={stroke} strokeWidth={sw} pointerEvents="none" />
                : <rect x={o.x - r} y={o.y - r} width={r * 2} height={r * 2} fill={fill} stroke={stroke} strokeWidth={sw} pointerEvents="none" />;
        return (
            <g key={`a-${i}`}>
                {isSel && <circle cx={o.x} cy={o.y} r={r + 2.5 * iz} fill="none" stroke={ANCHOR_STROKE} strokeWidth={iz} pointerEvents="none" />}
                <circle cx={o.x} cy={o.y} r={(HIT_SIZE / 2) * iz} fill="transparent"
                    style={{ cursor: pathEditTool === 'delete' ? 'not-allowed' : 'move' }}
                    onMouseDown={e => onAnchorDown(e, i)}
                    onDoubleClick={e => { e.stopPropagation(); if (pathEditMode?.elementType === 'path') { setSelectedNodes([i]); toggleNodeSmooth(); } }}
                    onMouseEnter={() => setHoverNode(i)} onMouseLeave={() => setHoverNode(h => (h === i ? null : h))}>
                    <title>{t('svgEditor.nodeHint')}</title>
                </circle>
                {shape}
            </g>
        );
    });

    const box = marquee && {
        x: Math.min(marquee.x0, marquee.x1), y: Math.min(marquee.y0, marquee.y1),
        width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0),
    };

    return (
        <svg ref={overlayRef} data-editor-overlay viewBox={viewBox} overflow="visible"
            className="absolute inset-0 z-20 pointer-events-auto select-none"
            style={{ width: svgWidth, height: svgHeight, overflow: 'visible', cursor: pathEditTool === 'add' ? 'copy' : 'default' }}
            onMouseDown={onOverlayDown}>
            {nodes.map((n, j) => {
                const d = segmentD(j);
                if (!d) return null;
                const hot = hoverSeg === j;
                return (
                    <g key={`s-${j}`}>
                        <path d={d} fill="none" stroke={hot ? HOVER_OUTLINE : OUTLINE}
                            strokeWidth={(hot ? 2 : 1) * iz} pointerEvents="none" />
                        <path d={d} fill="none" stroke="transparent" strokeWidth={10 * iz}
                            style={{ cursor: pathEditTool === 'add' ? 'copy' : 'pointer' }}
                            onMouseDown={e => onSegmentDown(e, j)}
                            onMouseEnter={() => setHoverSeg(j)} onMouseLeave={() => setHoverSeg(s => (s === j ? null : s))}>
                            <title>{t('svgEditor.segmentHint')}</title>
                        </path>
                    </g>
                );
            })}
            {handleEls}
            {anchorEls}
            {box && (
                <rect {...box} fill="rgba(99,102,241,0.08)" stroke={OUTLINE} strokeWidth={iz}
                    strokeDasharray={`${4 * iz} ${2 * iz}`} pointerEvents="none" />
            )}
        </svg>
    );
}

/** Index of the M that starts the subpath containing node j. */
function subpathStart(nodes: ParsedNode[], j: number): number {
    for (let i = j; i >= 0; i--) if (nodes[i].command === 'M') return i;
    return 0;
}
