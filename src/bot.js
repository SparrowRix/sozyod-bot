// Telegram bilan ishlash (grammY). Mantiq repo.js / review.js da.
import { Bot, InlineKeyboard, GrammyError } from 'grammy';
import * as repo from './repo.js';
import { ReviewSession, checkWord } from './review.js';
import { parseLines, parseDeckFile } from './parse.js';
import { parseTime, dayStartAfter } from './time.js';
import { findInvite } from './watch.js';
import { INTERVAL_DAYS, MASTERED_BOX } from './leitner.js';

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const MODE_NAMES = {
  card: 'Kartochka',
  choice: '4 variant',
  type: 'So\'zni yozish',
  mixed: 'Aralash',
};
const LIST_PAGE = 30;
const MAX_DECK_FILE = 1024 * 1024;

export const HELP = `<b>So'z yodlash boti</b> — Leitner usulida takrorlash.

<b>So'z qo'shish</b>
Shunchaki yozing: <code>apple - olma</code>
Bir xabarda bir nechta qator bo'lishi mumkin. Ajratgich: « - », « = » yoki tab.
Bir nechta tarjima: <code>big - katta, ulkan</code>
<b>TOG usuli</b> (ixtiyoriy): <code>so'z - tarjima | obraz | garmonizatsiya</code>
Masalan: <code>apple - olma | qip-qizil olma | «ep-pl»: olmani epchillik bilan plastikka o'radim</code>

<b>Buyruqlar</b>
/review — takrorlashni boshlash
/decks — tayyor to'plamlar
/list — mening so'zlarim
/del <i>so'z</i> — so'zni o'chirish
/stats — statistika
/settings — test turi, kunlik limit, eslatma
/time <i>08:30</i> — eslatma vaqti (Toshkent)
/stop — sessiyani to'xtatish

<b>Qanday ishlaydi</b>
5 ta quti: 1, 2, 4, 8, 16 kun. To'g'ri javob — so'z keyingi qutiga o'tadi, xato — 1-qutiga qaytadi.
5-qutidan keyin so'z «o'zlashtirilgan» hisoblanadi va 30 kunda bir so'raladi.

<b>Ota-ona va ustozlar</b>
Ilovada: Sozlamalar → «Ota-ona yoki ustozman». Farzand yoki o'quvchi natijasi uning roziligi bilan ko'rinadi.`;

const ADMIN_HELP = `<b>Admin</b>
To'plam yuklash: .txt yoki .csv fayl yuboring.
Fayl ichida: birinchi qator <code># To'plam nomi</code>, ixtiyoriy <code>## tavsif</code>, keyin har qatorda <code>so'z - tarjima</code> yoki <code>so'z - tarjima | obraz | garmonizatsiya</code>.
Shu nomli to'plam bo'lsa — yangi so'zlar qo'shiladi (obunachilarga ham).
/deldeck <i>nomi</i> — to'plamni o'chirish
/users — foydalanuvchilar soni`;

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{token:string, adminIds:Set<number>}} config
 * @param {{botInfo?:object, rand?:()=>number, now?:()=>number, fetchFile?:(path:string)=>Promise<string>}} opts
 */
