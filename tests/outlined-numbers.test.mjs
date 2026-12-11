import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addOutlineExamples, emptyOutlinePack, hasNormalNineTail, recheckNormalMiddleNine, trainOutlinedRow, suggestOutlinedRow,
  validateOutlinePack, outlinedPixels, emptyOutlineCoins, suggestOutlinedCoins, validateOutlineCoins, addOutlinedCoins, trainOutlinedCoins,
} from '../dist/outlined-numbers.js';

const width = 116, height = 128;

function mask(levels, dx = 0, dy = 0, mode = 'normal') {
  const append = mode === 'append';
  const width = append ? 122 : 116, height = append ? 134 : 128;
  const pitch = append ? 18.5 : 17.5;
  const white = new Uint8Array(width * height), gold = new Uint8Array(width * height);
  const mark = (channel, x, y) => { channel[Math.round(y) * width + Math.round(x)] = 1; };
  let x = width - 12 + dx;
  const y = (append ? 91 : 87.5) + dy;
  for (let i = levels.length - 1; i >= 0; i--) {
    const level = levels[i], advance = pitch + (level === 10 ? 9 : 0);
    for (let yy = -4; yy <= 4; yy++) for (let xx = -14; xx <= 4; xx++) {
      if (level === 0 && Math.abs(yy) < 2 && Math.abs(xx) < 4) mark(white, x + xx, y + yy);
      if (level === 7 && (yy <= -3 && Math.abs(xx) <= 4 || Math.abs(xx + yy / 2) <= 1))
        mark(gold, x + xx, y + yy);
      if (level === 9 && Math.abs(xx) < 5 && (yy < -2 || yy > 2 || xx > 2)) mark(gold, x + xx, y + yy);
      if (level === 10 && ((xx >= -12 && xx <= -10) || (Math.abs(xx) < 5 && (Math.abs(xx) > 2 || Math.abs(yy) > 2)))) {
        mark(white, x + xx, y + yy);
      }
    }
    if (i > 0) for (let yy = -3; yy <= 3; yy++) mark(white, x - advance + pitch / 2 - yy * .53, y + yy);
    x -= advance;
  }
  return { width, height, white, gold };
}

test('right-aligned mixed-width slots can be learned and matched despite small shifts', () => {
  const levels = [9, 10, 0];
  const samples = trainOutlinedRow(mask(levels), 'normal', levels);
  assert.equal(samples.length, 3);
  const pack = addOutlineExamples(emptyOutlinePack('normal'), samples);
  assert.deepEqual(suggestOutlinedRow(mask(levels, 1, -1), 'normal', pack.examples), levels);
  assert.deepEqual(suggestOutlinedRow(mask([]), 'normal', pack.examples), [null, null, null]);
  assert.throws(() => validateOutlinePack(pack, 'append'), /画面種別/);
});

test('normal skill alignment can recheck a high row with matching digits and separators', () => {
  const repeated = [9, 9, 9];
  const mixed = [9, 10, 9];
  const examples = [...trainOutlinedRow(mask(repeated), 'normal', repeated),
    ...trainOutlinedRow(mask(mixed), 'normal', mixed)];
  const check = {realignNormal:true, crop:() => assert.fail('Alignment uses the outlined row'), uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(mask(repeated, 0, -4), 'normal', examples, check), repeated);
  assert.deepEqual(suggestOutlinedRow(mask(mixed, 0, -4), 'normal', examples, check), [null, null, null]);
  assert.deepEqual(suggestOutlinedRow(mask(repeated), 'normal', examples, check), [null, null, null]);
});

function goldLoops(upper, lower, {smallUpper = false, ink = [241, 217, 91, 255]} = {}) {
  const width = 33, height = 39;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [present, y] of [[upper, 9], [lower, 22]]) {
    if (!present) continue;
    const loopWidth = y === 9 && smallUpper ? 6 : 11;
    for (let dy = 0; dy < 10; dy++) for (let dx = 0; dx < loopWidth; dx++) {
      if (dy === 0 || dy === 9 || dx === 0 || dx === loopWidth - 1) {
        const start = ((y + dy) * width + 11 + dx) * 4;
        data.set(ink, start);
      }
    }
  }
  return {width, height, data};
}

