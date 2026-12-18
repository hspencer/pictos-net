import { MODEL_CATALOG, modelIdsForPhase, DEFAULT_MODELS } from './netlify/functions/_shared/modelCatalog.js';
import { generationSchema as NLU_GENERATION_SCHEMA } from './schemas/pictos-nlu-schema/index.js';


export interface NLUMetadata {
  speech_act: string;
  intent: string;
  timestamp?: string;
  speaker_id?: string;
}

export interface NLUFrameRole {
  type: string;
  surface?: string;
  lemma?: string;
  definiteness?: string;
  ref?: string;
  ref_frame?: string;
}

export interface NLUFrame {
  id?: string;
  frame_name: string;
  frame_label?: string;
  lexical_unit: string;
  roles: Record<string, NLUFrameRole>;
}

export interface NLUVisualGuidelines {
  focus_actor: string;
  secondary_actor?: string;
  salience?: Record<string, number>;
  action_core: string;
  object_core: string;
  context: string;
  temporal: string;
}

export interface Pragmatics {
  politeness: string;
  formality: string;
  expected_response: string;
  urgency?: string;
  speaker_stance?: string;
}

export interface LogicalForm {
  event: string;
  modality: string;
  negation?: boolean;
  aspect?: string;
  tense?: string;
}

export interface NLUData {
  schemaVersion?: "1.1.0";
  utterance: string;
  lang: string;
  domain?: string;
  metadata: NLUMetadata;
  frames: NLUFrame[];
  nsm_explications: Record<string, string>;
  logical_form: LogicalForm;
  pragmatics: Pragmatics;
  visual_guidelines: NLUVisualGuidelines;
}

export type StepStatus = 'idle' | 'processing' | 'completed' | 'error' | 'outdated' | 'review';

// ── NLU Model (Phases 1+2: COMPRENDER + COMPONER) ────────────────────────────

export type NluModel =
  | 'claude-haiku-5-5'
  | 'gpt-6-luna'
  | 'claude-haiku-4-5-20251001'
  | 'claude-sonnet-4-6'
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'gpt-5.6-luna'
  | 'gpt-5.6-terra'
  | 'gpt-5.6-sol';

export const NLU_MODELS: { id: NluModel; label: string; status: string }[] = modelIdsForPhase(1)
  .map(id => ({ id: id as NluModel, label: MODEL_CATALOG[id].label, status: MODEL_CATALOG[id].status }));

export const DEFAULT_NLU_MODEL = DEFAULT_MODELS[1] as NluModel;

// ── Phase 5: ESTRUCTURAR ─────────────────────────────────────────────────────

export type Phase5StructuringModel =
  | 'claude-sonnet-4-6'
  | 'claude-opus-4-6'
  | 'gemini-2.5-pro'
  | 'gemini-2.5-flash'
  | 'gpt-5.6-luna'
  | 'gpt-5.6-terra'
  | 'gpt-5.6-sol';
// Nota: gemini-2.0-flash se retiro del selector el 2026-06-13: el proyecto
// pictos-vertex devuelve 404 NOT_FOUND para ese modelo en global y us-central1.

export const PHASE5_MODELS: { id: Phase5StructuringModel; label: string; status: string }[] = modelIdsForPhase(5)
  .map(id => ({ id: id as Phase5StructuringModel, label: MODEL_CATALOG[id].label, status: MODEL_CATALOG[id].status }));

// Structuring is the finest visual-judgment task in the pipeline and runs
// manually at low volume — default to the most capable model, not the fastest.
export const DEFAULT_PHASE5_MODEL = DEFAULT_MODELS[5] as Phase5StructuringModel;

export interface MergedPath {
  // Computed locally (exact geometric union via svgBooleanOps) — the model
  // only proposes `sources`; it never authors path data itself.
  d?: string;
  sources: string[]; // original path ids that were merged
}

export interface StructuringGroup {
  nodeId: string;
  label: string;
  cssClass: string;
  parentId?: string | null;
  keep: string[];
  merge?: MergedPath | null;
  selected: boolean; // default true; toggled in Phase5_Review
}

export interface StructuringMapping {
  description: string;
  groups: StructuringGroup[];
  discard: string[];
}



/**
 * Semantic concept of a visual element, derived from the NLU frame roles in
 * Phase 2 (COMPONER). Flows through to the structured SVG as `data-concept`
 * so the final DOM is congruent with the comprehension phase.
 * Used in: claudeService (compose_pictogram schema) and svgStructureService
 * (flattenElements, renderGroup, renderRedrawGroup).
 */
