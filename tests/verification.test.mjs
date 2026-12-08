import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSkillScreens, parseAnswerSheet, parseRecognitionReport } from '../dist/verification-core.js';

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
