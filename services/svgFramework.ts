/**
 * svgFramework — the atomic CSS framework for pictogram SVGs.
 *
 * One class sets one dimension (Tailwind-like): fill colour, stroke colour,
 * stroke width, stroke style, glow, opacity, shadow or animation. Choosing a
 * class replaces the previous one of the same dimension. A certified SVG
 * embeds only the rules it uses, so the SVG itself is the source of truth.
 *
 * The composite classes of the old model (.k, .main, .red, .dashed…) are not
 * defined any more: LEGACY_CLASSES gives each one's exact atomic expansion,
 * used to translate a document when it is edited and by ESTRUCTURAR, which
 * still reasons in colour roles (k/f/accent) before writing the SVG.
 *
 * Standalone (type-only imports) so node --test can run it directly.
 */
import type { StyleDefinition } from '../lib/style-editor/lib/types';

// ── Palette ──────────────────────────────────────────────────────────────────

/** name → [colour, dark tone]. Shared by fill and stroke. Order = picker order. */
export const PALETTE: Record<string, [string, string]> = {
    black: ['#1a1a1a', '#000000'],
    white: ['#ffffff', '#e5e7eb'],
    'gray-light': ['#d1d5db', '#9ca3af'],
    gray: ['#98a0ae', '#7e838b'],
    steel: ['#636363', '#4b4b4b'],
    slate: ['#6b7280', '#4b5563'],
    red: ['#ef4444', '#b91c1c'],
    orange: ['#f97316', '#c2410c'],
    amber: ['#f59e0b', '#b45309'],
    yellow: ['#facc15', '#ca8a04'],
    green: ['#22c55e', '#15803d'],
    leaf: ['#4d7c0f', '#365314'],
    teal: ['#14b8a6', '#0f766e'],
    accent: ['#00ccff', '#06a0c6'],
    sky: ['#7dd3fc', '#38bdf8'],
    blue: ['#3b82f6', '#1d4ed8'],
    navy: ['#12379b', '#0c2568'],
    purple: ['#a855f7', '#7e22ce'],
    pink: ['#ec4899', '#be185d'],
    'skin-1': ['#fde8d0', '#dbb896'],
    'skin-2': ['#d4a574', '#a87d56'],
    'skin-3': ['#7a5230', '#5e3d22'],
    'skin-4': ['#4a3222', '#2e1f15'],
    sand: ['#e8d5a3', '#c4aa6a'],
    brown: ['#a0522d', '#6b371e'],
};

/** Every colour token: each palette name and its -dark tone. */
export const COLOR_TOKENS: string[] = Object.keys(PALETTE).flatMap(n => [n, `${n}-dark`]);
const colorOf = (token: string): string | undefined => {
    if (PALETTE[token]) return PALETTE[token][0];
    const base = token.endsWith('-dark') ? token.slice(0, -5) : '';
    return PALETTE[base]?.[1];
};

export const STROKE_WIDTHS = [1, 2, 3, 5] as const;
export const STROKE_STYLES = ['solid', 'dashed', 'dotted'] as const;
export const GLOWS: Record<string, string> = { sky: '#0ea5e9', amber: '#f59e0b', red: '#ef4444', green: '#22c55e' };
export const OPACITIES = [75, 50, 35, 25] as const;

// ── Dimensions ───────────────────────────────────────────────────────────────

export type Dimension = 'fill' | 'stroke-color' | 'stroke-width' | 'stroke-style' | 'stroke-scale' | 'glow' | 'opacity' | 'shadow' | 'animation';

/** Dimension a framework class sets, or null for any other class. stroke-none counts as stroke colour. */
export function dimensionOf(cls: string): Dimension | null {
    if (cls === 'fill-none' || (cls.startsWith('fill-') && colorOf(cls.slice(5)))) return 'fill';
    if (cls === 'stroke-none' || (cls.startsWith('stroke-') && colorOf(cls.slice(7)))) return 'stroke-color';
    if (/^stroke-\d+$/.test(cls)) return 'stroke-width';
    if (/^stroke-(solid|dashed|dotted)$/.test(cls)) return 'stroke-style';
    if (cls === 'stroke-fixed') return 'stroke-scale';
    if (cls.startsWith('glow-')) return 'glow';
    if (/^opacity-\d+$/.test(cls)) return 'opacity';
    if (cls === 'shadow') return 'shadow';
    if (cls.startsWith('anim-')) return 'animation';
    return null;
}

