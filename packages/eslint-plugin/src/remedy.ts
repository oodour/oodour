/**
 * How a reader gets from a report to changed code, in order of preference. Every kind after `fix` says why nothing
 * earlier in the order is possible.
 */
export type Remedy =
  | { readonly kind: 'fix' }
  | { readonly kind: 'suggestion'; readonly because: string }
  | { readonly kind: 'none'; readonly because: string };

/** The remedy of every size limit: a limit says where to look, and the cure is a split only a person can name. */
export const sizeRemedy: Remedy = {
  kind: 'none',
  because:
    'which pieces to split out, and their names, are for a person to choose',
};

/** What ESLint reads off a rule's metadata to offer the remedy. */
export interface RemedyMeta {
  readonly fixable?: 'code';
  readonly hasSuggestions?: true;
}

const metaByKind: Readonly<Record<Remedy['kind'], RemedyMeta>> = {
  fix: { fixable: 'code' },
  suggestion: { hasSuggestions: true },
  none: {},
};

export function remedyMeta({ kind }: Remedy): RemedyMeta {
  return metaByKind[kind];
}

/** What every message of a rule ends with: for a rule with no remedy, the reason no automatic change exists. */
export function remedySentence(remedy: Remedy): string {
  return remedy.kind === 'none'
    ? ` No automatic change: ${remedy.because}.`
    : '';
}
