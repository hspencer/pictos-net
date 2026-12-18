import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor,
  useSensor, useSensors, DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext, verticalListSortingStrategy, rectSortingStrategy,
  useSortable, arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ChevronLeft, GripVertical, X, Printer, Download, Plus, List, LayoutGrid,
} from 'lucide-react';
import { Sequence, Step, RowData } from '../types';
import { useTranslation } from '../hooks/useTranslation';
import { sentenceCase } from '../utils/textFormat';

interface SequenceEditorProps {
  sequence: Sequence;
  onSave: (seq: Sequence) => void;
  onBack: () => void;
  /** App.tsx creates a RowData pre-filled with `utterance` + returns a linked Step. */
  onAddStep: (utterance: string) => Step;
  onPrint: (seq: Sequence) => void;
  onDownloadZip: (seq: Sequence) => void;
  /** Renders every step; receives the step, drag handle, 1-based position, and
   *  a callback to remove the step (and optionally its linked row). */
  renderLinkedRow?: (
    step: Step,
    dragHandle: React.ReactNode,
    position: number,
    deleteStep: () => void,
  ) => React.ReactNode;
  /** Grid view: library rows so compact cells can show pictogram thumbnails. */
  rows?: RowData[];
  viewMode?: 'list' | 'grid';
  onViewModeChange?: (mode: 'list' | 'grid') => void;
}

// ── SortableStep ──────────────────────────────────────────────────────────────
// When a step is linked (rowId set) → delegates to renderLinkedRow.
// When unlinked → shows an autocomplete input that matches existing library rows.

