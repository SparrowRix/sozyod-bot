// Ma'lumotlar bilan ishlash (SQL shu yerda jamlangan).
import { tx } from './db.js';
import { nextState, NEW_BOX, MASTERED_BOX } from './leitner.js';
import { localDate, localTime, prevDate, startOfLocalDay, DAY_MS } from './time.js';
import { normalize } from './check.js';

// ---------- Foydalanuvchilar ----------

export function ensureUser(db, { id, first_name }, now = Date.now()) {
  db.prepare(
    `INSERT INTO users (id, first_name, created_at, last_remind_date) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name`,
  ).run(id, first_name ?? null, now, localDate(now));
  return getUser(db, id);
}

export function getUser(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

const USER_FIELDS = new Set(['mode', 'new_per_day', 'remind_enabled', 'remind_time', 'last_remind_date', 'observer']);

export function updateUser(db, id, fields) {
  for (const [k, v] of Object.entries(fields)) {
    if (!USER_FIELDS.has(k)) throw new Error(`unknown field ${k}`);
    db.prepare(`UPDATE users SET ${k} = ? WHERE id = ?`).run(v, id);
  }
}

/** Oxirgi kirgan vaqti (daqiqasiga ko'pi bilan bir marta yoziladi). */
export function touchUser(db, id, now = Date.now()) {
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen <= ?)').run(now, id, now - 60_000);
}

/** Eslatma vaqtini o'rnatish: bugun o'tib ketgan bo'lsa — bugun yubormaymiz. */
export function setRemindTime(db, id, time, now = Date.now()) {
  const passed = time <= localTime(now);
  db.prepare(
    'UPDATE users SET remind_time = ?, remind_enabled = 1, last_remind_date = ? WHERE id = ?',
  ).run(time, passed ? localDate(now) : null, id);
}

// ---------- So'zlar (kartochkalar) ----------

/**
 * So'zlarni qo'shish. Bor so'zga obraz/garmonizatsiya berilgan bo'lsa — ular yangilanadi.
 * @returns {{added:number, skipped:number, updated:number}} skipped — allaqachon bor (o'zgarishsiz).
 */
export function addCards(db, userId, pairs, deckId = null, now = Date.now()) {
  const ins = db.prepare(
    `INSERT INTO cards (user_id, word, translation, deck_id, box, created_at, imagery, mnemonic)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT DO NOTHING`,
  );
  const upd = db.prepare(
    `UPDATE cards SET imagery = COALESCE(?, imagery), mnemonic = COALESCE(?, mnemonic)
     WHERE user_id = ? AND word = ? AND translation = ?
       AND (COALESCE(?, imagery) IS NOT imagery OR COALESCE(?, mnemonic) IS NOT mnemonic)`,
  );
  let added = 0;
  let updated = 0;
  tx(db, () => {
    for (const p of pairs) {
      const im = p.imagery ?? null;
      const mn = p.mnemonic ?? null;
      if (ins.run(userId, p.word, p.translation, deckId, now, im, mn).changes) added++;
      else if ((im || mn) && upd.run(im, mn, userId, p.word, p.translation, im, mn).changes) updated++;
    }
  });
  return { added, skipped: pairs.length - added - updated, updated };
}

/**
 * Bitta so'zni tahrirlash (Mini App). Bo'sh obraz/garmonizatsiya — o'chiriladi.
 * @returns {'ok'|'notfound'|'duplicate'}
 */
export function updateCard(db, userId, cardId, { word, translation, imagery, mnemonic }) {
  const card = getCard(db, userId, cardId);
  if (!card) return 'notfound';
  try {
    db.prepare('UPDATE cards SET word = ?, translation = ?, imagery = ?, mnemonic = ? WHERE id = ? AND user_id = ?').run(
      word ?? card.word,
      translation ?? card.translation,
      imagery === undefined ? card.imagery : imagery,
      mnemonic === undefined ? card.mnemonic : mnemonic,
      cardId,
      userId,
    );
  } catch (e) {
    if (/UNIQUE/.test(e.message)) return 'duplicate';
    throw e;
  }
  return 'ok';
}

export function countCards(db, userId) {
  return db.prepare('SELECT COUNT(*) n FROM cards WHERE user_id = ?').get(userId).n;
}

export function listCards(db, userId, offset = 0, limit = 30) {
  return db
    .prepare('SELECT * FROM cards WHERE user_id = ? ORDER BY word COLLATE NOCASE, id LIMIT ? OFFSET ?')
    .all(userId, limit, offset);
}

/** So'z (yoki uning tarjimasi) bo'yicha o'chirish, katta-kichik harf farqsiz. */
export function deleteCards(db, userId, text) {
  const t = String(text).trim();
  return Number(
    db
      .prepare('DELETE FROM cards WHERE user_id = ? AND (ulower(word) = ulower(?) OR ulower(translation) = ulower(?))')
      .run(userId, t, t).changes,
  );
}

