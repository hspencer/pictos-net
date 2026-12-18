import { create } from 'zustand';
import {
    INITIAL_KEYFRAMES,
    generateCssString,
    type StyleDefinition,
    type KeyframeDefinition,
} from '@style-editor/lib';
import { FRAMEWORK_STYLES, applyClass, translateLegacyClasses, type Dimension } from '../services/svgFramework';
import {
    getSvgStyleText,
    parseCssToStyleDefinitions,
    updateSvgStyleText,
    parseOverrideRules,
    extractPreservedRules,
    serializeOverrideRules,
    extractLibraryRules,
    setOverrideRule,
    removeOverrideRule,
    removeShapeRules,
    citedClassNames,
    styleIsCited,
    getShapeRule,
    type OverrideMap,
} from '../utils/styleUtils';
import { flattenGroupTransforms } from '../utils/svgNormalizer';
import { parsePathToNodes, parsePolygonToNodes, serializeNodesToPath, serializeNodesToPolygon, type ParsedNode } from '../utils/pathParser';
import { cutAtNodes, explode, removeCollinear, setSmooth } from '../utils/nodeOps';
import { simplifyPath } from '../utils/pathSimplify';

/** Deviation nobody sees: 0.75 units on a 1024-wide canvas, scaled to the document's viewBox. */
function canvasTolerance(svg: Element | null): number {
    const w = Number((svg?.getAttribute('viewBox') ?? '').split(/[\s,]+/)[2]) || Number(svg?.getAttribute('width')) || 1024;
    return 0.75 * w / 1024;
}
import { applyBoolean, applyBooleanN, type BooleanOp } from '../services/svgBooleanOps';
import { refuseIfBreaking, type SemanticRefusal } from '../components/SVGEditor/editor/semanticGuard';
import {
    getAbsolutePathData,
    checkBooleanEligibility,
    sortByDocumentOrder,
} from '../utils/svgBooleanHelpers';

export interface LibraryPalette {
    save: (style: StyleDefinition) => void;
    remove: (styleId: string) => void;
    /** Cited by another pictogram of the library or by this document. */
    isInUse: (style: StyleDefinition) => boolean;
}

export interface SVGElement {
    id: string;
    tagName: string;
    attributes: Record<string, string>;
    children: SVGElement[];
    parentId?: string;
}

export interface Viewport {
    zoom: number;        // 0.1 .. 8
    panX: number;        // px translate
    panY: number;
    fitMode: boolean;
    canvasWidth: number;   // natural SVG dimensions (set once on load)
    canvasHeight: number;
}

const ZOOM_STEP = 1.1;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 32;
const LEFT_PANEL = 288;
const RIGHT_PANEL = 320;
const HEADER_HEIGHT = 64;
const FIT_PADDING = 40;

/** Middle of the canvas area between the side panels, in window coordinates. */
function visibleCenter(): { x: number; y: number } {
    return {
        x: LEFT_PANEL + (window.innerWidth - LEFT_PANEL - RIGHT_PANEL) / 2,
        y: HEADER_HEIGHT + (window.innerHeight - HEADER_HEIGHT) / 2,
    };
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

const purgeEmptyGroups = (root: Element) => {
    Array.from(root.querySelectorAll('g')).reverse().forEach(g => {
        if (!Array.from(g.childNodes).some(n => n.nodeType === Node.ELEMENT_NODE)) g.remove();
    });
};

const DEFAULT_VIEWPORT: Viewport = {
    zoom: 1,
    panX: 0,
    panY: 0,
    fitMode: true,
    canvasWidth: 0,
    canvasHeight: 0,
};

export interface EditorState {
    // SVG Document
    svgDocument: string | null;
    svgDOM: SVGElement | null;

    // Source mode: 'raw' (VTracer output, inline fills sacred) or 'structured' (library styles)
    svgSource: 'raw' | 'structured' | null;

    // Selection — single element or multi-select
    selectedElementId: string | null;
    selectedElementIds: Set<string>;

    // Styles
    styleDefinitions: StyleDefinition[];
    keyframes: KeyframeDefinition[];
    stylesVersion: number;

    // Two-level CSS model (derived from svgDocument, kept in sync)
    // @see CSS_STYLING_ARCHITECTURE.md
    overrideMap: OverrideMap;
    libraryValues: Map<string, Record<string, string>>;

    // Path edit mode
    pathEditMode: {
        elementId: string;
        elementType: 'path' | 'polygon' | 'polyline' | 'line' | 'unsupported';
    } | null;
    selectedNodeIndex: number | null;
    /** Anchors selected in node editing (indices into the parsed path). */
    selectedNodeIndices: number[];
    pathEditTool: 'select' | 'add' | 'delete';

    // Display modes
    outlineMode: boolean;

    // Active tool — the editor is a 3-state machine. 'node' is active while a
    // path is in node-edit mode; 'pan' while panning the canvas. See
    // specs/vector-editor.allium (ToolStateMachine). outlineMode is a view
    // toggle, orthogonal to the active tool.
    activeTool: 'select' | 'node' | 'pan';

    // Viewport state (excluded from undo/redo)
    viewport: Viewport;

    // History
    history: string[];
    historyIndex: number;

    // Callback for real-time sync with parent component
    onSvgChange?: (svg: string) => void;
    // The open library's palette: classes saved or removed in the editor land
    // there. Set by the host; null when the editor has no library to write.
    libraryPalette: LibraryPalette | null;

    // Actions
    setSvgSource: (source: 'raw' | 'structured' | null) => void;
    loadSVG: (svg: string, onChange?: (svg: string) => void, isRaw?: boolean) => void;
    updateSVGDOM: (dom: SVGElement) => void;
    selectElement: (id: string | null) => void;
    updateElementId: (oldId: string, newId: string) => void;
    updateElement: (id: string, updates: Partial<SVGElement>) => void;
    /** One element or several (the selection): one commit. */
    updateElementAttributes: (id: string | string[], attributes: Record<string, string | null>) => void;
    moveElement: (dragId: string, targetId: string, mode?: 'inside' | 'after' | 'before') => void;
    deleteElement: (id: string) => void;
    deleteSelection: () => void;

    // Multi-select actions
    selectElements: (ids: string[]) => void;
    toggleSelection: (id: string) => void;
    clearSelection: () => void;

    // Grouping actions
    groupElements: (ids: string[]) => void;
    ungroupElement: (groupId: string) => void;

    // Boolean operations on the current selection.
    // @see specs/svg-boolean-operations.allium
    applyBooleanOperation: (op: BooleanOp) => { ok: boolean; reason?: string };

    // Simplify (smart paths): refit polylines back to Bezier curves with
    // Schneider's algorithm. Reduces node count and classifies vertices.
    // Operates on each selected geometric element independently.
    /** Same drawing with fewer nodes (utils/pathSimplify); saved = nodes removed. */
    applySimplifyOperation: (tolerance?: number) => { ok: boolean; saved: number; reason?: string };

    // Class application (additive, does NOT strip inline styles)
    addClassToElement: (elementId: string, className: string) => void;
    stripInlineStyles: (elementId: string | string[]) => void;
    removeShapeColor: (elementId: string | string[]) => void;
    setStyles: (styles: StyleDefinition[]) => void;
    /** Applies edited library classes over the document's, keeping the rest. */
    applyLibraryChanges: (changed: StyleDefinition[]) => void;
    setLibraryPalette: (palette: LibraryPalette | null) => void;
    setKeyframes: (keyframes: KeyframeDefinition[]) => void;
    setElementClasses: (id: string, classes: string[]) => void;
    addElementClasses: (id: string, classes: string[]) => void;
    removeElementClasses: (id: string, classes: string[]) => void;

    // Two-level style actions
    // @see CSS_STYLING_ARCHITECTURE.md
    citeClass: (elementId: string, className: string) => void;
    /** Sets one dimension of the atomic framework (fill, stroke…) on an element; cls null clears it. One undo step. */
    applyFrameworkClass: (elementIds: string | string[], cls: string | null, dim?: Dimension) => void;
    unciteClass: (elementId: string | string[], className: string) => void;
    setLocalOverride: (elementId: string | string[], className: string, declarations: Record<string, string>) => void;
    restoreClassToLibrary: (elementId: string | string[], className: string) => void;
    saveStyleDefinition: (style: StyleDefinition) => void;
    removeStyleDefinition: (styleId: string) => void;
    getResolvedClassValues: (elementId: string, className: string) => Record<string, string>;
    cleanupInlineAttrs: (elementId: string) => void;

    // Display mode actions
    toggleOutlineMode: () => void;
    setActiveTool: (tool: 'select' | 'node' | 'pan') => void;

    // Commit a geometry-only change (move/scale/rotate baked by the geometry
    // kernel). Unlike loadSVG it does not re-run the load pipeline (background
    // removal, style resolution) — styles are unchanged by a transform.
    // See specs/vector-editor.allium (CommitAndHistory, NonDestructiveManipulation).
    /** Returns false when the semantic guard refused the change. */
    commitGeometry: (svg: string) => boolean;
    /** Last edit refused by the semantic guard (structured SVGs only). */
    semanticRefusal: SemanticRefusal | null;
    dismissSemanticRefusal: () => void;
    /** A press on a not-yet-selected element: BoundingBox turns it into a move once it mounts. */
    pendingPress: { id: string; clientX: number; clientY: number } | null;
    setPendingPress: (press: { id: string; clientX: number; clientY: number } | null) => void;

    // Viewport actions (not in undo/redo)
    setViewport: (partial: Partial<Viewport>) => void;
    zoomIn: () => void;
    zoomOut: () => void;
    zoomToFit: (windowW: number, windowH: number) => void;
    zoomToPoint: (factor: number, clientX: number, clientY: number, stageRect: DOMRect) => void;
    /** Fits a canvas-coordinate rectangle into the visible area (zoom window). */
    zoomToRect: (x0: number, y0: number, x1: number, y1: number) => void;
    /** One-shot zoom-window tool: the next drag on the canvas zooms to that area. */
    zoomWindowArmed: boolean;
    setZoomWindowArmed: (armed: boolean) => void;

    // Element manipulation actions
    duplicateElement: (id: string) => void;
    bringForward: (id: string) => void;
    sendBackward: (id: string) => void;

    // Path edit mode actions
    enterPathEditMode: (elementId: string) => void;
    exitPathEditMode: () => void;
    updatePathData: (elementId: string, newPathData: string) => void;
    convertShapeToPath: (elementId: string) => void;
    setSelectedNodeIndex: (index: number | null) => void;
    setSelectedNodes: (indices: number[]) => void;
    /** Splits the edited path into one path per outer subpath; returns the piece count (0 = nothing done). */
    explodePath: () => number;
    /** Cuts the edited path at the selected anchors into separate paths; returns the piece count. */
    cutPathAtNodes: () => number;
    /** Removes collinear and repeated anchors from the edited path; returns how many. */
    optimizePath: (tolerance?: number) => number;
    setPathEditTool: (tool: 'select' | 'add' | 'delete') => void;
    toggleNodeSmooth: () => void;

    undo: () => void;
    redo: () => void;
    canUndo: () => boolean;
    canRedo: () => boolean;
    addToHistory: () => void;
    exportToSchema: () => string;
    reset: () => void;
}

/**
 * Ensures every SVG element has an `id` attribute and writes the result back
 * to the SVG string, keeping svgDocument in sync with what svgDOM will have.
 *
 * normalizeSVG (SVGCanvas) assigns random IDs in-memory but never persists
 * them to svgDocument, so updateElementId would silently fail if an element
 * has an ID only in svgDOM but not in the stored string. Calling this in
 * loadSVG prevents that mismatch.
 */
const assignMissingElementIds = (svg: string): string => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return svg;
    let changed = false;
    svgEl.querySelectorAll('*').forEach(el => {
        if (!el.id) {
            el.id = 'el-' + Math.random().toString(36).substr(2, 9);
            changed = true;
        }
    });
    return changed ? new XMLSerializer().serializeToString(svgEl) : svg;
};

