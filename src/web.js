// Mini App: statik fayllar (web/) va JSON API. Qo'shimcha kutubxonasiz (node:http).
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as repo from './repo.js';
import * as watch from './watch.js';
import * as assign from './assign.js';
import { verifyInitData } from './auth.js';
import { buildQuestions, buildAssignmentQuestions, ASSIGN_WORDS, gradeAnswer, MODES } from './review.js';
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
    observer: !!u.observer,
    isAdmin,
  };
}

/**
 * @param {{token:string, adminIds:Set<number>, devUserId?:number|null}} config
 * @param {{now?:()=>number, rand?:()=>number, botUsername?:()=>string|null,
 *   notify?:(userId:number, text:string, withButton?:boolean)=>Promise<boolean>}} opts
 */
export function createApi(db, config, opts = {}) {
  const now = opts.now ?? Date.now;
  const rand = opts.rand ?? Math.random;
  const notify = opts.notify ?? (async () => true);

  /** Faqat o'z guruhi; aks holda 404 (mavjudligi ham bildirilmaydi). */
  const ownGroup = (u, id) => {
    const g = watch.ownGroup(db, u.id, Number(id));
    if (!g) throw new HttpError(404, 'group not found');
    return g;
  };
  const ownMember = (u, m) => {
    const g = ownGroup(u, m[1]);
    const member = watch.getMember(db, g.id, Number(m[2]));
    if (!member) throw new HttpError(404, 'member not found');
    return { g, member };
  };
  const ownClass = (u, id) => {
    const g = ownGroup(u, id);
    if (g.kind !== 'class') throw new HttpError(404, 'group not found');
    return g;
  };
  const ownAssignment = (u, m) => {
    const g = ownClass(u, m[1]);
    const a = assign.getAssignment(db, g.id, Number(m[2]));
    if (!a) throw new HttpError(404, 'assignment not found');
    return { g, a };
  };
  const deckWords = (g, deckId, count) => {
    const deck = repo.getDeck(db, Number(deckId));
    if (!deck) throw new HttpError(404, 'deck not found');
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > assign.MAX_WORDS) throw new HttpError(400, 'bad count');
    return { deck, ...assign.nextFromDeck(db, g.id, deck.id, n) };
  };
  const groupDto = (g) => {
    const bot = opts.botUsername?.();
    return { id: g.id, kind: g.kind, name: g.name, link: g.code && bot ? `https://t.me/${bot}?start=j_${g.code}` : null, pending: !!g.code };
  };
  const invite = (code) => {
    const g = watch.findInvite(db, code);
    if (!g) throw new HttpError(404, 'invite not found');
    return g;
  };

  const seen = (u) => {
    repo.touchUser(db, u.id, now());
    return u;
  };

  function auth(req) {
    const h = req.headers.authorization || '';
    if (h.startsWith('tma ')) {
      const tgUser = verifyInitData(h.slice(4), config.token, Math.floor(now() / 1000));
      if (tgUser) return seen(repo.ensureUser(db, tgUser, now()));
    }
    // Faqat lokal ishlab chiqish: DEV_USER_ID berilgan bo'lsa. Serverda berilmaydi.
    if (config.devUserId && h === 'dev') return seen(repo.ensureUser(db, { id: config.devUserId, first_name: 'Dev' }, now()));
    throw new HttpError(401, 'unauthorized');
  }

  const routes = [
    ['GET', /^\/api\/state$/, (u) => ({
      user: userDto(u, config.adminIds.has(u.id)),
      stats: repo.stats(db, u.id, now()),
      assignments: assign.listForUser(db, u.id, now()),
    })],

    ['GET', /^\/api\/review$/, (u) => ({
      questions: buildQuestions(db, u, now(), undefined, rand).map(questionDto),
    })],

    ['GET', /^\/api\/assignments\/(\d+)\/review$/, (u, _b, m) => {
      const a = assign.forUser(db, u.id, Number(m[1]));
      if (!a) throw new HttpError(404, 'assignment not found');
      const cards = assign.undoneCards(db, a, u.id, ASSIGN_WORDS, now());
      return { questions: buildAssignmentQuestions(db, u, cards, now(), rand).map(questionDto) };
    }],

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
      if (body.observer !== undefined) repo.updateUser(db, u.id, { observer: body.observer ? 1 : 0 });
      if (body.remindEnabled !== undefined) repo.updateUser(db, u.id, { remind_enabled: body.remindEnabled ? 1 : 0 });
      return { user: userDto(repo.getUser(db, u.id), config.adminIds.has(u.id)) };
    }],

    // ---------- Kuzatuv (ota-ona, ustoz) ----------

    ['GET', /^\/api\/watch$/, (u) => ({
      groups: watch.listGroups(db, u.id).map((g) => {
        const list = watch.members(db, g.id).map((x) => ({ id: x.user_id, ...watch.memberSummary(db, x.user_id, now()) }));
        return {
          ...groupDto(g),
          count: list.length,
          activeToday: list.filter((x) => x.today.n).length,
          child: g.kind === 'child' ? (list[0] ?? null) : null,
        };
      }),
    })],

    ['POST', /^\/api\/watch\/groups$/, (u, body) => {
      const name = watch.cleanName(body.name);
      if (!watch.KINDS.includes(body.kind) || !name) throw new HttpError(400, 'bad group');
      const g = watch.createGroup(db, u.id, body.kind, name, now());
      if (!g) throw new HttpError(409, 'limit');
      return { group: groupDto(g) };
    }],

    ['GET', /^\/api\/watch\/groups\/(\d+)$/, (u, _b, m) => {
      const g = ownGroup(u, m[1]);
      const list = watch.members(db, g.id).map((x) => ({ id: x.user_id, name: x.name, ...watch.memberSummary(db, x.user_id, now()) }));
      return { group: groupDto(g), members: list.sort(watch.byAttention), assignments: g.kind === 'class' ? assign.listForGroup(db, g.id, now()) : [] };
    }],

    ['DELETE', /^\/api\/watch\/groups\/(\d+)$/, (u, _b, m) => {
      watch.deleteGroup(db, ownGroup(u, m[1]).id);
      return { ok: true };
    }],

    ['POST', /^\/api\/watch\/groups\/(\d+)\/code$/, (u, _b, m) => {
      const g = ownGroup(u, m[1]);
      if (g.kind === 'child' && watch.members(db, g.id).length) throw new HttpError(409, 'joined');
      watch.renewCode(db, g.id);
      return { group: groupDto(ownGroup(u, g.id)) };
    }],

    ['GET', /^\/api\/watch\/groups\/(\d+)\/members\/(\d+)$/, (u, _b, m) => {
      const { g, member } = ownMember(u, m);
      return { name: g.kind === 'child' ? g.name : member.name, ...watch.memberDetail(db, member.user_id, now()) };
    }],

    ['DELETE', /^\/api\/watch\/groups\/(\d+)\/members\/(\d+)$/, (u, _b, m) => {
      const { g, member } = ownMember(u, m);
      return { removed: watch.removeMember(db, g.id, member.user_id) };
    }],

    ['POST', /^\/api\/watch\/groups\/(\d+)\/members\/(\d+)\/nudge$/, async (u, _b, m) => {
      const { member } = ownMember(u, m);
      if (!watch.claimNudge(db, member.user_id, now())) throw new HttpError(409, 'already nudged');
      const ok = await notify(member.user_id, `🔔 ${u.first_name || 'Kuzatuvchi'} eslatyapti: bugungi so'zlarni mashq qilish vaqti!`, true);
      if (!ok) {
        watch.releaseNudge(db, member.user_id);
        throw new HttpError(502, 'not delivered');
      }
      return { ok: true };
    }],

    // Vazifalar (faqat ustoz guruhida)
    ['GET', /^\/api\/watch\/groups\/(\d+)\/decks$/, (u, _b, m) => {
      const g = ownClass(u, m[1]);
      return { decks: repo.listDecks(db, u.id).map((d) => ({ id: d.id, name: d.name, category: d.category, level: d.level, words: d.words, used: assign.usedFromDeck(db, g.id, d.id) })) };
    }],

    ['GET', /^\/api\/watch\/groups\/(\d+)\/decks\/(\d+)$/, (u, _b, m, url) => {
      const { from, words } = deckWords(ownClass(u, m[1]), m[2], url.searchParams.get('count'));
      return { from, words: words.map((w) => ({ word: w.word, translation: w.translation })) };
    }],

    ['POST', /^\/api\/watch\/groups\/(\d+)\/assignments$/, (u, body, m) => {
      const g = ownClass(u, m[1]);
      const title = watch.cleanName(body.title);
      if (!title) throw new HttpError(400, 'bad title');
      const due = String(body.due ?? '');
      if (!assign.validDue(due, now())) throw new HttpError(400, 'bad due');
      let words;
      let deckId = null;
      if (body.deckId) {
        const r = deckWords(g, body.deckId, body.count);
        words = r.words;
        deckId = r.deck.id;
      } else {
        const r = parseLines(String(body.text ?? ''));
        // Xato qator bilan yubormaymiz: vazifa darhol o'quvchilarga boradi.
        if (r.bad.length) throw new HttpError(400, `bad lines: ${r.bad.slice(0, 3).join(' | ')}`);
        words = r.pairs;
      }
      if (!words.length) throw new HttpError(400, 'no words');
      if (words.length > assign.MAX_WORDS) throw new HttpError(400, 'too many words');
      const id = assign.createAssignment(db, g.id, { title, due, deckId, words }, now());
      const a = assign.dto(db, assign.getAssignment(db, g.id, id), now());
      const [, mm, dd] = due.split('-');
      const text = `📌 Yangi vazifa: «${title}», ${a.total} ta so'z.\nMuddat: ${dd}.${mm}. Guruh: ${g.name}`;
      // Fonda, birma-bir: javob kutib turmasin, Telegram cheklovidan ham oshmasin.
      (async () => {
        for (const x of watch.members(db, g.id)) await notify(x.user_id, text, true);
      })().catch((e) => console.error('Vazifa xabari:', e.message));
      return { assignment: a };
    }],

    ['GET', /^\/api\/watch\/groups\/(\d+)\/assignments\/(\d+)$/, (u, _b, m) => {
      const { g, a } = ownAssignment(u, m);
      const list = watch.members(db, g.id).map((x) => ({ id: x.user_id, name: x.name, ...assign.progress(db, a, x.user_id) }));
      return { assignment: assign.dto(db, a, now()), members: list.sort((x, y) => x.done - y.done), words: assign.words(db, a.id) };
    }],

    ['DELETE', /^\/api\/watch\/groups\/(\d+)\/assignments\/(\d+)$/, (u, _b, m) => {
      assign.deleteAssignment(db, ownAssignment(u, m).a.id);
      return { ok: true };
    }],

    // Bolaning tomoni: taklifni ko'rish, rozi bo'lish, kim kuzatayotgani, chiqish.
    ['GET', /^\/api\/join\/([\w-]{1,40})$/, (u, _b, m) => {
      const g = invite(m[1]);
      return { kind: g.kind, name: g.name, owner: g.owner_name, own: g.owner_id === u.id, already: !!watch.getMember(db, g.id, u.id) };
    }],

    ['POST', /^\/api\/join\/([\w-]{1,40})$/, (u, body, m) => {
      const g = invite(m[1]);
      const name = g.kind === 'child' ? g.name : watch.cleanName(body.name);
      if (!name) throw new HttpError(400, 'bad name');
      const r = watch.join(db, g, u.id, name, now());
      if (r === 'own' || r === 'full') throw new HttpError(409, r);
      if (r === 'ok') assign.giveActive(db, g.id, u.id, now());
      if (r === 'ok') notify(g.owner_id, g.kind === 'child' ? `✅ ${name} taklifni qabul qildi. Natijalari «Kuzatuv» bo'limida.` : `✅ ${name} «${g.name}» guruhiga qo'shildi.`);
      return { ok: true };
    }],

    ['GET', /^\/api\/watchers$/, (u) => ({
      watchers: watch.watchersOf(db, u.id).map((w) => ({ id: w.id, kind: w.kind, name: w.name, owner: w.owner_name })),
    })],

    ['DELETE', /^\/api\/watchers\/(\d+)$/, (u, _b, m) => {
      const w = watch.watchersOf(db, u.id).find((x) => x.id === Number(m[1]));
      if (!w) throw new HttpError(404, 'group not found');
      watch.removeMember(db, w.id, u.id);
      notify(w.owner_id, `ℹ️ ${w.member_name} kuzatuvdan chiqdi${w.kind === 'class' ? ` («${w.name}»)` : ''}.`);
      return { ok: true };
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
      const out = await route[2](user, body, url.pathname.match(route[1]), url);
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
 * index.html: .js va style.css manziliga fayl mazmunining xeshi qo'shiladi (app.js?v=…).
 * Cloudflare .js/.css uchun `no-cache` ni 4 soatlik keshga almashtiradi — xeshsiz telefonda
 * yangilanishdan keyin ham eski app.js qolib, yangi API bilan mos kelmaydi.
 */
function indexHtml() {
  return fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8').replace(/(src|href)="(app\.js|qr\.js|style\.css)"/g, (_, attr, name) => {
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
