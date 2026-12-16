// How two names or aliases compare. Compatibility forms (fullwidth letters),
// invisible characters (zero-width spaces, fillers), letter case (including
// "ss" for the sharp s) and runs of white space do not make two names
// different. A name whose key is empty is blank.
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

export const nameKey = (text) =>
  String(text)
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .toUpperCase()
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();

export const isBlank = (text) => nameKey(text) === '';
