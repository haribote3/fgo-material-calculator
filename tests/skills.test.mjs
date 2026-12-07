import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEVELS, addSkillTemplates, emptySkillTemplates, extractSkillMask, missingSkillLevels,
  normalSkillSlots, suggestSkillLevel, validateSkillTemplates,
} from '../dist/skill-core.js';

function raster(width, height, fill) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    rgba.set(fill(x, y) ? [245, 242, 238, 255] : [43, 72, 110, 255], i);
  }
  return rgba;
}

test('normal layout assigns three adjacent slot crops', () => {
  assert.deepEqual(normalSkillSlots({ x: 240, y: 265, w: 82, h: 24 }), [
    { x: 240, y: 265, w: 27, h: 24 },
    { x: 267, y: 265, w: 28, h: 24 },
    { x: 295, y: 265, w: 27, h: 24 },
  ]);
});

test('blank and clipped crops are not observations, and a visible dash is distinct', () => {
  assert.equal(extractSkillMask(raster(27, 24, () => false), 27, 24), null);
  assert.equal(extractSkillMask(raster(27, 24, (x, y) => x < 3 && y > 3), 27, 24), null);
  const dash = extractSkillMask(raster(27, 24, (x, y) => x >= 9 && x < 17 && (y === 11 || y === 12)), 27, 24);
  assert.equal(dash.width, 8);
  assert.equal(dash.height, 2);
  const examples = LEVELS.map((level) => ({
    level, width: 10, height: 14, pixels: Array.from({ length: 256 }, (_, i) => Number(i % 11 === level - 1)),
  }));
  const pack = addSkillTemplates(emptySkillTemplates(), examples);
  assert.deepEqual(missingSkillLevels(pack), []);
  assert.equal(suggestSkillLevel(dash, pack), null, 'never infer locked from a missing digit');
  const withDash = addSkillTemplates(pack, [{ ...dash, level: 0 }]);
  assert.equal(suggestSkillLevel(dash, withDash), 0);
  assert.equal(suggestSkillLevel(null, withDash), null);
  assert.equal(suggestSkillLevel(examples[9], withDash), 10);
  const ambiguous = addSkillTemplates(withDash, [{ ...examples[9], level: 1 }]);
  assert.equal(suggestSkillLevel(examples[9], ambiguous), null);
  assert.equal(suggestSkillLevel({ ...examples[9], pixels: Array(256).fill(1) }, withDash), null);
  assert.throws(() => addSkillTemplates(withDash, [{ ...dash, level: 1 }]), /形が未対応/);
  assert.throws(() => validateSkillTemplates({ algorithm: 'item-white-mask-nearest-v1', templates: [] }), /形式/);
});
