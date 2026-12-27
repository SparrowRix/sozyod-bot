// Mini App: statik fayllar (web/) va JSON API. Qo'shimcha kutubxonasiz (node:http).
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as repo from './repo.js';
import { verifyInitData } from './auth.js';
import { buildQuestions, gradeAnswer, MODES } from './review.js';
import { parseLines, note, MAX_LEN } from './parse.js';
import { parseTime } from './time.js';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const MAX_BODY = 64 * 1024;
const NEW_PER_DAY = [5, 10, 15, 20, 30];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function itemsToPairs(items) {
  if (items.length > 500) throw new HttpError(400, 'too many items');
  const pairs = [];
  const bad = [];
  for (const it of items) {
    const word = String(it?.word ?? '').replace(/\s+/g, ' ').trim();
    const translation = String(it?.translation ?? '').replace(/\s+/g, ' ').trim();
    if (!word || !translation || word.length > MAX_LEN || translation.length > MAX_LEN) {
      bad.push(word || translation || '?');
      continue;
    }
    pairs.push({ word, translation, imagery: note(it.imagery), mnemonic: note(it.mnemonic) });
  }
  return { pairs, bad };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Savolni mijozga yuborish shakli. Yozish rejimida so'zning o'zi oldindan berilmaydi. */
function questionDto(q) {
  const c = q.card;
  // imagery/mnemonic — TOG usuli: kartochkada ko'rsatiladi, boshqa rejimlarda «💡 Ishora».
  const dto = { id: c.id, translation: c.translation, mode: q.mode, isNew: q.isNew, practice: !!q.practice, box: c.box, imagery: c.imagery, mnemonic: c.mnemonic };
  if (q.mode !== 'type') dto.word = c.word;
  if (q.mode === 'choice') dto.options = q.options;
  return dto;
}

function cardDto(c) {
  return { id: c.id, word: c.word, translation: c.translation, box: c.box, dueAt: c.due_at, imagery: c.imagery, mnemonic: c.mnemonic };
}

function userDto(u, isAdmin) {
  return {
    id: u.id,
    firstName: u.first_name,
    mode: u.mode,
    newPerDay: u.new_per_day,
    remindEnabled: !!u.remind_enabled,
    remindTime: u.remind_time,
    isAdmin,
  };
}

/**
 * @param {{token:string, adminIds:Set<number>, devUserId?:number|null}} config
 * @param {{now?:()=>number, rand?:()=>number}} opts
 */
export function createApi(db, config, opts = {}) {
  const now = opts.now ?? Date.now;
  const rand = opts.rand ?? Math.random;

  function auth(req) {
    const h = req.headers.authorization || '';
    if (h.startsWith('tma ')) {
      const tgUser = verifyInitData(h.slice(4), config.token, Math.floor(now() / 1000));
      if (tgUser) return repo.ensureUser(db, tgUser, now());
    }
    // Faqat lokal ishlab chiqish: DEV_USER_ID berilgan bo'lsa. Serverda berilmaydi.
    if (config.devUserId && h === 'dev') return repo.ensureUser(db, { id: config.devUserId, first_name: 'Dev' }, now());
    throw new HttpError(401, 'unauthorized');
  }

  const routes = [
    ['GET', /^\/api\/state$/, (u) => ({
      user: userDto(u, config.adminIds.has(u.id)),
      stats: repo.stats(db, u.id, now()),
    })],

    ['GET', /^\/api\/review$/, (u) => ({
      questions: buildQuestions(db, u, now(), undefined, rand).map(questionDto),
    })],

    ['POST', /^\/api\/answer$/, (u, body) => {
      const card = repo.getCard(db, u.id, Number(body.cardId));
      if (!card) throw new HttpError(404, 'card not found');
      if (!['card', 'choice', 'type'].includes(body.mode)) throw new HttpError(400, 'bad mode');
      const result = gradeAnswer(db, u.id, card, body.mode, body);
      const st = repo.recordAnswer(db, u.id, card, result !== 'wrong', body.mode, now(), { practice: !!body.practice });
      return {
        result,
        correct: result !== 'wrong',
        word: card.word,
        translation: card.translation,
        imagery: card.imagery,
        mnemonic: card.mnemonic,
        box: st?.box ?? null,
        dueAt: st?.dueAt ?? null,
      };
    }],

    ['GET', /^\/api\/cards$/, (u, _b, _m, url) => {
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const r = repo.searchCards(db, u.id, url.searchParams.get('q') || '', offset, 50);
      return { total: r.total, items: r.items.map(cardDto) };
    }],

    ['POST', /^\/api\/cards$/, (u, body) => {
      // Ikki shakl: {text: "so'z - tarjima | obraz | garmonizatsiya\n..."} yoki {items: [{word, translation, imagery, mnemonic}]}
      const { pairs, bad } = Array.isArray(body.items) ? itemsToPairs(body.items) : parseLines(String(body.text ?? ''));
      const r = repo.addCards(db, u.id, pairs, null, now());
      return { ...r, bad };
    }],

    ['PATCH', /^\/api\/cards\/(\d+)$/, (u, body, m) => {
      const fields = {};
      for (const k of ['word', 'translation']) {
        if (body[k] === undefined) continue;
        const v = String(body[k]).replace(/\s+/g, ' ').trim();
        if (!v || v.length > MAX_LEN) throw new HttpError(400, `bad ${k}`);
        fields[k] = v;
      }
      for (const k of ['imagery', 'mnemonic']) if (body[k] !== undefined) fields[k] = note(body[k]);
      const r = repo.updateCard(db, u.id, Number(m[1]), fields);
      if (r === 'notfound') throw new HttpError(404, 'card not found');
      if (r === 'duplicate') throw new HttpError(409, 'duplicate');
      return { card: cardDto(repo.getCard(db, u.id, Number(m[1]))) };
    }],

    ['DELETE', /^\/api\/cards\/(\d+)$/, (u, _b, m) => ({ deleted: repo.deleteCardById(db, u.id, Number(m[1])) })],

    ['GET', /^\/api\/decks$/, (u) => ({
      decks: repo.listDecks(db, u.id).map((d) => ({ ...d, subscribed: !!d.subscribed })),
    })],

    ['POST', /^\/api\/decks\/(\d+)\/(subscribe|unsubscribe)$/, (u, _b, m) => {
      const deckId = Number(m[1]);
      if (!repo.getDeck(db, deckId)) throw new HttpError(404, 'deck not found');
      return m[2] === 'subscribe'
        ? { added: repo.subscribe(db, u.id, deckId, now()) }
        : { removed: repo.unsubscribe(db, u.id, deckId) };
    }],

    ['PATCH', /^\/api\/settings$/, (u, body) => {
      if (body.mode !== undefined) {
        if (!MODES.includes(body.mode)) throw new HttpError(400, 'bad mode');
        repo.updateUser(db, u.id, { mode: body.mode });
      }
      if (body.newPerDay !== undefined) {
        if (!NEW_PER_DAY.includes(Number(body.newPerDay))) throw new HttpError(400, 'bad newPerDay');
        repo.updateUser(db, u.id, { new_per_day: Number(body.newPerDay) });
      }
      if (body.remindTime !== undefined) {
        const t = parseTime(body.remindTime);
        if (!t) throw new HttpError(400, 'bad time');
        repo.setRemindTime(db, u.id, t, now());
      }
      if (body.remindEnabled !== undefined) repo.updateUser(db, u.id, { remind_enabled: body.remindEnabled ? 1 : 0 });
      return { user: userDto(repo.getUser(db, u.id), config.adminIds.has(u.id)) };
    }],
  ];

  // Har bir API so'rovi: usul, yo'l (so'rov satrisiz), holat, davomiylik, foydalanuvchi.
  const logReq = (req, url, status, started, user) => {
    if (config.quiet) return;
    console.log(`API ${req.method} ${url.pathname} ${status} ${Date.now() - started}ms u=${user?.id ?? '-'}`);
  };

  return async function handleApi(req, res, url) {
    const started = Date.now();
    let user = null;
    let status = 200;
    try {
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) throw new HttpError(404, 'not found');
      user = auth(req);
      const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readJson(req);
      const out = route[2](user, body, url.pathname.match(route[1]), url);
      send(res, 200, out);
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error('API xatosi:', req.method, url.pathname, e.message);
      send(res, status, { error: status === 500 ? 'internal' : e.message });
    } finally {
      logReq(req, url, status, started, user);
    }
  };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else if (size > MAX_BODY * 16) req.destroy(); // juda katta — ulanishni uzamiz
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(new HttpError(413, 'too large'));
      if (!chunks.length) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(v && typeof v === 'object' ? v : {});
      } catch {
        reject(new HttpError(400, 'bad json'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * index.html: app.js va style.css manziliga fayl mazmunining xeshi qo'shiladi (app.js?v=…).
 * Cloudflare .js/.css uchun `no-cache` ni 4 soatlik keshga almashtiradi — xeshsiz telefonda
 * yangilanishdan keyin ham eski app.js qolib, yangi API bilan mos kelmaydi.
 */
function indexHtml() {
  return fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8').replace(/(src|href)="(app\.js|style\.css)"/g, (_, attr, name) => {
    const v = crypto.createHash('sha256').update(fs.readFileSync(path.join(WEB_DIR, name))).digest('hex').slice(0, 12);
    return `${attr}="${name}?v=${v}"`;
  });
}

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(WEB_DIR, '.' + rel);
  if (!file.startsWith(WEB_DIR + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    return;
  }
  if (rel === '/index.html') {
    // Last-Modified yo'q: index.html o'zgarmay, faqat app.js yangilansa ham sahifa qayta olinishi kerak.
    res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : indexHtml());
    return;
  }
  // no-cache + Last-Modified: brauzer har safar tekshiradi (304), yangilanish darhol yetadi.
  const mtime = fs.statSync(file).mtime;
  mtime.setMilliseconds(0);
  const headers = {
    'Content-Type': TYPES[path.extname(file)],
    'Cache-Control': 'no-cache',
    'Last-Modified': mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
  };
  const since = Date.parse(req.headers['if-modified-since'] || '');
  if (since && since >= mtime.getTime()) {
    res.writeHead(304, headers).end();
    return;
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

export function createWebServer(db, config, opts = {}) {
  const api = createApi(db, config, opts);
  return http.createServer((req, res) => {
    // req.url tashqaridan keladi: `//` kabi manzilda URL xato tashlaydi, ushlanmasa butun jarayon to'xtaydi.
    let url;
    try {
      url = new URL('http://localhost' + req.url);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (url.pathname === '/healthz') return send(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    try {
      serveStatic(req, res, url);
    } catch {
      res.writeHead(400).end();
    }
  });
}
