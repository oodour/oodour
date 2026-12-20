/** The fields each remedy kind carries beside its `kind`, in order of preference. */
interface RemedyFields {
  readonly fix: object;
  readonly suggestion: { readonly because: string };
  readonly none: { readonly because: string };
}

type RemedyKind = keyof RemedyFields;

type RemedyOf<TKind extends RemedyKind> = {
  readonly kind: TKind;
} & RemedyFields[TKind];

/**
 * How a reader gets from a report to changed code, in order of preference. Every kind after `fix` says why nothing
 * earlier in the order is possible.
 */
export type Remedy = { [TKind in RemedyKind]: RemedyOf<TKind> }[RemedyKind];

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

/** What a rule's metadata and messages say for one remedy kind. */
interface KindEntry<TKind extends RemedyKind> {
  readonly meta: RemedyMeta;
  /** What every message of the rule ends with. */
  readonly sentence: (remedy: RemedyOf<TKind>) => string;
}

/** One entry per kind, so a new kind does not compile until it says both. */
const byKind: { readonly [TKind in RemedyKind]: KindEntry<TKind> } = {
  fix: { meta: { fixable: 'code' }, sentence: () => '' },
  suggestion: { meta: { hasSuggestions: true }, sentence: () => '' },
  none: {
    meta: {},
    sentence: ({ because }) => ` No automatic change: ${because}.`,
  },
};

export function remedyMeta({ kind }: Remedy): RemedyMeta {
  return byKind[kind].meta;
}

/** What every message of a rule ends with: for a rule with no remedy, the reason no automatic change exists. */
export function remedySentence(remedy: Remedy): string {
  return sentenceOf(remedy);
}

function sentenceOf<TKind extends RemedyKind>(remedy: RemedyOf<TKind>): string {
  return byKind[remedy.kind].sentence(remedy);
}
