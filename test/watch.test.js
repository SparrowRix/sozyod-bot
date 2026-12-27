// Kuzatuv: guruh, taklif, rozilik, natijalar va ruxsatlar.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import * as watch from '../src/watch.js';
import { createWebServer } from '../src/web.js';
import { signInitData } from '../src/auth.js';
import { DAY_MS } from '../src/time.js';
import '../web/qr.js';

const TOKEN = '123456:TEST_TOKEN';
const T0 = Date.UTC(2026, 11, 21, 5, 0); // dushanba, 10:00 Toshkent
const MIN = 60_000;
const [OWNER, KID, KID2, STRANGER] = [1, 2, 3, 4];

let db, server, base, clock, sent, deliver;
beforeEach(async () => {
  db = openDb(':memory:');
  clock = T0;
  sent = [];
  deliver = true;
  server = createWebServer(db, { token: TOKEN, quiet: true, adminIds: new Set(), devUserId: null }, {
    now: () => clock,
    botUsername: () => 'test_bot',
    notify: async (id, text) => {
      sent.push({ id, text });
      return deliver;
    },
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
const newGroup = async (kind, name) => {
  const { group } = (await call('POST', '/api/watch/groups', OWNER, { kind, name })).data;
  return { ...group, code: group.link.split('start=j_')[1] };
};

test('faollik: uzoq tanaffus vaqtga qo\'shilmaydi, 10 daqiqadan keyin yangi mashq', () => {
  const at = [0, 1, 2, 7, 30, 31].map((m) => ({ at: T0 + m * MIN, correct: m % 2 }));
  const { sessions, msByDay } = watch.activity(at);
  assert.equal(sessions.length, 2);
  // 15 s + 1 + 1 + 2 (5 daqiqa tanaffusdan faqat 2 tasi)
  assert.deepEqual(sessions[0], { start: T0, end: T0 + 7 * MIN, ms: 4 * MIN + 15_000, n: 4, ok: 2 });
  assert.equal(sessions[1].ms, MIN + 15_000);
  assert.equal(msByDay.get('2026-12-21'), 5 * MIN + 30_000);
  assert.deepEqual(watch.activity([]).sessions, []);
});

test('ustoz guruhi: taklif, rozilik, ro\'yxat, natija', async () => {
  const g = await newGroup('class', '  5-B   ingliz tili ');
  assert.equal(g.name, '5-B ingliz tili');
  // Rozilikdan oldin hech narsa ko'rinmaydi
  assert.deepEqual((await call('GET', `/api/watch/groups/${g.id}`, OWNER)).data.members, []);
  let r = await call('GET', `/api/join/${g.code}`, KID);
  assert.deepEqual(r.data, { kind: 'class', name: '5-B ingliz tili', owner: 'U1', own: false, already: false });
  assert.deepEqual((await call('GET', `/api/watch/groups/${g.id}`, OWNER)).data.members, []);

  assert.equal((await call('POST', `/api/join/${g.code}`, KID, { name: ' ' })).status, 400);
  assert.equal((await call('POST', `/api/join/${g.code}`, KID, { name: 'Bekzod' })).status, 200);
  assert.equal((await call('POST', `/api/join/${g.code}`, KID, { name: 'Bekzod' })).status, 200); // takror — xavfsiz
  assert.equal((await call('POST', `/api/join/${g.code}`, KID2, { name: 'Sevara' })).status, 200);
  assert.deepEqual(sent.map((s) => s.id), [OWNER, OWNER]);
  assert.equal((await call('POST', `/api/join/${g.code}`, OWNER, { name: 'Men' })).status, 409);

  // Sevara mashq qiladi: uchta javob, ikkitasi xato
  repo.addCards(db, KID2, [{ word: 'through', translation: 'orqali' }]);
  const card = repo.searchCards(db, KID2).items[0];
  [true, false, false].forEach((ok, i) => repo.recordAnswer(db, KID2, card, ok, 'type', clock + i * MIN, { practice: i > 0 }));
  clock += 5 * MIN;

  r = await call('GET', `/api/watch/groups/${g.id}`, OWNER);
  assert.deepEqual(r.data.members.map((m) => m.name), ['Bekzod', 'Sevara']); // mashq qilmagan — oldinda
  const s = r.data.members[1];
  assert.deepEqual([s.today, s.week.minutes, s.week.activeDays, s.idleDays], [{ n: 3, pct: 33, minutes: 2 }, 2, 1, 0]);
  assert.deepEqual(s.days.map((d) => d.weekday), [1, 2, 3, 4, 5, 6, 0]);

  r = await call('GET', `/api/watch/groups/${g.id}/members/${KID2}`, OWNER);
  assert.equal(r.data.name, 'Sevara');
  assert.deepEqual(r.data.hard, [{ word: 'through', translation: 'orqali', wrong: 2 }]);
  assert.deepEqual(r.data.sessions, [{ start: T0, end: T0 + 2 * MIN, minutes: 2, n: 3, pct: 33 }]);
  assert.equal(r.data.total, 1);

  r = await call('GET', '/api/watch', OWNER);
  assert.deepEqual([r.data.groups[0].count, r.data.groups[0].activeToday], [2, 1]);
});

test('oxirgi kirgan vaqti ilova ochilganda yangilanadi', async () => {
  const g = await newGroup('child', 'Madina');
  await call('POST', `/api/join/${g.code}`, KID);
  clock += DAY_MS;
  await call('GET', '/api/state', KID);
  const seen = clock;
  clock += DAY_MS;
  const r = await call('GET', '/api/watch', OWNER);
  assert.equal(r.data.groups[0].child.lastSeen, seen); // ota-onaning kirishi bolanikini o'zgartirmaydi
  assert.equal(r.data.groups[0].child.idleDays, null);
});

test('farzand havolasi bir martalik', async () => {
  const g = await newGroup('child', 'Madina');
  assert.equal((await call('POST', `/api/join/${g.code}`, KID)).status, 200);
  assert.match(sent[0].text, /Madina/);
  assert.equal((await call('GET', `/api/join/${g.code}`, KID2)).status, 404);
  assert.equal((await call('POST', `/api/join/${g.code}`, KID2)).status, 404);
  assert.equal((await call('POST', `/api/watch/groups/${g.id}/code`, OWNER)).status, 409);
});

test('havolani yangilash eskisini bekor qiladi', async () => {
  const g = await newGroup('class', 'A');
  const r = await call('POST', `/api/watch/groups/${g.id}/code`, OWNER);
  assert.notEqual(r.data.group.link, g.link);
  assert.equal((await call('GET', `/api/join/${g.code}`, KID)).status, 404);
});

test('begona odam guruhga ham, natijaga ham kira olmaydi', async () => {
  const g = await newGroup('class', 'A');
  await call('POST', `/api/join/${g.code}`, KID, { name: 'B' });
  const m = `/api/watch/groups/${g.id}/members/${KID}`;
  for (const id of [STRANGER, KID]) {
    for (const [method, path] of [
      ['GET', `/api/watch/groups/${g.id}`], ['DELETE', `/api/watch/groups/${g.id}`], ['POST', `/api/watch/groups/${g.id}/code`],
      ['GET', m], ['DELETE', m], ['POST', `${m}/nudge`],
    ]) assert.equal((await call(method, path, id)).status, 404, `${method} ${path} ${id}`);
  }
  // Egasi ham a'zo bo'lmagan odamni ko'ra olmaydi
  await call('GET', '/api/state', STRANGER);
  assert.equal((await call('GET', `/api/watch/groups/${g.id}/members/${STRANGER}`, OWNER)).status, 404);
  assert.deepEqual((await call('GET', '/api/watch', STRANGER)).data.groups, []);
});

test('bola kuzatuvdan chiqadi: natijalari yopiladi, egasiga xabar boradi', async () => {
  const g = await newGroup('class', 'A');
  await call('POST', `/api/join/${g.code}`, KID, { name: 'Bekzod' });
  assert.deepEqual((await call('GET', '/api/watchers', KID)).data.watchers, [{ id: g.id, kind: 'class', name: 'A', owner: 'U1' }]);
  assert.equal((await call('DELETE', `/api/watchers/${g.id}`, KID2)).status, 404);
  assert.equal((await call('DELETE', `/api/watchers/${g.id}`, KID)).status, 200);
  assert.match(sent.at(-1).text, /Bekzod kuzatuvdan chiqdi/);
  assert.equal((await call('GET', `/api/watch/groups/${g.id}/members/${KID}`, OWNER)).status, 404);
});

test('eslatma kuniga bir marta; yetib bormasa qayta urinish mumkin', async () => {
  const g = await newGroup('class', 'A');
  await call('POST', `/api/join/${g.code}`, KID, { name: 'B' });
  const nudge = () => call('POST', `/api/watch/groups/${g.id}/members/${KID}/nudge`, OWNER);
  deliver = false;
  assert.equal((await nudge()).status, 502);
  deliver = true;
  assert.equal((await nudge()).status, 200);
  assert.equal(sent.at(-1).id, KID);
  assert.equal((await nudge()).status, 409);
  clock += DAY_MS;
  assert.equal((await nudge()).status, 200);
});

test('chegaralar: tur, nom, guruhlar soni', async () => {
  assert.equal((await call('POST', '/api/watch/groups', OWNER, { kind: 'x', name: 'A' })).status, 400);
  assert.equal((await call('POST', '/api/watch/groups', OWNER, { kind: 'class', name: ' ' })).status, 400);
  for (let i = 0; i < watch.MAX_GROUPS; i++) watch.createGroup(db, OWNER, 'class', `G${i}`);
  assert.equal((await call('POST', '/api/watch/groups', OWNER, { kind: 'class', name: 'A' })).status, 409);
  assert.equal((await call('PATCH', '/api/settings', OWNER, { observer: true })).data.user.observer, true);
});

test('QR: o\'lcham, burchak naqshlari va uzun matn', () => {
  const m = globalThis.qrMatrix('https://t.me/my_multi_vocab_bot?start=j_AAAAAAAAAAAAAAAA');
  assert.equal(m.length, 33);
  assert.ok(m.every((r) => r.length === 33 && r.every((v) => v === 0 || v === 1)));
  assert.deepEqual(m[0].slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 0]);
  assert.throws(() => globalThis.qrMatrix('x'.repeat(79)));
});