export function deleteCardById(db, userId, cardId) {
  return Number(db.prepare('DELETE FROM cards WHERE id = ? AND user_id = ?').run(cardId, userId).changes);
}

/** Qidiruv bilan ro'yxat (so'z yoki tarjima bo'yicha). */
export function searchCards(db, userId, q = '', offset = 0, limit = 50) {
  const like = `%${String(q).trim().toLowerCase().replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const where = "user_id = ? AND (ulower(word) LIKE ? ESCAPE '\\' OR ulower(translation) LIKE ? ESCAPE '\\')";
  const total = db.prepare(`SELECT COUNT(*) n FROM cards WHERE ${where}`).get(userId, like, like).n;
  const items = db
    .prepare(`SELECT * FROM cards WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(userId, like, like, limit, offset);
  return { total, items };
}

export function getCard(db, userId, cardId) {
  return db.prepare('SELECT * FROM cards WHERE id = ? AND user_id = ?').get(cardId, userId);
}

export function dueCards(db, userId, now = Date.now(), limit = 50) {
  return db
    .prepare(
      `SELECT * FROM cards WHERE user_id = ? AND box > 0 AND due_at <= ?
       ORDER BY box, due_at, id LIMIT ?`,
    )
    .all(userId, now, limit);
}

export function countDue(db, userId, now = Date.now()) {
  return db.prepare('SELECT COUNT(*) n FROM cards WHERE user_id = ? AND box > 0 AND due_at <= ?').get(userId, now).n;
}

/** Yangi so'zlar: avval tanlangan mavzulardagisi, keyin darajadagisi (aks holda 500 talik to'plam orqasida qolib ketadi), keyin qo'shilish tartibida. */
export function newCards(db, userId, limit) {
  if (limit <= 0) return [];
  return db
    .prepare(
      `SELECT * FROM cards WHERE user_id = ? AND box = 0
       ORDER BY ${['topic', 'level'].map((c) => `(word, translation) IN (
         SELECT w.word, w.translation FROM user_decks u JOIN decks d ON d.id = u.deck_id AND d.category = '${c}'
         JOIN deck_words w ON w.deck_id = d.id WHERE u.user_id = ?
       ) DESC`).join(', ')}, id LIMIT ?`,
    )
    .all(userId, userId, userId, limit);
}

/** Bugun yana nechta yangi so'z o'rganish mumkin. */
export function newQuotaLeft(user, now = Date.now()) {
  const used = user.new_date === localDate(now) ? user.new_count : 0;
  return Math.max(0, user.new_per_day - used);
}

/** Bugun o'rganishga tayyor yangi so'zlar soni (limit hisobga olinadi). */
export function countNewAvailable(db, user, now = Date.now()) {
  const n = db.prepare('SELECT COUNT(*) n FROM cards WHERE user_id = ? AND box = 0').get(user.id).n;
  return Math.min(n, newQuotaLeft(user, now));
}

/**
 * 4-variantli test uchun noto'g'ri variantlar: avval shu to'plamdan, keyin boshqa so'zlardan.
 */
export function distractors(db, userId, card, n = 3) {
  const rows = db
    .prepare(
      `SELECT translation FROM cards WHERE user_id = ? AND id != ?
       ORDER BY (deck_id IS ?) DESC, random() LIMIT 60`,
    )
    .all(userId, card.id, card.deck_id);
  const seen = new Set([normalize(card.translation)]);
  const out = [];
  for (const r of rows) {
    const k = normalize(r.translation);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r.translation);
    if (out.length === n) break;
  }
  return out;
}

/** Foydalanuvchining boshqa so'zlari (yozma javobni solishtirish uchun). */
export function otherWords(db, userId, cardId) {
  return db.prepare('SELECT word, translation FROM cards WHERE user_id = ? AND id != ?').all(userId, cardId);
}

/**
 * Javobni yozib qo'yish.
 * practice=true — shu sessiyadagi qayta mashq: jadval o'zgarmaydi, faqat log.
 * Vaqti hali kelmagan so'zga javob — takroriy so'rov (tarmoq uzilib, qayta yuborilgan yoki
 * chat va Mini App'da bir vaqtda): hech narsa yozilmaydi, joriy holat qaytadi.
 * @returns {{box:number, dueAt:number}|null}
 */