export type VisualConcept = 'Root' | 'Agent' | 'Action' | 'Object' | 'Context' | 'Element';

export const VISUAL_CONCEPTS: VisualConcept[] = ['Root', 'Agent', 'Action', 'Object', 'Context', 'Element'];

export interface VisualElement {
  id: string;
  /** Semantic concept from the NLU frame roles (Phase 2). Optional for
   *  backwards compatibility — legacy rows fall back to id-prefix guessing. */
  concept?: VisualConcept;
  children?: VisualElement[];
}

// === Intervention Recording (see specs/intervention-recording.allium) ===

export type InterventionPhase =
  | 'utterance'
  | 'nlu'
  | 'elements'
  | 'prompt'
  | 'svg_raw'
  | 'svg_structured';
export type InterventionEventKind = 'edit' | 'discard';
export type ElementOpKind = 'add' | 'remove' | 'rename' | 'reorder';

/**
 * Lightweight indicative summary of an SVG artifact, stored on
 * intervention events for the svg_raw / svg_structured phases instead
 * of the full SVG content (which can be hundreds of KB).
 * See specs/intervention-recording.allium § SvgMetrics.
 */
export interface SvgMetrics {
  size: number;             // byte length of the SVG string
  entities: number;         // count of geometric DOM elements
  classes: string[];        // ordered union of all class= values
  structuralHash: string;   // 8-char fingerprint of all `d=` attributes
}

/**
 * Portability header injected ONLY when a row leaves its containing
 * library (e.g. "Copy Row" → clipboard). Inside a library export the
 * library config already carries this information, so events never
 * duplicate it. See specs/intervention-recording.allium § 1.
 */
export interface RowClipboardContext {
  lang: string;
  uiLang?: string;
  geoContext?: { lat: string; lng: string; region: string };
}

export interface InterventionEvent {
  /** Stable short id (8-char hex) generated at creation. Lets per-event
   *  annotations and audit-panel curation survive reordering or partial
   *  deletion of the events array. */
  id: string;
  phase: InterventionPhase;
  kind: InterventionEventKind;
  at: string; // ISO 8601
  op?: ElementOpKind; // present iff phase = 'elements' and kind = 'edit'
  before?: unknown;
  after?: unknown; // absent when kind = 'discard'
  /** Gemini model id that produced the artifact being discarded. Only
   *  set on discard events for AI-generated phases (nlu, elements, prompt). */
  modelId?: string;
}

export interface InterventionSession {
  startedAt: string;
  endedAt?: string;
  events: InterventionEvent[];
}

export interface RowInterventionLog {
  sessions: InterventionSession[];
}

export interface RecordingSetting {
  enabled: boolean;
}

/** Evidence for newly accepted Phase 1/2 outputs; not an archive of all attempts.
 * inputSnapshot is the credential-free application request, not provider wire data. */
export interface PhaseExecution {
  id: string;
  phase: 1 | 2;
  createdAt: string;
  model: string;
  provider: 'google' | 'anthropic' | 'openai';
  actualModel?: string;
  reasoningEffort?: string;
  durationMs?: number;
  providerRequestId?: string;
  usage?: Record<string, unknown>;
  contractId: string;
  contractVersion: string;
  contractHash: string;
  promptVersion: string;
  promptHash: string;
  inputSnapshot: unknown;
  inputHash: string;
  outputHash: string;
  validated: true;
  requestId?: string;
}

export type SvgEditorSource = 'raw' | 'structured' | 'draft';
export interface SvgStructureDiagnostic { key: string; fields?: string[]; }

export interface RowData {
  id: string;
  UTTERANCE: string;

  /** New accepted semantic executions; absence on historical data stays unknown. */
  phaseExecutions?: PhaseExecution[];
  /**
   * Why the last failed phase failed, already translated, so the cause
   * survives a reload. No communicative content; cleared when the phase
   * next succeeds. Internal phase numbers (5 = ESTRUCTURAR).
   */
  lastFailure?: { phase: 1 | 2 | 3 | 5; message: string; at: string };
  /**
   * Meaning-preserving NLU repairs applied silently on load (letter case and
   * approved equivalences), each with its original value. See
   * netlify/functions/_shared/nluMigration.js.
   */
  nluMigration?: { contract: string; at: string; changes: { path: string; from: unknown; to?: string; rule: 'case' | 'approved' | 'empty' }[] };
  /** Original values requiring safe UI defaults during import; never training approval. */
  importOriginalValues?: Record<string, unknown>;

