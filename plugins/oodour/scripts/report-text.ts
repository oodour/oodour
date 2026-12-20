// A name read from the repository, written so it stays inside its line and its table cell: control characters, line
// and paragraph separators as \u{hex}, a pipe as \| and a backslash as \\, so that no name can pass for an escape.
const escapes: Readonly<Record<string, string>> = { '|': '\\|', '\\': '\\\\' };

export const reportText = (name: string): string =>
  name.replace(
    /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}|\\]/gu,
    (character) =>
      escapes[character] ?? `\\u{${character.charCodeAt(0).toString(16)}}`,
  );

export const reportList = (
  names: readonly string[],
  separator = ', ',
): string => names.map(reportText).join(separator);
