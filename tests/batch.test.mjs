import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSkillBatch, prepareSkillImport, recordCoin, validateSkillBatch } from '../dist/skill-import.js';
import { mergeStockPatches, stockEntriesForImport } from '../dist/stock-import.js';

const hash = (char) => char.repeat(64);
const evidence = (char, column) => ({ sourceSha256: hash(char), row: 0, column });
const person = (individualId, collectionNo = '1') => ({
  individualId, collectionNo, normal: [1, 2, 3], append: [0, 2, 3, 4, 5],
  normalTargets: [9, 9, 9], appendTargets: [10, 10, 10, 10, 10],
});
const plan = () => ({
  schemaVersion: 1, individuals: [person('first'), person('second'), person('different', '2')],
  stock: { '10': 51, '11': 7 }, qp: 1,
});
const catalog = { servants: [{ collectionNo: '1', coinId: '10' }] };
const entry = (column, level, coins = null) => ({
  kindId: '1', levels: [level, null, 0, null, null], coins, observations: [evidence('a', column)],
});
const batch = (...entries) => ({ schemaVersion: 1, kind: 'verified-skill-batch', mode: 'append', entries });

test('apply only confirmed slots to explicitly mapped individuals and preserve goals and unknowns', () => {
  const original = plan();
  const update = prepareSkillImport(original, catalog, batch(entry(0, 10, 0), entry(1, 6, 0)), ['second', 'first']);
  assert.deepEqual(update.plan.individuals[0].append, [6, 2, 0, 4, 5]);
  assert.deepEqual(update.plan.individuals[1].append, [10, 2, 0, 4, 5]);
  assert.deepEqual(update.plan.individuals[2], original.individuals[2]);
  assert.deepEqual(update.plan.individuals[1].appendTargets, original.individuals[1].appendTargets);
  assert.deepEqual(update.plan.stock, { '10': 0, '11': 7 });
  assert.equal(original.stock['10'], 51);
  assert.equal(update.changes.filter((line) => line.startsWith('コイン')).length, 1);
  assert.throws(() => prepareSkillImport(original, catalog, batch(entry(0, 3), entry(1, 4)), ['first', 'first']), /重複/);
  assert.throws(() => prepareSkillImport(original, catalog, batch(entry(0, 3)), ['different']), /一致/);
  assert.throws(() => prepareSkillImport(original, catalog, batch(entry(0, 3, 7), entry(1, 4, 8)), ['first', 'second']), /コインの確認値/);
  assert.throws(() => prepareSkillImport(original, null, batch(entry(0, 3, 7)), ['first']), /対応マスタ/);
  assert.throws(() => validateSkillBatch(batch(entry(0, 3), entry(0, 4))), /同じ画像位置/);
});

test('skill observations retain provenance after manual overlap confirmation and refuse conflicting coins', () => {
  const row = (column) => ({ rowKey: `0:${column}`, kindId: '1', levels: [0, 2, 3, 4, 5], complete: true });
  const capture = (char, rows) => ({ sourceSha256: hash(char), mode: 'append', rows });
  const captures = [capture('a', [row(0), row(1)]), capture('b', [row(0)])];
  const coins = new Map();
  recordCoin(coins, evidence('a', 1), 40);
  recordCoin(coins, evidence('b', 0), 40);
  assert.equal(compileSkillBatch(captures, [0], coins).entries.length, 3);
  const merged = compileSkillBatch(captures, [1], coins);
  assert.equal(merged.entries.length, 2);
  assert.deepEqual(merged.entries[1].observations, [evidence('a', 1), evidence('b', 0)]);
  assert.equal(merged.entries[1].coins, 40);
  recordCoin(coins, evidence('b', 0), 41);
  assert.throws(() => compileSkillBatch(captures, [1], coins), /コイン数/);
  assert.equal(validateSkillBatch({
    schemaVersion: 1, kind: 'verified-normal-skills', sourceSha256: hash('c'),
    entries: [{ row: 0, column: 0, normal: [0, null, 10] }],
  }).entries[0].levels[0], 0);
});

test('item batches deduplicate equal verified balances and reject competing values and exact files', () => {
  const patch = (char, id, count) => ({
    schemaVersion: 1, kind: 'verified-item-stock', sourceSha256: hash(char), entries: [{ id, count, row: 0, column: 0 }],
  });
  const first = patch('a', '100', 0), second = patch('b', '100', 0), third = patch('c', '101', 42);
  const many = { schemaVersion: 1, kind: 'verified-item-stock-batch', captures: [first, second, third] };
  assert.deepEqual(stockEntriesForImport(many), [...first.entries, ...third.entries]);
  assert.deepEqual(stockEntriesForImport(first), first.entries);
  assert.throws(() => mergeStockPatches([first, patch('f', '100', 1)]), /一致しません/);
  assert.throws(() => mergeStockPatches([first, first]), /同じ素材画像/);
});
