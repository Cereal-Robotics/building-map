// How two names or aliases compare: canonically equivalent Unicode spellings
// (NFC), letter case and runs of white space do not make them different.
export const nameKey = (text) => String(text).normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
