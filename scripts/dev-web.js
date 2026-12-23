// Faqat lokal: Mini App'ni brauzerda Telegram'siz ko'rish (bot ishga tushmaydi).
// npm run dev:web  ->  http://localhost:8090
import { openDb } from '../src/db.js';
import * as repo from '../src/repo.js';
import { createWebServer } from '../src/web.js';

const DEV_ID = 1;
const db = openDb(process.env.DB_PATH || './data/dev.db');
repo.ensureUser(db, { id: DEV_ID, first_name: 'Dev' });
if (!repo.listDecks(db, DEV_ID).length) {
  repo.upsertDeck(db, {
    name: 'Namuna: hayvonlar',
    description: 'Sinov uchun',
    pairs: [
      { word: 'cat', translation: 'mushuk' },
      { word: 'dog', translation: 'it' },
      { word: 'horse', translation: 'ot' },
      { word: 'bird', translation: 'qush' },
      { word: 'cow', translation: 'sigir' },
    ],
  });
}
const port = Number(process.env.WEB_PORT || 8090);
createWebServer(db, { token: 'dev', adminIds: new Set([DEV_ID]), devUserId: DEV_ID }).listen(port, '127.0.0.1', () =>
  console.log(`Dev Mini App: http://localhost:${port}`),
);
