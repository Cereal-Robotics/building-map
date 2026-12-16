// A small YAML reader for the subset that Open-RMF's traffic editor writes in
// .building.yaml files: block maps and lists, flow lists and maps, plain and
// quoted scalars (with YAML's double-quoted escapes), and comments. Anchors, aliases, tags, multi-line strings and
// multiple documents are not supported and raise a clear error.

// JavaScript lists integer-like keys ("1", "2") first, whatever order the file
// has them in. Each map the reader returns also holds its keys in file order
// under this symbol (not enumerable, so the map looks and compares as usual).
export const KEYS = Symbol('yaml keys in file order');

// [key, value] pairs of a parsed map, in file order.
export const entriesInOrder = (map) => (map[KEYS] ?? Object.keys(map)).map((k) => [k, map[k]]);

export function parseYaml(text) {
  const lines = toLines(text);
  const state = { lines, pos: 0 };
  if (lines.length === 0) return null;
  const value = parseNode(state, 0);
  if (state.pos < lines.length) fail(lines[state.pos], 'unexpected indentation');
  return value;
}

function fail(line, message) {
  throw new Error(`YAML line ${line ? line.no : 'end'}: ${message}`);
}

function toLines(text) {
  const out = [];
  let seenDoc = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const no = i + 1;
    const indentMatch = /^[ \t]*/.exec(raw)[0];
    const body = stripComment(raw.slice(indentMatch.length)).trimEnd();
    if (body === '') return;
    if (indentMatch.includes('\t')) fail({ no }, 'tabs are not allowed for indentation');
    if (body === '---' || body === '...') {
      if (body === '---' && (seenDoc || out.length > 0)) fail({ no }, 'only one YAML document is supported');
      seenDoc = true;
      return;
    }
    if (body.startsWith('%')) fail({ no }, 'YAML directives are not supported');
    out.push({ no, indent: indentMatch.length, text: body });
  });
  return out;
}

function stripComment(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s[{,:]/.test(s[i - 1])) quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i);
    }
  }
  return s;
}

const isDash = (t) => t === '-' || t.startsWith('- ');

// Every node, at the root, under a key or in a list, is read the same way: a
// block list, a block map, or a flow collection or scalar on its own line.
function parseNode(state, minIndent) {
  const line = state.lines[state.pos];
  if (!line || line.indent < minIndent) return null;
  if (isDash(line.text)) return parseSeq(state, line.indent);
  if (splitKey(line.text, line)) return parseMap(state, line.indent);
  state.pos++;
  return parseValue(state, line.text, line);
}

function parseSeq(state, indent) {
  const out = [];
  for (let line = state.lines[state.pos]; line && line.indent === indent && isDash(line.text); line = state.lines[state.pos]) {
    const rest = line.text.slice(1).trimStart();
    const col = indent + line.text.length - rest.length;
    if (rest === '') {
      state.pos++;
      out.push(parseNode(state, indent + 1));
    } else if (isDash(rest) || splitKey(rest, line)) {
      // "- key: value" or "- - item": the item is a block node starting at col.
      state.lines[state.pos] = { no: line.no, indent: col, text: rest };
      out.push(parseNode(state, col));
    } else {
      state.pos++;
      out.push(parseValue(state, rest, line));
    }
  }
  return out;
}

function parseMap(state, indent) {
  const out = {};
  const keys = [];
  Object.defineProperty(out, KEYS, { value: keys });
  for (let line = state.lines[state.pos]; line && line.indent === indent && !isDash(line.text); line = state.lines[state.pos]) {
    const kv = splitKey(line.text, line);
    if (!kv) fail(line, 'expected "key: value"');
    const [key, rest] = kv;
    if (Object.hasOwn(out, key)) fail(line, `duplicate key "${key}"`);
    state.pos++;
    let value = null;
    if (rest !== '') value = parseValue(state, rest, line);
    else {
      const next = state.lines[state.pos];
      if (next && next.indent > indent) value = parseNode(state, next.indent);
      else if (next && next.indent === indent && isDash(next.text)) value = parseSeq(state, indent);
    }
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    keys.push(key);
  }
  return out;
}

// Returns [key, rest] if the text is a block map entry, else null.
function splitKey(text, line) {
  let key;
  let i;
  if (text[0] === '"' || text[0] === "'") {
    const r = new Flow(text, line);
    key = r.quoted();
    i = r.i;
    if (text[i] !== ':') return null;
  } else {
    if (/^[[{]/.test(text)) return null;
    const m = /:(\s|$)/.exec(text);
    if (!m) return null;
    i = m.index;
    key = text.slice(0, i).trim();
  }
  if (text[i + 1] !== undefined && text[i + 1] !== ' ') return null;
  return [String(key), text.slice(i + 1).trim()];
}

function parseValue(state, rest, line) {
  let text = rest;
  if (text[0] === '[' || text[0] === '{') {
    // A flow collection may continue on the following lines.
    while (!flowClosed(text) && state.pos < state.lines.length) text += ' ' + state.lines[state.pos++].text;
  }
  const r = new Flow(text, line);
  const value = text[0] === '[' || text[0] === '{' || text[0] === '"' || text[0] === "'" ? r.value() : scalar(text, line);
  if (text[0] === '[' || text[0] === '{' || text[0] === '"' || text[0] === "'") {
    r.ws();
    if (r.i < text.length) fail(line, `unexpected "${text.slice(r.i)}"`);
  }
  return value;
}

function flowClosed(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) quote = null;
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(text[i - 1]))) {
      // Quotes only open at the start of a token; "Kid's room" is plain text.
      quote = c;
    } else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
  }
  return depth <= 0;
}

