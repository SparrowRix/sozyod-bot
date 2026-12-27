// Vazifalar: berish, bajarish hisobi, muddat va ruxsatlar.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import * as watch from '../src/watch.js';
import * as assign from '../src/assign.js';
import { createWebServer } from '../src/web.js';
import { signInitData } from '../src/auth.js';
import { DAY_MS } from '../src/time.js';

const TOKEN = '123456:TEST_TOKEN';
const T0 = Date.UTC(2026, 11, 21, 5, 0); // 2026-12-21, 10:00 Toshkent
const [OWNER, KID, KID2, STRANGER] = [1, 2, 3, 4];

let db, server, base, clock, sent, g;
beforeEach(async () => {
  db = openDb(':memory:');
  clock = T0;
  sent = [];
  for (const id of [OWNER, KID, KID2, STRANGER]) repo.ensureUser(db, { id, first_name: `U${id}` }, T0);
  g = watch.createGroup(db, OWNER, 'class', '5-B', T0);
  watch.join(db, g, KID, 'Bekzod', T0);
  server = createWebServer(db, { token: TOKEN, quiet: true, adminIds: new Set(), devUserId: null }, {
    now: () => clock,
    rand: () => 0.5,
    notify: async (id, text) => (sent.push({ id, text }), true),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => server.close());

const call = async (method, path, id, body) => {
  const initData = signInitData(TOKEN, { auth_date: String(Math.floor(clock / 1000)), user: JSON.stringify({ id, first_name: `U${id}` }) });
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `tma ${initData}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
};
const give = (body = {}, id = OWNER) =>
  call('POST', `/api/watch/groups/${g.id}/assignments`, id, { title: 'Unit 4', due: '2026-12-25', text: 'apple - olma\nbread - non', ...body });
const tasks = async (id = KID) => (await call('GET', '/api/state', id)).data.assignments;

test('vazifa: o\'quvchiga xabar va so\'zlar boradi, to\'g\'ri topilgan so\'z hisoblanadi', async () => {
  // O'quvchida bor so'z va uning obrazi o'zgarmaydi
  repo.addCards(db, KID, [{ word: 'apple', translation: 'olma', imagery: 'qizil' }], null, T0);
  const r = await give({ text: 'apple - olma | boshqa obraz\nbread - non' });
  assert.equal(r.status, 200);
  assert.deepEqual(sent.map((s) => s.id), [KID]);
  assert.match(sent[0].text, /Unit 4.*2 ta so'z[^]*25\.12/);
  assert.equal(repo.searchCards(db, KID, 'apple').items[0].imagery, 'qizil');
  assert.equal(repo.countCards(db, KID), 2);

  const id = r.data.assignment.id;
  assert.deepEqual(await tasks(), [{ id, title: 'Unit 4', group: '5-B', due: '2026-12-25', overdue: false, done: 0, total: 2 }]);

  // Kunlik yangi so'z limiti tugagan bo'lsa ham vazifa mashqi ochiq; oxirida albatta test savoli bor
  repo.updateUser(db, KID, { mode: 'card', new_per_day: 0 });
  const qs = (await call('GET', `/api/assignments/${id}/review`, KID)).data.questions;
  assert.deepEqual(qs.map((q) => [q.mode, q.practice]), [['card', false], ['card', false], ['type', true], ['type', true]]);

  // «Bildim» yetarli emas, xato javob ham
  await call('POST', '/api/answer', KID, { cardId: qs[0].id, mode: 'card', known: true });
  await call('POST', '/api/answer', KID, { cardId: qs[0].id, mode: 'type', text: 'zzz', practice: true });
  assert.equal((await tasks())[0].done, 0);
  await call('POST', '/api/answer', KID, { cardId: qs[0].id, mode: 'type', text: 'apple', practice: true });
  assert.equal((await tasks())[0].done, 1);

  // Qolgan so'zlargina so'raladi; takrorlash vaqti kelmagani — mashq
  await call('POST', '/api/answer', KID, { cardId: qs[1].id, mode: 'card', known: true });
  const rest = (await call('GET', `/api/assignments/${id}/review`, KID)).data.questions;
  assert.deepEqual(rest.map((q) => [q.translation, q.mode, q.practice]), [['non', 'type', true]]);
  await call('POST', '/api/answer', KID, { cardId: rest[0].id, mode: 'type', text: 'bread', practice: true });
  assert.equal((await tasks())[0].done, 2);

  const d = (await call('GET', `/api/watch/groups/${g.id}/assignments/${id}`, OWNER)).data;
  assert.deepEqual(d.members, [{ id: KID, name: 'Bekzod', done: 2, total: 2 }]);
  const list = (await call('GET', `/api/watch/groups/${g.id}`, OWNER)).data.assignments;
  assert.deepEqual([list[0].finished, list[0].members], [1, 1]);
});

test('vazifadan oldingi javob hisobga olinmaydi; o\'chirilgan so\'z qaytadan qo\'shiladi', async () => {
  repo.addCards(db, KID, [{ word: 'apple', translation: 'olma' }], null, T0);
  const c = repo.searchCards(db, KID).items[0];
  repo.recordAnswer(db, KID, c, true, 'type', T0);
  clock += 60_000;
  const { id } = (await give({ text: 'Apple - olma\nbread - non' })).data.assignment;
  assert.equal((await tasks())[0].done, 0);
  repo.deleteCards(db, KID, 'bread');
  const qs = (await call('GET', `/api/assignments/${id}/review`, KID)).data.questions;
  assert.ok(qs.some((q) => q.translation === 'non'));
});

test('muddat: keyin qo\'shilgan o\'quvchi faqat joriy vazifani oladi, eskisi keyin yo\'qoladi', async () => {
  await give({ title: 'Eski', due: '2026-12-21', text: 'old - eski' });
  await give({ title: 'Joriy', due: '2026-12-30', text: 'new - yangi' });
  clock += 2 * DAY_MS;
  assert.equal((await call('POST', `/api/join/${g.code}`, KID2, { name: 'Sevara' })).status, 200);
  assert.deepEqual(repo.searchCards(db, KID2).items.map((c) => c.word), ['new']);
  assert.deepEqual((await tasks()).map((a) => [a.title, a.overdue]), [['Eski', true], ['Joriy', false]]);
  clock += 13 * DAY_MS;
  assert.deepEqual((await tasks()).map((a) => a.title), ['Joriy']);
});

test('to\'plamdan: keyingi vazifa qolgan joydan davom etadi', async () => {
  const pairs = Array.from({ length: 25 }, (_, i) => ({ word: `w${i}`, translation: `t${i}` }));
  repo.upsertDeck(db, { name: 'D', pairs });
  const deck = (await call('GET', `/api/watch/groups/${g.id}/decks`, OWNER)).data.decks[0];
  assert.deepEqual([deck.words, deck.used], [25, 0]);
  await give({ text: undefined, deckId: deck.id, count: 20 });
  const p = (await call('GET', `/api/watch/groups/${g.id}/decks/${deck.id}?count=20`, OWNER)).data;
  assert.deepEqual([p.from, p.words.map((w) => w.word)], [20, ['w20', 'w21', 'w22', 'w23', 'w24']]);
  // To'plam o'chsa ham vazifa qoladi
  repo.deleteDeck(db, deck.id);
  assert.equal((await tasks())[0].total, 20);
});

test('noto\'g\'ri vazifa yuborilmaydi', async () => {
  for (const body of [
    { title: ' ' }, { due: '2026-12-20' }, { due: '2026-02-31' }, { due: '2028-01-01' }, { due: 'x' }, { text: '' },
    { text: 'apple - olma\nnimadir' }, { text: Array.from({ length: 101 }, (_, i) => `a${i} - b`).join('\n') }, { deckId: 1, count: 0, text: '' },
  ]) {
    const { status } = await give(body);
    assert.ok(status === 400 || status === 404, JSON.stringify(body));
  }
  assert.deepEqual([sent.length, (await tasks()).length], [0, 0]);
  assert.equal(assign.validDue('2026-12-21', T0), true);
});

test('begonalar vazifani ko\'rmaydi va bera olmaydi; o\'chirilsa so\'zlar qoladi', async () => {
  const { id } = (await give()).data.assignment;
  const path = `/api/watch/groups/${g.id}/assignments/${id}`;
  for (const who of [STRANGER, KID]) {
    assert.equal((await give({}, who)).status, 404);
    assert.equal((await call('GET', path, who)).status, 404);
    assert.equal((await call('DELETE', path, who)).status, 404);
  }
  assert.equal((await call('GET', `/api/assignments/${id}/review`, STRANGER)).status, 404);
  // Boshqa guruhi orqali ham emas
  const other = watch.createGroup(db, OWNER, 'class', 'B');
  assert.equal((await call('GET', `/api/watch/groups/${other.id}/assignments/${id}`, OWNER)).status, 404);
  // Farzandga vazifa berilmaydi
  const kid = watch.createGroup(db, OWNER, 'child', 'M');
  assert.equal((await call('POST', `/api/watch/groups/${kid.id}/assignments`, OWNER, { title: 'A', due: '2026-12-25', text: 'a - b' })).status, 404);

  assert.equal((await call('DELETE', path, OWNER)).status, 200);
  assert.deepEqual(await tasks(), []);
  assert.equal(repo.countCards(db, KID), 2);
});
