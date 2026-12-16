/**
 * Library configuration migration, shared by the app (applied on every library
 * load, template import and backup restore) and scripts/migrate-library-templates.mjs
 * (rewrites the shipped templates). One source, like nluMigration.js.
 *
 * Changes, each reported in `changes`:
 *   - legacy fields: imageModel (→ generationModel when none is set),
 *     aspectRatio and author (→ name) are removed;
 *   - renamed preview ids map to their stable id;
 *   - a model that cannot run its phase (retired or unknown) is removed, so the
 *     phase follows the current default (user decision 2026-10-30);
 *   - with `pins: 'drop'` (templates), every declared model is removed: a
 *     template follows the defaults of the version that imports it. Rows keep
 *     the model that actually produced them;
 *   - per-library styles (`svgStyles`, `svgStyleDefs`, `svgKeyframes`) are
 *     removed: every library uses the atomic framework (services/svgFramework.ts)
 *     and each certified SVG carries the rules it uses.
 *
 * No other field is touched; the input is not mutated.
 */
import { modelSupportsPhase } from './modelCatalog.js';

const MODEL_FIELDS = { comprenderModel: [1], componerModel: [2], nluModel: [1, 2], generationModel: [3], phase5Model: [5] };
const RENAMED = { 'gemini-3.1-flash-image-preview': 'gemini-3.1-flash-image', 'gemini-3-pro-image-preview': 'gemini-3-pro-image' };

/** Same mapping the app has always applied to the pre-v2 imageModel field. */
function fromImageModel(imageModel) {
  if (imageModel === 'recraftv4_1_vector' || imageModel === 'recraftv4_1') return imageModel;
  if (imageModel.includes('pro')) return 'gemini-3-pro-image';
  return 'gemini-2.5-flash-image';
}

/**
 * @param {object} config  stored or template GlobalConfig
 * @param {{ pins?: 'keep' | 'drop' }} [options]
 * @returns {{ config: object, changes: string[] }}
 */
export function migrateLibraryConfig(config, { pins = 'keep' } = {}) {
  const next = { ...(config ?? {}) };
  const changes = [];

  if (next.author !== undefined) {
    if (!next.name) next.name = next.author;
    delete next.author;
    changes.push('author → name');
  }
  if (next.imageModel !== undefined) {
    if (pins === 'keep' && !next.generationModel && typeof next.imageModel === 'string') {
      next.generationModel = fromImageModel(next.imageModel);
      changes.push(`imageModel ${next.imageModel} → generationModel ${next.generationModel}`);
    }
    delete next.imageModel;
    changes.push('imageModel removed');
  }
  if (next.aspectRatio !== undefined) {
    delete next.aspectRatio;
    changes.push('aspectRatio removed');
  }

  for (const [field, phases] of Object.entries(MODEL_FIELDS)) {
    const value = next[field];
    if (value === undefined) continue;
    if (pins === 'drop') {
      delete next[field];
      changes.push(`${field} ${value} removed (template follows defaults)`);
      continue;
    }
    if (RENAMED[value]) {
      next[field] = RENAMED[value];
      changes.push(`${field} ${value} → ${next[field]}`);
    }
    if (!phases.every(p => modelSupportsPhase(next[field], p))) {
      changes.push(`${field} ${next[field]} removed (retired or unknown; phase follows the default)`);
      delete next[field];
    }
  }

  for (const field of ['svgStyles', 'svgStyleDefs', 'svgKeyframes']) {
    if (next[field] === undefined) continue;
    delete next[field];
    changes.push(`${field} removed (atomic style framework)`);
  }

  return { config: next, changes };
}
