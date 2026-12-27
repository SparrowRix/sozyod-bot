// Vazifalar: ustoz guruhga so'zlar va muddat beradi, o'quvchilar mashq qiladi.
// So'z bajarilgan — vazifa berilgandan keyin 4 variant yoki yozishda kamida bir marta to'g'ri javob berilgan.
// (Kartochkadagi «Bildim» hisobga kirmaydi: uni o'quvchi o'zi baholaydi.)
import { tx } from './db.js';
import { members } from './watch.js';
import { localDate, DAY_MS } from './time.js';

export const MAX_WORDS = 100;
export const MAX_DAYS = 180;
/** Muddati o'tgan, tugatilmagan vazifa o'quvchida shuncha kun ko'rinib turadi. */
const OVERDUE_DAYS = 14;

/** "YYYY-MM-DD", bugundan boshlab 180 kungacha. */
export function validDue(due, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const t = Date.parse(due + 'T00:00:00Z');
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== due) return false;
  return due >= localDate(now) && due <= localDate(now + MAX_DAYS * DAY_MS);
}

/** So'zlar o'quvchiga yangi bo'lib qo'shiladi; o'zida bori (obrazi bilan) o'zgarmaydi. */
function giveCards(db, assignmentId, userId, now) {
  db.prepare(
    `INSERT INTO cards (user_id, word, translation, box, created_at, imagery, mnemonic)
     SELECT ?, word, translation, 0, ?, imagery, mnemonic FROM assignment_words WHERE assignment_id = ? ORDER BY id
     ON CONFLICT DO NOTHING`,
  ).run(userId, now, assignmentId);
}

/** @param {{title:string, due:string, deckId?:number|null, words:{word:string,translation:string,imagery?:string|null,mnemonic?:string|null}[]}} a */
export function createAssignment(db, groupId, { title, due, deckId = null, words }, now = Date.now()) {
  return tx(db, () => {
    const id = Number(
      db.prepare('INSERT INTO assignments (group_id, title, due, deck_id, created_at) VALUES (?, ?, ?, ?, ?)').run(groupId, title, due, deckId, now)
        .lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO assignment_words (assignment_id, word, translation, imagery, mnemonic) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
    );
    for (const w of words) ins.run(id, w.word, w.translation, w.imagery ?? null, w.mnemonic ?? null);
    for (const m of members(db, groupId)) giveCards(db, id, m.user_id, now);
    return id;
  });
}

/** Guruhga keyin qo'shilgan o'quvchi muddati o'tmagan vazifalarni oladi. */
export function giveActive(db, groupId, userId, now = Date.now()) {
  tx(db, () => {
    for (const a of db.prepare('SELECT id FROM assignments WHERE group_id = ? AND due >= ? ORDER BY id').all(groupId, localDate(now))) {
      giveCards(db, a.id, userId, now);
    }
  });
}

export function deleteAssignment(db, id) {
  db.prepare('DELETE FROM assignments WHERE id = ?').run(id);
}

export function getAssignment(db, groupId, id) {
  return db.prepare('SELECT * FROM assignments WHERE id = ? AND group_id = ?').get(id, groupId);
}

export function words(db, assignmentId) {
  return db.prepare('SELECT word, translation FROM assignment_words WHERE assignment_id = ? ORDER BY id').all(assignmentId);
}

/** Vazifaning bajarilmagan so'zlari (yozuv registri ahamiyatsiz). */
function undoneWords(db, a, userId) {
  return db
    .prepare(
      `SELECT DISTINCT ulower(word) w FROM assignment_words WHERE assignment_id = ?
       EXCEPT
       SELECT ulower(c.word) FROM reviews r JOIN cards c ON c.id = r.card_id AND c.user_id = r.user_id
       WHERE r.user_id = ? AND r.at >= ? AND r.correct = 1 AND r.mode IN ('choice', 'type')`,
    )
    .all(a.id, userId, a.created_at)
    .map((r) => r.w);
}

const totalWords = (db, id) => db.prepare('SELECT COUNT(DISTINCT ulower(word)) n FROM assignment_words WHERE assignment_id = ?').get(id).n;

export function progress(db, a, userId) {
  const total = totalWords(db, a.id);
  return { done: total - undoneWords(db, a, userId).length, total };
}

/** Ustoz uchun: guruh vazifalari, yangisi oldinda. */
export function listForGroup(db, groupId, now = Date.now()) {
  const list = members(db, groupId);
  return db
    .prepare('SELECT * FROM assignments WHERE group_id = ? ORDER BY id DESC LIMIT 50')
    .all(groupId)
    .map((a) => ({
      ...dto(db, a, now),
      members: list.length,
      finished: list.filter((m) => undoneWords(db, a, m.user_id).length === 0).length,
    }));
}

export const dto = (db, a, now) => ({ id: a.id, title: a.title, due: a.due, overdue: a.due < localDate(now), total: totalWords(db, a.id) });

/** O'quvchi uchun: joriy vazifalar; tugatilmagani muddatidan keyin ham bir muddat turadi. */
export function listForUser(db, userId, now = Date.now()) {
  return db
    .prepare(
      `SELECT a.*, g.name group_name FROM assignments a
       JOIN watch_groups g ON g.id = a.group_id JOIN watch_members m ON m.group_id = g.id AND m.user_id = ?
       WHERE a.due >= ? ORDER BY a.due, a.id`,
    )
    .all(userId, localDate(now - OVERDUE_DAYS * DAY_MS))
    .map((a) => ({ id: a.id, title: a.title, group: a.group_name, due: a.due, overdue: a.due < localDate(now), ...progress(db, a, userId) }))
    .filter((a) => a.done < a.total || !a.overdue);
}

/** O'quvchining o'z vazifasi (guruh a'zosi bo'lsa). */
export function forUser(db, userId, id) {
  return db
    .prepare('SELECT a.* FROM assignments a JOIN watch_members m ON m.group_id = a.group_id AND m.user_id = ? WHERE a.id = ?')
    .get(userId, id);
}

/** Bajarilmagan so'zlarning kartochkalari; o'quvchi o'chirib yuborgan bo'lsa — qaytadan qo'shiladi. */
export function undoneCards(db, a, userId, limit, now = Date.now()) {
  const undone = new Set(undoneWords(db, a, userId));
  if (!undone.size) return [];
  giveCards(db, a.id, userId, now);
  return db
    .prepare(
      `SELECT c.* FROM assignment_words w JOIN cards c ON c.user_id = ? AND c.word = w.word AND c.translation = w.translation
       WHERE w.assignment_id = ? ORDER BY w.id`,
    )
    .all(userId, a.id)
    .filter((c) => undone.has(c.word.toLowerCase()))
    .slice(0, limit);
}

// ---------- To'plamdan olish ----------

/** Shu guruhga to'plamning nechta so'zi berilgan — keyingi vazifa shu joydan davom etadi. */
export function usedFromDeck(db, groupId, deckId) {
  return db
    .prepare('SELECT COUNT(*) n FROM assignment_words w JOIN assignments a ON a.id = w.assignment_id WHERE a.group_id = ? AND a.deck_id = ?')
    .get(groupId, deckId).n;
}

export function nextFromDeck(db, groupId, deckId, count) {
  const from = usedFromDeck(db, groupId, deckId);
  const list = db
    .prepare('SELECT word, translation, imagery, mnemonic FROM deck_words WHERE deck_id = ? ORDER BY id LIMIT ? OFFSET ?')
    .all(deckId, count, from);
  return { from, words: list };
}