  // Pipeline Data
  // Phase 1: "Comprender" (Understanding) - NLU Analysis
  NLU?: NLUData | string;

  // Phase 2: "Componer" (Compose) - Visual Strategy
  elements?: VisualElement[];
  prompt?: string;
  /** Elements were edited after `prompt` was last generated. Hand-editing the
   *  prompt does not clear it; only a regeneration does. */
  promptStale?: boolean;

  // Phase 3: "Producir" (Produce) - Image Generation
  bitmap?: string;       // Base64 PNG data URL — set by bitmap-producing models
  rawSvg?: string;       // Native SVG — set by vector models in Phase 3 (Gemini image / Recraft vector)
  structuredSvg?: string; // Historical bytes may be unvalidated; new promotions use mf-svg v2.
  /** Exact-byte reference claim; verify against SVG before trusting imported data. */
  svgReference?: { schemaVersion: string; revisionId: string; sha256: string; byteLength: number };
  /** Candidate retained separately for editing; never a completed canonical artifact. */
  structuredSvgDraft?: string;
  structuredSvgDraftDiagnostic?: SvgStructureDiagnostic;
  /** Model that produced Phase 3 output. Frozen at Phase 3 completion. */
  generationModel?: GenerationModel;
  /** OpenAI quality frozen with the generated artifact, not the current config. */
  generationQuality?: OpenAIImageQuality;
  /** What the image model received for the current image; replaced with it.
   *  Absent on images made before 2026-12-12. */
  imageRequest?: ImageRequest;

  // Discard flags. When true, the artifact is preserved on disk and in
  // memory (for telemetry / research / regeneration) but is NOT
  // considered valid by downstream consumers — notably the PDF picker,
  // which falls through to the next downstream artifact. Cleared
  // automatically whenever the matching artifact is (re)generated.
  bitmapDiscarded?: boolean;
  rawSvgDiscarded?: boolean;
  structuredSvgDiscarded?: boolean;

  // Global Pipeline Status
  status: 'idle' | 'processing' | 'completed' | 'error';

  // Step Statuses
  nluStatus: StepStatus;            // Phase 1: Comprender (Claude Haiku → NLU)
  visualStatus: StepStatus;         // Phase 2: Componer  (Claude Haiku → VisualDOM + prompt)
  bitmapStatus: StepStatus;         // Phase 3: Producir  (image generation model → rawSvg or bitmap)
  structuredSvgStatus?: StepStatus; // Phase 5: Estructurar (vision model → structuredSvg)
  phase5Mapping?: StructuringMapping; // intermediate result awaiting review (recording mode)

  // Metrics
  nluDuration?: number;
  visualDuration?: number;
  bitmapDuration?: number;

  // Runtime step timestamps (ms since epoch). Set when a step begins, cleared on completion/error.
  // Not persisted — sanitizeRow deletes them on load.
  nluStartedAt?: number;
  visualStartedAt?: number;
  bitmapStartedAt?: number;
  structuredSvgStartedAt?: number;

  // Intervention recording (see specs/intervention-recording.allium)
  interventionLog?: RowInterventionLog;

  // Communication boards audio (see specs/boards.allium)
  // Base64 data URL of a recorded audio clip; null / absent = no audio recorded.
  audio?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  type: 'info' | 'error' | 'success';
  message: string;
}

export interface SVGStyleConfig {
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity?: number;
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
  [key: string]: any; // Allow custom properties
}

import type { StyleDefinition, KeyframeDefinition } from './lib/style-editor/lib/types';

// ── Generation Model ─────────────────────────────────────────────────────────

/** The Phase 3 generation models, by stable API identifier. */
export type GenerationModel =
  | 'gpt-image-2.5-flare'
  | 'arrow-2'
  | 'gpt-image-2'
  | 'gemini-2.5-flash-image'
  | 'gemini-3.1-flash-image'
  | 'gemini-3-pro-image'
  | 'recraftv4_1'
  | 'recraftv4_1_vector'
  | 'recraftv4_1_utility_vector'
  | 'recraftv4_1_pro_vector'
  | 'recraftv4_1_pro'
  | 'recraftv4_1_utility'
  | 'recraftv4_1_utility_pro'
  | 'recraftv4_1_utility_pro_vector'
  | 'recraftv4_styles'
  | 'recraftv4_styles_vector'
  | 'recraftv4_styles_pro'
  | 'recraftv4_styles_pro_vector';