function SortableStep({ step, onDelete, onUpdate, onGenerateNew, libraryRows, renderLinkedRow }: {
  step: Step;
  onDelete: () => void;
  onUpdate: (s: Step) => void;
  onGenerateNew: (utterance: string) => void;
  libraryRows: RowData[];
  renderLinkedRow: SequenceEditorProps['renderLinkedRow'];
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };
  const { t } = useTranslation();
  const [inputValue, setInputValue] = useState(step.utterance ?? '');
  const [showDropdown, setShowDropdown] = useState(false);

  const filteredRows = useMemo(() => {
    if (!inputValue.trim()) return [];
    const q = inputValue.toLowerCase();
    return libraryRows.filter(r => r.UTTERANCE.toLowerCase().includes(q)).slice(0, 8);
  }, [inputValue, libraryRows]);

  const dragHandle = (
    <button
      {...attributes}
      {...listeners}
      className="text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing touch-none"
      tabIndex={-1}
      aria-label={t('sequence.dragStep')}
    >
      <GripVertical size={14} />
    </button>
  );

  // Linked step — delegate to renderLinkedRow
  if (step.rowId && renderLinkedRow) {
    return (
      <div ref={setNodeRef} style={style}>
        {renderLinkedRow(step, dragHandle, step.position, onDelete)}
      </div>
    );
  }

  // Unlinked step — autocomplete input
  const submit = (utterance: string) => {
    if (!utterance.trim()) return;
    setShowDropdown(false);
    onGenerateNew(utterance.trim());
  };

  return (
    <div ref={setNodeRef} style={style}>
      <div className="relative flex items-center gap-2 p-3 border border-dashed border-violet-300 rounded-lg bg-violet-50/40">
        {dragHandle}
        <div className="flex-1 relative">
          <input
            value={inputValue}
            autoFocus
            onChange={e => { setInputValue(e.target.value); setShowDropdown(true); }}
            onKeyDown={e => {
              if (e.key === 'Enter') submit(inputValue);
              if (e.key === 'Escape') setShowDropdown(false);
            }}
            onFocus={() => inputValue.trim() && setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
            placeholder={t('sequence.stepPlaceholder')}
            className="w-full text-sm bg-transparent border-none outline-none focus:ring-0 text-slate-700 placeholder:text-slate-400"
          />
          {showDropdown && filteredRows.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-50 max-h-48 overflow-y-auto">
              {filteredRows.map(r => (
                <button
                  key={r.id}
                  className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-violet-50 transition-colors"
                  onMouseDown={() => {
                    onUpdate({ ...step, utterance: r.UTTERANCE, rowId: r.id, state: 'complete' });
                    setShowDropdown(false);
                  }}
                >
                  {sentenceCase(r.UTTERANCE)}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          onClick={() => submit(inputValue)}
          disabled={!inputValue.trim()}
          className="text-xs text-violet-600 hover:text-violet-800 disabled:opacity-30 font-medium transition-colors shrink-0"
        >
          {t('sequence.generateStep')}
        </button>
        <button onClick={onDelete} aria-label={t('sequence.deleteStep')} title={t('sequence.deleteStep')} className="p-1 text-slate-400 hover:text-red-500 transition-colors shrink-0">
          <X size={12} />
        </button>
      </div>
    </div>
  );
}

// ── SequenceGridCell ──────────────────────────────────────────────────────────
// Compact pictogram cell used in grid view — mirrors PictogramGridCell layout.

function SequenceGridCell({ step, row }: {
  step: Step;
  row?: RowData;
}) {
  const svg = row?.structuredSvg || row?.rawSvg;
  const bmp = row?.bitmap;
  // El texto del pictograma vive en row.UTTERANCE; step.utterance suele venir
  // nulo en pasos generados, por eso la grilla aparecia sin texto.
  const caption = row?.UTTERANCE || step.utterance || '';
  return (
    // Mirrors PictogramGridCell: tarjeta con area cuadrada arriba y pie de texto.
    <div className="relative border border-slate-200 hover:border-violet-300 bg-white shadow-sm hover:shadow-md transition-all flex flex-col group">
      {/* Area del pictograma — cuadrada, igual que PictogramGridCell */}
      <div className="relative aspect-square bg-slate-50 overflow-hidden">
        {svg ? (
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
            className="w-full h-full object-contain p-4"
            alt={caption}
            loading="lazy"
          />
        ) : bmp ? (
          <img src={bmp} className="w-full h-full object-contain p-4" alt={caption} loading="lazy" />
        ) : (
          <div className="w-full h-full bg-slate-50" aria-hidden="true" />
        )}
        {/* Numero de paso — chip arriba a la izquierda */}
        <span className="absolute top-2 left-2 z-10 text-[10px] font-bold text-slate-400 bg-white/90 rounded px-1 leading-tight tabular-nums">
          {step.position}
        </span>
      </div>

      {/* Pie — texto del pictograma, igual que PictogramGridCell (3 lineas, sin corte) */}
      <div className="p-3">
        <p className="text-xs font-medium text-slate-900 tracking-wide text-center line-clamp-3 min-h-[4.5rem] flex items-center justify-center">
          {sentenceCase(caption) || '...'}
        </p>
      </div>
    </div>
  );
}

// Sortable wrapper for grid mode
function SortableGridStep({ step, row }: {
  step: Step;
  row?: RowData;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.id });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners} className="touch-none cursor-grab active:cursor-grabbing">
      <SequenceGridCell step={step} row={row} />
    </div>
  );
}

// ── SequenceEditor ────────────────────────────────────────────────────────────

export function SequenceEditor({
  sequence, onSave, onBack, onAddStep, onPrint, onDownloadZip, renderLinkedRow,
  rows, viewMode = 'list', onViewModeChange,
}: SequenceEditorProps) {
  const { t } = useTranslation();
  const [steps, setSteps] = useState<Step[]>(sequence.steps);
  const [seqName, setSeqName] = useState(sequence.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Re-sync when switching to a different sequence
  useEffect(() => {
    setSteps(sequence.steps);
    setSeqName(sequence.name);
  }, [sequence.id]);

  // Sync external step updates (e.g., row generation completed in App.tsx).
  // Uses a functional updater to break the auto-save ↔ sync feedback loop:
  // when App.tsx reflects our own save back as a new array reference with
  // identical data, returning `prev` prevents a re-render and no further
  // auto-save fires.
  useEffect(() => {
    setSteps(prev => {
      if (prev.length !== sequence.steps.length) return sequence.steps;
      const changed = sequence.steps.some((s, i) =>
        prev[i].id !== s.id ||
        prev[i].rowId !== s.rowId ||
        prev[i].utterance !== s.utterance ||
        prev[i].state !== s.state ||
        prev[i].position !== s.position
      );
      return changed ? sequence.steps : prev;
    });
  }, [sequence.steps]);

  // Auto-save on every local change
  useEffect(() => {
    onSave({
      ...sequence,
      name: seqName,
      steps,
      modifiedAt: new Date().toISOString(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, seqName]);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setSteps(prev => {
      const oldIdx = prev.findIndex(s => s.id === active.id);
      const newIdx = prev.findIndex(s => s.id === over.id);
      const moved = arrayMove(prev, oldIdx, newIdx);
      return moved.map((s: Step, i: number): Step => Object.assign({}, s, { position: i + 1 }));
    });
  };

  const deleteStep = useCallback((id: string) => {
    setSteps(prev =>
      prev.filter(s => s.id !== id).map((s, i) => ({ ...s, position: i + 1 }))
    );
  }, []);

  const updateStep = useCallback((updated: Step) => {
    setSteps(prev => prev.map(s => s.id === updated.id ? updated : s));
  }, []);

  const addStep = () => {
    setSteps(prev => [...prev, {
      id: crypto.randomUUID(),
      position: prev.length + 1,
      utterance: null,
      rowId: null,
      state: 'blank' as const,
    }]);
  };

  const commitName = () => {
    const name = seqName.trim();
    if (!name) setSeqName(sequence.name);
    setIsEditingName(false);
  };

  const startEditingName = () => {
    setIsEditingName(true);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  };

  const linkedSteps = steps.filter(s => s.rowId !== null);
  const canExport = linkedSteps.length > 0;
  const currentSeq = { ...sequence, name: seqName, steps, modifiedAt: new Date().toISOString() };

  return (
    <div className="py-4 space-y-6 animate-in fade-in duration-300">

      {/* Header — back link above title, exports to the right */}
      <div className="space-y-1">

        {/* Back button — sits above the title, not beside it */}
        <button
          onClick={onBack}
          className="flex items-center gap-1 text-xs text-slate-400 hover:text-violet-700 transition-colors"
        >
          <ChevronLeft size={12} />
          {t('sequence.back')}
        </button>

        {/* Title row + export actions */}
        <div className="flex items-center gap-4">

          {/* Sequence name — same amber-bg style as the row utterance field */}
          <div className="flex-1 min-w-0">
            {isEditingName ? (
              <input
                ref={nameInputRef}
                value={seqName}
                onChange={e => setSeqName(e.target.value)}
                onBlur={commitName}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitName();
                  if (e.key === 'Escape') { setSeqName(sequence.name); setIsEditingName(false); }
                }}
                autoFocus
                className="w-full text-2xl font-bold text-slate-900 bg-amber-50 border-none outline-none focus:ring-0 rounded px-1 leading-tight"
              />
            ) : (
              <h2
                onClick={startEditingName}
                className="text-2xl font-bold text-slate-900 cursor-text hover:bg-amber-50 transition-colors rounded px-1 truncate leading-tight"
                title={seqName}
              >
                {seqName}
              </h2>
            )}
          </div>

          {/* Export actions + view toggle */}
          <div className="flex items-center gap-3 shrink-0">
            {onViewModeChange && (
              <div className="flex items-center gap-1 border-r border-slate-100 pr-3">
                <button
                  onClick={() => onViewModeChange('list')}
                  title={t('library.viewList')}
                  aria-pressed={viewMode === 'list'}
                  className={`transition-colors ${viewMode === 'list' ? 'text-violet-700' : 'text-slate-300 hover:text-slate-500'}`}
                >
                  <List size={14} aria-hidden="true" />
                </button>
                <button
                  onClick={() => onViewModeChange('grid')}
                  title={t('library.viewGrid')}
                  aria-pressed={viewMode === 'grid'}
                  className={`transition-colors ${viewMode === 'grid' ? 'text-violet-700' : 'text-slate-300 hover:text-slate-500'}`}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            <button
              onClick={() => onPrint(currentSeq)}
              disabled={!canExport}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-violet-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Printer size={14} />
              {t('sequence.printSequence')}
            </button>
            <button
              onClick={() => onDownloadZip(currentSeq)}
              disabled={!canExport}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-violet-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Download size={14} />
              {t('sequence.downloadPictogramas')}
            </button>
          </div>
        </div>

        {/* Step count — below the title row */}
        <p className="text-xs text-slate-400 px-1">
          {t('sequence.stepsCount', { count: steps.length, complete: linkedSteps.length })}
        </p>
      </div>

      {/* Sortable step list — list or grid layout */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        {viewMode === 'grid' ? (
          <SortableContext items={steps.map(s => s.id)} strategy={rectSortingStrategy}>
            <div id="sequence-steps" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {steps.map(step => (
                <SortableGridStep
                  key={step.id}
                  step={step}
                  row={rows?.find(r => r.id === step.rowId)}
                />
              ))}
            </div>
          </SortableContext>
        ) : (
          <SortableContext items={steps.map(s => s.id)} strategy={verticalListSortingStrategy}>
            <div id="sequence-steps" className="space-y-2">
              {steps.map(step => (
                <SortableStep
                  key={step.id}
                  step={step}
                  onDelete={() => deleteStep(step.id)}
                  onUpdate={updateStep}
                  onGenerateNew={utterance => {
                    const linked = onAddStep(utterance);
                    updateStep({ ...step, rowId: linked.rowId, utterance, state: 'complete' });
                  }}
                  libraryRows={rows ?? []}
                  renderLinkedRow={renderLinkedRow}
                />
              ))}
            </div>
          </SortableContext>
        )}
      </DndContext>

      {/* Add step */}
      <button
        onClick={addStep}
        className="flex items-center gap-2 text-xs text-slate-400 hover:text-violet-600 transition-colors py-2"
      >
        <Plus size={14} />
        {t('sequence.addStep')}
      </button>

      {!canExport && steps.length > 0 && (
        <p className="text-xs text-slate-400 italic">{t('sequence.noCompleteSteps')}</p>
      )}
    </div>
  );
}
