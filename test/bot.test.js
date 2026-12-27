// Bot oqimlari: Telegram API chaqiruvlari ushlab olinadi, tarmoq ishlatilmaydi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { createBot } from '../src/bot.js';
import { createGroup } from '../src/watch.js';
import { DAY_MS } from '../src/time.js';

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: 'Vocab',
  username: 'vocab_test_bot',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
};
const ADMIN = 900;
const USER = 500;
const T0 = Date.UTC(2026, 11, 21, 5, 0);

function harness({ files = {}, webappUrl } = {}) {
  const db = openDb(':memory:');
  let clock = T0;
  const bot = createBot(db, { token: 'TEST', adminIds: new Set([ADMIN]), webappUrl }, {
    botInfo: BOT_INFO,
    rand: () => 0.99,
    now: () => clock,
    fetchFile: async (p) => files[p],
  });
  const calls = [];
  let msgId = 100;
  bot.api.config.use(async (prev, method, payload) => {
    calls.push({ method, payload });
    let result = true;
    if (method === 'sendMessage') result = { message_id: ++msgId, date: 0, chat: { id: payload.chat_id, type: 'private' }, text: payload.text };
    if (method === 'getFile') result = { file_id: payload.file_id, file_unique_id: 'u', file_path: `docs/${payload.file_id}` };
    return { ok: true, result };
  });
  let updateId = 0;
  const from = (id) => ({ id, is_bot: false, first_name: `U${id}` });
  const chat = (id) => ({ id, type: 'private', first_name: `U${id}` });

  const h = {
    db,
    bot,
    calls,
    advance: (ms) => (clock += ms),
    async send(text, id = USER) {
      const message = { message_id: ++msgId, date: 0, chat: chat(id), from: from(id), text };
      const cmd = text.match(/^\/\w+/);
      if (cmd) message.entities = [{ type: 'bot_command', offset: 0, length: cmd[0].length }];
      calls.length = 0;
      await bot.handleUpdate({ update_id: ++updateId, message });
      return calls;
    },
    async doc(fileName, fileId, id = ADMIN, caption) {
      const message = {
        message_id: ++msgId,
        date: 0,
        chat: chat(id),
        from: from(id),
        document: { file_id: fileId, file_unique_id: fileId, file_name: fileName, file_size: 100 },
        ...(caption ? { caption } : {}),
      };
      calls.length = 0;
      await bot.handleUpdate({ update_id: ++updateId, message });
      return calls;
    },
    async press(data, id = USER) {
      calls.length = 0;
      await bot.handleUpdate({
        update_id: ++updateId,
        callback_query: {
          id: String(updateId),
          from: from(id),
          chat_instance: 'x',
          data,
          message: { message_id: 1, date: 0, chat: chat(id), text: '...' },
        },
      });
      return calls;
    },
    /** Oxirgi yuborilgan xabar matni. */
    lastText() {
      const c = [...calls].reverse().find((c) => c.method === 'sendMessage' || c.method === 'editMessageText');
      return c?.payload.text ?? '';
    },
    buttons(method = 'sendMessage') {
      const c = [...calls].reverse().find((c) => c.method === method);
      return (c?.payload.reply_markup?.inline_keyboard ?? []).flat();
    },
  };
  return h;
}

test('/start foydalanuvchini yaratadi va yordam ko\'rsatadi', async () => {
  const h = harness();
  await h.send('/start');
  assert.ok(repo.getUser(h.db, USER));
  assert.match(h.lastText(), /Leitner/);
});

test('guruh chatlari e\'tiborsiz qoldiriladi', async () => {
  const h = harness();
  await h.bot.handleUpdate({
    update_id: 1,
    message: { message_id: 1, date: 0, chat: { id: -5, type: 'group', title: 'g' }, from: { id: 1, is_bot: false, first_name: 'a' }, text: 'a - b' },
  });
  assert.equal(h.calls.length, 0);
  assert.equal(repo.countUsers(h.db), 0);
});

