import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeGeminiImagePrompt, composeRecraftPrompt, composeQuiverRequest, imageRequestOf, plainComposition } from './imagePrompts.js';

const elements = [{ id: 'persona_que_pregunta', children: [{ id: 'signo-pregunta' }] }, { id: 'mamá' }];
const prompt = "'persona_que_pregunta' mira hacia 'mamá', a la derecha.";

test('image prompts carry element names as plain words, never quoted identifiers', () => {
  for (const full of [composeGeminiImagePrompt(elements, prompt, '¿Dónde está mamá?', null, {}),
    composeRecraftPrompt(elements, prompt, '¿Dónde está mamá?', { lang: 'es-419' }, {})]) {
    assert.ok(!full.includes('_') && !full.includes("'"), full);
    assert.match(full, /- persona que pregunta\n {2}- signo pregunta/);
    assert.match(full, /persona que pregunta mira hacia mamá, a la derecha\./);
  }
  assert.equal(plainComposition(undefined), '');
});

test('Recraft prompt follows the NLU language and keeps its 10000-character contract', () => {
  assert.match(composeRecraftPrompt([], 'x', 'Hi', { lang: 'en-GB' }, {}), /^AAC Pictogram: "Hi"/);
  assert.match(composeRecraftPrompt([], 'x', 'Hola', null, { lang: 'es-419' }), /^Pictograma AAC/);
  assert.throws(() => composeRecraftPrompt([], 'x'.repeat(10000), 'test', null, {}), /10000/);
});


test('all image providers retain the full semantic analysis and use context without assuming a board or display size', () => {
  const nlu = { lang: 'es-419', metadata: { intent: 'request' }, frames: [{ roles: { Agent: 'persona' } }], pragmatics: { urgency: 'high' }, visual_guidelines: { temporal: 'immediate' } };
  const config = { domainContext: 'Señalética de estación para lectura a distancia', geoContext: { region: 'Chile' }, visualStylePrompt: 'Siluetas negras.' };
  const quiver = composeQuiverRequest(elements, prompt, 'Necesito ayuda', nlu, config);
  for (const full of [composeGeminiImagePrompt(elements, prompt, 'Necesito ayuda', nlu, config), composeRecraftPrompt(elements, prompt, 'Necesito ayuda', nlu, config), quiver.prompt]) {
    assert.ok(full.includes(JSON.stringify(nlu)));
    assert.ok(full.includes(config.domainContext));
    assert.match(full, /Chile/);
    assert.match(full, /persona que pregunta mira hacia mamá/);
    assert.doesNotMatch(full, /communication-board|96 px/);
  }
  assert.doesNotMatch(quiver.instructions, /communication-board|96 px|Filled shapes/);
  assert.match(quiver.instructions, /512x512/);
  assert.match(quiver.instructions, /Siluetas negras/);
  assert.throws(() => composeRecraftPrompt([], '', 'test', { note: 'x'.repeat(10000) }, config), /10000/);
});

test('every image prompt states that the elements win over the composition and the analysis', () => {
  for (const full of [composeGeminiImagePrompt(elements, prompt, 'x', null, {}), composeRecraftPrompt(elements, prompt, 'x', null, {}),
    composeQuiverRequest(elements, prompt, 'x', null, {}).prompt]) assert.match(full, /visual elements decide what appears/);
});

test('image evidence keeps the request as sent and flags a stale spatial prompt only when it was', () => {
  const sent = { prompt: 'p', instructions: 'i' };
  const { createdAt, ...stale } = imageRequestOf(sent, { promptStale: true });
  assert.deepEqual(stale, { ...sent, promptStale: true });
  assert.ok(!Number.isNaN(Date.parse(createdAt)));
  assert.ok(!('promptStale' in imageRequestOf(sent, { promptStale: false })));
  assert.ok(!('promptStale' in imageRequestOf(sent)));
});
