// Yozilgan javobni tekshirish.

/** Taqqoslash uchun normallashtirish. */
export function normalize(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFC')
    .replace(/[‘’ʻʼ`´]/g, "'") // o‘, gʻ, ’ -> '
    .replace(/ё/g, 'е')
    .replace(/\([^)]*\)/g, ' ') // qavs ichidagi izohlar
    .replace(/[.!?¡¿"«»„“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tarjima variantlari: "olma, olmacha; yablaka" -> ['olma','olmacha','yablaka']. */
export function variants(translation) {
  return String(translation)
    .split(/[,;/|]/)
    .map(normalize)
    .filter(Boolean);
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Tarjimalar bir xilmi (variantlar tartibi ahamiyatsiz).
 * Ikkalasida ham qavs ichida izoh bo'lib, ular farq qilsa — bir xil emas: «qo'l (kaft)» va «qo'l (yelkadan)».
 */
export function sameTranslation(a, b) {
  const notes = (t) => (String(t).match(/\([^)]*\)/g) ?? []).join(' ').toLowerCase();
  if (notes(a) && notes(b) && notes(a) !== notes(b)) return false;
  const key = (t) => variants(t).sort().join('|');
  return key(a) === key(b);
}

/**
 * @returns {'exact'|'typo'|'wrong'}
 * typo — 4+ harfli so'zda bitta harf xato: to'g'ri deb hisoblanadi.
 */
export function checkAnswer(answer, expected) {
  const a = normalize(answer);
  if (!a) return 'wrong';
  const all = variants(expected);
  const full = normalize(expected);
  if (a === full || all.includes(a)) return 'exact';
  for (const v of all) {
    if (v.length >= 4 && levenshtein(a, v) <= 1) return 'typo';
  }
  return 'wrong';
}
