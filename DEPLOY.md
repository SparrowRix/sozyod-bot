# Vocab bot — serverga joylash

Bot uy serverida boshqa loyihalar bilan yonma-yon, lekin **alohida** ishlaydi:

- papka `~/services/vocab-bot` — shu reponing git nusxasi, alohida compose loyiha `vocab-bot`;
- bot — long polling (webhook yo'q);
- Mini App — `https://vocab.tripster-tour.uz`. Yo'l: Cloudflare Tunnel → `caddy_proxy:80` → `vocab-bot:8080`.
  HTTPS'ni Cloudflare beradi, serverda **tashqariga port ochilmaydi**;
- umumiy Docker tarmog'i — `app_net` (Caddy, tunnel va boshqa loyihalar shu yerda);
- ma'lumotlar SQLite'da: `~/services/vocab-bot/data/vocab.db`;
- o'z tokeni va `.env` (600), repoga tushmaydi;
- konteyner: `mem_limit: 150m`, `cpus: 0.5`.

Server o'chiq bo'lsa, bot ham, Mini App ham ishlamaydi. Yoqilganda konteyner o'zi ko'tariladi
(`restart: unless-stopped`).

> Bitta token bilan **bir vaqtda faqat bitta** bot ishlaydi (aks holda Telegram `409 Conflict` beradi).
> Deploy faqat egasining aniq «ha» javobidan keyin. Token/parollarni terminalga chiqarmang.

## 0. Tayyorgarlik (bir marta)

1. @BotFather → `/newbot` → **yangi** token. Tokenni faqat serverdagi `.env` ga yozing.
2. O'z Telegram ID'ingiz (admin va zaxira nusxa uchun) — masalan @userinfobot orqali.
3. Serverda Docker, `app_net` tarmog'i, Caddy (`caddy_proxy`) va Cloudflare Tunnel ishlab turgan bo'lishi kerak.

Serverga kirish:

```powershell
ssh -p <SSH_PORT> <USER>@<SERVER_IP>
```

## 1. Birinchi o'rnatish (serverda)

```sh
cd ~/services
git clone https://github.com/SparrowRix/sozyod-bot.git vocab-bot && cd vocab-bot

# docker-compose.yml dagi tarmoq nomini shu serverga moslash (fayl git'ga qo'shilmaydi)
cat > docker-compose.override.yml <<'Y'
networks:
  caddy:
    name: app_net
Y
echo docker-compose.override.yml >> .git/info/exclude

# Sozlamalar: BOT_TOKEN va ADMIN_IDS ni nano'da yozing (echo bilan emas — tarixda qoladi)
cp .env.example .env && chmod 600 .env && nano .env

# Ma'lumotlar papkasi: konteyner uid 1000 nomidan yozadi (`id -u` 1000 bo'lmasa — chown 1000:1000 data)
mkdir -p data && chmod 700 data

docker compose up -d --build
docker compose logs --tail 20 < /dev/null      # "@... ishga tushdi (long polling)"
```

## 2. Mini App manzili (bir marta)

1. **Cloudflare**: tunnel sozlamasida Public hostname qo'shing: `vocab.tripster-tour.uz`,
   turi `HTTP`, manzil `caddy_proxy:80`. DNS yozuvini Cloudflare o'zi yaratadi.
2. **Caddy**: blokni umumiy Caddyfile oxiriga qo'shing, tekshiring va qayta yuklang:
   ```sh
   cd ~/services/caddy && cp -p Caddyfile Caddyfile.bak
   cat ../vocab-bot/deploy/Caddyfile.vocab >> Caddyfile
   docker exec caddy_proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   docker exec caddy_proxy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
   ```
   Caddyfile konteynerga bitta fayl qilib ulangan. Uni almashtiradigan buyruqlardan (`sed -i`, `mv`)
   keyin `reload` eski nusxani o'qiydi — u holda `docker restart caddy_proxy` kerak.
3. **.env**: `WEBAPP_URL=https://vocab.tripster-tour.uz`. Bot ishga tushganda menyu tugmasini
   («📚 Ochish») o'zi o'rnatadi; BotFather'da qo'shimcha sozlash shart emas.
4. Tekshirish: `curl -s https://vocab.tripster-tour.uz/healthz` → `{"ok":true}`.

Lokal ko'rish (Telegram'siz): `npm run dev:web` → http://localhost:8090 (alohida `data/dev.db`).

