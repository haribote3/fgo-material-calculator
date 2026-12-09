import { readFileSync, writeFileSync } from 'node:fs';

// Inputs are the JP basic_servant.json and nice_servant.json exports from Atlas Academy.
const [basicPath, nicePath] = process.argv.slice(2);
if (!basicPath || !nicePath) throw new Error('指定順は basic_servant.json、nice_servant.json です。');
const basic = JSON.parse(readFileSync(basicPath, 'utf8'));
const nice = JSON.parse(readFileSync(nicePath, 'utf8'));
const people = new Map();
const names = {};
const playable = row => Number.isSafeInteger(row.collectionNo) && row.collectionNo > 0 &&
  (row.type === 'normal' || row.type === 'heroine');
const facePath = /^https:\/\/static\.atlasacademy\.io\/JP\/Faces\/(f_\d+(?:_group)?\.png)$/;

function addFace(faces, url) {
  const name = facePath.exec(url)?.[1];
  if (!name) throw new Error(`顔アイコンのURLを確認できませんでした: ${url}`);
  faces.add(name);
}

for (const row of basic.filter(playable)) {
  const faces = people.get(row.collectionNo) ?? new Set();
  addFace(faces, row.face);
  people.set(row.collectionNo, faces);
  if (typeof row.name !== 'string' || !row.name.trim() || typeof row.className !== 'string')
    throw new Error(`サーヴァント名を確認できませんでした: ${row.collectionNo}`);
  names[row.collectionNo] = {name:row.name, className:row.className};
}
const withDetails = new Set();
for (const row of nice.filter(playable)) {
  const faces = people.get(row.collectionNo);
  if (!faces) continue;
  const details = row.extraAssets?.faces;
  if (!details) continue;
  for (const kind of ['ascension', 'costume', 'transformGroup']) {
    for (const url of Object.values(details[kind] ?? {})) addFace(faces, url);
  }
  withDetails.add(row.collectionNo);
}
if (!people.size || withDetails.size !== people.size) throw new Error('日本版の顔アイコン一覧に不足があります。');
const servants = Object.fromEntries([...people].map(([id, faces]) => [id, [...faces].sort()]));
writeFileSync(new URL('../data/atlas-face-catalog.json', import.meta.url), JSON.stringify({schemaVersion:1, servants, names}) + '\n');
console.log(`${people.size}騎・${new Set(Object.values(servants).flat()).size}枚`);
