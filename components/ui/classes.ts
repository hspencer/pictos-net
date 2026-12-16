/**
 * Class strings of docs/UI_CONVENTIONS.md section 5, written once.
 * Text is text-xs (not text-[10px]) so it follows the browser font size.
 * Used in: SVGGenerator (and its DraftChecklist), Phase5ReviewPanel, FocusViewModal.
 */
const DISABLED = 'disabled:opacity-50 disabled:cursor-not-allowed';

export const BTN_PRIMARY = 'flex items-center justify-center gap-2 bg-violet-950 text-white hover:bg-black px-6 py-3 font-bold uppercase text-xs tracking-widest transition-all shadow-lg disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed';
export const BTN_SECONDARY = `flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-600 hover:border-violet-950 hover:text-violet-950 px-4 py-2 text-xs transition-all ${DISABLED}`;
export const BTN_DESTRUCTIVE = `flex items-center justify-center gap-2 bg-white border border-slate-200 text-rose-600 hover:bg-rose-50 hover:border-rose-200 px-4 py-2 text-xs transition-all ${DISABLED}`;
export const BTN_ICON = 'p-2.5 border border-slate-200 text-slate-500 hover:border-violet-950 hover:text-violet-950 rounded-md transition-all';
export const FIELD = `w-full text-xs text-slate-600 border border-slate-200 p-3 bg-slate-50 focus:bg-white transition-colors ${DISABLED}`;
export const SECTION_LABEL = 'text-xs font-medium uppercase tracking-widest text-slate-500';
