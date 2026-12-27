import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { DAY_MS, dayStartAfter } from '../src/time.js';

// 2026-12-21 10:00 Toshkent
const T = Date.UTC(2026, 11, 21, 5, 0);
const U = { id: 101, first_name: 'Ali' };

function setup() {
  const db = openDb(':memory:');
  repo.ensureUser(db, U, T);
  return db;
}

const P = (n, prefix = 'w') => Array.from({ length: n }, (_, i) => ({ word: `${prefix}${i}`, translation: `t${prefix}${i}` }));

test('so\'z qo\'shish: dublikatlar o\'tkazib yuboriladi', () => {
  const db = setup();
  assert.deepEqual(repo.addCards(db, U.id, P(3), null, T), { added: 3, skipped: 0, updated: 0 });
  assert.deepEqual(repo.addCards(db, U.id, P(4), null, T), { added: 1, skipped: 3, updated: 0 });
  assert.equal(repo.countCards(db, U.id), 4);
  assert.equal(repo.deleteCards(db, U.id, 'W0'), 1);
  assert.equal(repo.deleteCards(db, U.id, 'tw1'), 1); // tarjima bo'yicha ham
  assert.equal(repo.countCards(db, U.id), 2);
});

test('kirillcha: o\'chirish, qidiruv va to\'plam nomi katta-kichik harfga bog\'liq emas', () => {
  const db = setup();
  repo.addCards(db, U.id, [{ word: 'Олма', translation: 'Яблоко' }, { word: 'китоб', translation: 'книга' }], null, T);
  assert.equal(repo.searchCards(db, U.id, 'ОЛМ').total, 1);
  assert.equal(repo.searchCards(db, U.id, 'ябл').total, 1);
  assert.equal(repo.deleteCards(db, U.id, 'олма'), 1);
  assert.equal(repo.deleteCards(db, U.id, 'КНИГА'), 1);
  repo.upsertDeck(db, { name: 'Ранглар', pairs: [{ word: 'red', translation: 'qizil' }] }, T);
  assert.equal(repo.findDeckByName(db, 'ранглар')?.name, 'Ранглар');
});

test('yangi so\'zlar limiti va javobni qayd qilish', () => {
  const db = setup();
  repo.updateUser(db, U.id, { new_per_day: 2 });
  repo.addCards(db, U.id, P(5), null, T);
  let user = repo.getUser(db, U.id);
  assert.equal(repo.newQuotaLeft(user, T), 2);
  assert.equal(repo.countNewAvailable(db, user, T), 2);

  const [c] = repo.newCards(db, U.id, 1);
  const st = repo.recordAnswer(db, U.id, c, true, 'card', T);
  assert.equal(st.box, 1);
  assert.equal(st.dueAt, dayStartAfter(T, 1));
  user = repo.getUser(db, U.id);
  assert.equal(repo.newQuotaLeft(user, T), 1);
  assert.equal(repo.newQuotaLeft(user, T + DAY_MS), 2); // ertaga yangilanadi

  assert.equal(repo.countDue(db, U.id, T), 0);
  assert.equal(repo.countDue(db, U.id, dayStartAfter(T, 1)), 1);
  assert.equal(repo.dueCards(db, U.id, T + DAY_MS).length, 1);

  // practice — jadval o'zgarmaydi
  assert.equal(repo.recordAnswer(db, U.id, c, false, 'card', T, { practice: true }), null);
  assert.equal(repo.getCard(db, U.id, c.id).box, 1);
});

test('streak: ketma-ket kunlar', () => {
  const db = setup();
  repo.addCards(db, U.id, P(3), null, T);
  const cards = repo.newCards(db, U.id, 3);
  repo.recordAnswer(db, U.id, cards[0], true, 'card', T);
  repo.recordAnswer(db, U.id, cards[1], true, 'card', T + 1000);
  assert.equal(repo.getUser(db, U.id).streak, 1);
  repo.recordAnswer(db, U.id, cards[2], true, 'card', T + DAY_MS);
  assert.equal(repo.getUser(db, U.id).streak, 2);
  assert.equal(repo.stats(db, U.id, T + 2 * DAY_MS).streak, 2); // kecha o'qigan — hali uzilmagan
  assert.equal(repo.stats(db, U.id, T + 3 * DAY_MS).streak, 0); // uzildi
  repo.recordAnswer(db, U.id, cards[0], true, 'card', T + 3 * DAY_MS);
  assert.equal(repo.getUser(db, U.id).streak, 1);
});

