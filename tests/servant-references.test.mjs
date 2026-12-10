import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyLearning, suggestReading, suggestServantIdentity} from '../dist/workflow-images.js';
import {runReviewWork} from '../dist/review-work.js';
import {
  alignedPortraitRegions, atlasPortraitRegion, confirmsAlignedFace, emptyServantReferences, exchangePortraitRegions, portraitRegion, rankServantReferences,
  ATLAS_PILOT_VARIANT_PREFIX, FACE_VARIANT_PREFIX, mergeServantReferences, registerServantReference, suggestServant,
  validateServantReferences,
} from '../dist/servant-references.js';

const hash = 'c'.repeat(64);
const feature = (bits, value) => ({ hash: '0' + '1'.repeat(bits) + '0'.repeat(63 - bits), rgb: Array(192).fill(value) });
const ref = (id, variant, feature) => ({ id, variant, label: id, feature, sourceSha256: hash });
const close = feature(2, 22), query = { centered: feature(0, 20), legacy: feature(0, 200) };

test('face crop avoids card headings, status and outside margins on both layouts', () => {
  assert.deepEqual(portraitRegion({ x: 211, y: 185, w: 116, h: 128 }), { x: 228, y: 213, w: 83, h: 30 });
  assert.deepEqual(portraitRegion({ x: 232, y: 186, w: 122, h: 134 }), { x: 250, y: 215, w: 87, h: 32 });
});

