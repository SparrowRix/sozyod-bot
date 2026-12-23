// Vaqt bilan ishlash. Toshkent — UTC+5, yozgi vaqt yo'q, shuning uchun
// sobit siljish yetarli (TZ_OFFSET_MIN bilan o'zgartirish mumkin).
export const DAY_MS = 24 * 60 * 60 * 1000;

let offsetMin = Number(process.env.TZ_OFFSET_MIN ?? 300);

export function setTzOffset(min) {
  offsetMin = min;
}

const shifted = (now) => new Date(now + offsetMin * 60_000);

/** Mahalliy sana "YYYY-MM-DD". */
export function localDate(now = Date.now()) {
  return shifted(now).toISOString().slice(0, 10);
}

/** Mahalliy vaqt "HH:MM". */
export function localTime(now = Date.now()) {
  return shifted(now).toISOString().slice(11, 16);
}

/** Mahalliy kun boshining (00:00) UTC dagi ms qiymati. */
export function startOfLocalDay(now = Date.now()) {
  const s = shifted(now);
  return Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()) - offsetMin * 60_000;
}

/** Bugungi mahalliy kundan `days` kun keyingi kun boshi. */
export function dayStartAfter(now, days) {
  return startOfLocalDay(now) + days * DAY_MS;
}

/** "YYYY-MM-DD" sanadan bir kun oldingi sana. */
export function prevDate(date) {
  return new Date(Date.parse(date + 'T00:00:00Z') - DAY_MS).toISOString().slice(0, 10);
}

/** "8:30", "08:30", "0830" -> "08:30"; noto'g'ri bo'lsa null. */
export function parseTime(text) {
  const m = String(text).trim().match(/^(\d{1,2})[:.\s]?(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
