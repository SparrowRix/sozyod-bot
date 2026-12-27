# Vocab bot

Telegram bot + **Mini App**: chet el so'zlarini **Leitner** usulida yodlash (20–30 foydalanuvchi uchun).

Mini App (`web/`, kutubxonasiz): bosh sahifa (bugungi reja, qutilar, aniqlik), takrorlash, so'zlar (qo'shish, qidirish, o'chirish), to'plamlar, sozlamalar. Kirish — Telegram initData imzosi orqali. Chat buyruqlari ham ishlaydi.

- Istalgan til juftligi: foydalanuvchi `apple - olma` yozadi (bir xabarda ko'p qator mumkin).
- **TOG usuli** (Tarjima, Obraz, Garmonizatsiya): har so'zga ixtiyoriy obraz (tasvir) va garmonizatsiya
  (so'z tovushini tanish so'zga bog'lovchi ibora). Format: `so'z - tarjima | obraz | garmonizatsiya`.
  Mini App'da alohida maydonlar va tahrirlash; kartochkada ko'rsatiladi, boshqa rejimlarda «💡 Ishora».
- Tayyor to'plamlar: admin .txt/.csv yuklaydi, foydalanuvchi `/decks` da obuna bo'ladi.
  `decks/en-uz-top-*.txt` — 5000 ta eng ko'p ishlatiladigan inglizcha so'z (10 × 500), chastota ro'yxati
  [wordfreq](https://github.com/rspeer/wordfreq) (CC BY-SA 4.0), o'zbekcha tarjima — AI.
  `decks/mavzu-*.txt` — 22 mavzu (Mevalar, Hayvonlar, Oila...), A1–A2, 600 dan ortiq so'z; daraja va tarjima — AI, taxminiy.
  `decks/daraja-*.txt` — A1–C1 darajalar, 4800 ga yaqin so'z, 185–254 tadan 20 qism (daraja — AI bahosi, rasmiy ro'yxat emas).
  Obuna bo'lingan mavzuning, keyin darajaning yangi so'zlari navbatda birinchi chiqadi.
- Leitner: 5 quti (1, 2, 4, 8, 16 kun), 5-qutidan keyin «o'zlashtirilgan» (30 kun). Xato → 1-quti.
  Sessiyada xato qilingan so'z oxirida yana bir marta so'raladi (jadvalga ta'sir qilmaydi).
- Test turlari: kartochka, 4 variant, yozish, aralash. Yozishda tarjima ko'rsatiladi, so'zning o'zi (masalan inglizchasi)
  yoziladi: 4+ harfli so'zda 1 harf xato kechiriladi, tarjimasi aynan bir xil boshqa so'zingiz ham to'g'ri hisoblanadi.
  Yangi so'z bilan birinchi tanishuv doim kartochka.
- Kunlik yangi so'zlar limiti (5–30), kunlik eslatma (`/time 08:30`, Toshkent vaqti).
- `/stats`: qutilar bo'yicha, o'zlashtirilganlar, streak, aniqlik (bugun / 7 kun / jami).
- **Kuzatuv** (ota-ona, ustoz): Sozlamalarda «Ota-ona yoki ustozman» yoqiladi, taklif havolasi yoki QR kod yuboriladi.
  Bola rozi bo'lgach kirgan vaqti, mashq davomiyligi (javoblar orasidan taxminiy), aniqligi, qutilari va qiyin so'zlari
  ko'rinadi. Kuzatuvchi faqat ko'radi; bola Sozlamalarda istalgan payt chiqadi.
- **Vazifalar** (ustoz guruhi): to'plamdan navbatdagi 10–50 so'z yoki o'z ro'yxati (100 tagacha) va muddat.
  O'quvchi bosh sahifada ko'radi, kunlik limitga qaramay mashq qiladi. So'z 4 variant yoki yozishda to'g'ri topilganda bajarilgan.
- Tungi SQLite backup (`data/backups`, 14 kun), ixtiyoriy Telegram'ga yuborish.

## Texnik

Node.js 24, [grammY](https://grammy.dev) (yagona bog'liqlik), ichki `node:sqlite`, testlar — `node:test`.

```
src/
  index.js      kirish nuqtasi, long polling
  bot.js        Telegram buyruqlari va tugmalar
  review.js     takrorlash sessiyasi (navbat, savol turi)
  repo.js       SQL so'rovlar
  leitner.js    qutilar va intervallar
  parse.js      "so'z - tarjima" va to'plam fayllari
  check.js      yozilgan javobni tekshirish
  scheduler.js  eslatmalar va backup
  time.js       Toshkent vaqti
  web.js        Mini App: statik fayllar + JSON API
  watch.js      kuzatuv: guruhlar, taklif va rozilik, natijalar
  assign.js     vazifalar: berish, bajarish hisobi, muddat
  auth.js       Telegram initData tekshiruvi
web/            Mini App interfeysi (index.html, app.js, qr.js, style.css)
scripts/dev-web.js  lokal ko'rish: npm run dev:web
```

## Lokal ishga tushirish

```powershell
cd D:\project\vocab-bot
npm install
copy .env.example .env   # BOT_TOKEN va ADMIN_IDS ni yozing
npm test
npm start
```

Serverga joylash: [DEPLOY.md](DEPLOY.md).
