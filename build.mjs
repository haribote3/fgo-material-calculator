import {copyFileSync,readFileSync,writeFileSync} from 'node:fs';
for (const f of ['index.html','lab.html','app.css','recognition.html','evaluation.html','layout.html','verification.html','verification.css','planner.html','count.html','skills.html','style.css']) copyFileSync(f,`dist/${f}`);
copyFileSync('data/atlas-face-catalog.json', 'dist/atlas-face-catalog.json');
copyFileSync('LICENSE', 'dist/license.txt');
writeFileSync('dist/.nojekyll','');

const ocrAssets = {
  'ocr-engine.js': 'tesseract.js/dist/tesseract.esm.min.js',
  'ocr-worker.js': 'tesseract.js/dist/worker.min.js',
  'ocr-core.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'jpn.traineddata.gz': '@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz',
};
for (const [name, source] of Object.entries(ocrAssets)) copyFileSync(`node_modules/${source}`, `dist/${name}`);
const license = (path) => readFileSync(`node_modules/${path}`, 'utf8');
writeFileSync('dist/ocr-license.txt', [
  'Tesseract.js, Tesseract.js Core, and Japanese Tesseract training data\nhttps://github.com/naptha/tesseract.js\nhttps://github.com/tesseract-ocr/tessdata_best\n\n',
  license('tesseract.js/LICENSE.md'),
  license('tesseract.js-core/LICENSE'),
  license('tesseract.js/dist/tesseract.min.js.LICENSE.txt'),
  license('tesseract.js/dist/worker.min.js.LICENSE.txt'),
].join('\n\n'));
