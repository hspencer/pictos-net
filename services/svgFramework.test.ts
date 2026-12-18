/**
 * Tests for the atomic SVG CSS framework (svgFramework).
 * Run with: npm test (node --test with type stripping).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAMEWORK_STYLES, FRAMEWORK_CLASSES, LEGACY_CLASSES, applyClass, dimensionOf, toAtomic, legacyPaletteCss, translateLegacyClasses } from './svgFramework.ts';

test('every class is unique and sets exactly one dimension', () => {
    const names = FRAMEWORK_STYLES.map(s => s.selectors[0]);
    assert.equal(new Set(names).size, names.length);
    for (const n of names) assert.ok(dimensionOf(n.slice(1)), n);
    assert.equal(dimensionOf('stroke-3'), 'stroke-width');
    assert.equal(dimensionOf('stroke-red-dark'), 'stroke-color');
    assert.equal(dimensionOf('stroke-dashed'), 'stroke-style');
    assert.equal(dimensionOf('fill-gray-dark'), 'fill');
    assert.equal(dimensionOf('anim-gesture-ur'), 'animation');
    assert.equal(dimensionOf('my-class'), null);
});

test('choosing a class replaces its dimension; stroke-none clears the whole stroke', () => {
    assert.deepEqual(applyClass(['fill-red', 'stroke-3'], 'fill-blue'), ['stroke-3', 'fill-blue']);
    assert.deepEqual(applyClass(['fill-red', 'stroke-black', 'stroke-3', 'stroke-fixed', 'stroke-dashed'], 'stroke-none'), ['fill-red', 'stroke-none']);
    assert.deepEqual(applyClass(['stroke-none'], 'stroke-2'), ['stroke-2']);
    assert.deepEqual(applyClass(['fill-red', 'anim-beat'], null, 'animation'), ['fill-red']);
    // Not set is no class at all, unlike fill-none / stroke-none.
    assert.deepEqual(applyClass(['fill-none', 'stroke-3'], null, 'fill'), ['stroke-3']);
    assert.deepEqual(applyClass(['fill-red', 'stroke-none'], null, 'stroke-color'), ['fill-red']);
    assert.deepEqual(applyClass(['stroke-black', 'stroke-3', 'stroke-dashed'], null, 'stroke-width'), ['stroke-black', 'stroke-dashed']);
});

test('legacy classes expand to atomic ones that exist, exactly', () => {
    for (const [name, atoms] of Object.entries(LEGACY_CLASSES)) for (const a of atoms) assert.ok(FRAMEWORK_CLASSES.has(a), `${name} → ${a}`);
    assert.deepEqual(toAtomic('k'), ['fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed']);
    assert.deepEqual(toAtomic('red anim-beat'), ['fill-red', 'stroke-red-dark', 'anim-beat']);
    // A later legacy class wins per dimension, as the cascade did.
    assert.deepEqual(toAtomic('k st-thin'), ['fill-black', 'stroke-white', 'stroke-1', 'stroke-fixed']);
    // Framework shadow next to atomic classes stays a shadow.
    assert.deepEqual(toAtomic('fill-red shadow'), ['fill-red', 'shadow']);
    assert.deepEqual(toAtomic('custom k'), ['custom', 'fill-black', 'stroke-white', 'stroke-3', 'stroke-fixed']);
});

test('the legacy palette for the vision prompt carries the old colours', () => {
    const css = legacyPaletteCss();
    assert.match(css, /\.k \{ fill: #1a1a1a; stroke: #ffffff; stroke-width: 3pt;/);
    assert.match(css, /\.accent \{ fill: #00ccff; stroke: #06a0c6; \}/);
});

test('translateLegacyClasses rewrites only legacy class attributes', () => {
    const svg = '<svg><g class="k"><path class="red anim-beat" d="M0 0"/><path class="fill-red" d="M1 1"/></g></svg>';
    assert.equal(translateLegacyClasses(svg),
        '<svg><g class="fill-black stroke-white stroke-3 stroke-fixed"><path class="fill-red stroke-red-dark anim-beat" d="M0 0"/><path class="fill-red" d="M1 1"/></g></svg>');
});