class Flow {
  constructor(s, line) {
    this.s = s;
    this.i = 0;
    this.line = line;
  }

  ws() {
    while (this.s[this.i] === ' ') this.i++;
  }

  value() {
    this.ws();
    const c = this.s[this.i];
    if (c === '[') return this.list();
    if (c === '{') return this.map();
    if (c === '"' || c === "'") return this.quoted();
    return this.plain();
  }

  list() {
    const out = [];
    this.i++;
    for (;;) {
      this.ws();
      if (this.s[this.i] === ']') break;
      out.push(this.value());
      this.ws();
      if (this.s[this.i] === ',') this.i++;
      else if (this.s[this.i] !== ']') fail(this.line, 'expected "," or "]"');
    }
    this.i++;
    return out;
  }

  map() {
    const out = {};
    const keys = [];
    Object.defineProperty(out, KEYS, { value: keys });
    this.i++;
    for (;;) {
      this.ws();
      if (this.s[this.i] === '}') break;
      const c = this.s[this.i];
      const key = String(c === '"' || c === "'" ? this.quoted() : this.plain());
      this.ws();
      let value = null;
      if (this.s[this.i] === ':') {
        this.i++;
        this.ws();
        if (this.s[this.i] !== ',' && this.s[this.i] !== '}') value = this.value();
      }
      if (Object.hasOwn(out, key)) fail(this.line, `duplicate key "${key}"`);
      Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
      keys.push(key);
      this.ws();
      if (this.s[this.i] === ',') this.i++;
      else if (this.s[this.i] !== '}') fail(this.line, 'expected "," or "}"');
    }
    this.i++;
    return out;
  }

  quoted() {
    const q = this.s[this.i];
    let j = this.i + 1;
    for (; j < this.s.length; j++) {
      if (q === '"' && this.s[j] === '\\') j++;
      else if (this.s[j] === q) {
        if (q === "'" && this.s[j + 1] === "'") j++;
        else break;
      }
    }
    if (j >= this.s.length) fail(this.line, 'unterminated quoted string');
    const raw = this.s.slice(this.i, j + 1);
    this.i = j + 1;
    if (q === "'") return raw.slice(1, -1).replaceAll("''", "'");
    return unescapeDouble(raw.slice(1, -1), raw, this.line);
  }

  plain() {
    const start = this.i;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === ',' || c === ']' || c === '}' || c === '[' || c === '{') break;
      if (c === ':' && /[\s,\]}]/.test(this.s[this.i + 1] ?? ' ')) break;
      this.i++;
    }
    return scalar(this.s.slice(start, this.i).trim(), this.line);
  }
}

// YAML 1.2 double-quoted escapes (spec 5.7), as PyYAML's yaml.dump writes them.
const ESCAPES = {
  0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029',
};
const HEX_DIGITS = { x: 2, u: 4, U: 8 };

function unescapeDouble(body, raw, line) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = body[++i];
    if (Object.hasOwn(ESCAPES, e)) {
      out += ESCAPES[e];
      continue;
    }
    const digits = HEX_DIGITS[e];
    const hex = digits ? body.slice(i + 1, i + 1 + digits) : '';
    if (!digits || !new RegExp(`^[0-9a-fA-F]{${digits}}$`).test(hex)) fail(line, `unsupported escape in ${raw}`);
    const code = parseInt(hex, 16);
    if (code > 0x10ffff) fail(line, `escape out of range in ${raw}`);
    // \u keeps UTF-16 halves, so an escaped surrogate pair joins as it does in JSON.
    out += e === 'u' ? String.fromCharCode(code) : String.fromCodePoint(code);
    i += digits;
  }
  return out;
}

// YAML 1.2 core schema.
function scalar(t, line) {
  if (/^[&*!|>@`%]/.test(t)) fail(line, `unsupported YAML syntax "${t}"`);
  if (t === '' || t === '~' || /^(null|Null|NULL)$/.test(t)) return null;
  if (/^(true|True|TRUE)$/.test(t)) return true;
  if (/^(false|False|FALSE)$/.test(t)) return false;
  if (/^[-+]?[0-9]+$/.test(t)) return Number(t);
  if (/^0x[0-9a-fA-F]+$/.test(t)) return parseInt(t.slice(2), 16);
  if (/^0o[0-7]+$/.test(t)) return parseInt(t.slice(2), 8);
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(t)) return Number(t);
  if (/^[-+]?\.(inf|Inf|INF)$/.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  if (/^\.(nan|NaN|NAN)$/.test(t)) return NaN;
  return t;
}
