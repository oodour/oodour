// The name Git for Windows opens for the bytes of a path: UTF-8 where the bytes are valid UTF-8 (a lone surrogate
// included), an invalid byte from 0xA0 up as the character with that code, and a lower one as its two hex digits.
export function gitText(bytes: Uint8Array): string {
  let text = '';
  let at = 0;

  while (at < bytes.length) {
    const [character, length] = characterAt(bytes.subarray(at));
    text += character;
    at += length;
  }

  return text;
}

const tail = (byte: number | undefined): number | undefined =>
  byte !== undefined && (byte & 0xc0) === 0x80 ? byte & 0x3f : undefined;

type Character = readonly [string, number];

function characterAt(bytes: Uint8Array): Character {
  // Stryker disable next-line MuirProteusJsNumericLiteral: gitText passes one byte or more
  const [lead = 0] = bytes;

  if (lead < 0x80) {
    return [String.fromCharCode(lead), 1];
  }

  return sequenceAt(bytes) ?? byItself(lead);
}

const byItself = (lead: number): Character => [
  lead >= 0xa0 ? String.fromCharCode(lead) : lead.toString(16),
  1,
];

// The character a valid UTF-8 sequence of two bytes or more starts with, or undefined when the sequence is not valid.
function sequenceAt(bytes: Uint8Array): Character | undefined {
  // Stryker disable next-line MuirProteusJsNumericLiteral: gitText passes one byte or more, and 1 and -1 are no more a continuation byte than 0 is
  const [lead = 0, second = 0] = bytes;
  const b = tail(second);

  if (lead < 0xc2 || b === undefined) {
    return undefined;
  }

  if (lead < 0xe0) {
    return [String.fromCharCode(((lead & 0x1f) << 6) | b), 2];
  }

  return threeOrFourAt(bytes, b);
}

function threeOrFourAt(bytes: Uint8Array, b: number): Character | undefined {
  // Stryker disable next-line MuirProteusJsNumericLiteral: sequenceAt passes two bytes or more
  const [lead = 0, second = 0, third] = bytes;
  const c = tail(third);

  if (c === undefined || (lead === 0xe0 && second < 0xa0)) {
    return undefined;
  }

  if (lead < 0xf0) {
    return [String.fromCharCode(((lead & 0x0f) << 12) | (b << 6) | c), 3];
  }

  return fourAt(bytes, (b << 12) | (c << 6));
}

// `middle` holds the bits of the second and third bytes, in place.
function fourAt(bytes: Uint8Array, middle: number): Character | undefined {
  // Stryker disable next-line MuirProteusJsNumericLiteral: threeOrFourAt passes three bytes or more
  const [lead = 0, second = 0, , fourth] = bytes;
  const d = tail(fourth);

  if (
    d === undefined ||
    lead >= 0xf5 ||
    (lead === 0xf0 && second < 0x90) ||
    (lead === 0xf4 && second >= 0x90)
  ) {
    return undefined;
  }

  return [String.fromCodePoint(((lead & 0x07) << 18) | middle | d), 4];
}
