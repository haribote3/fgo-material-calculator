import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSkillScreens, compareWithBaseline, parseAnswerSheet, parseRecognitionReport } from '../dist/verification-core.js';

const sha = 'c'.repeat(64);
const bounds = {x: 211, y: 180, w: 116, h: 128};
const verified = {bounds, servant: '268', levels: [0, 1, 10], falseDetection: false};
const predicted = {bounds: {...bounds, x: 216}, servant: '10', candidates: ['10','268'], levels: [1, null, 10]};
const truth = images => ({kind: 'fgo-skill-truth', schemaVersion: 1, images});
const report = images => ({kind: 'fgo-skill-predictions', schemaVersion: 1, images});
const check = (expected, found) => compareSkillScreens(parseRecognitionReport(report(found)), parseAnswerSheet(truth(expected)));

test('verification matches nearby card crops and distinguishes unrecognized, unlabelled, and locked levels', () => {
  const labelled = {sha, screen: 'normal', split:'holdout', missed:1, cards:[verified,
    {bounds:{...bounds, x:410}, servant:null, levels:[null,null,null], falseDetection:false}]};
  const observed = {sha, screen: 'normal', forced:false, cards:[predicted]};
  const result = check([labelled], [observed]).splits.holdout;
  assert.deepEqual(result.servant, {correct:0, wrong:1, blank:0, unlabeled:1});
  assert.deepEqual(result.levels, {correct:1, wrong:1, blank:1, unlabeled:3});
  assert.equal(result.top3Correct, 1);
  assert.equal(result.missed, 1);
  assert.equal(result.unmatchedTruth, 1);
});
test('verification scores first candidates separately from automatically assigned names', () => {
  const labelled = {sha, screen:'normal', split:'tuning', missed:0, cards:[verified]};
  const observed = {sha, screen:'normal', forced:false, cards:[{...predicted, servant:null}]};
  const result = check([labelled], [observed]).splits.tuning;
  assert.deepEqual(result.servant, {correct:0, wrong:1, blank:0, unlabeled:0});
  assert.deepEqual(result.servantAssigned, {correct:0, wrong:0, blank:1, unlabeled:0});
  assert.equal(result.top3Correct, 1);
});
test('verification reports a missed screenshot, wrong screen, and reviewed false detection separately', () => {
  const labelled = {sha, screen:'normal', split:'tuning', missed:0, cards:[{...verified, falseDetection:true}]};
  const others = ['1'.repeat(64), '2'.repeat(64)];
  const expected = [labelled, ...others.map(sha => ({...labelled, sha}))];
  const found = [{sha, screen:'normal', forced:true, cards:[predicted]}, {sha:others[0], screen:'append', forced:false, cards:[]}];
  const result = check(expected, found).splits.tuning;
  assert.equal(result.falseDetections, 1);
  assert.equal(result.missingImages, 1);
  assert.equal(result.wrongScreen, 1);
  assert.equal(result.forced, 1);
  assert.equal(result.servant.correct + result.servant.wrong + result.servant.blank, 0);
});
test('verification excludes answers for missing and misclassified images from per-card scores', () => {
  const [missing, wrong, unknown] = ['1', '2', '3'].map(digit => digit.repeat(64));
  const labelled = {sha, screen:'normal', split:'tuning', missed:0, cards:[verified]};
  const material = {screen:'items', split:'tuning', missed:2, cards:[{bounds, item:'701', count:0, falseDetection:false}]};
  const outcome = check([labelled, ...[missing, wrong, unknown].map(sha => ({...material, sha}))], [
    {sha, screen:'normal', forced:false, cards:[{...predicted, servant:'268', candidates:['268']}]},
    {sha:wrong, screen:'append', forced:true, cards:[]},
    {sha:unknown, screen:null, forced:false, cards:[]},
  ]);
  const result = outcome.splits.tuning;
  assert.equal(result.images, 4);
  assert.equal(result.comparedImages, 1);
  assert.equal(result.missingImages, 1);
  assert.equal(result.wrongScreen, 1);
  assert.equal(result.unknownScreen, 1);
  assert.equal(result.missed, 0);
  assert.equal(result.servantAssigned.correct, 1);
  assert.deepEqual(result.material, {correct:0, wrong:0, blank:0, unlabeled:0});
  assert.deepEqual(result.quantities, {correct:0, wrong:0, blank:0, unlabeled:0});
  assert.equal(outcome.unlabeledImages, 0);
});
test('verification rejects duplicate screenshots and invalid skill values', () => {
  const labelled = {sha, screen:'normal', split:'holdout', missed:0, cards:[verified]};
  assert.throws(() => parseAnswerSheet(truth([labelled, {...labelled, split:'tuning'}])), /重複/);
  assert.throws(() => parseAnswerSheet(truth([{...labelled, cards:[{...verified, levels:[0, 1, 11]}]}])), /レベル/);
});

