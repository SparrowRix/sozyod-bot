import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { ReviewSession, pickMode, shuffle } from '../src/review.js';
import { DAY_MS } from '../src/time.js';

const T = Date.UTC(2026, 11, 21, 5, 0);
const U = { id: 7, first_name: 'Test' };
const seq = (...vals) => {
  let i = 0;
  return () => vals[i++ % vals.length];
};

function setup(n = 5, perDay = 10) {
  const db = openDb(':memory:');
  repo.ensureUser(db, U, T);
  repo.updateUser(db, U.id, { new_per_day: perDay });
  repo.addCards(db, U.id, Array.from({ length: n }, (_, i) => ({ word: `w${i}`, translation: `t${i}` })), null, T);
  return db;
}

test('pickMode', () => {
  assert.equal(pickMode('type', true), 'type');
  assert.equal(pickMode('choice', false), 'card');
  assert.equal(pickMode('mixed', true, () => 0.5), 'choice');
  assert.equal(pickMode('mixed', false, () => 0.5), 'card');
  assert.equal(pickMode('mixed', true, () => 0.9), 'type');
});

test('shuffle elementlarni yo\'qotmaydi', () => {
  assert.deepEqual(shuffle([1, 2, 3, 4], Math.random).sort(), [1, 2, 3, 4]);
});

test('sessiya: yangi so\'zlar limit bilan, birinchi marta — kartochka', () => {
  const db = setup(5, 3);
  repo.updateUser(db, U.id, { mode: 'type' });
  const user = repo.getUser(db, U.id);
  const s = ReviewSession.start(db, user, T);
  assert.equal(s.size, 3);
  const q = s.next(db, user.mode);
  assert.equal(q.mode, 'card');
  assert.equal(q.isNew, true);
});

test('sessiya: xato javob oxirida bir marta qayta so\'raladi (practice)', () => {
  const db = setup(2);
  const user = repo.getUser(db, U.id);
  const s = ReviewSession.start(db, user, T);
  const q1 = s.next(db, 'card');
  s.answer(db, false, T);
  const q2 = s.next(db, 'card');
  s.answer(db, true, T);
  const q3 = s.next(db, 'card');
  assert.equal(q3.card.id, q1.card.id);
  assert.equal(q3.practice, true);
  s.answer(db, false, T); // yana xato — boshqa qo'shilmaydi
  assert.equal(s.next(db, 'card'), null);
  assert.equal(s.ok, 1);
  assert.equal(s.wrong, 2);
  assert.equal(repo.getCard(db, U.id, q1.card.id).box, 1);
  assert.equal(repo.getCard(db, U.id, q2.card.id).box, 1);
  // 3 ta javob qayd qilingan
  assert.equal(repo.stats(db, U.id, T).all.n, 3);
});

test('sessiya: vaqti kelgan so\'zlar avval, 4 variant yetarli so\'z bo\'lsa', () => {
  const db = setup(6);
  // 4 tasini o'rganib qo'yamiz
  for (const c of repo.newCards(db, U.id, 4)) repo.recordAnswer(db, U.id, c, true, 'card', T);
  const tomorrow = T + DAY_MS;
  const user = repo.getUser(db, U.id);
  const s = ReviewSession.start(db, user, tomorrow);
  assert.equal(s.size, 6);
  const q = s.next(db, 'choice', seq(0.1, 0.7, 0.3, 0.9));
  assert.equal(q.isNew, false);
  assert.equal(q.mode, 'choice');
  assert.equal(q.options.length, 4);
  assert.equal(q.options[q.correctIndex], q.card.translation);
  assert.equal(new Set(q.options).size, 4);
  const r = s.answer(db, true, tomorrow);
  assert.equal(r.state.box, 2);
});

test('sessiya: o\'chirilgan so\'z o\'tkazib yuboriladi', () => {
  const db = setup(2);
  const s = ReviewSession.start(db, repo.getUser(db, U.id), T);
  repo.deleteCards(db, U.id, 'w0');
  const q = s.next(db, 'card');
  assert.equal(q.card.word, 'w1');
  s.answer(db, true, T);
  assert.equal(s.next(db, 'card'), null);
});

test("buildQuestions: yangi so'z kartochkadan keyin tanlangan turda mashq sifatida so'raladi", async () => {
  const { buildQuestions } = await import('../src/review.js');
  const db = openDb(':memory:');
  repo.ensureUser(db, { id: 7, first_name: 'T' });
  repo.addCards(db, 7, ['a', 'b', 'c', 'd', 'e'].map((w) => ({ word: w, translation: w + '-tr' })));
  for (const [mode, extra] of [['card', 0], ['choice', 5], ['type', 5]]) {
    repo.updateUser(db, 7, { mode });
    const qs = buildQuestions(db, repo.getUser(db, 7));
    assert.equal(qs.length, 5 + extra, mode);
    assert.ok(qs.slice(0, 5).every((q) => q.mode === 'card' && q.isNew && !q.practice));
    assert.ok(qs.slice(5).every((q) => q.mode === mode && q.practice && !q.isNew));
  }
});