export function createBot(db, config, opts = {}) {
  const bot = new Bot(config.token, opts.botInfo ? { botInfo: opts.botInfo } : undefined);
  const rand = opts.rand ?? Math.random;
  const now = opts.now ?? Date.now;
  const sessions = new Map(); // userId -> ReviewSession
  const isAdmin = (id) => config.adminIds.has(id);

  const fetchFile =
    opts.fetchFile ??
    (async (filePath) => {
      const res = await fetch(`https://api.telegram.org/file/bot${config.token}/${filePath}`);
      if (!res.ok) throw new Error(`fayl yuklanmadi: ${res.status}`);
      return res.text();
    });

  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return; // faqat shaxsiy chat
    if (ctx.from) {
      ctx.user = repo.ensureUser(db, ctx.from, now());
      repo.touchUser(db, ctx.from.id, now());
    }
    await next();
  });

  // ---------- Takrorlash ----------

  async function sendQuestion(ctx, s) {
    const user = repo.getUser(db, s.userId);
    const q = s.next(db, user.mode, rand);
    if (!q) return finishSession(ctx, s);
    const head = `<i>${s.pos}/${s.size}</i>${q.isNew ? '  🆕 yangi so\'z' : ''}${q.practice ? '  🔁 takror' : ''}`;
    const word = `<b>${esc(q.card.word)}</b>`;
    if (q.mode === 'card') {
      const kb = new InlineKeyboard().text('👁 Javobni ko\'rsatish', `s:${q.seq}`);
      await ctx.reply(`${head}\n\n${word}\n\nTarjimasini eslang.`, { parse_mode: 'HTML', reply_markup: kb });
    } else if (q.mode === 'choice') {
      const kb = new InlineKeyboard();
      q.options.forEach((o, i) => kb.text(o.length > 60 ? o.slice(0, 57) + '…' : o, `c:${q.seq}:${i}`).row());
      await ctx.reply(`${head}\n\n${word}\n\nTo'g'ri tarjimani tanlang:`, { parse_mode: 'HTML', reply_markup: kb });
    } else {
      const kb = new InlineKeyboard().text('🤷 Bilmayman', `t:${q.seq}`);
      await ctx.reply(`${head}\n\n<b>${esc(q.card.translation)}</b>\n\nChet tilida yozing:`, { parse_mode: 'HTML', reply_markup: kb });
    }
  }

  async function finishSession(ctx, s) {
    sessions.delete(s.userId);
    const tomorrow = repo.countDue(db, s.userId, dayStartAfter(now(), 1));
    const st = repo.stats(db, s.userId, now());
    let text = s.ok + s.wrong
      ? `🎉 Sessiya tugadi!\n✅ To'g'ri: ${s.ok}\n❌ Xato: ${s.wrong}\n🔥 Ketma-ket kunlar: ${st.streak}`
      : 'Hozircha takrorlanadigan so\'z yo\'q.';
    const more = st.due + st.newAvailable;
    if (more > 0) {
      text += `\n\nYana ${more} ta so'z tayyor.`;
      return ctx.reply(text, { reply_markup: new InlineKeyboard().text('▶️ Davom etish', 'r:start') });
    }
    if (tomorrow > 0) text += `\n\nErtaga takrorlash uchun: ${tomorrow} ta so'z.`;
    else if (st.total === 0) text += '\n\nSo\'z qo\'shing (masalan: <code>apple - olma</code>) yoki /decks dan to\'plam tanlang.';
    return ctx.reply(text, { parse_mode: 'HTML' });
  }

  async function startReview(ctx) {
    const s = ReviewSession.start(db, ctx.user, now());
    if (s.size === 0) {
      const total = repo.countCards(db, ctx.user.id);
      if (total === 0) {
        return ctx.reply(
          'Sizda hali so\'z yo\'q. So\'z yuboring (masalan: <code>apple - olma</code>) yoki /decks dan to\'plam tanlang.',
          { parse_mode: 'HTML' },
        );
      }
      const left = repo.newQuotaLeft(ctx.user, now());
      return ctx.reply(
        left === 0
          ? '✅ Bugungi reja bajarildi! Yangi so\'zlar limiti tugadi (/settings da o\'zgartirish mumkin). Ertaga davom etamiz.'
          : '✅ Hozircha takrorlanadigan so\'z yo\'q. Ertaga davom etamiz!',
      );
    }
    sessions.set(ctx.user.id, s);
    return sendQuestion(ctx, s);
  }

  /** Callback'dagi seq joriy savolga tegishli ekanini tekshirish. */
  function currentFor(ctx, seq) {
    const s = sessions.get(ctx.from.id);
    if (!s || !s.current || s.current.seq !== Number(seq)) return null;
    return s;
  }

  async function afterAnswer(ctx, s, correct, extra = '') {
    const { question: q, state } = s.answer(db, correct, now());
    let text = `<b>${esc(q.card.word)}</b> — ${esc(q.card.translation)}${notesText(q.card)}\n\n${correct ? '✅ To\'g\'ri' : '❌ Xato'}${extra}`;
    if (state) text += `\n<i>${boxText(state.box)}</i>`;
    return text;
  }

  bot.command(['review', 'r'], startReview);
  bot.callbackQuery('r:start', async (ctx) => {
    await ctx.answerCallbackQuery();
    return startReview(ctx);
  });

  bot.command('stop', async (ctx) => {
    const s = sessions.get(ctx.user.id);
    if (!s) return ctx.reply('Faol sessiya yo\'q. Boshlash: /review');
    return finishSession(ctx, s);
  });

  bot.callbackQuery(/^s:(\d+)$/, async (ctx) => {
    const s = currentFor(ctx, ctx.match[1]);
    await ctx.answerCallbackQuery();
    if (!s) return;
    const q = s.current;
    const kb = new InlineKeyboard().text('✅ Bildim', `k:${q.seq}:1`).text('❌ Bilmadim', `k:${q.seq}:0`);
    await ctx.editMessageText(`<b>${esc(q.card.word)}</b> — ${esc(q.card.translation)}${notesText(q.card)}\n\nEslay oldingizmi?`, {
      parse_mode: 'HTML',
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^k:(\d+):([01])$/, async (ctx) => {
    const s = currentFor(ctx, ctx.match[1]);
    await ctx.answerCallbackQuery();
    if (!s) return;
    const text = await afterAnswer(ctx, s, ctx.match[2] === '1');
    await ctx.editMessageText(text, { parse_mode: 'HTML' });
    return sendQuestion(ctx, s);
  });

  bot.callbackQuery(/^c:(\d+):(\d)$/, async (ctx) => {
    const s = currentFor(ctx, ctx.match[1]);
    if (!s) return ctx.answerCallbackQuery();
    const q = s.current;
    const chosen = Number(ctx.match[2]);
    const correct = chosen === q.correctIndex;
    await ctx.answerCallbackQuery(correct ? '✅' : '❌');
    const extra = correct ? '' : `\nSiz tanladingiz: ${esc(q.options[chosen] ?? '')}`;
    await ctx.editMessageText(await afterAnswer(ctx, s, correct, extra), { parse_mode: 'HTML' });
    return sendQuestion(ctx, s);
  });

  bot.callbackQuery(/^t:(\d+)$/, async (ctx) => {
    const s = currentFor(ctx, ctx.match[1]);
    await ctx.answerCallbackQuery();
    if (!s) return;
    await ctx.editMessageText(await afterAnswer(ctx, s, false), { parse_mode: 'HTML' });
    return sendQuestion(ctx, s);
  });

  // ---------- So'zlar ----------

  async function addFromText(ctx, text) {
    const { pairs, bad } = parseLines(text);
    if (!pairs.length) {
      return ctx.reply('So\'z topilmadi. Format: <code>apple - olma</code> (har qatorda bittadan).', {
        parse_mode: 'HTML',
      });
    }
    const { added, skipped, updated } = repo.addCards(db, ctx.user.id, pairs, null, now());
    let msg = `➕ Qo'shildi: ${added}`;
    if (updated) msg += `\n✏️ Obraz/garmonizatsiya yangilandi: ${updated}`;
    if (skipped) msg += `\n↩️ Avvaldan bor: ${skipped}`;
    if (bad.length) msg += `\n⚠️ Tushunilmadi (${bad.length}): ${esc(bad.slice(0, 5).join(' | '))}`;
    const kb = added ? new InlineKeyboard().text('▶️ O\'rganishni boshlash', 'r:start') : undefined;
    return ctx.reply(msg, { reply_markup: kb });
  }

  bot.command('add', async (ctx) => {
    const text = ctx.match?.trim();
    if (text) return addFromText(ctx, text);
    return ctx.reply('So\'zlarni yuboring, har qatorda bittadan:\n<code>apple - olma\nbook - kitob</code>', {
      parse_mode: 'HTML',
    });
  });

  async function showList(ctx, page, edit = false) {
    const total = repo.countCards(db, ctx.user.id);
    if (!total) return ctx.reply('Ro\'yxat bo\'sh. So\'z yuboring: <code>apple - olma</code>', { parse_mode: 'HTML' });
    const pages = Math.ceil(total / LIST_PAGE);
    page = Math.min(Math.max(page, 0), pages - 1);
    const rows = repo.listCards(db, ctx.user.id, page * LIST_PAGE, LIST_PAGE);
    const lines = rows.map((c) => `${boxIcon(c.box)} <b>${esc(c.word)}</b> — ${esc(c.translation)}${c.imagery || c.mnemonic ? ' 💡' : ''}`);
    const text = `📚 So'zlaringiz: ${total} (${page + 1}/${pages})\n\n${lines.join('\n')}\n\n🆕 yangi · 1️⃣–5️⃣ quti · ⭐ o'zlashtirilgan\nO'chirish: /del <i>so'z</i>`;
    const kb = new InlineKeyboard();
    if (page > 0) kb.text('⬅️', `l:${page - 1}`);
    if (page < pages - 1) kb.text('➡️', `l:${page + 1}`);
    const extra = { parse_mode: 'HTML', reply_markup: kb };
    return edit ? ctx.editMessageText(text, extra) : ctx.reply(text, extra);
  }

  bot.command('list', (ctx) => showList(ctx, Number(ctx.match) - 1 || 0));
  bot.callbackQuery(/^l:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showList(ctx, Number(ctx.match[1]), true);
  });

  bot.command('del', async (ctx) => {
    const word = ctx.match?.trim();
    if (!word) return ctx.reply('Qaysi so\'zni? Masalan: <code>/del apple</code>', { parse_mode: 'HTML' });
    const n = repo.deleteCards(db, ctx.user.id, word);
    return ctx.reply(n ? `🗑 O'chirildi: ${n}` : 'Bunday so\'z topilmadi.');
  });

  // ---------- To'plamlar ----------

  function decksView(userId) {
    const decks = repo.listDecks(db, userId);
    if (!decks.length) return { text: 'Hozircha tayyor to\'plam yo\'q.' };
    const kb = new InlineKeyboard();
    const lines = decks.map((d) => {
      kb.text(`${d.subscribed ? '➖' : '➕'} ${d.name}`, `d:${d.subscribed ? 'u' : 's'}:${d.id}`).row();
      return `${d.subscribed ? '✅' : '▫️'} <b>${esc(d.name)}</b> — ${d.level && d.category === 'topic' ? `${d.level}, ` : ''}${d.words} so'z${d.description && decks.length <= 15 ? `\n   <i>${esc(d.description)}</i>` : ''}`;
    });
    return {
      text: `📦 Tayyor to'plamlar\n\n${lines.join('\n')}\n\n➕ — qo'shish, ➖ — olib tashlash (o'rganilayotgan so'zlar qoladi).`,
      kb,
    };
  }

  bot.command('decks', (ctx) => {
    const v = decksView(ctx.user.id);
    return ctx.reply(v.text, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.callbackQuery(/^d:([su]):(\d+)$/, async (ctx) => {
    const deckId = Number(ctx.match[2]);
    const deck = repo.getDeck(db, deckId);
    if (!deck) return ctx.answerCallbackQuery('To\'plam topilmadi');
    if (ctx.match[1] === 's') {
      const n = repo.subscribe(db, ctx.user.id, deckId, now());
      await ctx.answerCallbackQuery(`➕ ${n} ta so'z qo'shildi`);
    } else {
      const n = repo.unsubscribe(db, ctx.user.id, deckId);
      await ctx.answerCallbackQuery(`➖ ${n} ta yangi so'z olib tashlandi`);
    }
    const v = decksView(ctx.user.id);
    return ctx.editMessageText(v.text, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  // Admin: to'plam faylini yuklash
  bot.on('message:document', async (ctx) => {
    if (!isAdmin(ctx.user.id)) return ctx.reply('So\'zlarni matn ko\'rinishida yuboring: <code>apple - olma</code>', { parse_mode: 'HTML' });
    const doc = ctx.message.document;
    if (!/\.(txt|csv)$/i.test(doc.file_name || '')) return ctx.reply('Faqat .txt yoki .csv fayl.');
    if (doc.file_size > MAX_DECK_FILE) return ctx.reply('Fayl juda katta (1 MB gacha).');
    const file = await ctx.getFile();
    const text = await fetchFile(file.file_path);
    const fallback = (doc.file_name || 'To\'plam').replace(/\.(txt|csv)$/i, '');
    const deck = parseDeckFile(text, ctx.message.caption?.trim() || fallback);
    if (!deck.pairs.length) return ctx.reply('Faylda so\'z topilmadi.');
    const r = repo.upsertDeck(db, deck, now());
    let msg = `📦 «${esc(deck.name)}» ${r.created ? 'yaratildi' : 'yangilandi'}: +${r.added} so'z.`;
    if (deck.bad.length) msg += `\n⚠️ Tushunilmagan qatorlar: ${deck.bad.length} (${esc(deck.bad.slice(0, 3).join(' | '))})`;
    return ctx.reply(msg, { parse_mode: 'HTML' });
  });

  bot.command('deldeck', async (ctx) => {
    if (!isAdmin(ctx.user.id)) return;
    const deck = repo.findDeckByName(db, ctx.match || '');
    if (!deck) return ctx.reply('To\'plam topilmadi.');
    repo.deleteDeck(db, deck.id);
    return ctx.reply(`🗑 «${deck.name}» o'chirildi.`);
  });

  bot.command('users', (ctx) => {
    if (!isAdmin(ctx.user.id)) return;
    return ctx.reply(`👥 Foydalanuvchilar: ${repo.countUsers(db)}`);
  });

  // ---------- Statistika ----------

  bot.command('stats', (ctx) => {
    const st = repo.stats(db, ctx.user.id, now());
    const pct = (a) => (a.pct === null ? '—' : `${a.pct}% (${a.ok}/${a.n})`);
    const b = st.boxes;
    const text = `📊 <b>Statistika</b>

So'zlar: ${st.total}
🆕 Yangi: ${b[0]}
1️⃣ ${b[1]} · 2️⃣ ${b[2]} · 3️⃣ ${b[3]} · 4️⃣ ${b[4]} · 5️⃣ ${b[5]}
⭐ O'zlashtirilgan: ${st.mastered}

⏰ Hozir takrorlash: ${st.due}, yangi: ${st.newAvailable}
🔥 Ketma-ket kunlar: ${st.streak}${st.studiedToday ? '' : ' (bugun hali shug\'ullanmadingiz)'}

🎯 Aniqlik
Bugun: ${pct(st.today)}
7 kun: ${pct(st.week)}
Jami: ${pct(st.all)}`;
    const kb = st.due + st.newAvailable ? new InlineKeyboard().text('▶️ Takrorlash', 'r:start') : undefined;
    return ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
  });

  // ---------- Sozlamalar ----------

  function settingsView(user) {
    const kb = new InlineKeyboard();
    for (const [m, name] of Object.entries(MODE_NAMES)) kb.text(`${user.mode === m ? '● ' : ''}${name}`, `set:mode:${m}`);
    kb.row();
    for (const n of [5, 10, 15, 20, 30]) kb.text(`${user.new_per_day === n ? '● ' : ''}${n}`, `set:new:${n}`);
    kb.row().text(user.remind_enabled ? '🔕 Eslatmani o\'chirish' : '🔔 Eslatmani yoqish', `set:rem:${user.remind_enabled ? 0 : 1}`);
    const text = `⚙️ <b>Sozlamalar</b>

Test turi: <b>${MODE_NAMES[user.mode]}</b>
Kuniga yangi so'zlar: <b>${user.new_per_day}</b>
Eslatma: <b>${user.remind_enabled ? user.remind_time + ' (Toshkent)' : 'o\'chiq'}</b>

1-qator — test turi, 2-qator — kunlik yangi so'zlar.
Vaqtni o'zgartirish: /time 08:30`;
    return { text, kb };
  }

  bot.command('settings', (ctx) => {
    const v = settingsView(ctx.user);
    return ctx.reply(v.text, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.callbackQuery(/^set:(mode|new|rem):(\w+)$/, async (ctx) => {
    const [, key, val] = ctx.match;
    if (key === 'mode' && MODE_NAMES[val]) repo.updateUser(db, ctx.user.id, { mode: val });
    if (key === 'new' && [5, 10, 15, 20, 30].includes(Number(val))) repo.updateUser(db, ctx.user.id, { new_per_day: Number(val) });
    if (key === 'rem') repo.updateUser(db, ctx.user.id, { remind_enabled: val === '1' ? 1 : 0 });
    await ctx.answerCallbackQuery('Saqlandi');
    const v = settingsView(repo.getUser(db, ctx.user.id));
    try {
      await ctx.editMessageText(v.text, { parse_mode: 'HTML', reply_markup: v.kb });
    } catch (e) {
      if (!(e instanceof GrammyError && /not modified/.test(e.description))) throw e;
    }
  });

  bot.command('time', (ctx) => {
    const t = parseTime(ctx.match || '');
    if (!t) return ctx.reply('Vaqtni shunday yozing: <code>/time 08:30</code>', { parse_mode: 'HTML' });
    repo.setRemindTime(db, ctx.user.id, t, now());
    return ctx.reply(`🔔 Eslatma har kuni ${t} da (Toshkent vaqti).`);
  });

  // ---------- Umumiy ----------

  /** Taklif havolasi: t.me/<bot>?start=j_<kod>. Rozilik Mini App'da so'raladi. */
  function showInvite(ctx, code) {
    const g = findInvite(db, code);
    if (!g) return ctx.reply('Bu taklif havolasi eskirgan yoki ishlatilgan. Yangisini so\'rang.');
    if (!config.webappUrl) return ctx.reply('Mini App sozlanmagan.');
    const who = esc(g.owner_name || (g.kind === 'child' ? 'Ota-onangiz' : 'Ustoz'));
    return ctx.reply(
      `<b>${who}</b> ${g.kind === 'child' ? 'natijalaringizni kuzatmoqchi' : `sizni «${esc(g.name)}» guruhiga taklif qildi`}.\nNimalar ko'rinishini o'qib, o'zingiz qaror qiling.`,
      { parse_mode: 'HTML', reply_markup: new InlineKeyboard().webApp('Taklifni ko\'rish', `${config.webappUrl}/?join=${g.code}`) },
    );
  }

  bot.command('start', (ctx) => {
    if (ctx.match?.startsWith('j_')) return showInvite(ctx, ctx.match.slice(2));
    const hi = `Salom, ${esc(ctx.from.first_name || '')}! 👋\n\n`;
    if (config.webappUrl) {
      return ctx.reply(
        `${hi}<b>So'z yodlash ilovasi</b> — so'z qo'shish, takrorlash, to'plamlar va statistika bir joyda.\nPastdagi tugmani yoki chap pastdagi «📚 Ochish» menyusini bosing.\n\nChat buyruqlari ham ishlaydi: /help`,
        { parse_mode: 'HTML', reply_markup: new InlineKeyboard().webApp('📚 Ilovani ochish', config.webappUrl) },
      );
    }
    return ctx.reply(`${hi}${HELP}`, { parse_mode: 'HTML' });
  });
  bot.command('app', (ctx) =>
    config.webappUrl
      ? ctx.reply('📚', { reply_markup: new InlineKeyboard().webApp('Ilovani ochish', config.webappUrl) })
      : ctx.reply('Mini App sozlanmagan.'),
  );
  bot.command('help', (ctx) =>
    ctx.reply(isAdmin(ctx.user.id) ? `${HELP}\n\n${ADMIN_HELP}` : HELP, { parse_mode: 'HTML' }),
  );

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) return ctx.reply('Noma\'lum buyruq. Yordam: /help');
    const s = sessions.get(ctx.user.id);
    if (s?.current?.mode === 'type') {
      const q = s.current;
      const res = checkWord(db, s.userId, q.card, text);
      const extra = {
        typo: '\n<i>(kichik xato bilan)</i>',
        synonym: `\n<i>(«${esc(text)}» ham to'g'ri)</i>`,
        wrong: `\nSiz yozdingiz: ${esc(text)}`,
      }[res] ?? '';
      await ctx.reply(await afterAnswer(ctx, s, res !== 'wrong', extra), { parse_mode: 'HTML' });
      return sendQuestion(ctx, s);
    }
    const { pairs } = parseLines(text);
    if (pairs.length) return addFromText(ctx, text);
    if (s?.current) return ctx.reply('Iltimos, yuqoridagi tugmalardan foydalaning yoki /stop.');
    return ctx.reply('So\'z qo\'shish uchun: <code>apple - olma</code>\nTakrorlash: /review · Yordam: /help', {
      parse_mode: 'HTML',
    });
  });

  bot.catch((err) => {
    console.error('Xato:', err.error?.message ?? err.message, 'update', err.ctx?.update?.update_id);
  });

  bot.sessions = sessions;
  return bot;
}

/** TOG usuli: obraz va garmonizatsiya (HTML). */
export function notesText(card) {
  let t = '';
  if (card.imagery) t += `\n🖼 <i>${esc(card.imagery)}</i>`;
  if (card.mnemonic) t += `\n🎵 <i>${esc(card.mnemonic)}</i>`;
  return t;
}

export function boxIcon(box) {
  return box === 0 ? '🆕' : box === MASTERED_BOX ? '⭐' : ['', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'][box];
}

export function boxText(box) {
  if (box === MASTERED_BOX) return `⭐ O'zlashtirilgan — ${INTERVAL_DAYS[box]} kundan keyin`;
  const d = INTERVAL_DAYS[box];
  return `${boxIcon(box)} ${box}-quti — ${d === 1 ? 'ertaga' : `${d} kundan keyin`}`;
}

export const COMMANDS = [
  { command: 'review', description: 'Takrorlashni boshlash' },
  { command: 'decks', description: 'Tayyor to\'plamlar' },
  { command: 'list', description: 'Mening so\'zlarim' },
  { command: 'stats', description: 'Statistika' },
  { command: 'settings', description: 'Sozlamalar' },
  { command: 'add', description: 'So\'z qo\'shish' },
  { command: 'help', description: 'Yordam' },
];
