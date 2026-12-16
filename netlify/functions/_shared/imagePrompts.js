/**
 * PRODUCIR (phase 3) prompt builders: the one source for browser and server
 * (individual, cascade, Vertex batch and full-pipeline batch). Pure, no I/O.
 *
 * Element ids are snake_case and the composition quotes them ('persona_que_pregunta').
 * Image models draw quoted identifiers as captions (benchmark 2026-11-01:
 * Gemini 2.5 Flash Image and Gemini 3 Pro Image labelled the scene with them),
 * so the image prompt gets plain words. The stored composition is untouched.
 */
const words = id => String(id).replace(/[_-]+/g, ' ').trim();

export function formatElements(els, depth = 0) {
  if (!Array.isArray(els)) return '';
  return els.map(el => {
    const kids = el.children?.length ? '\n' + formatElements(el.children, depth + 1) : '';
    return `${'  '.repeat(depth)}- ${words(el.id)}${kids}`;
  }).join('\n');
}

/** Composition prompt with every quoted id turned into plain words. */
export const plainComposition = prompt => String(prompt ?? '').replace(/'([^'\n]+)'/g, (_, id) => words(id));

function semanticContext(nlu, config) {
  return [
    config?.domainContext?.trim() ? `Context of use: ${config.domainContext.trim()}` : '',
    config?.geoContext?.region ? `Geographic context: ${config.geoContext.region}` : '',
    nlu ? `Semantic analysis (reference only, never render its text): ${typeof nlu === 'string' ? nlu : JSON.stringify(nlu)}` : '',
    'Preserve the communicative intention. Precedence when they disagree: the visual elements decide what appears, the spatial composition decides only how it is arranged, and the semantic analysis only helps interpret them. Leave out anything that the composition or the analysis mentions but the visual elements do not list. Derive audience, medium and viewing conditions only from the supplied context. Do not draw analysis text or identifiers.',
  ].filter(Boolean).join('\n');
}

export function composeGeminiImagePrompt(elements, prompt, utterance, nlu, config) {
  return [
    `AAC pictogram: "${utterance}"`,
    semanticContext(nlu, config),
    '',
    'Visual elements (hierarchy):',
    formatElements(elements),
    '',
    'Spatial composition:',
    plainComposition(prompt),
    '',
    config?.visualStylePrompt || 'Flat pictogram style, no text, simple vector design, white background.',
    '',
    'No text. No labels. No watermarks. White background. Flat design. Square format.',
  ].join('\n');
}

/** Recraft V4.1/V4 Styles accept up to 10000 characters; never truncated. */
export function composeRecraftPrompt(elements, prompt, utterance, nlu, config) {
  const isEs = (nlu?.lang || config?.lang || 'es-419').startsWith('es');
  const full = [
    isEs ? `Pictograma AAC: "${utterance}"` : `AAC Pictogram: "${utterance}"`,
    semanticContext(nlu, config),
    '',
    isEs ? 'Elementos (jerarquía visual):' : 'Elements (visual hierarchy):',
    formatElements(elements),
    '',
    isEs ? 'Composición espacial:' : 'Spatial composition:',
    plainComposition(prompt),
    '',
    config?.visualStylePrompt || (isEs ? 'Estilo pictograma plano, sin texto, diseño vectorial simple, fondo blanco.'
      : 'Flat pictogram style, no text, simple vector design, white background.'),
    '',
    isEs ? 'Sin texto. Sin etiquetas. Sin marcas de agua. Fondo blanco. Diseño plano.'
      : 'No text. No labels. No watermarks. White background. Flat design.',
  ].join('\n');
  if (full.length > 10000) throw new Error('Recraft prompt exceeds 10000 characters; shorten the composition explicitly.');
  return full;
}

/**
 * Evidence of what the image model received, stored with the image it produced.
 * Built where the request is sent (browser services and batch worker).
 */
export const imageRequestOf = (request, row) => ({
  ...request,
  ...(row?.promptStale ? { promptStale: true } : {}),
  createdAt: new Date().toISOString(),
});

/** Fixed canvas for Quiver: `attributes.viewBox` asks for it; the prose repeats it. */
export const QUIVER_VIEWBOX = Object.freeze({ minX: 0, minY: 0, width: 512, height: 512 });

/**
 * Quiver Arrow 2 takes the library style apart from the content (`instructions`),
 * which halved output tokens and removed gradients (research/2026-11-10_quiver-arrow2).
 */
export function composeQuiverRequest(elements, prompt, utterance, nlu, config) {
  return {
    prompt: [
      `AAC pictogram: "${utterance}"`,
      semanticContext(nlu, config),
      '',
      'Visual elements (hierarchy):',
      formatElements(elements),
      '',
      'Spatial composition:',
      plainComposition(prompt),
    ].join('\n'),
    instructions: [
      config?.visualStylePrompt || 'Flat pictogram style, simple vector design.',
      '',
      'Construction: use the supplied context of use, semantic analysis and spatial composition. Square 512x512 view box with generous padding. Follow the library visual style; use a plain white background when none is specified. No text, letters, numbers, labels or watermarks.',
    ].join('\n'),
  };
}
