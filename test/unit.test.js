import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDate, localTime, startOfLocalDay, dayStartAfter, prevDate, parseTime, DAY_MS } from '../src/time.js';
import { nextState, INTERVAL_DAYS } from '../src/leitner.js';
import { parseLine, parseLines, parseDeckFile } from '../src/parse.js';
import { checkAnswer, normalize, levenshtein } from '../src/check.js';

const wt = (p) => p && { word: p.word, translation: p.translation };

// 2026-12-21 20:30 UTC = 2026-12-22 01:30 Toshkent
const T = Date.UTC(2026, 11, 21, 20, 30);

test('time: Toshkent sanasi va vaqti', () => {
  assert.equal(localDate(T), '2026-12-22');
  assert.equal(localTime(T), '01:30');
  assert.equal(startOfLocalDay(T), Date.UTC(2026, 11, 21, 19, 0));
  assert.equal(dayStartAfter(T, 1), Date.UTC(2026, 11, 22, 19, 0));
  assert.equal(prevDate('2027-01-01'), '2026-12-31');
});

test('time: parseTime', () => {
  assert.equal(parseTime('8:30'), '08:30');
  assert.equal(parseTime('0830'), '08:30');
  assert.equal(parseTime('21.05'), '21:05');
  assert.equal(parseTime('24:00'), null);
  assert.equal(parseTime('abc'), null);
});

test('leitner: to\'g\'ri — keyingi quti, xato — 1-quti', () => {
  assert.deepEqual(nextState(0, true, T), { box: 1, dueAt: dayStartAfter(T, 1) });
  assert.equal(nextState(1, true, T).box, 2);
  assert.equal(nextState(4, true, T).dueAt, dayStartAfter(T, INTERVAL_DAYS[5]));
  assert.equal(nextState(4, true, T).dueAt - startOfLocalDay(T), 16 * DAY_MS);
  assert.equal(nextState(5, true, T).box, 6);
  assert.equal(nextState(6, true, T).box, 6);
  assert.equal(nextState(6, true, T).dueAt - startOfLocalDay(T), 30 * DAY_MS);
  assert.deepEqual(nextState(5, false, T), { box: 1, dueAt: dayStartAfter(T, 1) });
  assert.equal(nextState(0, false, T).box, 1);
});

test('parse: bitta qator', () => {
  assert.deepEqual(wt(parseLine('apple - olma')), { word: 'apple', translation: 'olma' });
  assert.deepEqual(wt(parseLine('apple — olma')), { word: 'apple', translation: 'olma' });
  assert.deepEqual(wt(parseLine('apple=olma')), { word: 'apple', translation: 'olma' });
  assert.deepEqual(wt(parseLine('apple\tolma')), { word: 'apple', translation: 'olma' });
  assert.deepEqual(wt(parseLine('well-known - mashhur')), { word: 'well-known', translation: 'mashhur' });
  assert.deepEqual(wt(parseLine('to look after - g\'amxo\'rlik qilmoq')), {
    word: 'to look after',
    translation: 'g\'amxo\'rlik qilmoq',
  });
  assert.deepEqual(wt(parseLine('der Hund - it, kuchuk')), { word: 'der Hund', translation: 'it, kuchuk' });
  assert.equal(parseLine('apple'), null);
  assert.equal(parseLine('apple - '), null);
  assert.equal(parseLine('well-known'), null);
  assert.equal(parseLine('# izoh - emas'), null);
});

test('parse: ko\'p qator', () => {
  const r = parseLines('apple - olma\n\nbook - kitob\nnimadir\n');
  assert.equal(r.pairs.length, 2);
  assert.deepEqual(r.bad, ['nimadir']);
});

test('parse: to\'plam fayli', () => {
  const r = parseDeckFile('\uFEFF# Oxford 100\n## Eng kerakli so\'zlar\napple - olma\ncat,mushuk\nyomon qator\n', 'fayl');
  assert.equal(r.name, 'Oxford 100');
  assert.equal(r.description, 'Eng kerakli so\'zlar');
  assert.deepEqual(r.pairs.map(wt), [
    { word: 'apple', translation: 'olma' },
    { word: 'cat', translation: 'mushuk' },
  ]);
  assert.equal(r.bad.length, 1);
  assert.equal(parseDeckFile('a - b', 'fayl').name, 'fayl');
});

test('check: normallashtirish va variantlar', () => {
  assert.equal(normalize('  O‘zbek  Tili! '), "o'zbek tili");
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(checkAnswer('olma', 'olma'), 'exact');
  assert.equal(checkAnswer('OLMA ', 'olma'), 'exact');
  assert.equal(checkAnswer('ulkan', 'katta, ulkan'), 'exact');
  assert.equal(checkAnswer('katta, ulkan', 'katta, ulkan'), 'exact');
  assert.equal(checkAnswer('kitb', 'kitob'), 'typo');
  assert.equal(checkAnswer('ot', 'it'), 'wrong'); // qisqa so'zda xatoga yo'l yo'q
  assert.equal(checkAnswer('yugurmoq', 'yurmoq'), 'wrong');
  assert.equal(checkAnswer('', 'olma'), 'wrong');
  assert.equal(checkAnswer('собака', 'собака (пёс)'), 'exact');
  assert.equal(checkAnswer('ёлка', 'елка'), 'exact');
  assert.equal(checkAnswer("g'oz", 'gʻoz'), 'exact');
});

test('parse: TOG — obraz va garmonizatsiya', () => {
  assert.deepEqual(parseLine("apple - olma | qip-qizil olma | «ep-pl»: epchillik bilan plastik"), {
    word: 'apple',
    translation: 'olma',
    imagery: 'qip-qizil olma',
    mnemonic: '«ep-pl»: epchillik bilan plastik',
  });
  assert.deepEqual(parseLine('cat - mushuk | | mushuk «ket»di'), { word: 'cat', translation: 'mushuk', imagery: null, mnemonic: 'mushuk «ket»di' });
  assert.deepEqual(parseLine('dog - it | katta it'), { word: 'dog', translation: 'it', imagery: 'katta it', mnemonic: null });
  assert.equal(parseLine('| faqat izoh'), null);
  assert.equal(parseLine('a - b | ' + 'x'.repeat(900)).imagery.length, 500);
  const d = parseDeckFile('# D\ncat,mushuk | mushuk obrazi | ket\n', 'f');
  assert.deepEqual(d.pairs, [{ word: 'cat', translation: 'mushuk', imagery: 'mushuk obrazi', mnemonic: 'ket' }]);
});
