import assert from 'node:assert/strict';
import {test} from 'node:test';
import {materialNameCandidates} from '../dist/material-name-ocr.js';
import {atlasFaceCollectionNo, classifyFaceFilename, isSkillMaterial} from '../dist/workflow-data.js';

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

test('stone candidates require a recognizable class and agree with the icon color', () => {
  const match = materialNameCandidates([
    {id:'6001', name:'剣の輝石'}, {id:'6101', name:'剣の魔石'}, {id:'6201', name:'剣の秘石'},
  ]);
  const icon = (r, g, b) => ({hash:'0'.repeat(64), rgb:Array.from({length:64}, () => [r, g, b]).flat()});
  assert.deepEqual(match('剣 の 交 石', 50, icon(34, 74, 190)), ['6001']);
  assert.deepEqual(match('剣 の 交 石', 50, icon(190, 22, 43)), ['6101']);
  assert.deepEqual(match('剣 の 交 石', 50, icon(198, 145, 48)), ['6201']);
  assert.deepEqual(match('剣 の 輝 石', 90, icon(190, 22, 43)), []);
  assert.deepEqual(match('格 の 交 石', 95, icon(34, 74, 190)), []);
});

test('material scope follows Atlas usage and keeps pieces and monuments', () => {
  const allows = (name, type, uses) => isSkillMaterial({id:'1', name, type, uses});
  assert.ok(allows('剣の輝石', 'skillLvUp', ['skill']));
  assert.ok(allows('素材', 'skillLvUp', ['appendSkill']));
  assert.ok(allows('セイバーピース', 'tdLvUp', ['ascension']));
  assert.ok(allows('セイバーモニュメント', 'tdLvUp', ['ascension']));
  assert.equal(allows('新星のトーチ', 'skillLvUp', []), false);
  assert.equal(allows('聖杯', 'tdLvUp', []), false);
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