test('a normal middle nine is confirmed only when nearby source crops agree', () => {
  const eight = goldLoops(true, true);
  const nine = goldLoops(true, false);
  const blank = goldLoops(false, false);
  for (let y = 24; y < 32; y++) for (let x = 22; x < 26; x++)
    nine.data.set([245, 220, 98, 255], (y * nine.width + x) * 4);

  assert.equal(recheckNormalMiddleNine((_x, y) => y === 84 ? eight : blank, 85, 87), 8);
  assert.equal(recheckNormalMiddleNine(() => nine, 85, 87), 9);
  assert.equal(recheckNormalMiddleNine((_x, y) => y === 87 ? nine : eight, 85, 87), null);
  assert.equal(recheckNormalMiddleNine(() => blank, 85, 87), null);
});

test('original normal skill glyphs can correct confident 5 and 9 lookalikes', () => {
  const query = mask([9, 9, 9]);
  const learned = trainOutlinedRow(query, 'normal', [9, 9, 9]);
  const ten = trainOutlinedRow(mask([10, 10, 10]), 'normal', [10, 10, 10])[0];
  const read = (label, crop, recheck = true, resolveCloseSix = false) => suggestOutlinedRow(query, 'normal',
    [ten, ...learned.map(example => ({...example, level:label}))],
    {recheck, resolveCloseSix, crop:() => crop, uncertain:() => assert.fail('The glyph has a clear shape')});

  assert.deepEqual(read(5, goldLoops(false, false)), [5, 5, 5]);
  assert.deepEqual(read(5, goldLoops(false, true)), [6, 6, 6]);
  assert.deepEqual(read(9, goldLoops(true, false)), [9, 9, 9]);
  assert.deepEqual(read(9, goldLoops(true, true)), [8, 8, 8]);
  assert.deepEqual(read(5, goldLoops(false, true), false), [5, 5, 5]);
  assert.deepEqual(read(5, goldLoops(false, true), false, true), [6, 6, 6]);
  assert.deepEqual(read(5, goldLoops(false, false), false, true), [5, 5, 5]);
});

test('append checks a resolved eight for a lower loop and withholds conflicting values', () => {
  const layout = 'append';
  const labels = [0, 0, 0, 8, 0];
  const source = mask([0, 0, 0, 9, 0], 0, 0, layout);
  const samples = trainOutlinedRow(source, layout, labels);
  const eight = samples.find(sample => sample.level === 8);
  let removed = 0;
  const six = eight.pixels.map((pixel, i) =>
    pixel && i % 11 >= 2 && i % 11 <= 8 && i >= 22 && i < 121 && removed++ < 3 ? 0 : pixel);
  const examples = [...samples, {level:6, pixels:six}];
  const lowerLoop = goldLoops(false, true), twoLoops = goldLoops(true, true);
  const uncertain = [];

  assert.deepEqual(suggestOutlinedRow(source, layout, examples), labels);
  const check = {
    crop:() => lowerLoop,
    uncertain:(slot, candidates) => uncertain.push([slot, candidates]),
  };
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, check), [0, 0, 0, 6, 0]);
  const faintLowerLoop = goldLoops(false, true, {ink:[180, 160, 127, 255]});
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => faintLowerLoop}), [0, 0, 0, 6, 0]);
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => twoLoops}), labels);
  assert.deepEqual(uncertain, []);

  const crops = [lowerLoop, lowerLoop, twoLoops];
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => crops.shift()}), [0, 0, 0, null, 0]);
  assert.deepEqual(uncertain, [[3, [8, 6]]]);

  const smallUpperLoop = goldLoops(true, true, {smallUpper:true});
  uncertain.length = 0;
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => smallUpperLoop}), [0, 0, 0, null, 0]);
  assert.deepEqual(uncertain, [[3, [8, 6]]]);
});