/** Output type classification, from the catalog: SVG models are 'vector', the rest produce PNG ('bitmap'). */
export type ModelFamily = 'bitmap' | 'vector';
export type OpenAIImageQuality = 'low' | 'medium' | 'high';

export function getModelFamily(model: GenerationModel): ModelFamily {
  return MODEL_CATALOG[model]?.output === 'vector' ? 'vector' : 'bitmap';
}

export const DEFAULT_GENERATION_MODEL = DEFAULT_MODELS[3] as GenerationModel;

/** Model configured for a phase, with the same fallbacks the settings selectors show. */
export function configuredModel(config: GlobalConfig, phase: 1 | 2 | 3 | 5): string {
  if (phase === 1) return config.comprenderModel ?? config.nluModel ?? DEFAULT_NLU_MODEL;
  if (phase === 2) return config.componerModel ?? config.nluModel ?? DEFAULT_NLU_MODEL;
  if (phase === 3) return config.generationModel ?? DEFAULT_GENERATION_MODEL;
  return config.phase5Model ?? DEFAULT_PHASE5_MODEL;
}

/** Human-readable labels for GenerationModel values (used by GenerationModelSelector). */
export const GENERATION_MODEL_LABELS = Object.fromEntries(
  modelIdsForPhase(3).map(id => [id, MODEL_CATALOG[id].label]),
) as Record<GenerationModel, string>;


const VALID_GENERATION_MODELS = modelIdsForPhase(3);

/** Migrates a stored generationModel string — maps removed -preview IDs to stable IDs. */
export function migrateGenerationModel(model: string | undefined): GenerationModel {
  if (!model) return DEFAULT_GENERATION_MODEL;
  if (model === 'gemini-3.1-flash-image-preview') return 'gemini-3.1-flash-image';
  if (model === 'gemini-3-pro-image-preview') return 'gemini-3-pro-image';
  if ((VALID_GENERATION_MODELS as readonly string[]).includes(model)) return model as GenerationModel;
  return DEFAULT_GENERATION_MODEL;
}

/** Result from Phase 3 (PRODUCIR). Exactly one of svg/bitmap will be set. */
/** Exact text sent to the image model, kept as evidence of the generation. */
export interface ImageRequest {
  prompt: string;
  /** Quiver receives the library style apart from the content. */
  instructions?: string;
  /** Recraft palette. */
  colors?: string[];
  /** The spatial instruction predated the last element edit when this was sent. */
  promptStale?: boolean;
  createdAt: string;
}

export interface Phase3Result {
  /** Present for vector models (Recraft *_vector) — native SVG string. */
  svg?: string;
  /** Present for all bitmap-producing models — base64 PNG data URL. */
  bitmap?: string;
  generationModel: GenerationModel;
  generationQuality?: OpenAIImageQuality;
  imageRequest: ImageRequest;
}

// ── Config ───────────────────────────────────────────────────────────────────

export interface GlobalConfig {
  lang: string; // Language for NLU processing (e.g., 'es', 'en')
  uiLang?: 'en-GB' | 'es-419'; // UI language (independent from NLU language)
  geoContext?: {
    lat: string;
    lng: string;
    region: string;
  };