const STROKE_DIMS: Dimension[] = ['stroke-color', 'stroke-width', 'stroke-style', 'stroke-scale'];

/**
 * Classes after choosing `cls`: drops the classes of the same dimension. Choosing
 * stroke-none drops every stroke class; any other stroke class drops stroke-none.
 * cls = null with a dimension clears that dimension ("sin …").
 */
export function applyClass(classes: string[], cls: string | null, dim?: Dimension): string[] {
    const d = cls ? dimensionOf(cls) : dim ?? null;
    if (!d) return cls ? [...new Set([...classes, cls])] : classes;
    const clearsStroke = cls === 'stroke-none';
    const kept = classes.filter(c => {
        const cd = dimensionOf(c);
        if (cd === d) return false;
        if (clearsStroke && cd && STROKE_DIMS.includes(cd)) return false;
        if (cls && STROKE_DIMS.includes(d) && c === 'stroke-none') return false;
        return true;
    });
    return cls ? [...kept, cls] : kept;
}

// ── Class definitions ────────────────────────────────────────────────────────

const NSS = { property: 'vector-effect', value: 'non-scaling-stroke' };
const def = (cls: string, description: string, rules: Array<{ property: string; value: string }>): StyleDefinition => ({
    id: cls, selectors: [`.${cls}`], description,
    rules: rules.map((r, i) => ({ id: `${cls}-${i}`, ...r })),
});
const centred = [{ property: 'transform-box', value: 'fill-box' }, { property: 'transform-origin', value: 'center' }];
const anim = (name: string, description: string, animation: string, extra: Array<{ property: string; value: string }> = [], origin = centred) =>
    def(`anim-${name}`, description, [{ property: 'animation', value: animation }, ...origin, ...extra]);

const GESTURES: Array<[string, string, string]> = [
    ['r', 'right', 'ease-out'], ['l', 'left', 'ease-out'], ['u', 'up', 'ease-out'], ['d', 'down', 'ease-in'],
    ['ur', 'up-right', 'ease-out'], ['ul', 'up-left', 'ease-out'], ['dr', 'down-right', 'ease-out'], ['dl', 'down-left', 'ease-out'],
];