test('verification rechecks only the ambiguous normal digit and offers both levels', () => {
  const source = mask([0, 9, 10]);
  const training = trainOutlinedRow(source, 'normal', [0, 9, 10]);
  const digit = training.find(example => example.level === 9);
  let removed = 0;
  const other = digit.pixels.map((pixel, i) =>
    pixel && i % 11 >= 2 && i % 11 <= 8 && i >= 22 && i < 121 && removed++ < 2 ? 0 : pixel);
  const examples = [...training.filter(example => example.level !== 9),
    {...digit, level:6}, {level:8, pixels:other}];
  const crops = [], uncertain = [];
  const check = {
    crop: (x, y) => {
      crops.push([x, y]);
      return {width:33, height:39, data:new Uint8ClampedArray(33 * 39 * 4)};
    },
    uncertain: (slot, candidates) => uncertain.push([slot, candidates]),
  };
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, check), [0, 6, 10]);
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, {...check, recheck:true}), [0, null, 10]);
  assert.deepEqual(uncertain, [[1, [6, 8]]]);
  assert.equal(new Set(crops.map(point => point.join(','))).size, 5);
});

test('the extra normal nine check needs a clear lower-right stroke at both color thresholds', () => {
  const width = 33, height = 39;
  const data = new Uint8ClampedArray(width * height * 4);
  const glyph = {data, width, height};
  const fill = (left, top, right, bottom, color) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++)
      data.set(color, (y * width + x) * 4);
  };
  fill(13, 10, 24, 13, [240, 215, 90, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
  fill(22, 24, 25, 32, [180, 160, 70, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
  fill(22, 24, 25, 32, [245, 220, 98, 255]);
  assert.equal(hasNormalNineTail(glyph), true);
  fill(12, 24, 15, 32, [245, 220, 98, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
});

test('the white normal skill pass needs neutral ink and a visible separator', () => {
  const levels = [9, 9, 9];
  const source = mask(levels);
  const outline = {
    ...source,
    gold: new Uint8Array(width * height),
    white: Uint8Array.from(source.white, (value, i) => value || source.gold[i]),
  };
  const withoutSeparators = {...outline, white: source.gold};
  const examples = [...trainOutlinedRow(source, 'normal', levels),
    ...trainOutlinedRow(mask([0, 0, 0]), 'normal', [0, 0, 0])];
  const glyph = color => {
    const data = new Uint8ClampedArray(33 * 39 * 4);
    for (let y = 10; y < 31; y++) for (let x = 13; x < 23; x++)
      data.set(color, (y * 33 + x) * 4);
    return {width:33, height:39, data};
  };
  const white = {whiteDigits:true, crop:() => glyph([242,242,242,255]), uncertain:() => {}};
  const yellow = {...white, crop:() => glyph([242,232,80,255])};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, white), levels);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, yellow), [null,null,null]);
  assert.deepEqual(suggestOutlinedRow(withoutSeparators, 'normal', examples, white), [null,null,null]);
});

test('a white eight with a faint loop is recovered only in requested blank slots', () => {
  const source = mask([9, 9, 9]);
  const samples = trainOutlinedRow(source, 'normal', [8, 8, 8]);
  const pixels = [...samples[0].pixels];
  pixels[pixels.findIndex((value, index) => value && index >= 22)] = 0;
  const examples = [...samples, {level:9, pixels}];
  const outline = {...source, white:Uint8Array.from(source.white, (value, i) => value || source.gold[i])};
  const glyph = goldLoops(true, true, {ink:[235,235,235,255]});
  for (const x of [15, 16]) glyph.data.set([128,128,128,255], (9 * glyph.width + x) * 4);
  const check = {whiteDigits:true, crop:() => glyph, uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, check), [null, null, null]);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {...check, blankSlots:[true,false,true]}), [8, null, 8]);

  const review = {...check, reviewWhiteEightSlots:[false,true,false]};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, review), [null, 8, null]);
  const yellowNine = goldLoops(true, false);
  let cropCount = 0;
  const singleWhiteCrop = {...review, crop:() => ++cropCount === 4 ? glyph : yellowNine};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, singleWhiteCrop), [null, null, null]);
});

