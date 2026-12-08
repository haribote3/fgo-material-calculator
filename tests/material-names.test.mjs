import assert from 'node:assert/strict';
import {test} from 'node:test';
import {materialNameCandidates} from '../dist/material-name-ocr.js';
import {atlasFaceCollectionNo, classifyFaceFilename} from '../dist/workflow-data.js';

test('OCR finds material names by normalized text and abstains on weak or ambiguous matches', () => {
  const match = materialNameCandidates([
    {id: '1', name: '虚影の塵'},
    {id: '2', name: '竜の牙'},
    {id: '3', name: '竜の逆鱗'},
    {id: '4', name: '竜の逆麟'},
    {id: '5', name: '聖晶石'},
  ]);
  assert.deepEqual(match('虚影 の 塵\n', 88), ['1']);
  assert.deepEqual(match('虚影の麈', 79), ['1']);
  assert.deepEqual(match('竜の牙', 20), []);
  assert.deepEqual(match('竜の逆輪', 92), []);
  assert.deepEqual(match('聖 晶 石（ 無 償 ）\n', 89), ['5']);
  assert.deepEqual(match('虚影の麈', 60), ['1']);
  assert.deepEqual(match('虚影の麈', 52), []);
});

test('Atlas face names resolve an ascension icon to a unique Japanese collection number', () => {
  const directory = [{id:'2', name:'検証用', atlasIds:['100100']}];
  assert.deepEqual(classifyFaceFilename('f_1001002.png'), {asset:'1001002'});
  assert.deepEqual(classifyFaceFilename('1001000.PNG'), {asset:'1001000'});
  assert.deepEqual(classifyFaceFilename('129-2.png'), {id:'129'});
  assert.deepEqual(classifyFaceFilename('face.png'), {});
  assert.equal(atlasFaceCollectionNo('1001002', directory), '2');
  assert.equal(atlasFaceCollectionNo('1001010', directory), undefined);
  assert.equal(atlasFaceCollectionNo('1001002', [...directory, {id:'4', atlasIds:['100100']}]), undefined);
});
