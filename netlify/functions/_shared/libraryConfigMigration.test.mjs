import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateLibraryConfig } from './libraryConfigMigration.js';

const BASE = [
  { id: 'k', selectors: ['.k', '.main'], rules: [{ id: '1', property: 'fill', value: '#1a1a1a' }, { id: '2', property: 'stroke', value: '#ffffff' }] },
  { id: 'f', selectors: ['.f', '.w'], rules: [{ id: '3', property: 'fill', value: '#ffffff' }] },
  { id: 'a', selectors: ['.accent'], rules: [{ id: '4', property: 'fill', value: '#e53935' }] },
];

test('a retired model is removed so the phase follows the default', () => {
  const { config, changes } = migrateLibraryConfig({ comprenderModel: 'claude-haiku-4-5-20251001', componerModel: 'gpt-6-luna', phase5Model: 'claude-opus-4-6' });
  assert.equal(config.comprenderModel, undefined);
  assert.equal(config.componerModel, 'gpt-6-luna', 'a valid user choice is kept');
  assert.equal(config.phase5Model, undefined, 'Opus 4.6 was retired on 2026-11-01');
  assert.ok(changes.some(c => c.includes('comprenderModel')));
});

test('unknown models and models used outside their phase are removed', () => {
  const { config } = migrateLibraryConfig({ generationModel: 'no-such-model', phase5Model: 'claude-haiku-4-5-20251001' });
  assert.equal(config.generationModel, undefined);
  assert.equal(config.phase5Model, undefined);
});

test('renamed preview ids map to stable ids, then follow the catalog lifecycle', () => {
  const { config, changes } = migrateLibraryConfig({ generationModel: 'gemini-3-pro-image-preview' });
  assert.equal(config.generationModel, undefined, 'gemini-3-pro-image is retired');
  assert.ok(changes.some(c => c.includes('gemini-3-pro-image')));
});

test('legacy imageModel maps only when no generationModel is set, then is removed', () => {
  assert.equal(migrateLibraryConfig({ imageModel: 'pro' }).config.generationModel, undefined, 'maps to a retired model, so the default applies');
  assert.equal(migrateLibraryConfig({ imageModel: 'recraftv4_1_vector' }).config.generationModel, 'recraftv4_1_vector');
  const both = migrateLibraryConfig({ imageModel: 'pro', generationModel: 'gpt-image-2.5-flare', aspectRatio: '1:1' }).config;
  assert.equal(both.generationModel, 'gpt-image-2.5-flare');
  assert.equal(both.imageModel, undefined);
  assert.equal(both.aspectRatio, undefined);
});

test('templates drop every declared model', () => {
  const { config } = migrateLibraryConfig({ imageModel: 'pro', generationModel: 'gemini-3.1-flash-image', phase5Model: 'claude-opus-4-6', lang: 'es' }, { pins: 'drop' });
  assert.deepEqual(Object.keys(config), ['lang']);
});

test('per-library styles are removed', () => {
  const { config, changes } = migrateLibraryConfig({ lang: 'es', svgStyles: { k: { fill: '#000' } }, svgStyleDefs: BASE, svgKeyframes: [] });
  assert.deepEqual(Object.keys(config), ['lang']);
  assert.equal(changes.length, 3);
});

test('the input is not mutated', () => {
  const input = { imageModel: 'pro', comprenderModel: 'gemini-2.5-flash' };
  migrateLibraryConfig(input);
  assert.deepEqual(input, { imageModel: 'pro', comprenderModel: 'gemini-2.5-flash' });
});