export function recordAnswer(db, userId, card, correct, mode, now = Date.now(), { practice = false } = {}) {
  return tx(db, () => {
    const cur = getCard(db, userId, card.id);
    if (!practice && cur && cur.box !== NEW_BOX && cur.due_at > now) return { box: cur.box, dueAt: cur.due_at };
    db.prepare('INSERT INTO reviews (user_id, card_id, at, correct, mode) VALUES (?, ?, ?, ?, ?)').run(
      userId,
      card.id,
      now,
      correct ? 1 : 0,
      mode,
    );
    const today = localDate(now);
    const user = getUser(db, userId);
    if (user.last_study_date !== today) {
      const streak = user.last_study_date === prevDate(today) ? user.streak + 1 : 1;
      db.prepare('UPDATE users SET streak = ?, last_study_date = ? WHERE id = ?').run(streak, today, userId);
    }
    if (practice) return null;
    if (!cur) return null; // o'chirilgan bo'lishi mumkin
    if (cur.box === NEW_BOX) {
      const count = user.new_date === today ? user.new_count + 1 : 1;
      db.prepare('UPDATE users SET new_date = ?, new_count = ? WHERE id = ?').run(today, count, userId);
    }
    const st = nextState(cur.box, correct, now);
    db.prepare('UPDATE cards SET box = ?, due_at = ?, reviewed_at = ? WHERE id = ?').run(st.box, st.dueAt, now, cur.id);
    return st;
  });
}

// ---------- Tayyor to'plamlar ----------

/**
 * To'plam yaratish yoki yangilash (nomi bo'yicha). Yangi so'zlar obunachilarga ham qo'shiladi.
 * @returns {{deckId:number, added:number, created:boolean}}
 */
export function upsertDeck(db, { name, description = '', category = null, level = null, pairs }, now = Date.now()) {
  return tx(db, () => {
    let deck = db.prepare('SELECT * FROM decks WHERE name = ?').get(name);
    const created = !deck;
    if (!deck) {
      db.prepare('INSERT INTO decks (name, description, created_at) VALUES (?, ?, ?)').run(name, description, now);
      deck = db.prepare('SELECT * FROM decks WHERE name = ?').get(name);
    } else if (description) {
      db.prepare('UPDATE decks SET description = ? WHERE id = ?').run(description, deck.id);
    }
    if (category) db.prepare('UPDATE decks SET category = ?, level = ? WHERE id = ?').run(category, level, deck.id);
    const ins = db.prepare(
      'INSERT INTO deck_words (deck_id, word, translation, imagery, mnemonic) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
    );
    // Bor so'zga yangi obraz/garmonizatsiya kelsa — to'plamda yangilanadi va obunachilarda
    // faqat bo'sh bo'lsa to'ldiriladi (foydalanuvchi o'zi yozganini bosib ketmaymiz).
    const updWord = db.prepare(
      `UPDATE deck_words SET imagery = COALESCE(?, imagery), mnemonic = COALESCE(?, mnemonic)
       WHERE deck_id = ? AND word = ? AND translation = ?`,
    );
    const fillCards = db.prepare(
      `UPDATE cards SET imagery = COALESCE(imagery, ?), mnemonic = COALESCE(mnemonic, ?)
       WHERE deck_id = ? AND word = ? AND translation = ?`,
    );
    const newPairs = [];
    for (const p of pairs) {
      const im = p.imagery ?? null;
      const mn = p.mnemonic ?? null;
      if (ins.run(deck.id, p.word, p.translation, im, mn).changes) newPairs.push(p);
      else if (im || mn) {
        updWord.run(im, mn, deck.id, p.word, p.translation);
        fillCards.run(im, mn, deck.id, p.word, p.translation);
      }
    }
    const subs = db.prepare('SELECT user_id FROM user_decks WHERE deck_id = ?').all(deck.id);
    const addCard = db.prepare(
      `INSERT INTO cards (user_id, word, translation, deck_id, box, created_at, imagery, mnemonic)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT DO NOTHING`,
    );
    for (const s of subs) {
      for (const p of newPairs) addCard.run(s.user_id, p.word, p.translation, deck.id, now, p.imagery ?? null, p.mnemonic ?? null);
    }
    return { deckId: deck.id, added: newPairs.length, created };
  });
}

/**
 * To'plamdagi xato tarjimani tuzatish: to'plam, o'quvchilarning kartochkalari va vazifalarda birdaniga.
 * Qutilar va natijalar saqlanadi. To'g'risi allaqachon bor bo'lsa — tegilmaydi.
 */
export function fixTranslation(db, word, from, to) {
  return tx(db, () => {
    let n = 0;
    for (const t of ['deck_words', 'cards', 'assignment_words']) {
      n += Number(db.prepare(`UPDATE OR IGNORE ${t} SET translation = ? WHERE word = ? AND translation = ?`).run(to, word, from).changes);
    }
    return n;
  });
}