test('material names and quantities are graded independently, including zero', () => {
  const card = {bounds, item: '701', count: 0};
  const expected = {sha, screen:'items', split:'holdout', missed:0, cards:[{...card, falseDetection:false}]};
  const observed = {sha, screen:'items', forced:false, cards:[{...card, item:null, candidates:['702','701']}]};
  const result = check([expected], [observed]).splits.holdout;
  assert.deepEqual(result.material, {correct:0, wrong:1, blank:0, unlabeled:0});
  assert.deepEqual(result.quantities, {correct:1, wrong:0, blank:0, unlabeled:0});
  assert.equal(result.materialTop3Correct, 1);
  assert.deepEqual(check([expected], [{...observed, cards:[{...observed.cards[0], count:null}]}]).splits.holdout.quantities,
    {correct:0, wrong:0, blank:1, unlabeled:0});
  assert.throws(() => parseAnswerSheet(truth([{...expected, cards:[{...expected.cards[0], count:-1}]}])), /所持数/);
});

test('verification counts ambiguous skill slots separately and compares the same images to a legacy report', () => {
  const other = 'd'.repeat(64);
  const answers = [{sha, screen:'normal', split:'holdout', missed:0, cards:[{...verified, levels:[6,8,9]}]},
    {sha:other, screen:'normal', split:'holdout', missed:0, cards:[verified]}];
  const old = {sha, screen:'normal', forced:false, cards:[{...predicted, servant:'268', levels:[8,8,9]}]};
  const next = {...old, elapsedMs:42, cards:[{...old.cards[0], levels:[null,8,null], levelCandidates:[[6,8],null,null]}]};
  const previous = parseRecognitionReport(report([old, {...old, sha:other, forced:true}]));
  const current = parseRecognitionReport(report([next, {...next, sha:other}]));
  const compared = compareWithBaseline(previous, current, parseAnswerSheet(truth(answers)));
  assert.equal(compared.images, 1);
  const before = compared.baseline.holdout, after = compared.current.holdout;
  assert.deepEqual(before.automaticSkills, {cards:1, wrongLevels:1});
  assert.deepEqual(before.levels, {correct:2, wrong:1, blank:0, unlabeled:0});
  assert.deepEqual(after.levels, {correct:1, wrong:0, blank:1, unlabeled:0});
  assert.equal(before.levelReview.recorded, false);
  assert.deepEqual(after.levelReview, {recorded:true, labeled:1, includesAnswer:1});
  assert.deepEqual(after.processing, {images:1, totalMs:42});
  const bad = {...next.cards[0], levelCandidates:[[6,8],[8,9],null]};
  assert.throws(() => parseRecognitionReport(report([{...next,cards:[bad]}])), /候補/);
});

test('verification can reopen reports with three or four distinct candidates in a slot', () => {
  const card = {...predicted, levels:[null, null, 10], levelCandidates:[[9,6,8],[5,8,6,9],null]};
  const observed = {sha, screen:'normal', forced:false, cards:[card]};
  assert.deepEqual(parseRecognitionReport(report([observed])).images[0].cards[0], card);
  for (const invalid of [[8], [8,9,8], [5,6,7,8,9]]) {
    const bad = {...card, levelCandidates:[invalid, card.levelCandidates[1], null]};
    assert.throws(() => parseRecognitionReport(report([{...observed, cards:[bad]}])));
  }
});
