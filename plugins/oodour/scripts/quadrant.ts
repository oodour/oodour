export type Quadrant =
  | 'changed and complex'
  | 'depended on'
  | 'complex, seldom changed'
  | 'simple';

// Without counted history no file is known to be seldom changed, only complex.
const shownWithoutHistory: Readonly<Record<Quadrant, string>> = {
  'changed and complex': 'changed and complex',
  'depended on': 'depended on',
  'complex, seldom changed': 'complex',
  simple: 'simple',
};

/** The quadrant as a report shows it when no commit history was counted. */
export function quadrantWithoutHistory(quadrant: Quadrant): string {
  return shownWithoutHistory[quadrant];
}