test('statistika', () => {
  const db = setup();
  repo.addCards(db, U.id, P(4), null, T);
  const [a, b] = repo.newCards(db, U.id, 2);
  repo.recordAnswer(db, U.id, a, true, 'card', T);
  repo.recordAnswer(db, U.id, b, false, 'type', T);
  const st = repo.stats(db, U.id, T);
  assert.equal(st.total, 4);
  assert.equal(st.boxes[0], 2);
  assert.equal(st.boxes[1], 2);
  assert.deepEqual(st.today, { n: 2, ok: 1, pct: 50 });
  assert.equal(st.all.pct, 50);
  assert.equal(st.streak, 1);
  assert.equal(st.studiedToday, true);
});

test('to\'plamlar: obuna, yangilash, bekor qilish', () => {
  const db = setup();
  const other = { id: 202, first_name: 'Vali' };
  repo.ensureUser(db, other, T);
  const r = repo.upsertDeck(db, { name: 'Animals', description: 'Hayvonlar', pairs: P(3, 'a') }, T);
  assert.equal(r.created, true);
  assert.equal(r.added, 3);

  assert.equal(repo.subscribe(db, U.id, r.deckId, T), 3);
  assert.equal(repo.subscribe(db, U.id, r.deckId, T), 0); // qayta — dublikat yo'q
  let decks = repo.listDecks(db, U.id);
  assert.equal(decks[0].words, 3);
  assert.equal(decks[0].subscribed, 1);
  assert.equal(repo.listDecks(db, other.id)[0].subscribed, 0);

  // Yangilash: yangi so'z obunachiga ham qo'shiladi
  const r2 = repo.upsertDeck(db, { name: 'Animals', pairs: [...P(3, 'a'), { word: 'dog', translation: 'it' }] }, T);
  assert.equal(r2.created, false);
  assert.equal(r2.added, 1);
  assert.equal(repo.countCards(db, U.id), 4);
  assert.equal(repo.countCards(db, other.id), 0);

  // Bittasini o'rgandi — obuna bekor bo'lganda u qoladi
  const [c] = repo.newCards(db, U.id, 1);
  repo.recordAnswer(db, U.id, c, true, 'card', T);
  assert.equal(repo.unsubscribe(db, U.id, r.deckId), 3);
  assert.equal(repo.countCards(db, U.id), 1);

  assert.equal(repo.findDeckByName(db, ' animals ').id, r.deckId);
  repo.deleteDeck(db, r.deckId);
  assert.equal(repo.listDecks(db, U.id).length, 0);
  assert.equal(repo.countCards(db, U.id), 1); // o'rganilgan so'z saqlanadi
  assert.equal(repo.getCard(db, U.id, c.id).deck_id, null);
});

test('distractors: takrorlanmaydi va to\'g\'ri javobni o\'z ichiga olmaydi', () => {
  const db = setup();
  repo.addCards(db, U.id, [
    { word: 'a', translation: 'bir' },
    { word: 'b', translation: 'Bir' },
    { word: 'c', translation: 'ikki' },
    { word: 'd', translation: 'ikki' },
    { word: 'e', translation: 'uch' },
  ], null, T);
  const card = repo.newCards(db, U.id, 1)[0];
  const d = repo.distractors(db, U.id, card, 3);
  assert.deepEqual([...d].sort(), ['ikki', 'uch']);
});