## 3. Birinchi tayyor to'plam

Botga admin sifatida `decks/en-uz-boshlangich.txt` faylini yuboring (Telegram'da fayl sifatida).
Fayl formati: 1-qator `# Nomi`, ixtiyoriy `## tavsif`, keyin `so'z - tarjima` yoki
`so'z - tarjima | obraz | garmonizatsiya` (TOG usuli). Shu nomli to'plam
qayta yuklansa — faqat yangi so'zlar qo'shiladi (obunachilarga ham).

### Ko'p to'plamni birdaniga yuklash (Telegram'siz)

`decks/en-uz-top-*.txt` — 5000 ta eng ko'p ishlatiladigan so'z, 10 × 500 (chastota: wordfreq, CC BY-SA 4.0;
tarjima AI tomonidan qilingan — xatolar bo'lishi mumkin, faylni tuzatib qayta yuklasangiz faqat yangi qatorlar qo'shiladi).

```sh
cd ~/services/vocab-bot
docker cp decks/. vocab-bot-bot-1:/tmp/decks
docker compose exec -T bot node --disable-warning=ExperimentalWarning --input-type=module - /tmp/decks < scripts/import-decks.mjs
docker compose exec -T -u root bot rm -rf /tmp/decks < /dev/null
```

## 4. Zaxira nusxa (backup)

Bot o'zi har kuni `BACKUP_TIME` da (standart 03:00 Toshkent) `data/backups/vocab-YYYY-MM-DD.db`
yozadi (SQLite online backup — bot to'xtamaydi), `BACKUP_KEEP_DAYS` (14) kundan eskilarini o'chiradi.
O'sha paytda server o'chiq bo'lsa — shu kuni yoqilganda yozadi.

`BACKUP_CHAT_ID` ga o'z Telegram ID'ingizni yozing: nusxa Telegram orqali ham keladi (server yo'qolsa ham
qoladi). Yuborish xato bersa, o'sha kuni qayta urinilmaydi. Faylda **barcha** foydalanuvchilar ma'lumoti
bor — guruhga yubormang.

Tekshirish: `ls -l ~/services/vocab-bot/data/backups/`

Tiklash (fayl nomidagi sanani almashtiring):
```sh
cd ~/services/vocab-bot && docker compose stop
cp data/backups/vocab-YYYY-MM-DD.db data/vocab.db && rm -f data/vocab.db-wal data/vocab.db-shm
docker compose start
```

## 5. Yangilash

O'zgarishlarni GitHub'ga push qiling, keyin serverda:

```sh
cd ~/services/vocab-bot
ls data/backups                       # bugungi nusxa borligini tekshiring
git pull --ff-only
docker compose up -d --build
docker compose logs --tail 20 < /dev/null
```

`.env`, `data/` va `docker-compose.override.yml` git'da yo'q — `git pull` ularga tegmaydi.
Baza sxemasidagi yangi ustunlar bot ishga tushganda avtomatik qo'shiladi.

## 6. Boshqa serverga ko'chirish

1. Yangi serverda 1-bo'limni bajaring, lekin `.env` ni to'ldirmang va `up` o'rniga `docker compose build` qiling.
2. Eskisida botni to'xtating: `docker compose stop`. Shundan keyingina `.env` va `data/` ni ko'chiring.
3. Yangi serverda `.env` dagi `WEBAPP_URL` ni to'g'rilang va `docker compose up -d` qiling.
4. Hammasi ishlayotganiga ishonch hosil qilgach, eski nusxani o'chiring. Uni qayta yoqmang.

## 7. Boshqaruv

| Vazifa | Buyruq (`~/services/vocab-bot` da) |
|---|---|
| Holat | `docker compose ps` |
| Loglar | `docker compose logs --tail 50 < /dev/null` |
| Qayta ishga tushirish | `docker compose restart` |
| `.env` o'zgargach qo'llash | `docker compose up -d` |
| To'xtatish (ma'lumot saqlanadi) | `docker compose down` |
| Xotira | `docker stats --no-stream vocab-bot-bot-1` |
