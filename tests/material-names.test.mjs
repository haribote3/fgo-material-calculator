import assert from 'node:assert/strict';
import {test} from 'node:test';
import {combineMaterialNames, materialNameCandidates, materialNameMatches, readMaterialName} from '../dist/material-name-ocr.js';
import {matchMaterialIcon} from '../dist/atlas-material-icons.js';
import {isInventoryReviewItem, isSkillMaterial} from '../dist/material-core.js';
import {atlasFaceCollectionNo, classifyFaceFilename, servantClassRank} from '../dist/workflow-data.js';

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
  assert.deepEqual(match('剣 の 輝 石', 90, icon(190, 22, 43)), ['6001']);
  assert.deepEqual(match('格 の 交 石', 95, icon(34, 74, 190)), []);
});

test('only exact OCR names can exclude a material row, and a class retry stays a candidate', async () => {
  const match = materialNameMatches([{id:'101',name:'黄金の果実'},{id:'6003',name:'槍の輝石'}]);
  assert.deepEqual(match('黄金の果実', 80), {ids:['101'],exact:true});
  assert.deepEqual(match('間金の果実', 80), {ids:['101'],exact:false});

  const results = [{text:'格 の 輝石',confidence:48},{text:'槍 の 輝石',confidence:0}];
  const whitelists = [];
  const worker = {recognize:async () => ({data:results.shift()}), setParameters:async options => whitelists.push(options.tessedit_char_whitelist)};
  const icon = {hash:'0'.repeat(64),rgb:Array.from({length:64}, () => [34,74,190]).flat()};
  assert.deepEqual(await readMaterialName(worker, 'crop', match, icon), {ids:['6003'],exact:false});
  assert.deepEqual(whitelists, ['剣弓槍騎術殺狂の輝魔秘石','']);
});

test('material scope follows Atlas usage and keeps pieces and monuments', () => {
  const allows = (name, type, uses) => isSkillMaterial({id:'1', name, type, uses});
  assert.ok(allows('剣の輝石', 'skillLvUp', ['skill']));
  assert.ok(allows('素材', 'skillLvUp', ['appendSkill']));
  assert.ok(allows('セイバーピース', 'tdLvUp', ['ascension']));
  assert.ok(allows('セイバーモニュメント', 'tdLvUp', ['ascension']));
  assert.equal(allows('新星のトーチ', 'skillLvUp', []), false);
  assert.equal(allows('聖杯', 'tdLvUp', []), false);
  for (const prefix of ['クイック', 'アーツ', 'バスター']) {
    const opener = {type:'skillLvUp', uses:[], name:prefix+'・コード・オープナー'};
    assert.equal(isInventoryReviewItem(opener), true);
    assert.equal(isSkillMaterial(opener), false);
  }
});

test('a poorly segmented short material name gets a single-word OCR pass', async () => {
  const match = materialNameMatches([{id:'6516',name:'凶骨'}]);
  const results = [{text:'凶 高',confidence:39},{text:'凶骨',confidence:78}];
  const modes = [];
  const worker = {recognize:async () => ({data:results.shift()}), setParameters:async options => modes.push(options.tessedit_pageseg_mode)};
  const reading = await readMaterialName(worker, 'crop', match);
  assert.deepEqual(reading, {ids:['6516'],exact:true});
  assert.deepEqual(modes, ['8','7']);
  assert.equal(combineMaterialNames(['6516'], reading).id, '6516');
  assert.equal(combineMaterialNames(['6505'], reading).id, '');
});

test('goal class ranks put classes before unknown entries', () => {
  assert.deepEqual([undefined,'月','騎','剣','裁','分','弓','盾'].sort((a,b) => servantClassRank(a)-servantClassRank(b)),
    ['剣','弓','騎','裁','月','分','盾',undefined]);
});

test('an exact OCR name can resolve close icon candidates without promoting a disagreement', () => {
  const feature = value => ({hash:'0'.repeat(64), rgb:Array(192).fill(value)});
  const visual = matchMaterialIcon({base:feature(70)}, [
    {id:'6001', base:feature(69)}, {id:'6002', base:feature(72)}, {id:'6103', base:feature(160)},
  ]);
  assert.deepEqual(visual, {id:'', candidates:['6001','6002']});
  assert.deepEqual(combineMaterialNames(visual.candidates, {ids:['6002'], exact:true}),
    {id:'6002', candidates:['6002','6001']});
  assert.equal(combineMaterialNames(visual.candidates, {ids:['6103'], exact:true}).id, '');
  assert.equal(combineMaterialNames(visual.candidates, {ids:['6001'], exact:false}).id, '');
  assert.equal(combineMaterialNames(visual.candidates, {ids:['6001','6002'], exact:true}).id, '');
});

test('a long unique OCR fragment and a single agreeing icon confirm a partially read material name', () => {
  const target = {id:'6533', name:'宵哭きの鉄杭'};
  const match = materialNameMatches([target, {id:'6511', name:'愚者の鎖'}]);
  const fragment = match('肖 さき の 鉄 杭', 62);
  assert.deepEqual(fragment, {ids:['6533'],exact:false,matchingFragment:true});
  assert.equal(combineMaterialNames(['6533'], fragment).id, '6533');
  for (const icons of [[], ['6511'], ['6533','6511']])
    assert.equal(combineMaterialNames(icons, fragment).id, '');
  assert.deepEqual(match('肖 さき の 鉄 杭', 40).ids, []);
  const ambiguous = materialNameMatches([target, {id:'6511', name:'泡沫きの鉄杭'}]);
  assert.deepEqual(ambiguous('肖 さき の 鉄 杭', 62).ids, []);
});

test('tighter icon crops confirm only a single original candidate with two agreeing views', () => {
  const feature = value => ({hash:'0'.repeat(64), rgb:Array(192).fill(value)});
  const references = [
    {id:'6001', base:feature(60), aligned:[feature(80),feature(84),feature(90)]},
    {id:'6002', base:feature(154), aligned:[feature(140),feature(145),feature(147)]},
  ];
  const base = feature(100);
  assert.deepEqual(matchMaterialIcon({base},references), {id:'', candidates:['6001']});
  assert.equal(matchMaterialIcon({base, aligned:[feature(84),feature(90),feature(89)]}, references).id, '6001');
  assert.equal(matchMaterialIcon({base, aligned:[feature(84),feature(145),feature(147)]}, references).id, '');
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