/** Every class of the framework, in picker order. */
export const FRAMEWORK_STYLES: StyleDefinition[] = [
    ...COLOR_TOKENS.map(c => def(`fill-${c}`, `Fill ${c}`, [{ property: 'fill', value: colorOf(c)! }])),
    def('fill-none', 'No fill', [{ property: 'fill', value: 'none' }]),
    ...COLOR_TOKENS.map(c => def(`stroke-${c}`, `Stroke ${c}`, [{ property: 'stroke', value: colorOf(c)! }])),
    def('stroke-none', 'No stroke', [{ property: 'stroke', value: 'none' }]),
    ...STROKE_WIDTHS.map(w => def(`stroke-${w}`, `Stroke ${w}pt`, [{ property: 'stroke-width', value: `${w}pt` }])),
    def('stroke-fixed', 'Stroke width does not scale with the drawing', [NSS]),
    def('stroke-solid', 'Solid stroke', [{ property: 'stroke-dasharray', value: 'none' }]),
    def('stroke-dashed', 'Dashed stroke', [{ property: 'stroke-dasharray', value: '4 8' }, { property: 'stroke-linecap', value: 'round' }]),
    def('stroke-dotted', 'Dotted stroke', [{ property: 'stroke-dasharray', value: '2 4' }, { property: 'stroke-linecap', value: 'round' }]),
    ...Object.entries(GLOWS).map(([n, c]) => def(`glow-${n}`, `Glow ${n}`, [{ property: 'filter', value: `drop-shadow(0 0 4pt ${c})` }])),
    ...OPACITIES.map(o => def(`opacity-${o}`, `Opacity ${o}%`, [{ property: 'opacity', value: String(o / 100) }])),
    def('shadow', 'Drop shadow', [{ property: 'filter', value: 'drop-shadow(2pt 3pt 2pt rgba(0,0,0,0.35))' }]),
    anim('blink', 'Blink', 'kf-blink 1.5s infinite ease-in-out', [{ property: '--kf-blink-min', value: '0.4' }], []),
    anim('pulse', 'Pulse', 'kf-pulse 2s infinite ease-in-out', [{ property: '--kf-pulse-min', value: '0.6' }], []),
    anim('fade-in', 'Fade in', 'kf-fade-in 1.5s ease-out both', [], []),
    anim('fade-out', 'Fade out', 'kf-fade-out 1.5s ease-in both', [], []),
    anim('beat', 'Heartbeat', 'kf-beat 1.5s infinite ease-in-out', [{ property: '--kf-beat-scale', value: '1.15' }]),
    anim('pop-in', 'Pop in', 'kf-pop-in 0.6s ease-out both'),
    anim('inflate', 'Inflate and rise', 'kf-inflate-rise 2.5s infinite ease-out', [{ property: '--kf-inflate-scale', value: '1.3' }, { property: '--kf-inflate-rise', value: '15' }]),
    anim('swing', 'Swing', 'kf-swing 2s infinite ease-in-out', [{ property: '--kf-swing-angle', value: '15' }]),
    anim('rock', 'Pendulum (pivots at the top)', 'kf-rock 2s infinite ease-in-out', [{ property: '--kf-rock-angle', value: '25' }],
        [{ property: 'transform-box', value: 'fill-box' }, { property: 'transform-origin', value: 'center top' }]),
    anim('spin-cw', 'Spin clockwise', 'kf-spin-cw 3s infinite linear'),
    anim('spin-ccw', 'Spin counter-clockwise', 'kf-spin-ccw 3s infinite linear'),
    anim('slide-r', 'Slide horizontal', 'kf-slide-r 2s infinite ease-in-out', [{ property: '--kf-slide-r-dist', value: '15' }]),
    anim('slide-u', 'Slide vertical', 'kf-slide-u 2s infinite ease-in-out', [{ property: '--kf-slide-u-dist', value: '15' }]),
    anim('float', 'Float', 'kf-float 3s infinite ease-in-out', [{ property: '--kf-float-h', value: '14' }]),
    anim('bounce', 'Bounce (anchored at the bottom)', 'kf-bounce 1.5s infinite ease-in-out', [{ property: '--kf-bounce-h', value: '25' }],
        [{ property: 'transform-box', value: 'fill-box' }, { property: 'transform-origin', value: 'center bottom' }]),
    anim('shake', 'Shake', 'kf-shake 0.6s infinite ease-in-out', [{ property: '--kf-shake-amp', value: '8' }]),
    anim('tremble', 'Tremble', 'kf-tremble 0.15s infinite linear', [{ property: '--kf-tremble-amp', value: '3' }]),
    ...GESTURES.map(([k, dir, ease]) => anim(`gesture-${k}`, `Gesture ${dir}, then fade out`, `kf-gesture-${k} 1.5s infinite ${ease}`,
        [{ property: `--kf-gesture-${k}-dist`, value: k === 'd' ? '25' : '30' }])),
    anim('nod-yes', 'Nod yes', 'kf-nod-yes 1s infinite ease-in-out', [{ property: '--kf-nod-yes-d', value: '8' }]),
    anim('nod-no', 'Nod no', 'kf-nod-no 0.8s infinite ease-in-out', [{ property: '--kf-nod-no-d', value: '8' }]),
];

export const FRAMEWORK_CLASSES = new Set(FRAMEWORK_STYLES.map(s => s.selectors[0].slice(1)));

// ── Legacy composite classes ─────────────────────────────────────────────────

const colour = (c: string, st = `${c}-dark`) => [`fill-${c}`, `stroke-${st}`];