  /** @deprecated v2.0 — was Gemini Image aspect ratio; no longer used. Kept for persistence compatibility. */
  aspectRatio?: string;
  /** @deprecated v2.0 — migrated to generationModel on first load. */
  imageModel?: string;
  /** @deprecated Use comprenderModel + componerModel instead.
   *  Migration fallback: if neither field is set, both phases use this value. */
  nluModel?: NluModel;
  /** Phase 1 (COMPRENDER) model. Persisted per library. Defaults to DEFAULT_NLU_MODEL. */
  comprenderModel?: NluModel;
  /** Phase 2 (COMPONER) model. Persisted per library. Defaults to DEFAULT_NLU_MODEL. */
  componerModel?: NluModel;
  /** Phase 3 generation model. Persisted in localStorage. */
  generationModel: GenerationModel;
  /** OpenAI rendering quality; missing values use low. Does not alter existing images. */
  openaiImageQuality?: OpenAIImageQuality;
  /** Phase 5 structuring model. Persisted in localStorage. Defaults to DEFAULT_PHASE5_MODEL. */
  phase5Model?: Phase5StructuringModel;
  /** Whether the "Configuración avanzada" panel section is expanded. Persisted. */
  advancedConfigOpen?: boolean;
  name: string;
  credits?: string; // Autores/institución para atribución de la librería
  license: string;
  visualStylePrompt: string;
  /** Semantic domain context injected into Phase 1 (COMPRENDER) and Phase 2 (COMPONER).
   *  Tells the NLU how to interpret utterances within a specific domain (e.g. "computer
   *  interface", "hospital", "cooking"). Separate from visualStylePrompt which targets Phase 3. */
  domainContext?: string;
  /** Intervention recording setting (see specs/intervention-recording.allium) */
  recording?: RecordingSetting;
  /** Library presentation mode (see specs/library-views.allium) */
  libraryViewMode?: 'list' | 'grid';
  /** Preferred colors sent to Recraft as controls.colors (hex strings, max 10). Recraft-specific; ignored by Gemini. */
  paletteColors?: string[];
  /** Existing Recraft style UUID. Required by V4 Styles; no paid style creation is implicit. */
  recraftStyleId?: string;
}



export const VOCAB = {
  speech_act: NLU_GENERATION_SCHEMA.properties.metadata.properties.speech_act.enum,
  intent: NLU_GENERATION_SCHEMA.properties.metadata.properties.intent.enum,
  role_type: ['Agent', 'Object', 'Event', 'Attribute', 'Place', 'Time', 'Abstract', 'Quantity', 'Recipient', 'Instrument'],
  definiteness: ['none', 'definite', 'indefinite'],
  lang: ['es-419', 'en-GB'] as const,
  domain: [
    'transporte',
    'salud',
    'alimentación',
    'educación',
    'vida_cotidiana',
    'trabajo',
    'emociones',
    'tiempo_libre',
    'dinero',
    'seguridad',
    'comunicación',
    'lugar',
    'trámites',
  ] as const,
};

/** NSM 65 semantic primes (Goddard & Wierzbicka, Chart v19, 2017) — bilingual ES/EN */
export const VOCAB_NSM = {
  substantives: {
    en: ['I', 'YOU', 'SOMEONE', 'SOMETHING~THING', 'PEOPLE', 'BODY'],
    es: ['YO', 'TÚ~USTED', 'ALGUIEN', 'ALGO~COSA', 'GENTE~PERSONAS', 'CUERPO']
  },
  relational_substantives: {
    en: ['KIND', 'PART'],
    es: ['TIPO~CLASE', 'PARTE']
  },
  determiners: {
    en: ['THIS', 'THE SAME', 'OTHER~ELSE'],
    es: ['ESTE~ESTO', 'EL MISMO', 'OTRO']
  },
  quantifiers: {
    en: ['ONE', 'TWO', 'SOME', 'ALL', 'MUCH~MANY', 'LITTLE~FEW'],
    es: ['UNO', 'DOS', 'ALGUNOS', 'TODO~TODOS', 'MUCHO~MUCHOS', 'POCO~POCOS']
  },
  evaluators: {
    en: ['GOOD', 'BAD'],
    es: ['BUENO', 'MALO']
  },
  descriptors: {
    en: ['BIG', 'SMALL'],
    es: ['GRANDE', 'PEQUEÑO']
  },
  mental_predicates: {
    en: ['THINK', 'KNOW', 'WANT', "DON'T WANT", 'FEEL', 'SEE', 'HEAR'],
    es: ['PENSAR', 'SABER', 'QUERER', 'NO QUERER', 'SENTIR', 'VER', 'OÍR']
  },
  speech: {
    en: ['SAY', 'WORDS', 'TRUE'],
    es: ['DECIR', 'PALABRAS', 'VERDAD']
  },
  actions_events_movement: {
    en: ['DO', 'HAPPEN', 'MOVE'],
    es: ['HACER', 'PASAR~OCURRIR', 'MOVER~MOVERSE']
  },
  existence_possession: {
    en: ['BE (THERE IS)', 'HAVE'],
    es: ['HAY~ESTAR', 'TENER']
  },
  life_death: {
    en: ['LIVE', 'DIE'],
    es: ['VIVIR', 'MORIR']
  },
  time: {
    en: ['WHEN~TIME', 'NOW', 'BEFORE', 'AFTER', 'A LONG TIME', 'A SHORT TIME', 'FOR SOME TIME', 'MOMENT'],
    es: ['CUÁNDO~TIEMPO', 'AHORA', 'ANTES', 'DESPUÉS', 'MUCHO TIEMPO', 'POCO TIEMPO', 'POR UN TIEMPO', 'MOMENTO']
  },
  space: {
    en: ['WHERE~PLACE', 'HERE', 'ABOVE', 'BELOW~UNDER', 'FAR', 'NEAR', 'SIDE', 'INSIDE', 'TOUCH'],
    es: ['DÓNDE~LUGAR', 'AQUÍ', 'ARRIBA~ENCIMA', 'ABAJO~DEBAJO', 'LEJOS', 'CERCA', 'LADO', 'DENTRO', 'TOCAR']
  },
  logical_concepts: {
    en: ['NOT', 'MAYBE', 'CAN', 'BECAUSE', 'IF'],
    es: ['NO', 'QUIZÁS~TAL VEZ', 'PODER', 'PORQUE', 'SI']
  },
  intensifier_augmentor: {
    en: ['VERY', 'MORE'],
    es: ['MUY', 'MÁS']
  },
  similarity: {
    en: ['LIKE~AS~WAY'],
    es: ['COMO~ASÍ']
  }
};

