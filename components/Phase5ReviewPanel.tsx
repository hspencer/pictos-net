/**
 * Phase5ReviewPanel — Timed interactive review step for ESTRUCTURAR (recording mode).
 *
 * Displays the StructuringMapping returned by the vision model as a hierarchical tree.
 * A countdown timer gives the user time to read through the list thrice before
 * auto-confirming. Labels are editable; nodes can be deselected.
 *
 * Spec: visual-reasoning.allium § Phase5_Review
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { StructuringMapping, StructuringGroup } from '../types';
import { useTranslation } from '../hooks/useTranslation';
import { BTN_PRIMARY, FIELD, SECTION_LABEL } from './ui/classes';

// ── Timer calculation ─────────────────────────────────────────────────────────

const READING_WPM = 200;
const REVIEW_MIN_MS = 10_000;
const REVIEW_MAX_MS = 90_000;

function computeTimerMs(mapping: StructuringMapping): number {
    const words = mapping.groups.reduce((acc, g) => {
        const labelWords = g.label.trim().split(/\s+/).length;
        const idWords = g.nodeId.split(/[_-]/).length;
        return acc + labelWords + idWords;
    }, 0);
    const raw = (words / READING_WPM) * 60 * 3 * 1000;
    return Math.max(REVIEW_MIN_MS, Math.min(REVIEW_MAX_MS, raw));
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface Phase5ReviewPanelProps {
    mapping: StructuringMapping;
    onConfirm: (
        selectionOverrides: Map<string, boolean>,
        labelOverrides: Map<string, string>,
    ) => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function Phase5ReviewPanel({ mapping, onConfirm }: Phase5ReviewPanelProps) {
    const { t } = useTranslation();
    const timerMs = useRef(computeTimerMs(mapping));
    const [remaining, setRemaining] = useState(timerMs.current);
    const [selections, setSelections] = useState<Map<string, boolean>>(() => {
        const m = new Map<string, boolean>();
        mapping.groups.forEach(g => m.set(g.nodeId, true));
        return m;
    });
    const [labels, setLabels] = useState<Map<string, string>>(() => {
        const m = new Map<string, string>();
        mapping.groups.forEach(g => m.set(g.nodeId, g.label));
        return m;
    });

    const confirmed = useRef(false);

    const handleConfirm = useCallback(() => {
        if (confirmed.current) return;
        confirmed.current = true;
        onConfirm(selections, labels);
    }, [onConfirm, selections, labels]);

    // Countdown
    useEffect(() => {
        const interval = setInterval(() => {
            setRemaining(prev => {
                const next = prev - 100;
                if (next <= 0) {
                    clearInterval(interval);
                    handleConfirm();
                    return 0;
                }
                return next;
            });
        }, 100);
        return () => clearInterval(interval);
    }, [handleConfirm]);

    // Build parent → children map
    const childMap = new Map<string | null, StructuringGroup[]>();
    for (const g of mapping.groups) {
        const parentId = g.parentId ?? null;
        if (!childMap.has(parentId)) childMap.set(parentId, []);
        childMap.get(parentId)!.push(g);
    }

    const progressPct = (remaining / timerMs.current) * 100;
    const totalSec = Math.ceil(remaining / 1000);
    const selectedCount = Array.from(selections.values()).filter(Boolean).length;

    function renderGroup(group: StructuringGroup, depth = 0): React.ReactNode {
        const children = childMap.get(group.nodeId) ?? [];
        const isSelected = selections.get(group.nodeId) ?? true;
        const currentLabel = labels.get(group.nodeId) ?? group.label;

        return (
            <div key={group.nodeId} style={{ marginLeft: depth * 16 }} className={depth ? 'mt-3' : ''}>
                <div className={`flex items-start gap-3 ${isSelected ? '' : 'opacity-60'}`}>
                    <input
                        type="checkbox"
                        checked={isSelected}
                        aria-label={currentLabel}
                        className="mt-3 w-4 h-4 flex-none accent-violet-950"
                        onChange={e => {
                            const updated = new Map(selections);
                            updated.set(group.nodeId, e.target.checked);
                            setSelections(updated);
                        }}
                    />
                    <div className="flex-1 min-w-0">
                        <input
                            type="text"
                            value={currentLabel}
                            disabled={!isSelected}
                            aria-label={t('phase5.labelField', { id: group.nodeId })}
                            className={FIELD}
                            onChange={e => {
                                const updated = new Map(labels);
                                updated.set(group.nodeId, e.target.value);
                                setLabels(updated);
                            }}
                        />
                        <p className="mt-1 text-xs font-mono text-slate-500 break-words">
                            {group.nodeId} · .{group.cssClass} · {t('phase5.pathCount', { count: group.keep?.length ?? 0 })}{group.merge ? t('phase5.mergeSuffix') : ''}
                        </p>
                    </div>
                </div>
                {children.map(child => renderGroup(child, depth + 1))}
            </div>
        );
    }

    const topLevel = childMap.get(null) ?? [];

    return (
        <section id="structure-review" aria-labelledby="structure-review-title" className="flex-1 flex flex-col min-h-0 bg-white border border-slate-200 text-xs text-slate-600">
            <header className="p-4 border-b border-slate-200">
                <h4 id="structure-review-title" className={SECTION_LABEL}>{t('phase5.reviewStructure')}</h4>
                {mapping.description && <p className="mt-2 leading-relaxed">{mapping.description}</p>}
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                {topLevel.map(g => renderGroup(g))}
                {mapping.discard?.length > 0 && (
                    <p className="pt-3 border-t border-slate-200 text-slate-500 break-words">
                        {t('phase5.discarded', { count: mapping.discard.length })} <span className="font-mono">{mapping.discard.join(', ')}</span>
                    </p>
                )}
            </div>

            <footer className="p-4 border-t border-slate-200 space-y-3">
                <div className="flex justify-between text-slate-500">
                    <span>{t('phase5.nodes', { selected: selectedCount, total: mapping.groups.length })}</span>
                    <span className="font-mono text-violet-950">{totalSec}s</span>
                </div>
                <div className="w-full h-1 bg-slate-200 rounded-full overflow-hidden" role="progressbar" aria-label={t('phase5.reviewStructure')} aria-valuenow={Math.round(progressPct)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-violet-600 rounded-full" style={{ width: `${progressPct}%` }} />
                </div>
                <button type="button" onClick={handleConfirm} className={`w-full ${BTN_PRIMARY}`}>
                    {t('phase5.confirm')}
                </button>
            </footer>
        </section>
    );
}