test('faint yellow strokes can recover a clear normal seven with separators', () => {
  const levels = [7, 7, 7];
  const source = mask(levels);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < source.white.length; i++) {
    if (source.white[i]) rgba.set([230,230,230,255], 4 * i);
    if (source.gold[i]) rgba.set([175,148,132,255], 4 * i);
  }
  const examples = [...trainOutlinedRow(source, 'normal', levels),
    ...trainOutlinedRow(mask([9, 9, 9]), 'normal', [9, 9, 9])];
  const faint = {faintSeven:true, crop:() => assert.fail('The seven uses the outlined strokes'), uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(outlinedPixels(rgba, width, height), 'normal', examples, faint), [null,null,null]);
  assert.deepEqual(suggestOutlinedRow(outlinedPixels(rgba, width, height, true), 'normal', examples, faint), levels);
});

test('only bright strokes with a dark outline contribute to the mask', () => {
  const width = 22, height = 16;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(245);
  for (let y = 4; y < 12; y++) for (let x = 4; x < 18; x++) {
    const fill = x >= 9 && x <= 11 && y >= 6 && y <= 9 ? [245, 224, 47, 255] : [38, 38, 38, 255];
    pixels.set(fill, (y * width + x) * 4);
  }
  const outline = outlinedPixels(pixels, width, height);
  assert.equal(outline.gold[7 * width + 10], 1);
  assert.equal(outline.white[8 * width + 6], 0);
  assert.equal(outline.white[8 * width + 16], 0);
});

test('coin recognition waits for all digits and rejects incompatible packs', () => {
  assert.equal(suggestOutlinedCoins(mask([0, 9, 10]), emptyOutlineCoins()), null);
  assert.throws(() => validateOutlineCoins({ algorithm: 'outlined-coin-v1', examples: [{ char: '0', pixels: [1] }] }), /不正/);
});

test('limited gold examples leave a close unseen shape unknown while a clear dash survives background noise', () => {
  const row = [9, 10, 0];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(row), 'normal', row));
  const unknown = mask(row);
  for (let y = 86; y <= 90; y++) for (let x = 56; x <= 60; x++) unknown.gold[y * width + x] = 1;
  assert.deepEqual(suggestOutlinedRow(unknown, 'normal', pack.examples), [null, 10, 0]);

  const noisy = mask(row);
  for (const y of [82, 83, 93]) for (let x = 99; x <= 109; x++) noisy.white[y * width + x] = 1;
  assert.deepEqual(suggestOutlinedRow(noisy, 'normal', pack.examples), row);
});

function coinMask(text, dx = 0, dy = 0) {
  const width = 122, height = 134;
  const white = new Uint8Array(width * height), gold = new Uint8Array(width * height);
  const patterns = [
    '111101101101111', '010110010010111', '111001111100111', '111001111001111',
    '101101111001001', '111100111001111', '111100111101111', '111001001001001',
    '111101111101111', '111101111001111',
  ];
  for (const [slot, digit] of [...text].reverse().entries()) {
    const center = Math.round(width - 16 - slot * 10.5);
    for (const [i, value] of [...patterns[Number(digit)]].entries()) {
      if (value !== '1') continue;
      const x = center - 2 + i % 3 * 2 + dx, y = 105 + Math.floor(i / 3) * 2 + dy;
      white[y * width + x] = white[y * width + x + 1] = 1;
      white[(y + 1) * width + x] = white[(y + 1) * width + x + 1] = 1;
    }
  }
  return { width, height, white, gold };
}

