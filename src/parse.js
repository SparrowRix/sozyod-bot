// Matndan "so'z - tarjima | obraz | garmonizatsiya" qatorlarini ajratib olish.
// Obraz va garmonizatsiya (TOG usuli) — ixtiyoriy.

// Ajratgichlar: tab, " - ", " — ", " – ", " = ", " : ".
// "well-known" kabi so'zlar buzilmasligi uchun tire atrofida bo'shliq shart.
const SEPARATOR = /\t|\s+[-—–=:]\s+|\s*=\s*/;

export const MAX_LEN = 200;
export const MAX_NOTE = 500;

/** "bosh | obraz | garmonizatsiya" -> {head, imagery, mnemonic}. */
function splitNotes(text) {
  const [head, imagery, ...rest] = String(text).split('|');
  return { head, imagery: note(imagery), mnemonic: note(rest.join('|')) };
}

/** Bo'sh izoh -> null; juda uzun — kesiladi. */
export function note(s) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, MAX_NOTE) : null;
}

function withNotes(pair, n) {
  return { ...pair, imagery: n.imagery, mnemonic: n.mnemonic };
}

/**
 * Bir qator -> {word, translation, imagery, mnemonic} yoki null.
 */
export function parseLine(line) {
  const raw = String(line).trim();
  if (!raw || raw.startsWith('#')) return null;
  const n = splitNotes(raw);
  const p = parsePair(n.head.trim());
  return p && withNotes(p, n);
}

function parsePair(text) {
  const m = SEPARATOR.exec(text);
  if (!m) return null;
  const word = clean(text.slice(0, m.index));
  const translation = clean(text.slice(m.index + m[0].length));
  if (!word || !translation) return null;
  if (word.length > MAX_LEN || translation.length > MAX_LEN) return null;
  return { word, translation };
}

/**
 * Ko'p qatorli matn -> {pairs, bad}. bad — tushunilmagan qatorlar.
 */
export function parseLines(text) {
  const pairs = [];
  const bad = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = parseLine(line);
    if (p) pairs.push(p);
    else bad.push(line);
  }
  return { pairs, bad };
}

/**
 * To'plam fayli: birinchi "# Nomi" qatori — nom, "## tavsif" — tavsif (ixtiyoriy).
 * CSV ham qabul qilinadi: "word,translation" (vergul faqat birinchisi ajratadi).
 */
export function parseDeckFile(text, fallbackName) {
  let name = null;
  let description = '';
  const lines = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('## ')) {
      if (!description) description = line.slice(3).trim();
      continue;
    }
    if (line.startsWith('# ')) {
      if (!name) name = line.slice(2).trim();
      continue;
    }
    lines.push(line);
  }
  const pairs = [];
  const bad = [];
  for (const line of lines) {
    if (!line) continue;
    let p = parseLine(line);
    const n = splitNotes(line);
    if (!p && n.head.includes(',')) {
      const i = n.head.indexOf(',');
      const word = clean(n.head.slice(0, i));
      const translation = clean(n.head.slice(i + 1));
      if (word && translation && word.length <= MAX_LEN && translation.length <= MAX_LEN) {
        p = withNotes({ word, translation }, n);
      }
    }
    if (p) pairs.push(p);
    else bad.push(line);
  }
  return { name: name || fallbackName, description, pairs, bad };
}

function clean(s) {
  return s.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
}
