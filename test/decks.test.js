// Mavzuli to'plamlar: fayllar sifati, bo'lim va daraja, tarjima tuzatish, yangi so'zlar tartibi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { parseDeckFile, parseLine, parseLines } from '../src/parse.js';
import { sameTranslation } from '../src/check.js';

const DIR = new URL('../decks/', import.meta.url);
const load = (f) => parseDeckFile(fs.readFileSync(new URL(f, DIR), 'utf8'), f);
const files = fs.readdirSync(DIR);

test('tarjima oxiridagi «\'» saqlanadi, juft qo\'shtirnoq olinadi', () => {
  assert.equal(parseLine("mountain - tog'").translation, "tog'");
  assert.equal(parseLines("butter - sariyog', yog'").pairs[0].translation, "sariyog', yog'");
  assert.equal(parseLine('"apple" - "olma"').word, 'apple');
  assert.equal(parseLine('"apple" - "olma"').translation, 'olma');
  assert.equal(parseLine("'a' - 'b'").translation, 'b');
});

test('hamma to\'plam fayllari toza: xato va takror qator yo\'q', () => {
  const names = new Set();
  for (const f of files) {
    const d = load(f);
    assert.deepEqual(d.bad, [], f);
    assert.ok(!names.has(d.name), d.name);
    names.add(d.name);
    assert.equal(new Set(d.pairs.map((p) => `${p.word}|${p.translation}`)).size, d.pairs.length, f);
  }
});

test('mavzular: bo\'lim, daraja, o\'lcham va takrorlanmas so\'zlar', () => {
  const topics = files.filter((f) => f.startsWith('mavzu-'));
  assert.equal(topics.length, 22);
  for (const f of topics) {
    const d = load(f);
    assert.equal(d.category, 'topic', f);
    assert.match(d.level, /^A[12]$/, f);
    assert.ok(d.pairs.length >= 15 && d.pairs.length <= 40, `${f}: ${d.pairs.length}`);
    assert.equal(new Set(d.pairs.map((p) => p.word)).size, d.pairs.length, f);
  }
  assert.deepEqual([load('en-uz-top-0500.txt').category, load('en-uz-top-0500.txt').level], ['freq', null]);
  assert.equal(parseDeckFile('# A\n#@ boshqa Z9\na - b', 'x').category, null);
});

test('darajalar: har so\'z bitta darajada, tarjimasi asosiy to\'plamlar bilan bir xil', () => {
  const known = new Set();
  for (const f of files.filter((x) => !x.startsWith('daraja-'))) for (const p of load(f).pairs) known.add(`${p.word}|${p.translation}`);
  const seen = new Set();
  const perLevel = {};
  for (const f of files.filter((x) => x.startsWith('daraja-'))) {
    const d = load(f);
    assert.equal(d.category, 'level', f);
    assert.equal(f.slice(7, 9).toUpperCase(), d.level, f);
    assert.ok(d.pairs.length >= 150 && d.pairs.length <= 260, `${f}: ${d.pairs.length}`);
    perLevel[d.level] = (perLevel[d.level] ?? 0) + d.pairs.length;
    for (const p of d.pairs) {
      // boshqa tarjima bilan kelsa, foydalanuvchiga bitta so'z ikki marta tushadi
      assert.ok(known.has(`${p.word}|${p.translation}`), `${f}: ${p.word} - ${p.translation}`);
      assert.ok(!seen.has(p.word.toLowerCase()), `takror: ${p.word}`);
      seen.add(p.word.toLowerCase());
    }
  }
  assert.deepEqual(Object.keys(perLevel).sort(), ['A1', 'A2', 'B1', 'B2', 'C1']);
});

test('to\'plam bo\'limi saqlanadi; bo\'limsiz qayta yuklash uni o\'chirmaydi', () => {
  const db = openDb(':memory:');
  repo.ensureUser(db, { id: 1, first_name: 'A' });
  repo.upsertDeck(db, { name: 'Aaa', pairs: [{ word: 'a', translation: 'b' }] });
  repo.upsertDeck(db, { name: 'Mevalar', category: 'topic', level: 'A1', pairs: [{ word: 'pear', translation: 'nok' }] });
  repo.upsertDeck(db, { name: 'Mevalar', pairs: [{ word: 'fig', translation: 'anjir' }] });
  const l = repo.listDecks(db, 1);
  assert.deepEqual(l.map((d) => [d.name, d.category, d.level, d.words]), [['Mevalar', 'topic', 'A1', 2], ['Aaa', null, null, 1]]);
});

test('tarjima tuzatilganda qutilar saqlanadi, to\'g\'risi bor bo\'lsa tegilmaydi', () => {
  const db = openDb(':memory:');
  for (const id of [1, 2]) repo.ensureUser(db, { id, first_name: 'A' });
  const { deckId } = repo.upsertDeck(db, { name: 'D', pairs: [{ word: 'mountain', translation: 'tog' }] });
  repo.subscribe(db, 1, deckId);
  repo.recordAnswer(db, 1, repo.searchCards(db, 1).items[0], true, 'card');
  repo.addCards(db, 2, [{ word: 'mountain', translation: 'tog' }, { word: 'mountain', translation: "tog'" }]);
  assert.equal(repo.fixTranslation(db, 'mountain', 'tog', "tog'"), 2); // to'plam va 1-foydalanuvchi
  const c = repo.searchCards(db, 1).items[0];
  assert.deepEqual([c.translation, c.box], ["tog'", 1]);
  assert.equal(repo.countCards(db, 2), 2);
});

test('yangi so\'zlar: tanlangan mavzu oldinda, u yerda avvaldan bor so\'z ham', () => {
  const db = openDb(':memory:');
  repo.ensureUser(db, { id: 1, first_name: 'A' });
  const w = (...l) => l.map((x) => ({ word: x, translation: `${x}-tr` }));
  const freq = repo.upsertDeck(db, { name: 'F', category: 'freq', pairs: w('the', 'of', 'apple', 'and') });
  const topic = repo.upsertDeck(db, { name: 'M', category: 'topic', level: 'A1', pairs: w('apple', 'pear') });
  repo.subscribe(db, 1, freq.deckId);
  assert.deepEqual(repo.newCards(db, 1, 2).map((c) => c.word), ['the', 'of']);
  assert.equal(repo.subscribe(db, 1, topic.deckId), 1);
  assert.deepEqual(repo.newCards(db, 1, 3).map((c) => c.word), ['apple', 'pear', 'the']);
  // daraja mavzudan keyin, qolganlaridan oldin
  const lvl = repo.upsertDeck(db, { name: 'L', category: 'level', level: 'A1', pairs: w('and', 'zoo') });
  repo.subscribe(db, 1, lvl.deckId);
  assert.deepEqual(repo.newCards(db, 1, 5).map((c) => c.word), ['apple', 'pear', 'and', 'zoo', 'the']);
  assert.deepEqual(repo.listDecks(db, 1).map((d) => d.name), ['M', 'L', 'F']);
  assert.deepEqual(repo.newCards(db, 1, 0), []);
});

test('sameTranslation: qavs ichidagi farqli izoh — boshqa so\'z', () => {
  assert.equal(sameTranslation("qo'l (kaft)", "qo'l (yelkadan)"), false);
  assert.equal(sameTranslation("qo'l (kaft)", "qo'l"), true);
  assert.equal(sameTranslation('katta, ulkan', 'ulkan, katta'), true);
});