test('coin reading finds shifted supported digits and leaves a lone match or blank unknown', () => {
  const examples = ['123', '456', '789', '90'].flatMap((text) => trainOutlinedCoins(coinMask(text), text));
  const pack = addOutlinedCoins(emptyOutlineCoins(), examples);
  assert.equal(suggestOutlinedCoins(coinMask('247', 1, 1), pack), '247');
  assert.equal(suggestOutlinedCoins(coinMask('7'), pack), null);
  assert.equal(suggestOutlinedCoins(coinMask(''), pack), null);
});

test('append leaves a close unseen gold glyph unknown until a matching example is registered', () => {
  const known = [0, 0, 0, 9, 0], revised = [0, 0, 0, 8, 0];
  const original = mask(known, 0, 0, 'append');
  const query = mask(known, 0, 0, 'append');
  for (let y = 89; y <= 93; y++) for (let x = 88; x <= 92; x++) query.gold[y * query.width + x] = 1;
  const pack = addOutlineExamples(emptyOutlinePack('append'), trainOutlinedRow(original, 'append', known));
  assert.deepEqual(suggestOutlinedRow(query, 'append', pack.examples), [0, 0, 0, null, 0]);
  const expanded = addOutlineExamples(pack, trainOutlinedRow(query, 'append', revised));
  assert.deepEqual(suggestOutlinedRow(query, 'append', expanded.examples), revised);
  assert.deepEqual(suggestOutlinedRow(original, 'append', expanded.examples), known);
});

test('a corrected label replaces the earlier label for the identical digit crop', () => {
  const capture = mask([9, 0, 0, 0, 0], 0, 0, 'append');
  const digit = trainOutlinedRow(capture, 'append', [9, 0, 0, 0, 0]).find(example => example.level === 9);
  const original = addOutlineExamples(emptyOutlinePack('append'), [{...digit, level:8}]);
  const corrected = addOutlineExamples(original, [digit]);
  assert.deepEqual(corrected.examples, [digit]);
});

test('an isolated center dash remains readable against a bright append card', () => {
  const query = mask([null, null, null, null, null], 0, 0, 'append');
  const mark = (x, y) => { query.white[y * query.width + Math.round(x)] = 1; };
  for (let slot = 0; slot < 5; slot++) {
    const x = query.width - 12 - 18.5 * slot;
    for (let dx = -2; dx <= 3; dx++) mark(x + dx, 91);
  }
  for (let x = 68; x <= 78; x++) for (const y of [85, 86, 94, 95, 96, 97]) mark(x, y);
  for (let y = 87; y <= 95; y++) mark(68, y);
  const dash = (left, size) => ({level:0, pixels:Array.from({length:143}, (_, i) =>
    Number(i >= 66 + left && i < 66 + left + size))});
  const nine = trainOutlinedRow(mask([9, 0, 0, 0, 0], 0, 0, 'append'), 'append', [9, 0, 0, 0, 0])
    .find(example => example.level === 9);
  const examples = [dash(3, 5), dash(2, 6), nine];
  assert.deepEqual(suggestOutlinedRow(query, 'append', examples), [0, 0, 0, 0, 0]);
  query.white.fill(0, 91 * query.width + 71, 91 * query.width + 77);
  assert.deepEqual(suggestOutlinedRow(query, 'append', examples), [0, 0, null, 0, 0]);
});

test('exchange matches gold dashes and tens using append examples while leaving blank slots unknown', () => {
  const levels = [0, 10, 9, 0, 0];
  const sample = mask(levels, 0, 0, 'append');
  const pack = addOutlineExamples(emptyOutlinePack('append'), trainOutlinedRow(sample, 'append', levels));
  const switchMask = { ...sample, white: new Uint8Array(sample.white.length),
    gold: Uint8Array.from(sample.gold, (pixel, i) => pixel || sample.white[i]) };
  assert.deepEqual(suggestOutlinedRow(switchMask, 'exchange', pack.examples), levels);
  const blank = { ...switchMask, gold: new Uint8Array(sample.gold.length) };
  assert.deepEqual(suggestOutlinedRow(blank, 'exchange', pack.examples), [null, null, null, null, null]);
  const examples = trainOutlinedRow(switchMask, 'exchange', levels);
  assert.equal(examples.length, 5);
  assert.deepEqual(addOutlineExamples(emptyOutlinePack('append'), examples), pack);
});