test('aligned eye crops require the same Atlas match in both views and a clear lead', () => {
  const bank = [ref('1', 'first', feature(0, 60)), ref('2', 'second', feature(8, 100))];
  const strong = {...query, alignedRegions:[feature(1, 60), feature(1, 70)]};
  assert.equal(confirmsAlignedFace(strong, [bank[0]], bank), true);
  assert.equal(confirmsAlignedFace({...strong, alignedRegions:[feature(1, 60), feature(8, 98)]}, [bank[0]], bank), false);
  const nearby = ref('3', 'lookalike', feature(1, 62));
  assert.equal(confirmsAlignedFace(strong, [bank[0]], [...bank, nearby]), false);
  assert.notDeepEqual(alignedPortraitRegions({x:10,y:20,w:116,h:128}, true),
    alignedPortraitRegions({x:10,y:20,w:116,h:128}, false));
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

test('portrait suggestions expose ambiguity without assigning a servant', () => {
  const detail = (bits, brightness) => ({...feature(bits, brightness), rgb: Array.from({length:192}, (_, i) => (i % 24) * 3 + brightness)});
  const portrait = { centered: detail(0, 20), legacy: detail(0, 95), exchange: [detail(12, 30)] };
  const pack = { ...emptyServantReferences(), centered: [ref('268', 'A', detail(1, 20)), ref('269', 'B', detail(12, 30))] };
  assert.deepEqual(suggestServant(portrait, pack), {id:'', candidates:['269','268']});
  assert.deepEqual(suggestServant({...portrait, exchange:[]}, pack), {id:'268', candidates:['268','269']});
  assert.deepEqual(suggestServant(query, pack), {id:'', candidates:[]});
});

test('two close but weak portrait matches are left unassigned without misleading candidates', () => {
  const detail = bits => ({...feature(bits,20),rgb:Array.from({length:192},(_,i)=>(i % 24) * 3 + 20)});
  const portrait = {centered:detail(0),legacy:detail(0)};
  const centered = [ref('268','weak-a',detail(24)),ref('269','weak-b',detail(26))];
  assert.deepEqual(suggestServant(portrait,{...emptyServantReferences(),centered}),{id:'',candidates:[]});
});

test('the same confirmed image and crop restore a locally recorded servant or material', () => {
  const common = {sha:hash,key:`${hash}:1:2`,code:'',verified:false,values:[]};
  const pack = emptyLearning();
  const picture = {...close,rgb:Array.from({length:192},(_,i)=>i)};
  pack.servants = [ref('1','competing',picture),ref('268',common.key,picture)];
  pack.items = [ref('601','competing',picture),ref('602',common.key,picture)];
  const servant = {...common,screen:'normal',portrait:{centered:picture,legacy:picture}};
  suggestServantIdentity(servant,pack);
  assert.equal(servant.code,'268');
  assert.deepEqual(servant.candidateIds,['268']);
  const item = {...common,screen:'items',icon:picture};
  suggestReading(item,pack);
  assert.equal(item.code,'602');
  const changed = {...servant,code:'',portrait:{centered:close,legacy:close}};
  suggestServantIdentity(changed,pack);
  assert.equal(changed.code,'');
});

test('correcting a material does not replace an existing name or count on another card', () => {
  const pack = emptyLearning();
  pack.counts.templates = [...'0123456789,'].map((char, index) => ({
    char, width: char === ',' ? 4 : 10, height: char === ',' ? 7 : 20,
    pixels: Array.from({length:240}, (_, i) => Number(i % 11 === index)), sourceSha256: hash,
  }));
  const glyph = {...pack.counts.templates[2], x: 8, y: 3};
  const base = {screen:'items', sha:hash, source:'items.png', column:0, preview:'', values:[], icon:close, verified:false};
  const read = runReviewWork({learning:pack, verified:emptyLearning(), edits:[
    {...base, key:`${hash}:0:0`, row:0, code:'6106', count:null, verified:true},
  ], pending:[
    {...base, key:`${hash}:1:0`, row:1, code:'', suggestedCode:'6104', count:9, numberOptions:[[glyph],[glyph]]},
    {...base, key:`${hash}:2:0`, row:2, code:'', count:null, numberOptions:[[glyph],[glyph]]},
  ]});
  const [known, unknown] = read.pending;
  assert.equal(known.code, '');
  assert.equal(known.suggestedCode, '6104');
  assert.equal(known.count, 9);
  assert.equal(unknown.code, '');
  assert.deepEqual(unknown.materialCandidateIds, ['6106']);
  assert.equal(unknown.count, 2);
});

test('reference import keeps local corrections and older-format portraits as suggestions', () => {
  const local = {...emptyServantReferences(), centered:[ref('268','original',close)]};
  const incoming = {...emptyServantReferences(),
    centered:[ref('269','original',query.centered), ref('270','other',close)],
    legacy:[ref('271','legacy',query.legacy)]};
  const merged = mergeServantReferences(local, incoming);
  assert.deepEqual(merged.centered.map(entry => entry.id), ['268','270']);
  assert.deepEqual(merged.legacy.map(entry => entry.id), ['271']);
  assert.deepEqual(mergeServantReferences(merged, incoming), merged);
});

test('a separately imported face icon suggests a known name on first use and requires review', () => {
  const bold = {...close, rgb: Array.from({length:192}, (_, i) => (i % 24) * 6)};
  const pack = {...emptyServantReferences(), centered: [ref('268', FACE_VARIANT_PREFIX+'imported', bold)]};
  assert.deepEqual(suggestServant({centered:bold, legacy:bold}, pack), {id:'', candidates:['268']});
});

test('the Atlas gallery allows unambiguous matches in calculations and preserves confirmed matches', () => {
  const detailed = {...close, rgb: Array.from({length:192}, (_, i) => (i % 24) * 6)};
  const portrait = {centered:detailed, legacy:detailed};
  const pack = {...emptyServantReferences(), centered: [ref('5', ATLAS_PILOT_VARIANT_PREFIX+'5', detailed)]};
  assert.deepEqual(suggestServant(portrait, pack), {id:'', candidates:['5'], suggestedCode:'5'});
  assert.deepEqual(suggestServant(portrait, pack, true), {id:'', candidates:['5'], atlasNear:'5'});
  pack.centered.push(ref('7', ATLAS_PILOT_VARIANT_PREFIX+'7', detailed));
  assert.deepEqual(suggestServant(portrait, pack), {id:'', candidates:[], atlasNear:'5'});
  pack.centered.push(ref('8', 'confirmed-screenshot', detailed));
  assert.deepEqual(suggestServant(portrait, pack), {id:'8', candidates:['8']});
});

test('an incomplete Atlas gallery keeps a well-aligned face available for manual confirmation', () => {
  const detail = (bits, base) => ({...feature(bits, base), rgb:Array.from({length:192}, (_, i) => base + i % 24)});
  const close = detail(14, 44), other = detail(6, 86), original = detail(0, 20);
  const portrait = {centered:original, legacy:original, alignedRegions:[close, close]};
  const pack = {...emptyServantReferences(), centered:[
    ref('359', ATLAS_PILOT_VARIANT_PREFIX+'359', close), ref('284', ATLAS_PILOT_VARIANT_PREFIX+'284', other),
  ]};
  const candidate = suggestServant(portrait, pack, true);
  assert.equal(candidate.id, '');
  assert.equal(candidate.suggestedCode, undefined);
  assert.deepEqual(candidate.candidates, ['359']);
  assert.deepEqual(suggestServant({...portrait, alignedRegions:[close, other]}, pack, true).candidates, []);
});

test('normal maxed cards compensate for a dark overlay when comparing Atlas faces', () => {
  const bright = {...close, rgb: Array.from({length:192}, (_, i) => 108 + (i % 24) * 5)};
  const dim = {...bright, rgb: bright.rgb.map(value => Math.round(value / 2.4))};
  const portrait = {centered:dim, legacy:dim, iconRegions:[dim], alignedRegions:[dim,dim]};
  const face = ref('5', ATLAS_PILOT_VARIANT_PREFIX+'5', bright);
  const pending = [{screen:'normal',values:[10,10,10]}, {screen:'normal',values:[10,10,9]},
    {screen:'append',values:[10,10,10,10,10]}].map(row => ({...row, code:'', verified:false, portrait}));
  const result = runReviewWork({learning:emptyLearning(), verified:emptyLearning(), edits:[], pending,
    servantNamesOnly:true, atlasFaces:[face]});
  assert.deepEqual(result.pending.map(row => row.suggestedCode), ['5', undefined, undefined]);
  assert.deepEqual(result.pending[0].portrait.centered.rgb, dim.rgb);
});

test('a class mark needs two distinct confident servants before it can resolve a tied face match', () => {
  const detailed = base => ({...feature(0, base), rgb:Array.from({length:192}, (_, i) => base + (i % 24 < 12 ? 0 : 25))});
  const atlasFaces = [15, 78, 142, 152].map((value, i) => ref(String(i + 1), ATLAS_PILOT_VARIANT_PREFIX + i, detailed(value)));
  const emblem = feature(8, 104);
  const run = values => runReviewWork({
    learning: emptyLearning(), verified: emptyLearning(), edits: [], servantNamesOnly: true, atlasFaces,
    atlasClasses: {'1':'剣','2':'剣','3':'剣','4':'弓'},
    pending:values.map(value => ({
      screen:'normal', code:'', verified:false, values:[], portrait:{centered:detailed(value), legacy:detailed(value), classEmblem:emblem,
        iconRegions:[detailed(value), detailed(value + 1), detailed(value)]},
    })),
  }).pending.at(-1);
  const withoutClass = run([15, 15, 146]);
  assert.equal(withoutClass.suggestedCode, undefined);
  assert.equal(withoutClass.candidateIds?.[0], '3');
  assert.equal(run([15, 78, 146]).suggestedCode, '3');
  assert.equal(run([15, 78, 148]).suggestedCode, undefined);
});

test('an independent class icon vetoes an automatic face match from a different class', () => {
  const portrait = {...close, rgb:Array.from({length:192}, (_, i) => (i % 24) * 6)};
  const similar = {...portrait, rgb:portrait.rgb.map(value => value + 38)};
  const sword = feature(9, 60);
  const bow = feature(29, 185);
  const row = {screen:'normal', code:'', verified:false, values:[1,1,1],
    portrait:{centered:portrait, legacy:portrait, classEmblem:sword, classIcon:sword}};
  const refs = [ref('1', ATLAS_PILOT_VARIANT_PREFIX+'1', similar), ref('2', ATLAS_PILOT_VARIANT_PREFIX+'2', portrait)];
  const run = icons => runReviewWork({learning:emptyLearning(), verified:emptyLearning(), edits:[],
    pending:[structuredClone(row)], servantNamesOnly:true, atlasFaces:refs, atlasClasses:{'1':'剣','2':'弓'}, atlasClassIcons:icons}).pending[0];
  assert.equal(run([]).suggestedCode, '2');
  const withIcon = run([{classLabel:'剣',feature:sword}, {classLabel:'弓',feature:bow}]);
  assert.equal(withIcon.suggestedCode, undefined);
  assert.deepEqual(withIcon.candidateIds, ['1']);
});

test('class marks from the same screenshot remove a wrong-class candidate when Atlas faces are incomplete', () => {
  const detail = base => ({...feature(0, base), rgb:Array.from({length:192}, (_, i) => base + (i % 24 < 12 ? 0 : 25))});
  const emblem = feature(8, 104);
  const row = (sha, value) => ({
    sha, screen:'normal', code:'', verified:false, values:[6,6,6],
    portrait:{centered:detail(value), legacy:detail(value), classEmblem:emblem},
  });
  const atlasFaces = [15, 78, 142, 215].map((value, index) =>
    ref(String(index + 1), ATLAS_PILOT_VARIANT_PREFIX + index, detail(value)));
  const verified = emptyLearning();
  verified.servants = [ref('4', FACE_VARIANT_PREFIX + 'lookalike', detail(142))];
  const run = (sha, withRightFace = true) => runReviewWork({
    learning:emptyLearning(), verified, edits:[], servantNamesOnly:true, atlasFacesPartial:true,
    atlasFaces:withRightFace ? atlasFaces : atlasFaces.filter(face => face.id !== '3'),
    atlasClasses:{'1':'殺','2':'殺','3':'殺','4':'術'},
    pending:[row('same', 15), row('same', 78), row(sha, 142)],
  }).pending.at(-1);

  assert.ok(run('other').candidateIds.includes('4'));
  assert.deepEqual(run('same').candidateIds, ['3']);
  assert.deepEqual(run('same', false).candidateIds, []);
  assert.equal(run('same').suggestedCode, undefined);
});
