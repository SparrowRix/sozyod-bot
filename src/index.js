import { InlineKeyboard } from 'grammy';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createBot, COMMANDS } from './bot.js';
import { startScheduler } from './scheduler.js';
import { createWebServer } from './web.js';

const config = loadConfig();
const db = openDb(config.dbPath);
const bot = createBot(db, config);
const stopScheduler = startScheduler(db, bot.api, config);

// Mini App: statik fayllar + API. Konteyner ichida; tashqariga Caddy orqali chiqadi.
const web = createWebServer(db, config, {
  botUsername: () => (bot.isInited() ? bot.botInfo.username : null),
  // Kuzatuv xabarlari. false — yetib bormadi (masalan, foydalanuvchi botni bloklagan).
  notify: async (userId, text, withButton) => {
    try {
      const kb = withButton && config.webappUrl ? new InlineKeyboard().webApp('▶️ Ochish', config.webappUrl) : undefined;
      await bot.api.sendMessage(userId, text, { reply_markup: kb }, AbortSignal.timeout(10_000));
      return true;
    } catch (e) {
      console.error('Xabar yuborilmadi', userId, e.message);
      return false;
    }
  },
});
web.listen(config.webPort, () => console.log(`Mini App server: :${config.webPort}${config.devUserId ? ' (DEV rejim!)' : ''}`));

const shutdown = async (sig) => {
  console.log(`${sig}: to'xtatilmoqda...`);
  stopScheduler();
  web.close();
  await bot.stop();
  db.close();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

// Konteyner endigina tarmoqqa ulanganda birinchi so'rov ba'zan yiqiladi — bir necha marta urinamiz.
async function retry(name, fn, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i === tries) console.error(`${name}:`, e.message);
      else await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}
await retry('setMyCommands', () => bot.api.setMyCommands(COMMANDS));
if (config.webappUrl) {
  await retry('setChatMenuButton', () =>
    bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: '📚 Ochish', web_app: { url: config.webappUrl } } }),
  );
}
console.log(`DB: ${config.dbPath}; adminlar: ${config.adminIds.size}; Mini App: ${config.webappUrl ?? "yo'q"}`);
// Long polling: bot uchun domen va webhook kerak emas.
await bot.start({
  drop_pending_updates: false,
  allowed_updates: ['message', 'callback_query'],
  onStart: (me) => console.log(`@${me.username} ishga tushdi (long polling)`),
});
