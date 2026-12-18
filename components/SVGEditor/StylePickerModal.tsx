import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useSVGEditorStore } from '../../stores/svgEditorStore';
import type { StyleDefinition } from '../../lib/style-editor/lib/types';
import { generateCssString } from '../../lib/style-editor/lib/utils/cssGenerator';
import { INITIAL_KEYFRAMES } from '../../lib/style-editor/lib/keyframeConstants';
import {
    FRAMEWORK_STYLES, PALETTE, STROKE_WIDTHS, GLOWS, OPACITIES, dimensionOf, swatch, valueOf, type Dimension,
} from '../../services/svgFramework';
import { useTranslation } from '../../hooks/useTranslation';
import { useDialogA11y } from '../../hooks/useDialogA11y';

interface StylePickerModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** One element, or several: a choice applies to all of them. */
    elementId: string | string[];
    /** Unused: the framework is fixed. Kept so callers need no change. */
    styleDefs?: StyleDefinition[];
    /** Classes of the (first) element. */
    currentClasses: string[];
}

type Tab = 'stroke' | 'fill' | 'effects' | 'animation';
type StrokePill = 'width' | 'style' | 'color';
const PREVIEW_CSS = generateCssString(FRAMEWORK_STYLES, INITIAL_KEYFRAMES);
const ANIMATIONS = ['blink', 'pulse', 'fade-in', 'fade-out', 'beat', 'pop-in', 'inflate', 'swing', 'rock', 'spin-cw', 'spin-ccw',
    'slide-r', 'slide-u', 'float', 'bounce', 'shake', 'tremble', 'nod-yes', 'nod-no'];
/** Compass layout of the directional gestures (centre = none). */
const COMPASS = [['ul', '↖'], ['u', '↑'], ['ur', '↗'], ['l', '←'], ['', ''], ['r', '→'], ['dl', '↙'], ['d', '↓'], ['dr', '↘']];

/**
 * Atomic style picker: one tab per dimension, and a strip on top that reads
 * the element's style as a phrase (fill · stroke · effects · animation).
 * Choosing a value replaces the previous one of its dimension.
 * @see docs/CSS_STYLING_ARCHITECTURE.md
 */
