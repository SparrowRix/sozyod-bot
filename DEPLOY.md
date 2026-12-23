# Vocab bot — serverga joylash

Bot Lunch Splitter bilan bir VPS'da, lekin **butunlay alohida** ishlaydi:

- papka `/opt/vocab-bot`, alohida compose loyiha `vocab-bot`;
- bot — long polling (webhook yo'q);
- Mini App — `https://vocab.tradenet.uz`: konteyner ichida 8080-port, **tashqariga ochilmaydi**;
  HTTPS'ni Lunch Splitter'ning mavjud Caddy'si beradi (bitta blok, `deploy/Caddyfile.vocab`),
  konteyner `lunch-splitter-prod_default` tarmog'iga `vocab-bot` nomi bilan ulanadi; ufw'ga tegilmaydi;
- ma'lumotlar SQLite'da: `/opt/vocab-bot/data/vocab.db` (Postgres ishlatilmaydi);
- o'z tokeni va `.env` (600) — Lunch Splitter `.env` va tokeniga tegilmaydi;
- konteyner: `mem_limit: 150m`, `cpus: 0.5`; odatda ~70–80 MB RAM.

## Mini App (bir marta)

1. **DNS** (Eskiz): `vocab.tradenet.uz` uchun A-yozuv → `<SERVER_IP>`.
   Tekshirish: `Resolve-DnsName vocab.tradenet.uz -Server 8.8.8.8`.
2. **Caddy**: `deploy/Caddyfile.vocab` blokini Lunch Splitter reposidagi `deploy/Caddyfile` oxiriga
   qo'shing, commit + push, serverda `git pull --ff-only`, keyin:
   ```sh
   cd /opt/lunch-splitter/lunch-splitter-backend/deploy
   # yangi faylni ishlab turgan Caddy'ga tegmasdan tekshirish:
   docker run --rm -e DOMAIN=lunch.tradenet.uz -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2-alpine \
     caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   docker compose -f docker-compose.prod.yml restart caddy     # Caddyfile bitta fayl qilib ulangan — reload emas, restart
   docker compose -f docker-compose.prod.yml logs --tail 30 caddy < /dev/null   # sertifikat olindi
   ```
   Lunch Splitter ~2 soniya javob bermaydi (Caddy qayta ishga tushadi).
3. **.env**: `WEBAPP_URL=https://vocab.tradenet.uz`. Bot ishga tushganda menyu tugmasini («📚 Ochish»)
   o'zi o'rnatadi; BotFather'da qo'shimcha sozlash shart emas.
4. Lokal ko'rish (Telegram'siz): `npm run dev:web` → http://localhost:8090 (alohida `data/dev.db`).

> Deploy faqat egasining aniq «ha» javobidan keyin. Token/parollarni terminalga chiqarmang.

## 0. Tayyorgarlik (bir marta)

1. @BotFather → `/newbot` → **yangi** token. Tokenni faqat serverdagi `.env` ga yozing.
2. O'z Telegram ID'ingiz (admin uchun) — masalan @userinfobot orqali.

## 1. Kodni serverga yuborish (Windows, PowerShell)

```powershell
cd D:\project\vocab-bot
tar --exclude=node_modules --exclude=data --exclude=.env -czf $env:TEMP\vocab-bot.tgz .
scp -i $env:USERPROFILE\.ssh\<SSH_KALIT> -o IdentitiesOnly=yes $env:TEMP\vocab-bot.tgz root@<SERVER_IP>:/tmp/
```

## 2. Birinchi o'rnatish (serverda)

```sh
mkdir -p /opt/vocab-bot && cd /opt/vocab-bot
tar -xzf /tmp/vocab-bot.tgz && rm /tmp/vocab-bot.tgz
# Windows tar fayllarga 777/666 beradi — tuzatamiz
chown -R root:root . && find . -type d -exec chmod 755 {} + && find . -type f -exec chmod 644 {} +

# Sozlamalar: BOT_TOKEN va ADMIN_IDS ni nano'da yozing (echo bilan emas — tarixda qoladi)
cp .env.example .env && chmod 600 .env && nano .env

# Ma'lumotlar papkasi: konteyner "node" (uid 1000) nomidan yozadi
mkdir -p data && chown 1000:1000 data && chmod 700 data

docker compose build
docker compose up -d
docker compose logs --tail 20 < /dev/null      # "@... ishga tushdi (long polling)"
docker stats --no-stream vocab-bot-bot-1       # xotira ~50–70 MB
docker builder prune -f
```