test('exchange with missing templates abstains on a similar unregistered numeral', () => {
  const glyphs = {
    6: ['01110', '11000', '11000', '11110', '11011', '11011', '01110'],
    8: ['01110', '11011', '11011', '01110', '11011', '11011', '01110'],
    9: ['01110', '11011', '11011', '01111', '00011', '00011', '01110'],
  };
  const values = (level) => [0, 0, level, 0, 0];
  const paint = (level) => {
    const row = mask([0, 0, null, 0, 0], 0, 0, 'append');
    for (const [y, pixels] of glyphs[level].entries()) {
      for (const [x, pixel] of [...pixels].entries()) row.gold[(88 + y) * row.width + 71 + x] = Number(pixel);
    }
    return row;
  };
  const switching = (level) => {
    const row = paint(level);
    return { ...row, white: new Uint8Array(row.white.length), gold: Uint8Array.from(row.gold, (pixel, i) => pixel || row.white[i]) };
  };
  const templates = (levels) => levels.flatMap((level) => trainOutlinedRow(paint(level), 'append', values(level)));
  const known = templates([8, 9]);
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', known), values(null));
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', templates([8])), values(null));
  assert.deepEqual(suggestOutlinedRow(switching(8), 'exchange', templates([8])), values(8));
  assert.deepEqual(suggestOutlinedRow(switching(8), 'exchange', known), values(8));
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', templates([6, 8, 9])), values(6));
});

test('gold numeral matching tolerates portrait detail along the outer rows', () => {
  const levels = [9, 10, 0];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(levels), 'normal', levels));
  const query = mask(levels);
  for (const y of [82, 83, 93, 94]) {
    for (let x = 55; x <= 64; x++) query.gold[y * query.width + x] = 1;
  }
  assert.deepEqual(suggestOutlinedRow(query, 'normal', pack.examples), levels);
});

test('close 6/8 and 8/9 matches use the original digit or return both candidates', () => {
  const glyph = level => {
    const width = 33, height = 39, data = new Uint8ClampedArray(width * height * 4);
    const ring = (top, bottom) => {
      for (let y = top; y <= bottom; y++) for (let x = 10; x <= 22; x++) {
        if (Math.min(x - 10, 22 - x, y - top, bottom - y) < 2)
          data.set([245, 224, 47, 255], (y * width + x) * 4);
      }
    };
    if (level === 8 || level === 9) ring(8, 19);
    if (level === 6 || level === 8) ring(20, 34);
    return {width, height, data};
  };
  for (const [mode, input, pair] of [['normal', [0, 9, 10], [6, 8]], ['append', [0, 0, 9, 0, 10], [8, 9]]]) {
    const source = mask(input, 0, 0, mode);
    const examples = trainOutlinedRow(source, mode, input);
    const slot = input.indexOf(9), digit = examples.find(row => row.level === 9);
    const base = examples.filter(row => row.level !== 9);
    base.push({...digit, level: pair[0]});
    const fallbackExamples = [{...digit, level: pair[1]}];
    for (const level of [...pair, null]) {
      const uncertain = [];
      const values = suggestOutlinedRow(source, mode, base, {
        crop: () => glyph(level), fallbackExamples, uncertain: (i, candidates) => uncertain.push([i, candidates]),
      });
      const expected = [...input];
      expected[slot] = level;
      assert.deepEqual(values, expected);
      assert.deepEqual(uncertain, level === null ? [[slot, pair]] : []);
    }
  }
});

test('normal level ten stays readable when the strip contains background near its outside rows', () => {
  const levels = [9, 9, 10];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(levels), 'normal', levels));
  const query = mask(levels);
  for (const y of [82, 83, 93, 94]) {
    for (let x = 91; x <= 108; x++) query.white[y * query.width + x] = 1;
  }
  assert.deepEqual(suggestOutlinedRow(query, 'normal', pack.examples), levels);
});
