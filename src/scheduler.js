// Har daqiqada: eslatmalar va tungi backup.
import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';
import { InlineKeyboard, InputFile, GrammyError } from 'grammy';
import * as repo from './repo.js';
import { localDate, localTime, DAY_MS } from './time.js';

/** Eslatma yuborish. @returns {number} yuborilganlar soni */
/** Tarmoq xatosida eslatma keyingi daqiqalarda qayta yuboriladi (kuniga shuncha urinish). */
export const REMIND_MAX_TRIES = 10;
const remindTries = new Map(); // userId -> {date, n}

export async function sendReminders(db, api, now = Date.now(), webappUrl = null) {
  let sent = 0;
  const today = localDate(now);
  for (const user of repo.usersToRemind(db, now)) {
    const due = repo.countDue(db, user.id, now);
    const fresh = repo.countNewAvailable(db, user, now);
    if (due + fresh === 0) {
      repo.markReminded(db, user.id, now);
      continue;
    }
    const parts = [];
    if (due) parts.push(`takrorlash: ${due}`);
    if (fresh) parts.push(`yangi: ${fresh}`);
    try {
      await api.sendMessage(user.id, `🔔 So'z yodlash vaqti! (${parts.join(', ')})`, {
        reply_markup: webappUrl
          ? new InlineKeyboard().webApp('▶️ Ochish', webappUrl).text('💬 Chatda', 'r:start')
          : new InlineKeyboard().text('▶️ Boshlash', 'r:start'),
      });
      sent++;
      repo.markReminded(db, user.id, now);
      remindTries.delete(user.id);
    } catch (e) {
      if (e instanceof GrammyError) {
        // Telegram rad etdi — qayta urinish foydasiz. Botni bloklaganga boshqa yubormaymiz.
        repo.markReminded(db, user.id, now);
        if (e.error_code === 403) repo.updateUser(db, user.id, { remind_enabled: 0 });
        else console.error('Eslatma yuborilmadi', user.id, e.message);
        continue;
      }
      // Tarmoq xatosi: belgilamaymiz — keyingi daqiqada yana urinib ko'riladi.
      const prev = remindTries.get(user.id);
      const n = (prev?.date === today ? prev.n : 0) + 1;
      remindTries.set(user.id, { date: today, n });
      if (n >= REMIND_MAX_TRIES) {
        repo.markReminded(db, user.id, now);
        remindTries.delete(user.id);
        console.error(`Eslatma yuborilmadi (${n} urinish), bugun to'xtatildi`, user.id, e.message);
      } else {
        console.error(`Eslatma yuborilmadi (${n}-urinish), qayta uriniladi`, user.id, e.message);
      }
    }
  }
  return sent;
}

/**
 * SQLite backup: <dir>/vocab-YYYY-MM-DD.db, keepDays kundan eskilari o'chadi.
 * @returns {string|null} yaratilgan fayl (bugungi bo'lsa — null)
 */
export async function runBackup(db, dir, keepDays, now = Date.now()) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `vocab-${localDate(now)}.db`);
  if (fs.existsSync(file)) return null;
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  await backup(db, tmp);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^vocab-(\d{4}-\d{2}-\d{2})\.db$/);
    if (m && now - Date.parse(m[1] + 'T00:00:00Z') > keepDays * DAY_MS) fs.rmSync(path.join(dir, f));
  }
  return file;
}

export function startScheduler(db, api, config) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await sendReminders(db, api, Date.now(), config.webappUrl);
      if (localTime() >= config.backupTime) {
        const file = await runBackup(db, config.backupDir, config.backupKeepDays);
        if (file) {
          console.log('Backup:', file);
          if (config.backupChatId) {
            await api
              .sendDocument(config.backupChatId, new InputFile(file), {
                caption: 'Vocab bot: zaxira nusxa',
                disable_notification: true,
              })
              .catch((e) => console.error('Backup Telegram\'ga yuborilmadi:', e.message));
          }
        }
      }
    } catch (e) {
      console.error('Scheduler xatosi:', e.message);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  setTimeout(tick, 5_000);
  return () => clearInterval(timer);
}
