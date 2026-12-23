import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GrammyError } from 'grammy';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { sendReminders, runBackup } from '../src/scheduler.js';
import { DAY_MS } from '../src/time.js';

const T = Date.UTC(2026, 11, 21, 5, 0); // 10:00 Toshkent
const TOMORROW_9 = T + DAY_MS - 3600_000;

test('eslatma: so\'z bor bo\'lsa yuboriladi, bo\'lmasa yo\'q; bloklaganda o\'chadi', async () => {
  const db = openDb(':memory:');
  repo.ensureUser(db, { id: 1, first_name: 'A' }, T);
  repo.ensureUser(db, { id: 2, first_name: 'B' }, T); // so'zi yo'q
  repo.ensureUser(db, { id: 3, first_name: 'C' }, T); // bloklagan
  repo.addCards(db, 1, [{ word: 'a', translation: 'b' }], null, T);
  repo.addCards(db, 3, [{ word: 'a', translation: 'b' }], null, T);
  const sent = [];
  const api = {
    async sendMessage(chatId, text) {
      if (chatId === 3) {
        throw new GrammyError('blocked', { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendMessage', {});
      }
      sent.push({ chatId, text });
    },
  };
  assert.equal(await sendReminders(db, api, TOMORROW_9), 1);
  assert.deepEqual(sent.map((s) => s.chatId), [1]);
  assert.match(sent[0].text, /yangi: 1/);
  assert.equal(repo.getUser(db, 3).remind_enabled, 0);
  assert.equal(await sendReminders(db, api, TOMORROW_9 + 60_000), 0); // bugun qayta yo'q
});

test('backup: fayl yaratiladi, kuniga bitta, eskilari o\'chadi', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-bk-'));
  const dbFile = path.join(dir, 'vocab.db');
  const db = openDb(dbFile);
  repo.ensureUser(db, { id: 1, first_name: 'A' }, T);
  const bdir = path.join(dir, 'backups');
  fs.mkdirSync(bdir);
  fs.writeFileSync(path.join(bdir, 'vocab-2026-11-01.db'), 'old');
  fs.writeFileSync(path.join(bdir, 'vocab-2026-12-20.db'), 'recent');

  const file = await runBackup(db, bdir, 14, T);
  assert.equal(path.basename(file), 'vocab-2026-12-21.db');
  assert.equal(await runBackup(db, bdir, 14, T + 3600_000), null);
  assert.deepEqual(fs.readdirSync(bdir).sort(), ['vocab-2026-12-20.db', 'vocab-2026-12-21.db']);

  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
  copy.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("eslatma: tarmoq xatosida keyingi daqiqada qayta uriniladi, chegaradan keyin to'xtaydi", async () => {
  const { REMIND_MAX_TRIES } = await import('../src/scheduler.js');
  const db = openDb(':memory:');
  repo.ensureUser(db, { id: 21, first_name: 'N' }, T);
  repo.ensureUser(db, { id: 22, first_name: 'M' }, T);
  repo.addCards(db, 21, [{ word: 'a', translation: 'b' }], null, T);
  repo.addCards(db, 22, [{ word: 'a', translation: 'b' }], null, T);
  let down = true;
  const sent = [];
  const api = {
    async sendMessage(chatId) {
      if (down || chatId === 22) throw new Error("Network request for 'sendMessage' failed!");
      sent.push(chatId);
    },
  };
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(await sendReminders(db, api, TOMORROW_9), 0);
    down = false;
    assert.equal(await sendReminders(db, api, TOMORROW_9 + 60_000), 1); // 21 ga yetdi
    assert.deepEqual(sent, [21]);
    for (let i = 2; i < REMIND_MAX_TRIES + 3; i++) await sendReminders(db, api, TOMORROW_9 + i * 60_000);
    assert.deepEqual(sent, [21]); // ikki marta yuborilmaydi
    // 22 uchun urinishlar tugadi — bugun boshqa urinmaydi
    assert.equal(repo.usersToRemind(db, TOMORROW_9 + 30 * 60_000).length, 0);
  } finally {
    console.error = err;
  }
});