test('matn bilan so\'z qo\'shish va ro\'yxat', async () => {
  const h = harness();
  await h.send('apple - olma\nbook - kitob\nnimadir');
  assert.match(h.lastText(), /Qo'shildi: 2/);
  assert.match(h.lastText(), /Tushunilmadi \(1\)/);
  await h.send('/add apple - olma');
  assert.match(h.lastText(), /Avvaldan bor: 1/);
  await h.send('/list');
  assert.match(h.lastText(), /apple<\/b> — olma/);
  await h.send('/del apple');
  assert.match(h.lastText(), /O'chirildi: 1/);
  await h.send('salom');
  assert.match(h.lastText(), /So'z qo'shish uchun/);
});

test('kartochka oqimi: ko\'rsatish -> bildim -> keyingi quti', async () => {
  const h = harness();
  await h.send('apple - olma');
  await h.send('/review');
  assert.match(h.lastText(), /apple/);
  assert.match(h.lastText(), /yangi so'z/);
  const show = h.buttons()[0].callback_data;
  assert.match(show, /^s:1$/);
  await h.press(show);
  assert.match(h.lastText(), /olma/);
  const knew = h.buttons('editMessageText').find((b) => b.text.includes('Bildim')).callback_data;
  await h.press(knew);
  assert.match(h.calls.find((c) => c.method === 'editMessageText').payload.text, /1-quti — ertaga/);
  assert.match(h.lastText(), /Sessiya tugadi/);
  assert.equal(repo.newCards(h.db, USER, 10).length, 0);
  // eski tugma qayta bosilsa — hech narsa bo'lmaydi
  await h.press(knew);
  assert.deepEqual(h.calls.map((c) => c.method), ['answerCallbackQuery']);
});

test('yozish rejimi: to\'g\'ri, kichik xato va noto\'g\'ri javoblar', async () => {
  const h = harness();
  await h.send('apple - olma\nbook - kitob\ncat - mushuk');
  // Hammasini bir marta o'rganamiz (yangi so'z — kartochka)
  await h.send('/review');
  for (let i = 0; i < 3; i++) {
    await h.press(h.buttons()[0].callback_data);
    await h.press(h.buttons('editMessageText').find((b) => b.text.includes('Bildim')).callback_data);
  }
  await h.press('set:mode:type');
  assert.equal(repo.getUser(h.db, USER).mode, 'type');

  h.advance(DAY_MS);
  await h.send('/review');
  assert.match(h.lastText(), /Chet tilida yozing/);
  const word = h.lastText().match(/<b>(\w+)<\/b>/)[1];
  const answers = { olma: 'apple', kitob: 'book', mushuk: 'cat' };
  assert.ok(answers[word]); // tarjima ko'rsatiladi, so'zning o'zi emas
  assert.doesNotMatch(h.lastText(), /apple|book|cat/);
  await h.send(answers[word]);
  assert.match(h.calls[0].payload.text, /✅ To'g'ri/);
  assert.match(h.calls[0].payload.text, /2-quti/);

  const w2 = h.lastText().match(/<b>(\w+)<\/b>/)[1];
  const typo = { olma: 'aple', kitob: 'bok', mushuk: 'cat' }[w2];
  await h.send(typo);
  assert.match(h.calls[0].payload.text, /✅ To'g'ri/);
  if (w2 !== 'mushuk') assert.match(h.calls[0].payload.text, /kichik xato/);

  await h.send('bilmayman');
  assert.match(h.calls[0].payload.text, /❌ Xato/);
  assert.match(h.calls[0].payload.text, /1-quti/);
  // Xato so'z takror so'raladi
  assert.match(h.lastText(), /takror/);
  await h.press(h.buttons()[0].callback_data); // Bilmayman
  assert.match(h.lastText(), /Sessiya tugadi/);
});

test('4 variant: xato tanlov', async () => {
  const h = harness();
  await h.send('a1 - bir\na2 - ikki\na3 - uch\na4 - tort');
  await h.send('/review');
  for (let i = 0; i < 4; i++) {
    await h.press(h.buttons()[0].callback_data);
    await h.press(h.buttons('editMessageText').find((b) => b.text.includes('Bildim')).callback_data);
  }
  await h.press('set:mode:choice');
  h.advance(DAY_MS);
  await h.send('/review');
  const btns = h.buttons();
  assert.equal(btns.length, 4);
  const word = h.lastText().match(/<b>(\w+)<\/b>/)[1];
  const right = { a1: 'bir', a2: 'ikki', a3: 'uch', a4: 'tort' }[word];
  const wrongBtn = btns.find((b) => b.text !== right);
  await h.press(wrongBtn.callback_data);
  const edit = h.calls.find((c) => c.method === 'editMessageText').payload.text;
  assert.match(edit, /❌ Xato/);
  assert.match(edit, new RegExp(`Siz tanladingiz: ${wrongBtn.text}`));
  await h.send('/stop');
  assert.match(h.lastText(), /Xato: 1/);
});

test('sessiyada so\'z bo\'lmasa — tushunarli xabar', async () => {
  const h = harness();
  await h.send('/review');
  assert.match(h.lastText(), /hali so'z yo'q/);
  await h.send('x1 - y1');
  await h.press('set:new:5');
  repo.updateUser(h.db, USER, { new_per_day: 0 });
  await h.send('/review');
  assert.match(h.lastText(), /limiti tugadi/);
});

test('admin to\'plam yuklaydi, foydalanuvchi obuna bo\'ladi', async () => {
  const h = harness({ files: { 'docs/F1': '# Hayvonlar\n## Oddiy hayvonlar\ncat - mushuk\ndog - it\n' } });
  await h.doc('animals.txt', 'F1', USER);
  assert.match(h.lastText(), /matn ko'rinishida/); // admin emas
  await h.doc('animals.txt', 'F1');
  assert.match(h.lastText(), /«Hayvonlar» yaratildi: \+2/);
  await h.send('/decks');
  assert.match(h.lastText(), /Hayvonlar<\/b> — 2 so'z/);
  const sub = h.buttons()[0].callback_data;
  assert.match(sub, /^d:s:\d+$/);
  await h.press(sub);
  assert.equal(repo.countCards(h.db, USER), 2);
  assert.match(h.calls[0].payload.text, /2 ta so'z qo'shildi/);
  await h.press(sub.replace(':s:', ':u:'));
  assert.equal(repo.countCards(h.db, USER), 0);

  await h.send('/deldeck Hayvonlar', USER);
  assert.equal(h.calls.length, 0); // admin emas — javob yo'q
  await h.send('/deldeck hayvonlar', ADMIN);
  assert.match(h.lastText(), /o'chirildi/);
});

test('statistika va sozlamalar', async () => {
  const h = harness();
  await h.send('/stats');
  assert.match(h.lastText(), /So'zlar: 0/);
  await h.send('/time 7:15');
  assert.match(h.lastText(), /07:15/);
  assert.equal(repo.getUser(h.db, USER).remind_time, '07:15');
  await h.send('/time 25:00');
  assert.match(h.lastText(), /\/time 08:30/);
  await h.press('set:rem:0');
  assert.equal(repo.getUser(h.db, USER).remind_enabled, 0);
  await h.send('/settings');
  assert.match(h.lastText(), /Eslatma: <b>o'chiq/);
});

test('TOG: chatda kartochkada obraz va garmonizatsiya ko\'rinadi', async () => {
  const h = harness();
  await h.send("apple - olma | qip-qizil olma | «ep-pl»");
  assert.match(h.lastText(), /Qo'shildi: 1/);
  await h.send("apple - olma | yashil olma");
  assert.match(h.lastText(), /yangilandi: 1/);
  await h.send('/review');
  await h.press(h.buttons()[0].callback_data);
  assert.match(h.lastText(), /🖼 <i>yashil olma<\/i>/);
  assert.match(h.lastText(), /🎵 <i>«ep-pl»<\/i>/);
  await h.send('/list');
  assert.match(h.lastText(), /olma 💡/);
});

test('taklif havolasi: Mini App tugmasi, eskirgan kod va HTML belgilar', async () => {
  const h = harness({ webappUrl: 'https://app.test' });
  await h.send('/start', ADMIN);
  const g = createGroup(h.db, ADMIN, 'class', '5<B>');
  await h.send(`/start j_${g.code}`);
  assert.match(h.lastText(), /U900/);
  assert.match(h.lastText(), /5&lt;B&gt;/);
  assert.equal(h.buttons()[0].web_app.url, `https://app.test/?join=${g.code}`);
  await h.send('/start j_yoq');
  assert.match(h.lastText(), /eskirgan/);
  assert.ok(repo.getUser(h.db, USER).last_seen > 0);
});
