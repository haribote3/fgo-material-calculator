import { feature32, featureDistances, type Feature } from './recognition-core.js';

export type ClassEmblem = { id: string; classLabel: string; feature: Feature };
export type AtlasClassIcon = Pick<ClassEmblem, 'classLabel' | 'feature'>;

const iconRoot = 'https://static.atlasacademy.io/JP/ClassIcons/';
const atlasClasses: [number, string][] = [
  [1, '剣'], [2, '弓'], [3, '槍'], [4, '騎'], [5, '術'], [6, '殺'], [7, '狂'], [8, '盾'],
  [9, '裁'], [10, '分'], [11, '讐'], [23, '月'], [25, '降'], [28, '詐'], [33, '獣'], [40, '獣'],
];

export async function loadAtlasClassIcons(signal: AbortSignal) {
  const jobs = atlasClasses.flatMap(([id, classLabel]) => (id >= 30 ? [1, 2, 3] : [0, 1, 2, 3])
    .map(style => ({classLabel, url: `${iconRoot}class${style}_${id}.png`})));
  const icons: AtlasClassIcon[] = [];
  for (let offset = 0; offset < jobs.length && !signal.aborted; offset += 8) {
    const batch = await Promise.allSettled(jobs.slice(offset, offset + 8).map(async ({classLabel, url}) => {
      const response = await fetch(url, {signal, credentials:'omit', referrerPolicy:'no-referrer', redirect:'error'});
      if (!response.ok) throw new Error('クラス見本を取得できませんでした。');
      const bitmap = await createImageBitmap(await response.blob());
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, bitmap.width * .2, bitmap.height * .2, bitmap.width * .6, bitmap.height * .6, 0, 0, 32, 32);
        return {classLabel, feature:feature32(context.getImageData(0, 0, 32, 32).data)};
      } finally {
        bitmap.close();
      }
    }));
    for (const result of batch) if (result.status === 'fulfilled') icons.push(result.value);
  }
  const classes = new Set(atlasClasses.map(([, label]) => label));
  return new Set(icons.map(icon => icon.classLabel)).size === classes.size ? icons : [];
}

export function matchAtlasClassIcon(feature: Feature, icons: AtlasClassIcon[]) {
  const scores = new Map<string, number>();
  for (const icon of icons) {
    const {hashDistance, colorDistance} = featureDistances(feature, icon.feature);
    const score = .2 * hashDistance / 63 + .8 * colorDistance;
    scores.set(icon.classLabel, Math.min(score, scores.get(icon.classLabel) ?? Infinity));
  }
  const [best, next] = [...scores].sort((a, b) => a[1] - b[1]);
  if (best && next && best[1] <= .21 && next[1] - best[1] >= .04) return best[0];
}

export function matchClassEmblem(feature: Feature, references: ClassEmblem[]) {
  const byId = new Map<string, {classLabel: string; distance: number}>();
  for (const ref of references) {
    const {hashDistance, colorDistance} = featureDistances(feature, ref.feature);
    const distance = .55 * hashDistance / 63 + .45 * colorDistance;
    if (distance < (byId.get(ref.id)?.distance ?? Infinity))
      byId.set(ref.id, {classLabel: ref.classLabel, distance});
  }
  const byClass = new Map<string, number[]>();
  for (const {classLabel, distance} of byId.values()) {
    const group = byClass.get(classLabel) ?? [];
    group.push(distance);
    byClass.set(classLabel, group);
  }
  const [best, next] = [...byClass].map(([classLabel, distances]) => {
    const [closest, support = Infinity] = distances.sort((a, b) => a - b);
    return {classLabel, closest, support};
  }).sort((a, b) => a.closest - b.closest);
  // Require the marks of two distinct servants to support the same class.
  if (best && best.closest <= .12 && best.support <= .145 && (next?.closest ?? Infinity) - best.closest >= .029)
    return best.classLabel;
}
