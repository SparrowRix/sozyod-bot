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
 * "#@ topic A1" — bo'lim (topic — mavzu, level — daraja, freq — ko'p ishlatiladigan) va daraja (ixtiyoriy).
 * CSV ham qabul qilinadi: "word,translation" (vergul faqat birinchisi ajratadi).
 */
export function parseDeckFile(text, fallbackName) {
  let name = null;
  let description = '';
  let category = null;
  let level = null;
  const lines = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    const meta = line.match(/^#@\s*(topic|level|freq)(?:\s+(A1|A2|B1|B2|C1|C2))?$/);
    if (meta) {
      category = meta[1];
      level = meta[2] ?? null;
      continue;
    }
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
  return { name: name || fallbackName, description, category, level, pairs, bad };
}

/** Faqat ikki tomondagi juft qo'shtirnoq olinadi: «tog'», «bog'» oxiridagi belgi so'zning o'ziniki. */
function clean(s) {
  return s.replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}
