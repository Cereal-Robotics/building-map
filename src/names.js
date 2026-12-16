// How two names or aliases compare: exactly as written, after Unicode NFC
// normalization (so two encodings of one accented letter are one name) and
// trimming white space at both ends. Letter case and every other character
// count, so "Lobby" and "lobby" are two different names.
export const nameKey = (text) => String(text).normalize('NFC').trim();

// A name is blank when it holds nothing but white space and invisible
// characters such as zero-width spaces and fillers.
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

export const isBlank = (text) => String(text).replace(INVISIBLE, '').trim() === '';
