import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { createWebServer } from '../src/web.js';
import { signInitData, verifyInitData } from '../src/auth.js';
import { DAY_MS } from '../src/time.js';

const TOKEN = '123456:TEST_TOKEN';
const T0 = Date.UTC(2026, 11, 21, 5, 0);
const nowSec = Math.floor(T0 / 1000);
const initFor = (id, authDate = nowSec) =>
  signInitData(TOKEN, { auth_date: String(authDate), query_id: 'q', user: JSON.stringify({ id, first_name: `U${id}` }) });

test('initData: to\'g\'ri imzo, soxta imzo, eskirgan', () => {
  const data = initFor(42);
  assert.equal(verifyInitData(data, TOKEN, nowSec).id, 42);
  assert.equal(verifyInitData(data, 'boshqa:token', nowSec), null);
  assert.equal(verifyInitData(data.replace('U42', 'U43'), TOKEN, nowSec), null);
  assert.equal(verifyInitData(initFor(42, nowSec - 2 * 86400), TOKEN, nowSec), null);
  assert.equal(verifyInitData('', TOKEN, nowSec), null);
  assert.equal(verifyInitData('hash=zz', TOKEN, nowSec), null);
});

let server, base, db, clock;
before(async () => {
  db = openDb(':memory:');
  clock = T0;
  server = createWebServer(db, { token: TOKEN, quiet: true, adminIds: new Set([1]), devUserId: null }, { now: () => clock, rand: () => 0.5 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, body, id = 7) => {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: id ? `tma ${initFor(id)}` : 'dev', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
};

test('API: avtorizatsiyasiz 401, dev rejim o\'chiq', async () => {
  assert.equal((await fetch(base + '/api/state')).status, 401);
  assert.equal((await call('GET', '/api/state', null, 0)).status, 401);
  assert.equal((await call('GET', '/api/nope')).status, 404);
});

test('API: statik fayllar va path traversal', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /telegram-web-app\.js/);
  assert.equal((await fetch(base + '/app.js')).status, 200);
  assert.equal((await fetch(base + '/..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/healthz')).status, 200);
});

test('statik: index.html app.js va style.css ni mazmun xeshi bilan chaqiradi, 304 bermaydi', async () => {
  const future = new Date(Date.now() + DAY_MS).toUTCString();
  const r = await fetch(base + '/', { headers: { 'If-Modified-Since': future } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('last-modified'), null);
  const html = await r.text();
  for (const name of ['app.js', 'qr.js', 'style.css']) {
    const url = html.match(new RegExp(`"(${name.replace('.', '\\.')}\\?v=[0-9a-f]{12})"`))?.[1];
    assert.ok(url, name);
    assert.equal((await fetch(`${base}/${url}`)).status, 200);
  }
});

test('server: noto\'g\'ri manzil serverni to\'xtatmaydi', async () => {
  const { port } = server.address();
  const status = (path) =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
  assert.equal(await status('//'), 404);
  assert.equal(await status('///'), 404);
  assert.equal(await status('/%'), 400);
  assert.equal(await status(':x'), 400);
  assert.equal(await status('/healthz'), 200);
});

test('API: takroriy javob so\'zni ikkinchi marta surmaydi', async () => {
  await call('POST', '/api/cards', { text: 'sun - quyosh' }, 30);
  const { id } = (await call('GET', '/api/review', null, 30)).data.questions[0];
  const answer = { cardId: id, mode: 'card', known: true };
  const first = (await call('POST', '/api/answer', answer, 30)).data;
  const again = (await call('POST', '/api/answer', answer, 30)).data;
  assert.equal(first.box, 1);
  assert.deepEqual(again, first);
  assert.equal((await call('GET', '/api/state', null, 30)).data.stats.all.n, 1);
});

test('API: to\'liq oqim — qo\'shish, takrorlash, javob, statistika', async () => {
  let r = await call('GET', '/api/state');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.firstName, 'U7');
  assert.equal(r.data.user.isAdmin, false);

  r = await call('POST', '/api/cards', { text: 'apple - olma\nbook - kitob\ncat - mushuk\ndog - it\nnimadir' });
  assert.deepEqual(r.data, { added: 4, skipped: 0, updated: 0, bad: ['nimadir'] });

  r = await call('GET', '/api/review');
  // Yangi so'zlar: avval kartochka, keyin (aralash rejimda) mashq savollari
  const intro = r.data.questions.filter((x) => !x.practice);
  assert.equal(intro.length, 4);
  assert.ok(r.data.questions.slice(4).every((x) => x.practice && x.mode !== 'card'));
  for (const q of intro) {
    assert.equal(q.mode, 'card');
    assert.ok(q.isNew && q.translation);
  }
  for (const q of intro) {
    const a = await call('POST', '/api/answer', { cardId: q.id, mode: 'card', known: q.word !== 'dog' });
    assert.equal(a.data.box, 1);
    assert.equal(a.data.correct, q.word !== 'dog');
  }

  // Ertaga: yozish rejimi — so'zning o'zi oldindan berilmaydi
  await call('PATCH', '/api/settings', { mode: 'type' });
  clock += DAY_MS;
  r = await call('GET', '/api/review');
  assert.equal(r.data.questions.length, 4);
  const q = r.data.questions.find((x) => x.translation === 'kitob');
  assert.equal(q.mode, 'type');
  assert.ok(r.data.questions.every((x) => x.word === undefined));
  let a = await call('POST', '/api/answer', { cardId: q.id, mode: 'type', text: 'bok' });
  assert.deepEqual([a.data.result, a.data.box, a.data.word], ['typo', 2, 'book']);
  const cat = r.data.questions.find((x) => x.translation === 'mushuk');
  a = await call('POST', '/api/answer', { cardId: cat.id, mode: 'type', text: 'dog' });
  assert.equal(a.data.correct, false);
  assert.equal(a.data.box, 1);
  a = await call('POST', '/api/answer', { cardId: cat.id, mode: 'card', known: true, practice: true });
  assert.equal(a.data.box, null); // mashq — jadval o'zgarmaydi

  // 4 variant
  await call('PATCH', '/api/settings', { mode: 'choice' });
  r = await call('GET', '/api/review');
  const c = r.data.questions[0];
  assert.equal(c.options.length, 4);
  a = await call('POST', '/api/answer', { cardId: c.id, mode: 'choice', choice: c.translation });
  assert.equal(a.data.correct, true);

  r = await call('GET', '/api/state');
  assert.equal(r.data.stats.total, 4);
  assert.equal(r.data.stats.streak, 2);
  assert.ok(r.data.stats.all.n >= 7);

  // Ro'yxat, qidiruv, o'chirish
  r = await call('GET', '/api/cards?q=OLM');
  assert.equal(r.data.total, 1);
  assert.equal((await call('DELETE', `/api/cards/${r.data.items[0].id}`)).data.deleted, 1);
  assert.equal((await call('GET', '/api/cards')).data.total, 3);
  assert.equal((await call('GET', '/api/cards?q=%25')).data.total, 0); // LIKE maxsus belgilari
});

test('API: boshqa foydalanuvchi so\'ziga tegolmaydi', async () => {
  await call('POST', '/api/cards', { text: 'secret - sir' }, 8);
  const mine = (await call('GET', '/api/cards', null, 8)).data.items[0];
  assert.equal((await call('POST', '/api/answer', { cardId: mine.id, mode: 'card', known: true }, 9)).status, 404);
  assert.equal((await call('DELETE', `/api/cards/${mine.id}`, null, 9)).data.deleted, 0);
});

test('API: to\'plamlar va sozlamalar tekshiruvi', async () => {
  const d = repo.upsertDeck(db, { name: 'Ranglar', pairs: [{ word: 'red', translation: 'qizil' }] }, T0);
  let r = await call('GET', '/api/decks', null, 10);
  assert.deepEqual(r.data.decks.map((x) => [x.name, x.subscribed]), [['Ranglar', false]]);
  assert.equal((await call('POST', `/api/decks/${d.deckId}/subscribe`, {}, 10)).data.added, 1);
  assert.equal((await call('GET', '/api/decks', null, 10)).data.decks[0].subscribed, true);
  assert.equal((await call('POST', `/api/decks/${d.deckId}/unsubscribe`, {}, 10)).data.removed, 1);
  assert.equal((await call('POST', '/api/decks/999/subscribe', {}, 10)).status, 404);

  assert.equal((await call('PATCH', '/api/settings', { mode: 'xxx' }, 10)).status, 400);
  assert.equal((await call('PATCH', '/api/settings', { newPerDay: 7 }, 10)).status, 400);
  assert.equal((await call('PATCH', '/api/settings', { remindTime: '99:00' }, 10)).status, 400);
  r = await call('PATCH', '/api/settings', { newPerDay: 20, remindTime: '7:45', remindEnabled: false }, 10);
  assert.deepEqual([r.data.user.newPerDay, r.data.user.remindTime, r.data.user.remindEnabled], [20, '07:45', false]);
  assert.equal((await call('GET', '/api/state', null, 1)).data.user.isAdmin, true);
});

test('API: noto\'g\'ri JSON va katta so\'rov', async () => {
  const res = await fetch(base + '/api/cards', {
    method: 'POST',
    headers: { Authorization: `tma ${initFor(7)}` },
    body: '{bad',
  });
  assert.equal(res.status, 400);
  const big = await call('POST', '/api/cards', { text: 'a - b\n'.repeat(20000) });
  assert.equal(big.status, 413);
});

test('API: TOG — items bilan qo\'shish, savol va javobda izohlar, tahrirlash', async () => {
  const id = 20;
  let r = await call('POST', '/api/cards', { items: [
    { word: 'apple', translation: 'olma', imagery: '  qizil   olma ', mnemonic: 'ep-pl' },
    { word: '', translation: 'x' },
  ] }, id);
  assert.deepEqual(r.data, { added: 1, skipped: 0, updated: 0, bad: ['x'] });
  r = await call('GET', '/api/review', null, id);
  assert.equal(r.data.questions[0].imagery, 'qizil olma');
  assert.equal(r.data.questions[0].mnemonic, 'ep-pl');
  const cid = r.data.questions[0].id;
  r = await call('POST', '/api/answer', { cardId: cid, mode: 'card', known: true }, id);
  assert.equal(r.data.imagery, 'qizil olma');

  r = await call('PATCH', `/api/cards/${cid}`, { translation: ' olma, olmacha ', imagery: '', mnemonic: 'yangi' }, id);
  assert.deepEqual([r.data.card.translation, r.data.card.imagery, r.data.card.mnemonic], ['olma, olmacha', null, 'yangi']);
  assert.equal((await call('PATCH', `/api/cards/${cid}`, { word: '  ' }, id)).status, 400);
  assert.equal((await call('PATCH', `/api/cards/${cid}`, { word: 'x' }, id + 1)).status, 404);
  await call('POST', '/api/cards', { text: 'pear - nok | yashil nok' }, id);
  assert.equal((await call('PATCH', `/api/cards/${cid}`, { word: 'pear', translation: 'nok' }, id)).status, 409);
  r = await call('GET', '/api/cards?q=pear', null, id);
  assert.equal(r.data.items[0].imagery, 'yashil nok');
});
