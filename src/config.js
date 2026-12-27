import path from 'node:path';

export function loadConfig(env = process.env) {
  const token = (env.BOT_TOKEN || '').trim();
  if (!token) throw new Error('BOT_TOKEN berilmagan (.env faylini tekshiring)');
  const dbPath = env.DB_PATH || './data/vocab.db';
  return {
    token,
    adminIds: new Set(
      String(env.ADMIN_IDS || '')
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(Number)
        .filter(Number.isFinite),
    ),
    dbPath,
    backupDir: env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups'),
    backupTime: env.BACKUP_TIME || '03:00',
    backupKeepDays: Number(env.BACKUP_KEEP_DAYS || 14),
    backupChatId: env.BACKUP_CHAT_ID ? Number(env.BACKUP_CHAT_ID) : null,
    // Mini App: HTTPS manzil (masalan https://vocab.tripster-tour.uz). Bo'lmasa — faqat chat rejimi.
    webappUrl: (env.WEBAPP_URL || '').trim().replace(/\/+$/, '') || null,
    webPort: Number(env.WEB_PORT || 8080),
    // Faqat lokal ishlab chiqish: brauzerda Telegram'siz ochish. Serverda BERILMAYDI.
    devUserId: env.DEV_USER_ID ? Number(env.DEV_USER_ID) : null,
  };
}