Agar serverda yig'ish xotira yetishmasligidan to'xtasa — image'ni lokal yig'ib yuboring:

```powershell
docker build -t vocab-bot:latest D:\project\vocab-bot
docker save vocab-bot:latest -o $env:TEMP\vocab-bot-image.tar
scp -i $env:USERPROFILE\.ssh\<SSH_KALIT> -o IdentitiesOnly=yes $env:TEMP\vocab-bot-image.tar root@<SERVER_IP>:/tmp/
```
```sh
docker load -i /tmp/vocab-bot-image.tar && rm /tmp/vocab-bot-image.tar
cd /opt/vocab-bot && docker compose up -d --no-build
```

## 3. Birinchi tayyor to'plam

Botga admin sifatida `decks/en-uz-boshlangich.txt` faylini yuboring (Telegram'da fayl sifatida).
Fayl formati: 1-qator `# Nomi`, ixtiyoriy `## tavsif`, keyin `so'z - tarjima` yoki
`so'z - tarjima | obraz | garmonizatsiya` (TOG usuli). Shu nomli to'plam
qayta yuklansa — faqat yangi so'zlar qo'shiladi (obunachilarga ham).

### Ko'p to'plamni birdaniga yuklash (Telegram'siz)

`decks/en-uz-top-*.txt` — 5000 ta eng ko'p ishlatiladigan so'z, 10 × 500 (chastota: wordfreq, CC BY-SA 4.0;
tarjima AI tomonidan qilingan — xatolar bo'lishi mumkin, faylni tuzatib qayta yuklasangiz faqat yangi qatorlar qo'shiladi).

```sh
cd /opt/vocab-bot
docker cp decks/. vocab-bot-bot-1:/tmp/decks
docker compose exec -T bot node --disable-warning=ExperimentalWarning --input-type=module - /tmp/decks < scripts/import-decks.mjs
docker compose exec -T -u root bot rm -rf /tmp/decks < /dev/null
```

## 4. Zaxira nusxa (backup)

Bot o'zi har kuni `BACKUP_TIME` da (standart 03:00 Toshkent) `data/backups/vocab-YYYY-MM-DD.db`
yozadi (SQLite online backup — bot to'xtamaydi), `BACKUP_KEEP_DAYS` (14) kundan eskilarini o'chiradi.
`BACKUP_CHAT_ID` berilsa — nusxa o'sha chatga Telegram orqali ham yuboriladi (server yo'qolsa ham qoladi).

Tekshirish: `ls -l /opt/vocab-bot/data/backups/`

Tiklash:
```sh
cd /opt/vocab-bot && docker compose stop
cp data/backups/vocab-2026-12-21.db data/vocab.db && rm -f data/vocab.db-wal data/vocab.db-shm
chown 1000:1000 data/vocab.db && docker compose start
```

## 5. Yangilash

1-bosqichdagi kabi arxivni yuboring, keyin:

```sh
cd /opt/vocab-bot
tar -xzf /tmp/vocab-bot.tgz && rm /tmp/vocab-bot.tgz      # .env va data/ arxivda yo'q — saqlanadi
find . -path ./data -prune -o -type d -exec chmod 755 {} + ; find . -path ./data -prune -o -type f ! -name .env -exec chmod 644 {} +
docker compose up -d --build
docker compose logs --tail 20 < /dev/null
docker builder prune -f
```

Ma'lumotlar bazasi sxemasi yangilanishi (masalan v1.1 dagi obraz/garmonizatsiya ustunlari) bot ishga
tushganda avtomatik qo'shiladi; yangilashdan oldin `data/backups` da bugungi nusxa borligini tekshiring.

## 6. Boshqaruv

| Vazifa | Buyruq (`/opt/vocab-bot` da) |
|---|---|
| Holat | `docker compose ps` |
| Loglar | `docker compose logs --tail 50 < /dev/null` |
| Qayta ishga tushirish | `docker compose restart` |
| To'xtatish (ma'lumot saqlanadi) | `docker compose down` |
| Xotira | `docker stats --no-stream vocab-bot-bot-1` |