/** Exact atomic expansion of each class of the old composite model (and its aliases). */
export const LEGACY_CLASSES: Record<string, string[]> = {
    k: ['fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed'],
    main: ['fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed'],
    primary: ['fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed'],
    foreground: ['fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed'],
    f: ['fill-white', 'stroke-none'],
    w: ['fill-white', 'stroke-none'],
    white: ['fill-white', 'stroke-none'],
    secondary: ['fill-white', 'stroke-black', 'stroke-3', 'stroke-fixed'],
    background: ['fill-white', 'stroke-black', 'stroke-3', 'stroke-fixed'],
    accent: colour('accent'),
    highlight: colour('accent'),
    red: colour('red'), danger: colour('red'),
    green: colour('green'), success: colour('green'),
    warning: colour('amber'),
    info: colour('blue'),
    yellow: colour('yellow'), orange: colour('orange'), pink: colour('pink'), purple: colour('purple'),
    teal: colour('teal'), sky: colour('sky'), navy: colour('navy'),
    'skin-1': colour('skin-1'), 'skin-2': colour('skin-2'), 'skin-3': colour('skin-3'), 'skin-4': colour('skin-4'),
    leaf: colour('leaf'), sand: colour('sand'), brown: colour('brown'),
    'gray-light': colour('gray-light'),
    gray: [...colour('gray'), 'stroke-3', 'stroke-fixed'], tertiary: [...colour('gray'), 'stroke-3', 'stroke-fixed'], neutral: [...colour('gray'), 'stroke-3', 'stroke-fixed'],
    'gray-dark': colour('slate'),
    shadow: ['fill-slate', 'stroke-none', 'opacity-50'],
    'st-dark': ['stroke-black-dark', 'stroke-3', 'stroke-fixed'],
    'st-light': ['stroke-white', 'stroke-3', 'stroke-fixed', 'fill-none'],
    'st-thin': ['stroke-1', 'stroke-fixed'],
    'st-thick': ['stroke-5', 'stroke-fixed'],
    'st-none': ['stroke-none'],
    hollow: ['fill-none', 'stroke-black', 'stroke-3', 'stroke-fixed'],
    dashed: ['fill-none', 'stroke-steel', 'stroke-3', 'stroke-dashed'],
    dotted: ['fill-none', 'stroke-steel', 'stroke-2', 'stroke-dotted'],
    glow: ['glow-sky'],
    'glow-warm': ['glow-amber'],
    ghost: ['opacity-35'],
    flat: ['stroke-none'],
};

/**
 * Translates a class list to the framework: each legacy class becomes its
 * atomic expansion, applied in order so later choices win per dimension.
 * Framework and unknown classes are kept. `shadow` is legacy only when it is
 * not already used as the framework's drop shadow next to atomic classes.
 */
export function toAtomic(classes: string[] | string): string[] {
    const list = typeof classes === 'string' ? classes.split(/\s+/).filter(Boolean) : classes;
    const atomicAlready = list.some(c => dimensionOf(c) && c !== 'shadow');
    let out: string[] = [];
    for (const c of list) {
        const legacy = c === 'shadow' && atomicAlready ? undefined : LEGACY_CLASSES[c];
        for (const a of legacy ?? [c]) out = applyClass(out, a);
    }
    return out;
}

/** True when the list has a class of the old composite model. */
export const hasLegacy = (classes: string[]) => classes.some(c => c in LEGACY_CLASSES && !(c === 'shadow' && classes.some(x => dimensionOf(x) && x !== 'shadow')));

/**
 * CSS of the old composite classes, written from their atomic expansions.
 * ESTRUCTURAR's vision prompt still offers colour roles by these names.
 */
export function legacyPaletteCss(): string {
    const byClass = new Map(FRAMEWORK_STYLES.map(s => [s.selectors[0].slice(1), s.rules]));
    // Aliases repeat a colour and would crowd the model's 30-class palette.
    const aliases = new Set(['main', 'primary', 'foreground', 'w', 'white', 'background', 'highlight', 'danger', 'success',
        'tertiary', 'neutral', 'st-dark', 'st-light', 'st-thin', 'st-thick', 'st-none', 'flat', 'glow-warm']);
    return Object.entries(LEGACY_CLASSES).filter(([name]) => !aliases.has(name)).map(([name, atoms]) => {
        const decls = atoms.flatMap(a => byClass.get(a) ?? []).map(r => `${r.property}: ${r.value};`).join(' ');
        return `.${name} { ${decls} }`;
    }).join('\n');
}

/** Picker order of the dimensions, for the style sentence. */
export const DIMENSION_ORDER: Dimension[] = ['fill', 'stroke-color', 'stroke-width', 'stroke-style', 'stroke-scale', 'glow', 'opacity', 'shadow', 'animation'];

/** The value part of a class within its dimension: fill-red → red, stroke-3 → 3, anim-beat → beat. */
export function valueOf(cls: string): string {
    return cls.replace(/^(fill|stroke|glow|opacity|anim)-/, '');
}

/** Colour swatch of a colour token (for previews). */
export const swatch = (token: string) => colorOf(token);

/**
 * Rewrites every class attribute of an SVG document that cites an old
 * composite class into its atomic expansion. Text-level, so it runs anywhere.
 */
export function translateLegacyClasses(svg: string): string {
    return svg.replace(/(\sclass=")([^"]*)"/g, (whole, head: string, value: string) => {
        const list = value.split(/\s+/).filter(Boolean);
        return hasLegacy(list) ? `${head}${toAtomic(list).join(' ')}"` : whole;
    });
}