/**
 * Builds a flat className→{property:value} map from StyleDefinition[].
 * Used by StylePanel for drift detection between library values and local overrides.
 * @see CSS_STYLING_ARCHITECTURE.md — libraryValues
 */
const buildLibraryValuesMap = (styles: StyleDefinition[]): Map<string, Record<string, string>> => {
    const map = new Map<string, Record<string, string>>();
    styles.forEach(style => {
        const declarations: Record<string, string> = {};
        style.rules.forEach(rule => { declarations[rule.property] = rule.value; });
        style.selectors.forEach(selector => {
            if (!selector.startsWith('.')) return;
            const cls = selector.slice(1);
            map.set(cls, { ...(map.get(cls) ?? {}), ...declarations });
        });
    });
    return map;
};

/**
 * `extra` wins per class: each of its selectors is taken out of the `base`
 * styles (a base style left without selectors is dropped). On load `extra` is
 * the document's own rules, so a structured SVG keeps the look it carries; on
 * a palette edit it is the edited library classes.
 */
export const mergeStyles = (base: StyleDefinition[], extra: StyleDefinition[]) => {
    const taken = new Set(extra.flatMap(s => s.selectors));
    const kept = base
        .map(s => ({ ...s, selectors: s.selectors.filter(sel => !taken.has(sel)) }))
        .filter(s => s.selectors.length > 0);
    return [...kept, ...extra];
};

const getElementClassesFromSvg = (svg: string, id: string): string[] => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, 'image/svg+xml');
    const element = doc.querySelector(`#${CSS.escape(id)}`);
    if (!element) return [];
    const classAttr = element.getAttribute('class') || '';
    return classAttr.split(' ').map((c) => c.trim()).filter(Boolean);
};

const updateElementClassesInSvg = (svg: string, id: string, classes: string[]): string => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, 'image/svg+xml');
    const element = doc.querySelector(`#${CSS.escape(id)}`);
    if (!element) return svg;
    if (classes.length === 0) {
        element.removeAttribute('class');
    } else {
        element.setAttribute('class', classes.join(' '));
    }
    return new XMLSerializer().serializeToString(doc);
};

/**
 * Removes inline presentation (fill, stroke, stroke-width, opacity, style) from
 * the elements and their descendants, with their from-inline and per-shape
 * (#id) rules: all of them outrank a class.
 */
const asIds = (id: string | string[]): string[] => (Array.isArray(id) ? id : [id]);

function stripInline(svg: string, elementIds: string[]): string {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const ids: string[] = [];
    for (const elementId of elementIds) {
        const el = doc.querySelector(`#${CSS.escape(elementId)}`);
        if (!el) continue;
        const targets = [el, ...Array.from(el.querySelectorAll('*'))];
        targets.forEach(t => ['fill', 'stroke', 'stroke-width', 'opacity', 'style'].forEach(attr => t.removeAttribute(attr)));
        ids.push(...targets.map(t => t.getAttribute('id')).filter((id): id is string => !!id));
    }
    let out = new XMLSerializer().serializeToString(doc);
    const rules = parseOverrideRules(getSvgStyleText(out));
    ids.filter(id => rules.get(id)?.has('from-inline')).forEach(id => { out = removeOverrideRule(out, id, 'from-inline'); });
    return removeShapeRules(out, ids);
}