test('eslatmalar: vaqt keldi, kuniga bir marta', () => {
  const db = setup(); // ro'yxatdan o'tgan kuni eslatma yo'q
  assert.equal(repo.usersToRemind(db, T).length, 0);
  const tomorrow8 = T + DAY_MS - 2 * 3600_000; // ertaga 08:00
  assert.equal(repo.usersToRemind(db, tomorrow8).length, 0);
  const tomorrow9 = T + DAY_MS - 3600_000; // ertaga 09:00
  assert.equal(repo.usersToRemind(db, tomorrow9).length, 1);
  repo.markReminded(db, U.id, tomorrow9);
  assert.equal(repo.usersToRemind(db, tomorrow9 + 60_000).length, 0);

  // 10:00 da 09:30 ni qo'ysa — bugun yubormaydi; 11:00 ni qo'ysa — yuboradi
  const db2 = setup();
  repo.setRemindTime(db2, U.id, '09:30', T + DAY_MS);
  assert.equal(repo.usersToRemind(db2, T + DAY_MS + 60_000).length, 0);
  repo.setRemindTime(db2, U.id, '11:00', T + DAY_MS);
  assert.equal(repo.usersToRemind(db2, T + DAY_MS + 3600_000).length, 1);
  repo.updateUser(db2, U.id, { remind_enabled: 0 });
  assert.equal(repo.usersToRemind(db2, T + DAY_MS + 3600_000).length, 0);
});

test('TOG: obraz/garmonizatsiya saqlanadi, yangilanadi, tahrirlanadi', () => {
  const db = setup();
  repo.addCards(db, U.id, [{ word: 'apple', translation: 'olma' }], null, T);
  // Bor so'zga izoh qo'shilsa — yangilanadi, bo'sh izoh eskisini o'chirmaydi
  assert.deepEqual(repo.addCards(db, U.id, [{ word: 'apple', translation: 'olma', imagery: 'qizil olma', mnemonic: null }], null, T), {
    added: 0, skipped: 0, updated: 1,
  });
  assert.deepEqual(repo.addCards(db, U.id, [{ word: 'apple', translation: 'olma', imagery: 'qizil olma' }], null, T), {
    added: 0, skipped: 1, updated: 0,
  });
  let c = repo.newCards(db, U.id, 1)[0];
  assert.equal(c.imagery, 'qizil olma');
  assert.equal(c.mnemonic, null);

  assert.equal(repo.updateCard(db, U.id, c.id, { mnemonic: 'ep-pl', imagery: null }), 'ok');
  c = repo.getCard(db, U.id, c.id);
  assert.deepEqual([c.word, c.imagery, c.mnemonic], ['apple', null, 'ep-pl']);
  repo.addCards(db, U.id, [{ word: 'pear', translation: 'nok' }], null, T);
  assert.equal(repo.updateCard(db, U.id, c.id, { word: 'pear', translation: 'nok' }), 'duplicate');
  assert.equal(repo.updateCard(db, 999, c.id, { word: 'x' }), 'notfound');
});

test('TOG: to\'plamdagi izohlar obunachiga o\'tadi, o\'zinikini bosib ketmaydi', () => {
  const db = setup();
  const d = repo.upsertDeck(db, { name: 'D', pairs: [{ word: 'cat', translation: 'mushuk', imagery: 'oq mushuk' }, { word: 'dog', translation: 'it' }] }, T);
  repo.subscribe(db, U.id, d.deckId, T);
  const cat = () => repo.searchCards(db, U.id, 'cat').items[0];
  const dog = () => repo.searchCards(db, U.id, 'dog').items[0];
  assert.equal(cat().imagery, 'oq mushuk');
  repo.updateCard(db, U.id, cat().id, { imagery: 'mening mushugim' });
  repo.upsertDeck(db, { name: 'D', pairs: [
    { word: 'cat', translation: 'mushuk', imagery: 'qora mushuk', mnemonic: 'ket' },
    { word: 'dog', translation: 'it', imagery: 'katta it' },
  ] }, T);
  assert.deepEqual([cat().imagery, cat().mnemonic], ['mening mushugim', 'ket']);
  assert.equal(dog().imagery, 'katta it');
});
