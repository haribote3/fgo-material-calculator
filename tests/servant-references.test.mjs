import assert from 'node:assert/strict';
import test from 'node:test';
import {
  atlasPortraitRegion, emptyServantReferences, exchangePortraitRegions, portraitRegion, rankServantReferences,
  registerServantReference, validateServantReferences,
} from '../dist/servant-references.js';

const hash = 'c'.repeat(64);
const feature = (bits, value) => ({ hash: '0' + '1'.repeat(bits) + '0'.repeat(63 - bits), rgb: Array(192).fill(value) });
const ref = (id, variant, feature) => ({ id, variant, label: id, feature, sourceSha256: hash });
const close = feature(2, 22), query = { centered: feature(0, 20), legacy: feature(0, 200) };

test('face crop avoids card headings, status and outside margins on both layouts', () => {
  assert.deepEqual(portraitRegion({ x: 211, y: 185, w: 116, h: 128 }), { x: 228, y: 213, w: 83, h: 30 });
  assert.deepEqual(portraitRegion({ x: 232, y: 186, w: 122, h: 134 }), { x: 250, y: 215, w: 87, h: 32 });
});

test('face matching groups variants by figure number and drops distant matches', () => {
  const pack = {
    ...emptyServantReferences(),
    centered: [ref('1', 'first', close), ref('1', 'alternate', feature(3, 25)),
      ref('2', 'second', feature(6, 30)), ref('3', 'unrelated', feature(31, 180))],
  };
  assert.deepEqual(rankServantReferences(query, pack).map(({id}) => id), ['1', '2']);
  assert.deepEqual(rankServantReferences(query, {...pack, centered: pack.centered.slice(-1)}), []);
});

test('centered portrait matching leaves weak similarities unassigned', () => {
  const pack = {
    ...emptyServantReferences(),
    centered: [ref('1', 'close', feature(14, 30)), ref('2', 'weak', feature(18, 32))],
  };
  assert.deepEqual(rankServantReferences(query, pack).map(({id}) => id), ['1']);
  assert.deepEqual(rankServantReferences(query, {...pack, centered: pack.centered.slice(1)}), []);
});

test('exchange crop adjustments require a clear lead over other servants', () => {
  const pack = { ...emptyServantReferences(), centered: [ref('1', 'nearby', feature(19, 30))] };
  const shifted = { ...query, exchange: [feature(2, 20)] };
  assert.deepEqual(rankServantReferences(query, pack), []);
  assert.deepEqual(rankServantReferences(shifted, pack).map(({id}) => id), ['1']);
  pack.centered.push(ref('2', 'similar', feature(20, 29)));
  assert.deepEqual(rankServantReferences(shifted, pack), []);
  assert.deepEqual(exchangePortraitRegions({ x: 232, y: 186, w: 122, h: 134 }), [
    { x: 250, y: 214, w: 87, h: 32 }, { x: 250, y: 216, w: 87, h: 32 },
    { x: 248, y: 214, w: 91, h: 36 },
  ]);
  assert.deepEqual(atlasPortraitRegion(128), { x: 17, y: 28, w: 94, h: 36 });
});

test('existing reference files keep their legacy crop and newly registered faces use a separate crop', () => {
  const old = validateServantReferences({ schemaVersion: 1, kind: 'servant', references: [ref('8', 'legacy', query.legacy)] });
  assert.deepEqual(rankServantReferences(query, old).map(({id}) => id), ['8']);
  const added = registerServantReference(old, '1', close, hash, 0, 0);
  assert.deepEqual(added.legacy, old.legacy);
  assert.deepEqual(rankServantReferences(query, added).map(({id}) => id), ['1']);
  assert.deepEqual(validateServantReferences(added), added);
  assert.throws(() => validateServantReferences({ schemaVersion: 1, kind: 'item', references: [] }), /サーヴァント/);
});