export const useSVGEditorStore = create<EditorState>((set, get) => {
    // Every edit passes the semantic guard: on a structured SVG, a change that
    // would break a binding is refused and reported (semanticGuard.ts). Only
    // loading a document skips it. Returns whether the change was applied.
    /**
     * Replaces the edited path with the pieces split() returns: the first keeps
     * the element (id, classes), the rest are copies inserted right after it,
     * each with a copy of the element's per-shape colour rule.
     */
    const splitEditedPath = (split: (nodes: ParsedNode[]) => ParsedNode[][] | null): number => {
        const { svgDocument, svgSource, pathEditMode } = get();
        if (!svgDocument || pathEditMode?.elementType !== 'path') return 0;
        const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
        const el = doc.getElementById(pathEditMode.elementId);
        const d = el?.getAttribute('d');
        if (!el || !d) return 0;
        const pieces = split(parsePathToNodes(d));
        if (!pieces || pieces.length < 2) return 0;
        el.setAttribute('d', serializeNodesToPath(pieces[0]));
        const style = doc.getElementsByTagName('style')[0];
        const shape = style ? getShapeRule(style.textContent ?? '', el.id) : null;
        let after: Element = el;
        for (const piece of pieces.slice(1)) {
            const copy = el.cloneNode(false) as Element;
            let k = 2;
            while (doc.getElementById(`${el.id}-${k}`)) k++;
            copy.setAttribute('id', `${el.id}-${k}`);
            copy.setAttribute('d', serializeNodesToPath(piece));
            after.parentNode!.insertBefore(copy, after.nextSibling);
            after = copy;
            if (style && shape) {
                style.textContent += `\n#${copy.getAttribute('id')} { ${Object.entries(shape).map(([k, v]) => `${k}: ${v};`).join(' ')} }`;
            }
        }
        const svg = new XMLSerializer().serializeToString(doc);
        if (!commitSvg(svgSource === 'raw' ? svg : applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes))) return 0;
        set({ selectedNodeIndex: null, selectedNodeIndices: [] });
        return pieces.length;
    };

    const commitSvg = (svg: string, guard = true): boolean => {
        const previous = get().svgDocument;
        if (guard && previous && previous !== svg) {
            const refusal = refuseIfBreaking(previous, svg);
            if (refusal) {
                set({ semanticRefusal: refusal });
                return false;
            }
        }
        set((state) => ({
            semanticRefusal: null,
            svgDocument: svg,
            history: [...state.history.slice(0, state.historyIndex + 1), svg],
            historyIndex: state.historyIndex + 1,
        }));

        // NEW: Notify parent component of changes
        const onChange = get().onSvgChange;
        if (onChange) {
            onChange(svg);
        }
        return true;
    };

    // Single source of truth for selection. `selectedElementIds` is the full,
    // insertion-ordered selection; `selectedElementId` is always its most-recent
    // member (the primary), or null when empty. Every selection mutation routes
    // through here, so the two fields can never diverge — they are two views of
    // one ordered list. See specs/vector-editor.allium (UnifiedSelectionModel).
    const applySelection = (ids: string[]) => {
        const unique = Array.from(new Set(ids));
        set({
            selectedElementIds: new Set(unique),
            selectedElementId: unique.length ? unique[unique.length - 1] : null,
        });
    };

    /**
     * Regenerates library rules from used classes, then re-appends any existing
     * local override rules so they are not lost during <style> reconstruction.
     * @see CSS_STYLING_ARCHITECTURE.md — Rebuild Cycle
     */
    const applyUsedStylesToSvg = (
        svg: string,
        styles: StyleDefinition[],
        keyframes: KeyframeDefinition[]
    ) => {
        // Preserve existing local override rules before regenerating the style block
        const currentCss = getSvgStyleText(svg);
        const overrides = parseOverrideRules(currentCss);
        const overrideCss = serializeOverrideRules(overrides).trim();

        // Per-shape colours and focus styles are neither library rules nor
        // overrides: keep them, or every edit recolours a structured SVG.
        const preservedCss = extractPreservedRules(currentCss).trim();

        const usedClasses = citedClassNames(svg);
        const usedStyles = styles.filter(style => styleIsCited(style, usedClasses));
        const libraryCss = generateCssString(usedStyles, keyframes).trim();

        // If there are no library styles, preserved rules or overrides, remove the <style> element
        if (!libraryCss && !preservedCss && !overrideCss) {
            return updateSvgStyleText(svg, '', true);
        }

        const head = [libraryCss, preservedCss].filter(Boolean).join('\n\n');
        const combined = overrideCss ? `${head}\n\n/* --- local overrides --- */\n\n${overrideCss}` : head;

        return updateSvgStyleText(svg, combined, false);
    };

    const resolveStylesForSvg = (svg: string) => {
        const cssText = getSvgStyleText(svg);
        const parsed = cssText.trim() ? parseCssToStyleDefinitions(cssText) : [];
        const baseStyles = get().styleDefinitions.length > 0 ? get().styleDefinitions : FRAMEWORK_STYLES;
        if (parsed.length > 0) {
            return mergeStyles(baseStyles, parsed);
        }
        return baseStyles;
    };

    return {
        svgDocument: null,
        svgDOM: null,
        svgSource: null,
        selectedElementId: null,
        selectedElementIds: new Set<string>(),
        styleDefinitions: FRAMEWORK_STYLES,
        keyframes: INITIAL_KEYFRAMES,
        stylesVersion: 0,
        overrideMap: new Map(),
        libraryValues: new Map(),
        pathEditMode: null,
        selectedNodeIndex: null, selectedNodeIndices: [],
        pathEditTool: 'select',
        outlineMode: false,
        activeTool: 'select',
        semanticRefusal: null,
        pendingPress: null,
        viewport: { ...DEFAULT_VIEWPORT },
        history: [],
        historyIndex: -1,
        onSvgChange: undefined,
        libraryPalette: null,

        setSvgSource: (source) => set({ svgSource: source }),

        loadSVG: (svg: string, onChange?: (svg: string) => void, isRaw?: boolean) => {
            // Persist IDs to svgDocument so updateElementId can find elements
            // by ID. normalizeSVG in SVGCanvas assigns IDs only in-memory;
            // without this step those IDs exist in svgDOM but not svgDocument.
            const withIds = assignMissingElementIds(svg);

            if (isRaw) {
                // Raw SVG: skip style resolution and library injection,
                // keep inline fills sacred
                set((state) => ({
                    stylesVersion: state.stylesVersion + 1,
                    onSvgChange: onChange,
                    overrideMap: new Map(),
                    libraryValues: new Map(),
                }));
                commitSvg(withIds, false);
                return;
            }

            // Old composite classes (.k, .red, .dashed…) become their atomic
            // expansion; the rebuild below then drops the old rules.
            const atomic = translateLegacyClasses(withIds);
            const styles = resolveStylesForSvg(atomic);
            const keyframes = get().keyframes.length > 0 ? get().keyframes : INITIAL_KEYFRAMES;
            const nextSvg = applyUsedStylesToSvg(atomic, styles, keyframes);
            const overrideMap = parseOverrideRules(getSvgStyleText(nextSvg));
            const libraryValues = buildLibraryValuesMap(styles);
            set((state) => ({
                styleDefinitions: styles,
                keyframes,
                stylesVersion: state.stylesVersion + 1,
                onSvgChange: onChange,
                overrideMap,
                libraryValues,
            }));
            commitSvg(nextSvg, false);
        },

        updateSVGDOM: (dom: SVGElement) => {
            set({ svgDOM: dom });
        },

        selectElement: (id: string | null) => {
            applySelection(id ? [id] : []);
        },

        updateElementId: (oldId: string, newId: string) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const element = doc.querySelector(`#${CSS.escape(oldId)}`);
            if (!element) return;

            element.id = newId;
            let serialized = new XMLSerializer().serializeToString(doc);

            // Rules keyed by the id follow the rename: per-shape colours
            // (#oldId { fill }) here, #oldId.class overrides just below.
            const escapedOld = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const css = getSvgStyleText(serialized).replace(new RegExp(`#${escapedOld}(?=[\\s{,:])`, 'g'), `#${newId}`);
            const overrides = parseOverrideRules(css);
            if (overrides.has(oldId)) {
                overrides.set(newId, overrides.get(oldId)!);
                overrides.delete(oldId);
                const libRules = extractLibraryRules(css).trim();
                const overrideCss = serializeOverrideRules(overrides).trim();
                const parts: string[] = [];
                if (libRules) parts.push(libRules);
                if (overrideCss) parts.push(overrideCss);
                const combined = parts.join('\n\n/* --- local overrides --- */\n\n');
                serialized = updateSvgStyleText(serialized, combined, !combined.trim());
            } else if (css !== getSvgStyleText(serialized)) {
                serialized = updateSvgStyleText(serialized, css, false);
            }

            const nextSvg = applyUsedStylesToSvg(serialized, get().styleDefinitions, get().keyframes);
            const newOverrideMap = parseOverrideRules(getSvgStyleText(nextSvg));
            const wasSelected = get().selectedElementId === oldId;

            // Through commitSvg so the semantic guard sees renames of bound groups.
            if (!commitSvg(nextSvg)) return;
            set((state) => ({
                overrideMap: newOverrideMap,
                selectedElementId: wasSelected ? newId : state.selectedElementId,
            }));
        },

        updateElement: (id: string, updates: Partial<SVGElement>) => {
            const { svgDOM } = get();
            if (!svgDOM) return;

            const updateNode = (element: SVGElement): SVGElement => {
                if (element.id === id) {
                    return { ...element, ...updates };
                }
                return {
                    ...element,
                    children: element.children.map(updateNode),
                };
            };

            const updatedDOM = updateNode(svgDOM);
            set({ svgDOM: updatedDOM });
        },

        updateElementAttributes: (id, attributes) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const elements = asIds(id).map(i => doc.querySelector(`#${CSS.escape(i)}`)).filter((e): e is Element => !!e);
            if (!elements.length) return;

            for (const element of elements) {
                Object.entries(attributes).forEach(([key, value]) => {
                    if (value === null) {
                        element.removeAttribute(key);
                    } else {
                        element.setAttribute(key, value);
                    }
                });
            }

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
        },

        moveElement: (dragId: string, targetId: string, mode: 'inside' | 'after' | 'before' = 'after') => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const dragElement = doc.querySelector(`#${CSS.escape(dragId)}`);
            const targetElement = doc.querySelector(`#${CSS.escape(targetId)}`);

            if (!dragElement || !targetElement || dragElement === targetElement) return;
            if (dragElement.contains(targetElement)) return;

            if (mode === 'inside') {
                targetElement.appendChild(dragElement);
            } else if (mode === 'before') {
                const parent = targetElement.parentNode;
                if (!parent) return;
                parent.insertBefore(dragElement, targetElement);
            } else {
                const parent = targetElement.parentNode;
                if (!parent) return;
                parent.insertBefore(dragElement, targetElement.nextSibling);
            }

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
        },

        deleteElement: (id: string) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const element = doc.querySelector(`#${CSS.escape(id)}`);
            if (!element) return;
            element.remove();

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            if (commitSvg(nextSvg)) applySelection([]);
        },

        // Delete every selected element in one commit (Delete/Backspace).
        deleteSelection: () => {
            const { svgDocument, selectedElementIds, svgSource } = get();
            if (!svgDocument || selectedElementIds.size === 0) return;
            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            if (doc.querySelector('parsererror')) return;
            let removed = 0;
            for (const id of selectedElementIds) {
                const el = doc.querySelector(`#${CSS.escape(id)}`);
                if (el) { el.remove(); removed++; }
            }
            if (removed === 0) return;
            const serialized = new XMLSerializer().serializeToString(doc);
            const nextSvg = svgSource === 'raw'
                ? serialized
                : applyUsedStylesToSvg(serialized, get().styleDefinitions, get().keyframes);
            if (commitSvg(nextSvg)) applySelection([]);
        },

        setLibraryPalette: (palette) => set({ libraryPalette: palette }),

        applyLibraryChanges: (changed: StyleDefinition[]) => {
            if (!changed.length) return;
            const styles = mergeStyles(get().styleDefinitions, changed);
            set({ styleDefinitions: styles, libraryValues: buildLibraryValuesMap(styles) });
            const svgDocument = get().svgDocument;
            if (svgDocument && get().svgSource !== 'raw') commitSvg(applyUsedStylesToSvg(svgDocument, styles, get().keyframes));
        },

        setStyles: (styles: StyleDefinition[]) => {
            set({ styleDefinitions: styles });
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const keyframes = get().keyframes;
            const updatedSvg = applyUsedStylesToSvg(svgDocument, styles, keyframes);
            commitSvg(updatedSvg);
        },

        setKeyframes: (keyframes: KeyframeDefinition[]) => {
            set({ keyframes });
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const styles = get().styleDefinitions;
            const updatedSvg = applyUsedStylesToSvg(svgDocument, styles, keyframes);
            commitSvg(updatedSvg);
        },

        setElementClasses: (id: string, classes: string[]) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const updatedSvg = updateElementClassesInSvg(svgDocument, id, classes);
            const nextSvg = applyUsedStylesToSvg(
                updatedSvg,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
        },

        addElementClasses: (id: string, classes: string[]) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const current = getElementClassesFromSvg(svgDocument, id);
            const next = [...current];
            classes.forEach((cls) => {
                if (!next.includes(cls)) next.push(cls);
            });
            const updatedSvg = updateElementClassesInSvg(svgDocument, id, next);
            const nextSvg = applyUsedStylesToSvg(
                updatedSvg,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
        },

        removeElementClasses: (id: string, classes: string[]) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const current = getElementClassesFromSvg(svgDocument, id);
            const next = current.filter((cls) => !classes.includes(cls));
            const updatedSvg = updateElementClassesInSvg(svgDocument, id, next);
            const nextSvg = applyUsedStylesToSvg(
                updatedSvg,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
        },

        // ── Multi-select actions ──────────────────────────────────────────────

        selectElements: (ids: string[]) => {
            applySelection(ids);
        },

        toggleSelection: (id: string) => {
            // selectedElementIds is always the full selection (applySelection
            // keeps selectedElementId inside it), so no bridging is needed:
            // toggle the id against the current ordered list.
            const current = Array.from(get().selectedElementIds);
            const idx = current.indexOf(id);
            if (idx >= 0) current.splice(idx, 1);
            else current.push(id);
            applySelection(current);
        },

        clearSelection: () => {
            applySelection([]);
        },

        // ── Group / Ungroup actions ────────────────────────────────────────────

        groupElements: (ids: string[]) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument || ids.length < 2) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');

            // Collect elements in document order
            const elements: Element[] = [];
            ids.forEach(id => {
                const el = doc.querySelector(`#${CSS.escape(id)}`);
                if (el) elements.push(el);
            });
            if (elements.length < 2) return;

            // Create group at position of first element
            const groupId = 'grupo-' + Math.random().toString(36).substr(2, 5);
            const group = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.id = groupId;

            // Insert group before the first element
            const firstEl = elements[0];
            firstEl.parentNode?.insertBefore(group, firstEl);

            // Move all elements into the group (preserves order)
            elements.forEach(el => group.appendChild(el));

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
            set({ selectedElementId: groupId, selectedElementIds: new Set([groupId]) });
        },

        ungroupElement: (groupId: string) => {
            let svgDocument = get().svgDocument;
            if (!svgDocument) return;

            // Bake the group's transform into its children BEFORE ungrouping.
            // This ensures children inherit the group's position/scale/rotation
            // and stay in their visual positions after the group is removed.
            svgDocument = flattenGroupTransforms(svgDocument, [groupId]);

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const group = doc.querySelector(`#${CSS.escape(groupId)}`);
            if (!group || group.tagName.toLowerCase() !== 'g') return;

            const parent = group.parentNode;
            if (!parent) return;

            // Move children out before the group, preserving order
            while (group.firstChild) {
                parent.insertBefore(group.firstChild, group);
            }
            group.remove();

            const svgEl = doc.querySelector('svg');
            if (svgEl) purgeEmptyGroups(svgEl);

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            if (commitSvg(nextSvg)) set({ selectedElementId: null, selectedElementIds: new Set() });
        },

        // ── Boolean operations ─────────────────────────────────────────────────
        // @see specs/svg-boolean-operations.allium
        applyBooleanOperation: (op: BooleanOp) => {
            const { svgDocument, selectedElementIds, selectedElementId } = get();
            if (!svgDocument) return { ok: false, saved: 0, reason: 'No SVG loaded' };

            const ids = selectedElementIds.size > 0
                ? Array.from(selectedElementIds)
                : selectedElementId ? [selectedElementId] : [];

            const eligibility = checkBooleanEligibility(op, ids, svgDocument);
            if (!eligibility.ok) return eligibility;

            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const svgRoot = doc.querySelector('svg');
            if (!svgRoot) return { ok: false, reason: 'Invalid SVG document' };

            // Resolve operands and Base.
            // For union/intersect: Base = first selected.
            // For subtract: Base = bottom-Z (bitten); Top = top-Z (biter).
            let baseId: string;
            let topId: string | null = null;
            if (op === 'subtract') {
                const sorted = sortByDocumentOrder(ids, svgDocument);
                baseId = sorted[0];
                topId = sorted[1];
            } else {
                baseId = ids[0];
            }

            const baseEl = doc.querySelector(`#${CSS.escape(baseId)}`);
            if (!baseEl) return { ok: false, reason: 'Base element missing' };

            // Capture operand element references up front. Querying by id
            // later (after the result <path> is inserted with the Base's id)
            // would match the new path instead of the original element,
            // because two elements would briefly share the same id.
            const operandData: Array<{ id: string; d: string; el: Element }> = [];
            for (const id of ids) {
                const el = doc.querySelector(`#${CSS.escape(id)}`);
                if (!el) return { ok: false, reason: `Element ${id} missing` };
                const d = getAbsolutePathData(el, svgRoot);
                if (!d) return { ok: false, reason: `Element ${id} has no usable geometry` };
                operandData.push({ id, d, el });
            }

            // Compute the result.
            let resultD: string | null = null;
            if (op === 'union') {
                resultD = applyBooleanN('union', operandData.map(o => o.d));
            } else if (op === 'intersect') {
                resultD = applyBooleanN('intersect', operandData.map(o => o.d));
            } else {
                const baseD = operandData.find(o => o.id === baseId)!.d;
                const topD = operandData.find(o => o.id === topId)!.d;
                resultD = applyBoolean('subtract', baseD, topD);
            }

            if (resultD === null) {
                return { ok: false, reason: 'Operation produced an empty shape' };
            }

            // Replace the Base in-place with a <path> carrying the result.
            // Other operands are removed. Placement: see the deepest common
            // ancestor below.
            const surviving = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
            // Inherit Base identity (id, classes) per spec.
            const baseClass = baseEl.getAttribute('class');
            if (baseClass) surviving.setAttribute('class', baseClass);
            // Preserve presentation attributes that survive at the path level.
            // (Class-driven fills already covered above; these handle the
            // common case where VTracer wrote inline fills.)
            for (const attr of ['fill', 'stroke', 'stroke-width', 'opacity']) {
                const v = baseEl.getAttribute(attr);
                if (v) surviving.setAttribute(attr, v);
            }
            surviving.setAttribute('id', baseId);
            surviving.setAttribute('d', resultD);
            // For subtract and union, the result may be a compound path with
            // sub-paths that represent holes. evenodd reliably renders holes
            // regardless of winding order, which paper.js's reorient does not
            // always preserve through the d-string round-trip.
            // Setting both as attribute and inline style: presentation attrs
            // have lower CSS specificity than type-selector rules in <style>,
            // so the inline style guarantees evenodd wins.
            if (op === 'subtract' || op === 'union') {
                surviving.setAttribute('fill-rule', 'evenodd');
                const existingStyle = surviving.getAttribute('style') || '';
                surviving.setAttribute(
                    'style',
                    `${existingStyle ? existingStyle + ';' : ''}fill-rule:evenodd`
                );
            }

            // Place the result in the operands' deepest common ancestor, at the
            // Base's z-position (svg-boolean-operations.allium), so a union of
            // two shapes of one semantic group stays in that group. resultD is
            // in root space: if that ancestor or any above it is transformed,
            // fall back to the root. A marker holds the slot while operands go:
            // removing first avoids two elements briefly sharing Base.id.
            const chain = (el: Element) => {
                const out: Element[] = [];
                for (let a = el.parentNode as Element | null; a && a.nodeType === 1; a = a.parentNode as Element | null) { out.unshift(a); if (a === svgRoot) break; }
                return out;
            };
            const chains = operandData.map(({ el }) => chain(el));
            let common: Element = svgRoot;
            for (let i = 0; chains.every(c => c[i] && c[i] === chains[0][i]); i++) common = chains[0][i];
            for (let a: Element | null = common; a && a !== svgRoot; a = a.parentNode as Element | null) {
                if (a.getAttribute('transform')) { common = svgRoot; break; }
            }
            let slot: Element = baseEl;
            while (slot.parentNode && slot.parentNode !== common) slot = slot.parentNode as Element;
            const marker = doc.createComment('boolean-result');
            common.insertBefore(marker, slot);
            for (const { el } of operandData) {
                el.remove();
            }
            common.replaceChild(surviving, marker);

            purgeEmptyGroups(svgRoot);

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            if (!commitSvg(nextSvg)) return { ok: false, reason: 'semantic' };

            // Result selection: the surviving Base.
            set({ selectedElementId: baseId, selectedElementIds: new Set([baseId]) });
            return { ok: true };
        },

        // ── Simplify (smart paths) ─────────────────────────────────────────────
        // Refit polylines back to Bezier curves with paper.js's Schneider-fit
        // simplifier. Operates on each selected <path> in place; non-path
        // elements are skipped (they don't have polyline noise to clean up).
        applySimplifyOperation: (tolerance?: number) => {
            const { svgDocument, selectedElementIds, selectedElementId, pathEditMode } = get();
            if (!svgDocument) return { ok: false, saved: 0, reason: 'No SVG loaded' };

            // While in path edit mode the canonical "selection" is the path
            // being edited. Fall back to it when the regular selection is empty.
            const ids = selectedElementIds.size > 0
                ? Array.from(selectedElementIds)
                : selectedElementId ? [selectedElementId]
                : pathEditMode?.elementId ? [pathEditMode.elementId]
                : [];
            if (ids.length === 0) return { ok: false, saved: 0, reason: 'No selection' };

            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const svgRoot = doc.querySelector('svg');
            if (!svgRoot) return { ok: false, saved: 0, reason: 'Invalid SVG document' };

            let touched = 0, saved = 0;
            for (const id of ids) {
                const el = doc.querySelector(`#${CSS.escape(id)}`);
                if (!el) continue;
                if (el.tagName.toLowerCase() !== 'path') continue;
                const currentD = el.getAttribute('d');
                if (!currentD) continue;
                const { d: simplified, saved: n } = simplifyPath(currentD, tolerance ?? canvasTolerance(svgRoot));
                if (n === 0) continue;
                el.setAttribute('d', simplified);
                saved += n;
                touched++;
            }

            if (touched === 0) {
                return { ok: false, saved: 0, reason: 'Nothing to simplify without changing the drawing' };
            }

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized,
                get().styleDefinitions,
                get().keyframes
            );
            commitSvg(nextSvg);
            set({ selectedNodeIndex: null, selectedNodeIndices: [] });
            return { ok: true, saved };
        },

        addClassToElement: (elementId: string, className: string) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const current = getElementClassesFromSvg(svgDocument, elementId);
            if (current.includes(className)) return;

            // Additive: add class WITHOUT stripping inline fills
            let svg = updateElementClassesInSvg(svgDocument, elementId, [...current, className]);

            const isRaw = get().svgSource === 'raw';
            if (!isRaw) {
                svg = applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes);
                set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            }
            commitSvg(svg);
        },

        /**
         * Clears every local paint of the element and its descendants: inline
         * presentation attrs, `#id.from-inline` rules and ESTRUCTURAR's per-shape
         * colours, so classes decide the look again.
         */
        stripInlineStyles: (elementId) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const svg = stripInline(svgDocument, asIds(elementId));
            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        removeShapeColor: (elementId) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            commitSvg(removeShapeRules(svgDocument, asIds(elementId)));
        },

        // ── Two-level CSS model actions ────────────────────────────────────────

        /**
         * CITE: Adds className to element, instantiates its library rule in
         * <style>, and strips any remaining inline presentation attrs.
         * @see CSS_STYLING_ARCHITECTURE.md — CITE step
         */
        citeClass: (elementId: string, className: string) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const current = getElementClassesFromSvg(svgDocument, elementId);
            if (current.includes(className)) return; // already cited

            // Add class to element
            let svg = updateElementClassesInSvg(svgDocument, elementId, [...current, className]);

            // Regenerate <style> with the new class (preserves overrides)
            svg = applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes);

            // Strip any lingering inline presentation attrs from this element
            const parser = new DOMParser();
            const doc = parser.parseFromString(svg, 'image/svg+xml');
            const el = doc.querySelector(`#${CSS.escape(elementId)}`);
            if (el) {
                ['fill', 'stroke', 'stroke-width', 'opacity', 'style'].forEach(attr => {
                    el.removeAttribute(attr);
                });
                svg = new XMLSerializer().serializeToString(doc);
            }
            // A per-shape colour (#id { fill }) outranks any class: drop it, or
            // the cited class would not show.
            svg = removeShapeRules(svg, [elementId]);

            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        /**
         * UNCITE: Removes className from element, deletes its local override rule,
         * and garbage-collects the library rule if no element uses the class anymore.
         * @see CSS_STYLING_ARCHITECTURE.md — UNCITE + Garbage Collection
         */
        applyFrameworkClass: (elementIds, cls, dim) => {
            let svg = get().svgDocument;
            if (!svg) return;
            const ids = typeof elementIds === 'string' ? [elementIds] : elementIds;
            for (const id of ids) {
                const current = getElementClassesFromSvg(svg, id);
                const next = applyClass(current, cls, dim);
                svg = updateElementClassesInSvg(svg, id, next);
                for (const gone of current.filter(c => !next.includes(c))) svg = removeOverrideRule(svg, id, gone);
            }
            svg = applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes);
            // Inline styles and per-shape colours outrank any class: choosing a
            // class drops them in the same step (element and descendants).
            // Unsetting (cls null) keeps them: no class is not a style choice.
            if (cls) svg = stripInline(svg, ids);
            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        unciteClass: (elementId, className) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            let svg = svgDocument;
            for (const id of asIds(elementId)) {
                const current = getElementClassesFromSvg(svg, id);
                if (!current.includes(className)) continue;
                svg = updateElementClassesInSvg(svg, id, current.filter(c => c !== className));
                // Remove any local override rule for this (elementId, className)
                svg = removeOverrideRule(svg, id, className);
            }

            // GC: rebuild <style> — unused class rules are dropped automatically
            svg = applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes);

            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        /**
         * MODIFY: Writes property overrides for (elementId, className) into the
         * <style> block as a #id.class { ... } rule. Never writes inline attrs.
         * @see CSS_STYLING_ARCHITECTURE.md — Level 2: Local Overrides
         */
        setLocalOverride: (elementId, className, declarations) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const svg = asIds(elementId).reduce((acc, id) => setOverrideRule(acc, id, className, declarations), svgDocument);
            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        /**
         * RESTORE: Removes the local override rule for (elementId, className),
         * reverting that element back to the library definition.
         * @see CSS_STYLING_ARCHITECTURE.md — Restore to Library
         */
        restoreClassToLibrary: (elementId, className) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const svg = asIds(elementId).reduce((acc, id) => removeOverrideRule(acc, id, className), svgDocument);
            set({ overrideMap: parseOverrideRules(getSvgStyleText(svg)) });
            commitSvg(svg);
        },

        /**
         * Creates or replaces a class definition (matched by id, then by its
         * first selector). If the document cites it, its <style> is rebuilt so
         * the change shows at once, and it lands in the library palette.
         * @see CSS_STYLING_ARCHITECTURE.md — Library styles from the editor
         */
        saveStyleDefinition: (style: StyleDefinition) => {
            const rules = style.rules.filter(r => r.property.trim() && r.value.trim());
            const saved = { ...style, rules };
            const current = get().styleDefinitions;
            const same = (s: StyleDefinition) => s.id === saved.id || s.selectors[0] === saved.selectors[0];
            const merged = current.some(same) ? current.map(s => (same(s) ? saved : s)) : [...current, saved];
            set({ styleDefinitions: merged, libraryValues: buildLibraryValuesMap(merged) });
            get().libraryPalette?.save(saved);
            const svgDocument = get().svgDocument;
            if (svgDocument && styleIsCited(saved, citedClassNames(svgDocument))) {
                commitSvg(applyUsedStylesToSvg(svgDocument, merged, get().keyframes));
            }
        },

        /** Drops a definition nothing cites from the editor and the library. */
        removeStyleDefinition: (styleId: string) => {
            const { styleDefinitions, svgDocument, libraryPalette } = get();
            const style = styleDefinitions.find(s => s.id === styleId);
            if (style && (libraryPalette?.isInUse(style) || (svgDocument && styleIsCited(style, citedClassNames(svgDocument))))) return;
            const remaining = styleDefinitions.filter(s => s.id !== styleId);
            set({ styleDefinitions: remaining, libraryValues: buildLibraryValuesMap(remaining) });
            libraryPalette?.remove(styleId);
        },

        /**
         * Returns the resolved visual values for (elementId, className):
         * library defaults merged with any local overrides.
         * @see CSS_STYLING_ARCHITECTURE.md — Resolved Values
         */
        getResolvedClassValues: (elementId: string, className: string) => {
            const { libraryValues, overrideMap } = get();
            const base = libraryValues.get(className) ?? {};
            const overrides = overrideMap.get(elementId)?.get(className) ?? {};
            return { ...base, ...overrides };
        },

        /**
         * Strips all inline presentation attrs from a single element in the
         * current svgDocument. Safe to call on an already-clean element.
         * @see CSS_STYLING_ARCHITECTURE.md — Pipeline Cleanup
         */
        cleanupInlineAttrs: (elementId: string) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;
            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const el = doc.querySelector(`#${CSS.escape(elementId)}`);
            if (!el) return;
            ['fill', 'stroke', 'stroke-width', 'opacity', 'style'].forEach(attr => el.removeAttribute(attr));
            const svg = new XMLSerializer().serializeToString(doc);
            commitSvg(svg);
        },

        // ── Display mode actions ──────────────────────────────────────────────

        toggleOutlineMode: () => {
            set((state) => ({ outlineMode: !state.outlineMode }));
        },

        setActiveTool: (tool) => set({ activeTool: tool }),

        commitGeometry: (svg: string) => commitSvg(svg),
        dismissSemanticRefusal: () => set({ semanticRefusal: null }),
        setPendingPress: (press) => set({ pendingPress: press }),

        // ── Viewport actions (not in undo/redo) ─────────────────────────────

        setViewport: (partial) => {
            set({ viewport: { ...get().viewport, ...partial } });
        },

        // Buttons and Cmd +/- zoom about the middle of the visible canvas, so
        // what is in view stays in view (the stage is fixed at the window's origin).
        zoomIn: () => {
            const c = visibleCenter();
            get().zoomToPoint(ZOOM_STEP * ZOOM_STEP, c.x, c.y, new DOMRect(0, 0, 0, 0));
        },

        zoomOut: () => {
            const c = visibleCenter();
            get().zoomToPoint(1 / (ZOOM_STEP * ZOOM_STEP), c.x, c.y, new DOMRect(0, 0, 0, 0));
        },

        zoomToRect: (x0, y0, x1, y1) => {
            const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
            if (w < 1e-6 || h < 1e-6) return;
            const availW = Math.max(1, window.innerWidth - LEFT_PANEL - RIGHT_PANEL - FIT_PADDING * 2);
            const availH = Math.max(1, window.innerHeight - HEADER_HEIGHT - FIT_PADDING * 2);
            const zoom = clampZoom(Math.min(availW / w, availH / h));
            const left = Math.min(x0, x1), top = Math.min(y0, y1);
            set({ zoomWindowArmed: false, viewport: { ...get().viewport, zoom, fitMode: false,
                panX: LEFT_PANEL + FIT_PADDING + (availW - w * zoom) / 2 - left * zoom,
                panY: HEADER_HEIGHT + FIT_PADDING + (availH - h * zoom) / 2 - top * zoom,
            } });
        },

        zoomWindowArmed: false,
        setZoomWindowArmed: (armed) => set({ zoomWindowArmed: armed }),

        zoomToFit: (windowW, windowH) => {
            const { canvasWidth, canvasHeight } = get().viewport;
            if (!canvasWidth || !canvasHeight) return;
            const availW = Math.max(1, windowW - LEFT_PANEL - RIGHT_PANEL - FIT_PADDING * 2);
            const availH = Math.max(1, windowH - HEADER_HEIGHT - FIT_PADDING * 2);
            const scale = clampZoom(Math.min(availW / canvasWidth, availH / canvasHeight));
            const panX = LEFT_PANEL + (availW - canvasWidth * scale) / 2 + FIT_PADDING;
            const panY = HEADER_HEIGHT + (availH - canvasHeight * scale) / 2 + FIT_PADDING;
            set({ viewport: { ...get().viewport, zoom: scale, panX, panY, fitMode: true } });
        },

        zoomToPoint: (factor, cx, cy, stageRect) => {
            const { zoom, panX, panY } = get().viewport;
            const mx = cx - stageRect.left;
            const my = cy - stageRect.top;
            const worldX = (mx - panX) / zoom;
            const worldY = (my - panY) / zoom;
            const newZoom = clampZoom(zoom * factor);
            set({ viewport: { ...get().viewport,
                zoom: newZoom,
                panX: mx - worldX * newZoom,
                panY: my - worldY * newZoom,
                fitMode: false,
            }});
        },

        // ── Element manipulation actions ──────────────────────────────────────

        duplicateElement: (id) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const element = doc.querySelector(`#${CSS.escape(id)}`);
            if (!element || !element.parentNode) return;

            const clone = element.cloneNode(true) as Element;
            const newId = 'el-' + Math.random().toString(36).substr(2, 9);
            clone.id = newId;

            // Offset the clone slightly
            if (clone instanceof SVGGraphicsElement) {
                const existing = clone.getAttribute('transform') || '';
                clone.setAttribute('transform', `${existing} translate(10, 10)`.trim());
            }

            element.parentNode.insertBefore(clone, element.nextSibling);

            const serialized = new XMLSerializer().serializeToString(doc);
            const isRaw = get().svgSource === 'raw';
            const nextSvg = isRaw ? serialized : applyUsedStylesToSvg(
                serialized, get().styleDefinitions, get().keyframes
            );
            commitSvg(nextSvg);
            set({ selectedElementId: newId, selectedElementIds: new Set([newId]) });
        },

        bringForward: (id) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const element = doc.querySelector(`#${CSS.escape(id)}`);
            if (!element || !element.parentNode) return;

            const next = element.nextElementSibling;
            if (next) {
                element.parentNode.insertBefore(element, next.nextSibling);
                const serialized = new XMLSerializer().serializeToString(doc);
                commitSvg(serialized);
            }
        },

        sendBackward: (id) => {
            const svgDocument = get().svgDocument;
            if (!svgDocument) return;

            const parser = new DOMParser();
            const doc = parser.parseFromString(svgDocument, 'image/svg+xml');
            const element = doc.querySelector(`#${CSS.escape(id)}`);
            if (!element || !element.parentNode) return;

            const prev = element.previousElementSibling;
            if (prev) {
                element.parentNode.insertBefore(element, prev);
                const serialized = new XMLSerializer().serializeToString(doc);
                commitSvg(serialized);
            }
        },

        // ── Path edit mode actions ────────────────────────────────────────────

        enterPathEditMode: (elementId: string) => {
            const { svgDocument } = get();
            if (!svgDocument) return;
            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const el = doc.getElementById(elementId);
            if (!el) return;
            const tag = el.tagName.toLowerCase();
            const supportedDirectly = ['path', 'polygon', 'polyline', 'line'];
            const unsupported = ['rect', 'circle', 'ellipse'];
            const elementType = supportedDirectly.includes(tag)
                ? tag as 'path' | 'polygon' | 'polyline' | 'line'
                : unsupported.includes(tag) ? 'unsupported' as const : 'unsupported' as const;
            set({ pathEditMode: { elementId, elementType }, selectedNodeIndex: null, selectedNodeIndices: [], pathEditTool: 'select', activeTool: 'node' });
        },

        exitPathEditMode: () => {
            set({ pathEditMode: null, selectedNodeIndex: null, selectedNodeIndices: [], pathEditTool: 'select', activeTool: 'select' });
        },

        updatePathData: (elementId: string, newPathData: string) => {
            const { svgDocument, svgSource } = get();
            if (!svgDocument) return;
            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const el = doc.getElementById(elementId);
            if (!el) return;
            const tag = el.tagName.toLowerCase();
            if (tag === 'path') el.setAttribute('d', newPathData);
            else if (tag === 'polygon' || tag === 'polyline') el.setAttribute('points', newPathData);
            else if (tag === 'line') {
                const [x1, y1, x2, y2] = newPathData.split(' ').map(Number);
                el.setAttribute('x1', String(x1)); el.setAttribute('y1', String(y1));
                el.setAttribute('x2', String(x2)); el.setAttribute('y2', String(y2));
            }
            const svg = new XMLSerializer().serializeToString(doc);
            const nextSvg = svgSource === 'raw' ? svg : applyUsedStylesToSvg(svg, get().styleDefinitions, get().keyframes);
            commitSvg(nextSvg);
        },

        convertShapeToPath: (elementId: string) => {
            const { svgDocument } = get();
            if (!svgDocument) return;
            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const el = doc.getElementById(elementId);
            if (!el) return;
            const tag = el.tagName.toLowerCase();
            const ns = 'http://www.w3.org/2000/svg';
            const path = doc.createElementNS(ns, 'path');
            Array.from(el.attributes).forEach(attr => {
                if (!['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry'].includes(attr.name)) {
                    path.setAttribute(attr.name, attr.value);
                }
            });
            let d = '';
            if (tag === 'rect') {
                const x = parseFloat(el.getAttribute('x') || '0');
                const y = parseFloat(el.getAttribute('y') || '0');
                const w = parseFloat(el.getAttribute('width') || '0');
                const h = parseFloat(el.getAttribute('height') || '0');
                d = `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`;
            } else if (tag === 'circle') {
                const cx = parseFloat(el.getAttribute('cx') || '0');
                const cy = parseFloat(el.getAttribute('cy') || '0');
                const r = parseFloat(el.getAttribute('r') || '0');
                d = `M${cx + r},${cy} A${r},${r} 0 1 0 ${cx - r},${cy} A${r},${r} 0 1 0 ${cx + r},${cy} Z`;
            } else if (tag === 'ellipse') {
                const cx = parseFloat(el.getAttribute('cx') || '0');
                const cy = parseFloat(el.getAttribute('cy') || '0');
                const rx = parseFloat(el.getAttribute('rx') || '0');
                const ry = parseFloat(el.getAttribute('ry') || '0');
                d = `M${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} Z`;
            }
            if (d) {
                path.setAttribute('d', d);
                el.parentNode?.replaceChild(path, el);
                const svg = new XMLSerializer().serializeToString(doc);
                commitSvg(svg);
                set({ pathEditMode: { elementId, elementType: 'path' }, selectedNodeIndex: null, selectedNodeIndices: [] });
            }
        },

        setSelectedNodeIndex: (index: number | null) => {
            set({ selectedNodeIndex: index, selectedNodeIndices: index == null ? [] : [index] });
        },

        setSelectedNodes: (indices: number[]) => {
            set({ selectedNodeIndices: indices, selectedNodeIndex: indices.length === 1 ? indices[0] : null });
        },

        explodePath: () => splitEditedPath(nodes => explode(nodes)),

        cutPathAtNodes: () => splitEditedPath(nodes => cutAtNodes(nodes, get().selectedNodeIndices)),

        optimizePath: (tolerance?: number) => {
            const { svgDocument, pathEditMode } = get();
            if (!svgDocument || !pathEditMode) return 0;
            const doc = new DOMParser().parseFromString(svgDocument, 'image/svg+xml');
            const el = doc.getElementById(pathEditMode.elementId);
            if (!el) return 0;
            const tag = el.tagName.toLowerCase();
            const source = tag === 'path' ? el.getAttribute('d') : el.getAttribute('points');
            if (!source || !['path', 'polygon', 'polyline'].includes(tag)) return 0;
            const parsed = tag === 'path' ? parsePathToNodes(source) : parsePolygonToNodes(source);
            const { nodes, removed } = removeCollinear(parsed, tolerance ?? canvasTolerance(doc.documentElement));
            if (removed > 0) {
                get().updatePathData(el.id, tag === 'path' ? serializeNodesToPath(nodes) : serializeNodesToPolygon(nodes));
                set({ selectedNodeIndex: null, selectedNodeIndices: [] });
            }
            return removed;
        },

        setPathEditTool: (tool: 'select' | 'add' | 'delete') => {
            set({ pathEditTool: tool });
        },

        toggleNodeSmooth: () => {
            const { svgDocument, pathEditMode, selectedNodeIndices } = get();
            if (!svgDocument || pathEditMode?.elementType !== 'path' || selectedNodeIndices.length === 0) return;
            const el = new DOMParser().parseFromString(svgDocument, 'image/svg+xml').getElementById(pathEditMode.elementId);
            const d = el?.getAttribute('d');
            if (!d) return;
            const nodes = parsePathToNodes(d);
            // Mixed selection → all smooth; all smooth → all corner.
            const smooth = selectedNodeIndices.some(i => nodes[i] && nodes[i].kind !== 'anchor-smooth');
            get().updatePathData(pathEditMode.elementId, serializeNodesToPath(setSmooth(nodes, selectedNodeIndices, smooth)));
        },

        undo: () => {
            const { history, historyIndex } = get();
            if (historyIndex > 0) {
                const newIndex = historyIndex - 1;
                const svg = history[newIndex];
                set((state) => ({
                    svgDocument: svg,
                    historyIndex: newIndex,
                    styleDefinitions: mergeStyles(
                        state.styleDefinitions.length > 0 ? state.styleDefinitions : FRAMEWORK_STYLES,
                        parseCssToStyleDefinitions(getSvgStyleText(svg))
                    ),
                    keyframes: state.keyframes.length > 0 ? state.keyframes : INITIAL_KEYFRAMES,
                    overrideMap: parseOverrideRules(getSvgStyleText(svg)),
                }));
                const onChange = get().onSvgChange;
                if (onChange) onChange(svg);
            }
        },

        redo: () => {
            const { history, historyIndex } = get();
            if (historyIndex < history.length - 1) {
                const newIndex = historyIndex + 1;
                const svg = history[newIndex];
                set((state) => ({
                    svgDocument: svg,
                    historyIndex: newIndex,
                    styleDefinitions: mergeStyles(
                        state.styleDefinitions.length > 0 ? state.styleDefinitions : FRAMEWORK_STYLES,
                        parseCssToStyleDefinitions(getSvgStyleText(svg))
                    ),
                    keyframes: state.keyframes.length > 0 ? state.keyframes : INITIAL_KEYFRAMES,
                    overrideMap: parseOverrideRules(getSvgStyleText(svg)),
                }));
                const onChange = get().onSvgChange;
                if (onChange) onChange(svg);
            }
        },

        canUndo: () => {
            const { historyIndex } = get();
            return historyIndex > 0;
        },

        canRedo: () => {
            const { history, historyIndex } = get();
            return historyIndex < history.length - 1;
        },

        addToHistory: () => {
            const { svgDocument, history, historyIndex } = get();
            if (svgDocument) {
                set({
                    history: [...history.slice(0, historyIndex + 1), svgDocument],
                    historyIndex: historyIndex + 1,
                });
            }
        },

        exportToSchema: () => {
            const { svgDocument } = get();
            return svgDocument || '';
        },

        reset: () => {
            set({
                svgDocument: null,
                svgDOM: null,
                svgSource: null,
                selectedElementId: null,
                selectedElementIds: new Set<string>(),
                styleDefinitions: FRAMEWORK_STYLES,
                keyframes: INITIAL_KEYFRAMES,
                stylesVersion: 0,
                overrideMap: new Map(),
                libraryValues: new Map(),
                pathEditMode: null,
                selectedNodeIndex: null, selectedNodeIndices: [],
                pathEditTool: 'select',
                outlineMode: false,
                activeTool: 'select',
                semanticRefusal: null,
                pendingPress: null,
                viewport: { ...DEFAULT_VIEWPORT },
                history: [],
                historyIndex: -1,
                onSvgChange: undefined,
            });
        },
    };
});