/** Get flat list of NSM primes for a given language key */
export const getNSMPrimes = (langKey: 'en' | 'es'): string[] => {
  return Object.values(VOCAB_NSM).flatMap(cat => cat[langKey]);
};

// ── Multi-Library ──────────────────────────────────────────────────────────

export interface LibraryMeta {
  id: string;
  name: string;
  createdAt: string;     // ISO-8601
  modifiedAt: string;    // ISO-8601
  pictogramCount: number;
  sequenceCount: number;
  boardCount?: number;
  language?: string;
  sourceTemplate?: string;  // filename in /libraries/ — set when loaded from a template card
  sourceUrl?: string;       // catalogue URL — set when opened from librerias.pictos.net
  sharedUrls?: string[];    // catalogue entries (one per part) — set when shared with the community
  sharedAt?: string;        // ISO-8601
}

// ── Sequences ──────────────────────────────────────────────────────────────

export type StepState = 'blank' | 'pending' | 'complete';

export interface Step {
  id: string;
  position: number;       // 1-based, always contiguous
  utterance: string | null;
  rowId: string | null;   // non-null iff state = 'complete'
  state: StepState;
}

export interface Sequence {
  id: string;
  libraryId: string;
  name: string;
  steps: Step[];
  createdAt: string;
  modifiedAt: string;
}

// ── Boards ──────────────────────────────────────────────────────────────────

export type FitzgeraldColor = 'amarillo' | 'verde' | 'azul' | 'naranja' | 'rosa' | 'morado' | 'rojo' | 'cafe' | 'gris';

export const FITZGERALD_BG: Record<FitzgeraldColor, string> = {
  amarillo: '#FEF08A',  // Personas / pronombres
  verde:    '#BBF7D0',  // Verbos / acciones
  azul:     '#BFDBFE',  // Adjetivos / descriptores
  naranja:  '#FED7AA',  // Sustantivos / objetos
  rosa:     '#FBCFE8',  // Preposiciones / palabras funcionales
  morado:   '#DDD6FE',  // Expresiones sociales / saludos
  // Rojo and café are more saturated than the rest on purpose: a pale red
  // reads as rosa and a pale brown as naranja at board distance.
  rojo:     '#FCA5A5',  // Negación / urgencia (no, ayuda, me duele)
  cafe:     '#D6BFA8',  // Adverbios: tiempo, lugar, cantidad
  gris:     '#E2E8F0',  // Artículos / palabras secundarias
};

export interface GridDimensions {
  rows: number;
  cols: number;
}

export interface CellPosition {
  rowIndex: number;
  colIndex: number;
}

export interface BoardCell {
  id: string;
  position: CellPosition;
  color: FitzgeraldColor;
  rowId: string | null;
}

export interface Board {
  id: string;
  libraryId: string;
  name: string;
  grid: GridDimensions;
  cells: BoardCell[];
  showLabels?: boolean;   // whether utterance text is shown below each cell's pictogram
  createdAt: string;
  modifiedAt: string;
  // mode is NOT persisted — always resets to 'edit' on open
}
