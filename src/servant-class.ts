import { featureDistances, type Feature } from './recognition-core.js';

export type ClassEmblem = { id: string; classLabel: string; feature: Feature };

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