export function listDecks(db, userId) {
  return db
    .prepare(
      `SELECT d.id, d.name, d.description, d.category, d.level,
              (SELECT COUNT(*) FROM deck_words w WHERE w.deck_id = d.id) AS words,
              EXISTS (SELECT 1 FROM user_decks u WHERE u.deck_id = d.id AND u.user_id = ?) AS subscribed
       FROM decks d ORDER BY CASE d.category WHEN 'topic' THEN 0 WHEN 'level' THEN 1 ELSE 2 END, d.level, d.name COLLATE NOCASE`,
    )
    .all(userId);
}

export function getDeck(db, deckId) {
  return db.prepare('SELECT * FROM decks WHERE id = ?').get(deckId);
}

export function findDeckByName(db, name) {
  return db.prepare('SELECT * FROM decks WHERE ulower(name) = ulower(?)').get(String(name).trim());
}

/** Obuna: to'plam so'zlari foydalanuvchining so'zlariga yangi sifatida qo'shiladi. */
export function subscribe(db, userId, deckId, now = Date.now()) {
  return tx(db, () => {
    db.prepare('INSERT INTO user_decks (user_id, deck_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(userId, deckId);
    const r = db
      .prepare(
        `INSERT INTO cards (user_id, word, translation, deck_id, box, created_at, imagery, mnemonic)
         SELECT ?, word, translation, deck_id, 0, ?, imagery, mnemonic FROM deck_words WHERE deck_id = ? ORDER BY id
         ON CONFLICT DO NOTHING`,
      )
      .run(userId, now, deckId);
    return Number(r.changes);
  });
}

/** Obunani bekor qilish: hali boshlanmagan so'zlar o'chadi, o'rganilayotganlari qoladi. */
export function unsubscribe(db, userId, deckId) {
  return tx(db, () => {
    db.prepare('DELETE FROM user_decks WHERE user_id = ? AND deck_id = ?').run(userId, deckId);
    return Number(db.prepare('DELETE FROM cards WHERE user_id = ? AND deck_id = ? AND box = 0').run(userId, deckId).changes);
  });
}

export function deleteDeck(db, deckId) {
  return tx(db, () => {
    db.prepare('DELETE FROM cards WHERE deck_id = ? AND box = 0').run(deckId);
    return Number(db.prepare('DELETE FROM decks WHERE id = ?').run(deckId).changes);
  });
}

// ---------- Statistika va eslatmalar ----------

export function stats(db, userId, now = Date.now()) {
  const boxes = Object.fromEntries([0, 1, 2, 3, 4, 5, MASTERED_BOX].map((b) => [b, 0]));
  for (const r of db.prepare('SELECT box, COUNT(*) n FROM cards WHERE user_id = ? GROUP BY box').all(userId)) {
    boxes[r.box] = r.n;
  }
  const total = Object.values(boxes).reduce((a, b) => a + b, 0);
  const acc = (since) => {
    const r = db
      .prepare('SELECT COUNT(*) n, COALESCE(SUM(correct), 0) ok FROM reviews WHERE user_id = ? AND at >= ?')
      .get(userId, since);
    return { n: r.n, ok: r.ok, pct: r.n ? Math.round((100 * r.ok) / r.n) : null };
  };
  const user = getUser(db, userId);
  const today = localDate(now);
  const streak =
    user.last_study_date === today || user.last_study_date === prevDate(today) ? user.streak : 0;
  // Joriy hafta (Du..Ya): qaysi kunlarda mashq qilingan.
  const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const weekStart = startOfLocalDay(now) - dow * DAY_MS;
  const dayHas = db.prepare('SELECT 1 FROM reviews WHERE user_id = ? AND at >= ? AND at < ? LIMIT 1');
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    Boolean(dayHas.get(userId, weekStart + i * DAY_MS, weekStart + (i + 1) * DAY_MS)));
  return {
    total,
    boxes,
    weekDays,
    weekday: dow,
    mastered: boxes[MASTERED_BOX],
    due: countDue(db, userId, now),
    newAvailable: countNewAvailable(db, user, now),
    today: acc(startOfLocalDay(now)),
    week: acc(startOfLocalDay(now) - 6 * DAY_MS),
    all: acc(0),
    streak,
    studiedToday: user.last_study_date === today,
  };
}

/** Hozir eslatma yuborilishi kerak bo'lgan foydalanuvchilar. */
export function usersToRemind(db, now = Date.now()) {
  return db
    .prepare(
      `SELECT * FROM users WHERE remind_enabled = 1 AND remind_time <= ?
       AND (last_remind_date IS NULL OR last_remind_date != ?)`,
    )
    .all(localTime(now), localDate(now));
}

export function markReminded(db, userId, now = Date.now()) {
  db.prepare('UPDATE users SET last_remind_date = ? WHERE id = ?').run(localDate(now), userId);
}

export function countUsers(db) {
  return db.prepare('SELECT COUNT(*) n FROM users').get().n;
}