export const StylePickerModal: React.FC<StylePickerModalProps> = ({ isOpen, onClose, elementId, currentClasses }) => {
    const { t } = useTranslation();
    const applyFrameworkClass = useSVGEditorStore(state => state.applyFrameworkClass);
    const unciteClass = useSVGEditorStore(state => state.unciteClass);
    const { dialogProps } = useDialogA11y({ isOpen, onClose, label: t('svgStyle.title') });
    const [tab, setTab] = useState<Tab>('fill');
    const [pill, setPill] = useState<StrokePill>('color');

    const byDim = useMemo(() => {
        const m = new Map<Dimension, string>();
        for (const c of currentClasses) { const d = dimensionOf(c); if (d) m.set(d, c); }
        return m;
    }, [currentClasses]);
    const others = currentClasses.filter(c => !dimensionOf(c));

    if (!isOpen) return null;

    const set = (cls: string | null, dim: Dimension) => applyFrameworkClass(elementId, cls, dim);
    const colorName = (token: string) => {
        const dark = token.endsWith('-dark');
        const base = dark ? token.slice(0, -5) : token;
        return `${t(`svgStyle.colors.${base}`)}${dark ? ` ${t('svgStyle.dark')}` : ''}`;
    };
    const strokeNone = byDim.get('stroke-color') === 'stroke-none';

    // ── The style phrase ─────────────────────────────────────────────────
    const fill = byDim.get('fill');
    const sc = byDim.get('stroke-color');
    const phrase: Array<{ tab: Tab; pill?: StrokePill; label: string; color?: string }> = [];
    phrase.push({ tab: 'fill', label: !fill ? `${t('svgStyle.fill')}: ${t('svgStyle.unset').toLowerCase()}` : fill === 'fill-none' ? t('svgStyle.noFill') : `${t('svgStyle.fill')} ${colorName(valueOf(fill))}`, color: fill && fill !== 'fill-none' ? swatch(valueOf(fill)) : undefined });
    if (strokeNone) phrase.push({ tab: 'stroke', pill: 'color', label: t('svgStyle.noStroke') });
    else {
        const parts = [sc ? colorName(valueOf(sc)) : t('svgStyle.unset').toLowerCase()];
        const w = byDim.get('stroke-width'); if (w) parts.push(`${valueOf(w)} pt`);
        const st = byDim.get('stroke-style'); if (st) parts.push(t(`svgStyle.${valueOf(st)}`));
        if (byDim.get('stroke-scale')) parts.push(t('svgStyle.fixed'));
        phrase.push({ tab: 'stroke', label: `${t('svgStyle.stroke')} ${parts.join(', ')}`, color: sc ? swatch(valueOf(sc)) : undefined });
    }
    const g = byDim.get('glow'); if (g) phrase.push({ tab: 'effects', label: `${t('svgStyle.glow')} ${colorName(valueOf(g))}` });
    const o = byDim.get('opacity'); if (o) phrase.push({ tab: 'effects', label: `${t('svgStyle.opacity')} ${valueOf(o)} %` });
    if (byDim.get('shadow')) phrase.push({ tab: 'effects', label: t('svgStyle.shadow') });
    const a = byDim.get('animation'); if (a) phrase.push({ tab: 'animation', label: animLabel(valueOf(a)) });

    function animLabel(name: string) {
        if (name.startsWith('gesture-')) return `${t('svgStyle.gesture')} ${COMPASS.find(c => c[0] === name.slice(8))?.[1] ?? ''}`;
        return t(`svgStyle.anim.${name}`);
    }

    // ── Building blocks ──────────────────────────────────────────────────
    const option = (active: boolean, onClick: () => void, children: React.ReactNode, title: string, extra = '') => (
        <button type="button" onClick={onClick} title={title} aria-label={title} aria-pressed={active}
            className={`rounded-md text-xs transition-colors ${active ? 'ring-2 ring-violet-500 bg-violet-50 text-violet-800' : 'bg-slate-50 hover:bg-slate-100 text-slate-600'} ${extra}`}>
            {children}
        </button>
    );
    const noneButton = (dim: Dimension, label: string, active: boolean, cls: string | null = null) =>
        option(active, () => set(cls, dim), <span className="px-2.5 py-1.5 block">{label}</span>, label);

    // No class at all for the dimension: the shape inherits. Not the same as fill-none / stroke-none.
    const unsetButton = (dim: Dimension) => noneButton(dim, t('svgStyle.unset'), !byDim.get(dim));

    const palette = (prefix: 'fill' | 'stroke', dim: Dimension) => (
        // Each colour stacks over its dark tone; the pairs wrap, so the palette never scrolls.
        <div className="flex flex-wrap gap-x-2 gap-y-3" role="group" aria-label={t('svgStyle.color')}>
            {Object.keys(PALETTE).map(base => (
                <div key={base} className="flex flex-col gap-1.5">
                    {[base, `${base}-dark`].map(token => {
                        const cls = `${prefix}-${token}`;
                        const active = byDim.get(dim) === cls;
                        return (
                            <button key={token} type="button" onClick={() => set(cls, dim)} title={colorName(token)} aria-label={colorName(token)} aria-pressed={active}
                                className={`w-7 h-7 rounded border ${active ? 'ring-2 ring-violet-500 ring-offset-1 border-transparent' : 'border-slate-300 hover:scale-110'} transition-transform`}
                                style={{ background: swatch(token) }} />
                        );
                    })}
                </div>
            ))}
        </div>
    );

    const tabs: Array<[Tab, string]> = [['fill', t('svgStyle.fill')], ['stroke', t('svgStyle.stroke')], ['effects', t('svgStyle.effects')], ['animation', t('svgStyle.animation')]];

    return createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center" onClick={onClose}>
            <div className="absolute inset-0 bg-black/30" />
            <div className="relative bg-white rounded-xl shadow-2xl w-[36rem] max-w-[95vw] max-h-[92vh] flex flex-col text-slate-700" onClick={e => e.stopPropagation()} {...dialogProps}>
                <style>{PREVIEW_CSS}</style>
                {/* Style phrase */}
                <div className="flex items-start gap-2 px-4 pt-3 pb-2 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0" aria-live="polite">
                        {phrase.map((p, i) => (
                            <button key={i} type="button" onClick={() => { setTab(p.tab); if (p.pill) setPill(p.pill); }}
                                className="inline-flex items-center gap-1 rounded-full bg-slate-100 hover:bg-slate-200 px-2 py-0.5 text-[11px]">
                                {p.color && <span className="w-2.5 h-2.5 rounded-full border border-slate-300" style={{ background: p.color }} />}
                                {p.label}
                            </button>
                        ))}
                        {others.map(c => (
                            <span key={c} className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-800 px-2 py-0.5 text-[11px] font-mono">
                                .{c}
                                <button type="button" onClick={() => unciteClass(elementId, c)} aria-label={`${t('svgEditor.uncite')} .${c}`} className="hover:text-red-600"><X size={10} /></button>
                            </span>
                        ))}
                    </div>
                    <button onClick={onClose} className="p-1 rounded text-slate-500 hover:text-slate-700 hover:bg-slate-100" aria-label={t('actions.close')}><X size={14} aria-hidden="true" /></button>
                </div>

                {/* Tabs */}
                <div className="flex gap-1 px-4 pt-2" role="tablist">
                    {tabs.map(([id, label]) => (
                        <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                            className={`px-3 py-1.5 text-sm rounded-t-md border-b-2 ${tab === id ? 'border-violet-500 text-violet-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                            {label}
                        </button>
                    ))}
                </div>

                <div className="p-4 border-t border-slate-100 space-y-3 min-h-0 overflow-y-auto" role="tabpanel">
                    {tab === 'fill' && (<>
                        <div className="flex flex-wrap gap-2">
                            {unsetButton('fill')}
                            {noneButton('fill', t('svgStyle.noFill'), fill === 'fill-none', 'fill-none')}
                        </div>
                        {palette('fill', 'fill')}
                    </>)}

                    {tab === 'stroke' && (<>
                        <div className="flex gap-1" role="tablist" aria-label={t('svgStyle.stroke')}>
                            {(['width', 'style', 'color'] as StrokePill[]).map(p => (
                                <button key={p} role="tab" aria-selected={pill === p} onClick={() => setPill(p)}
                                    className={`px-3 py-1 text-xs rounded-full ${pill === p ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                                    {t(`svgStyle.${p}`)}
                                </button>
                            ))}
                        </div>
                        {pill === 'width' && (
                            <div className="flex flex-wrap gap-2">
                                {unsetButton('stroke-width')}
                                {noneButton('stroke-color', t('svgStyle.noStroke'), strokeNone, 'stroke-none')}
                                {STROKE_WIDTHS.map(w => <React.Fragment key={w}>{option(byDim.get('stroke-width') === `stroke-${w}`, () => set(`stroke-${w}`, 'stroke-width'),
                                    <span className="flex flex-col items-center px-3 py-1.5 gap-1.5"><span className="w-9 bg-slate-700 rounded" style={{ height: w * 1.33 }} />{`${w} pt`}</span>, `${w} pt`)}</React.Fragment>)}
                            </div>
                        )}
                        {pill === 'width' && (
                            <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                                <input type="checkbox" className="accent-violet-600" checked={!!byDim.get('stroke-scale')}
                                    onChange={e => set(e.target.checked ? 'stroke-fixed' : null, 'stroke-scale')} />
                                {t('svgStyle.fixedWidth')}
                            </label>
                        )}
                        {pill === 'style' && (
                            <div className="flex flex-wrap gap-2">
                                {unsetButton('stroke-style')}
                                {noneButton('stroke-color', t('svgStyle.noStroke'), strokeNone, 'stroke-none')}
                                {(['solid', 'dashed', 'dotted'] as const).map(st => <React.Fragment key={st}>{option(byDim.get('stroke-style') === `stroke-${st}`, () => set(`stroke-${st}`, 'stroke-style'),
                                    <span className="flex flex-col items-center px-3 py-1.5 gap-1.5">
                                        <svg width="36" height="6"><line x1="2" y1="3" x2="34" y2="3" stroke="#334155" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={st === 'dashed' ? '5 5' : st === 'dotted' ? '0.5 4' : undefined} /></svg>
                                        {t(`svgStyle.${st}`)}
                                    </span>, t(`svgStyle.${st}`))}</React.Fragment>)}
                            </div>
                        )}
                        {pill === 'color' && (<>
                            <div className="flex flex-wrap gap-2">
                                {unsetButton('stroke-color')}
                                {noneButton('stroke-color', t('svgStyle.noStroke'), strokeNone, 'stroke-none')}
                            </div>
                            {palette('stroke', 'stroke-color')}
                        </>)}
                    </>)}

                    {tab === 'effects' && (
                        <div className="space-y-3">
                            <Row label={t('svgStyle.glow')}>
                                {noneButton('glow', t('svgStyle.none'), !byDim.get('glow'))}
                                {Object.entries(GLOWS).map(([n, c]) => <React.Fragment key={n}>{option(byDim.get('glow') === `glow-${n}`, () => set(`glow-${n}`, 'glow'),
                                    <span className="block p-2"><span className="block w-5 h-5 rounded-full bg-white" style={{ boxShadow: `0 0 6px 2px ${c}` }} /></span>, colorName(n))}</React.Fragment>)}
                            </Row>
                            <Row label={t('svgStyle.opacity')}>
                                {noneButton('opacity', '100 %', !byDim.get('opacity'))}
                                {OPACITIES.map(v => <React.Fragment key={v}>{option(byDim.get('opacity') === `opacity-${v}`, () => set(`opacity-${v}`, 'opacity'), <span className="block px-2.5 py-1.5">{v} %</span>, `${v} %`)}</React.Fragment>)}
                            </Row>
                            <Row label={t('svgStyle.shadow')}>
                                {noneButton('shadow', t('svgStyle.none'), !byDim.get('shadow'))}
                                {option(!!byDim.get('shadow'), () => set('shadow', 'shadow'), <span className="block px-2.5 py-1.5">{t('svgStyle.shadow')}</span>, t('svgStyle.shadow'))}
                            </Row>
                        </div>
                    )}

                    {tab === 'animation' && (
                        <div className="flex gap-4">
                            <div className="flex-1 flex flex-wrap gap-1.5 content-start">
                                {noneButton('animation', t('svgStyle.none'), !a)}
                                {ANIMATIONS.map(n => option(a === `anim-${n}`, () => set(`anim-${n}`, 'animation'),
                                    <span className="flex items-center gap-1.5 px-2 py-1.5">
                                        <svg width="14" height="14" viewBox="-10 -10 20 20" className="overflow-visible"><rect x="-5" y="-5" width="10" height="10" rx="2" className={`anim-${n}`} fill="#7c3aed" /></svg>
                                        {t(`svgStyle.anim.${n}`)}
                                    </span>, t(`svgStyle.anim.${n}`)))}
                            </div>
                            <div className="shrink-0">
                                <p className="text-[10px] uppercase tracking-wide text-slate-400 mb-1">{t('svgStyle.gesture')}</p>
                                <div className="grid grid-cols-3 gap-1.5">
                                    {COMPASS.map(([k, arrow]) => k
                                        ? <React.Fragment key={k}>{option(a === `anim-gesture-${k}`, () => set(`anim-gesture-${k}`, 'animation'), <span className="block w-8 h-8 leading-8 text-base">{arrow}</span>, `${t('svgStyle.gesture')} ${arrow}`)}</React.Fragment>
                                        : <span key="c" className="w-8 h-8" />)}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
};

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <div className="flex items-center gap-2">
        <span className="w-20 text-xs text-slate-500 shrink-0">{label}</span>
        <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
);
