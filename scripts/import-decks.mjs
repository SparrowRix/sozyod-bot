// To'plam fayllarini bazaga yuklash (Telegram'siz). Serverda konteyner ichida:
//   docker cp decks/. vocab-bot-bot-1:/tmp/decks
//   docker compose exec -T bot node --disable-warning=ExperimentalWarning --input-type=module - /tmp/decks < scripts/import-decks.mjs
// Shu nomli to'plam bo'lsa — faqat yangi so'zlar qo'shiladi (obunachilarga ham).
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '/app/src/db.js';
import { upsertDeck, fixTranslation } from '/app/src/repo.js';
import { parseDeckFile } from '/app/src/parse.js';

const dir = process.argv[2] || '/tmp/decks';
const db = openDb(process.env.DB_PATH || '/data/vocab.db');
// 2026-12-27 gacha tarjima oxiridagi «'» yo'qolardi («tog'» -> «tog»); bazadagisini ham tuzatamiz.
// Qo'lda topilgan xatolar: [so'z, eskisi, to'g'risi].
const FIXES = [['ceiling', 'ship', 'shift']];
let fixed = 0;
for (const f of FIXES) fixed += fixTranslation(db, ...f);
const files = fs.readdirSync(dir).filter((f) => /\.(txt|csv)$/i.test(f)).sort();
for (const f of files) {
  const deck = parseDeckFile(fs.readFileSync(path.join(dir, f), 'utf8'), f.replace(/\.\w+$/, ''));
  for (const p of deck.pairs) if (p.translation.endsWith("'")) fixed += fixTranslation(db, p.word, p.translation.slice(0, -1), p.translation);
  const r = upsertDeck(db, deck);
  console.log(`${f}: «${deck.name}» ${r.created ? 'yaratildi' : 'yangilandi'}, +${r.added} so'z${deck.bad.length ? `, tushunilmagan: ${deck.bad.length}` : ''}`);
}
console.log(`Tuzatilgan tarjimalar: ${fixed}`);
db.close();
