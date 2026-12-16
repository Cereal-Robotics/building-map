// White space, for trimming names and telling whether one is blank: every
// character JavaScript's \s matches, plus U+0085 NEXT LINE (Unicode white
// space that \s and String.prototype.trim leave alone) and U+180E MONGOLIAN
// VOWEL SEPARATOR (white space in older Unicode versions). The schema's
// "name" pattern uses the same set.
const SPACE = '\\s\\u0085\\u180e';
const EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'gu');
const ONLY_SPACE = new RegExp(`^[${SPACE}]*$`, 'u');

// How two names or aliases compare: exactly as written, after Unicode NFC
// normalization (so two encodings of one accented letter are one name) and
// trimming white space at both ends. Letter case and every other character
// count, so "Lobby" and "lobby" are two different names.
export const nameKey = (text) => String(text).normalize('NFC').replace(EDGES, '');

// A name is blank when it holds nothing but white space and invisible
// characters such as zero-width spaces and fillers.
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

export const isBlank = (text) => ONLY_SPACE.test(String(text).replace(INVISIBLE, ''));
