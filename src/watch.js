// Kuzatuv: ota-ona va ustoz bolalar natijasini ko'radi (faqat o'qish, bolaning roziligi bilan).
// Guruh turi: 'class' — ustoz guruhi (havola ko'p martalik), 'child' — bitta farzand (havola bir martalik).
import crypto from 'node:crypto';
import { tx } from './db.js';
import * as repo from './repo.js';
import { localDate, startOfLocalDay, DAY_MS } from './time.js';

export const KINDS = ['class', 'child'];
export const MAX_GROUPS = 30;
export const MAX_MEMBERS = 100;
export const NAME_MAX = 60;

/** Javoblar orasidagi tanaffusning shundan ortig'i mashq vaqtiga qo'shilmaydi. */
const IDLE_CAP_MS = 2 * 60_000;
/** Shundan uzun tanaffus — yangi mashq. */
const SESSION_GAP_MS = 10 * 60_000;
/** Mashqdagi birinchi javobga ketgan vaqt noma'lum — taxminiy qiymat. */
const FIRST_ANSWER_MS = 15_000;
const HISTORY_DAYS = 30;

const newCode = () => crypto.randomBytes(12).toString('base64url');

export const cleanName = (s) => [...String(s ?? '').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('');

// ---------- Guruhlar ----------

/** @returns {object|null} guruh; null — limitga yetgan */
export function createGroup(db, ownerId, kind, name, now = Date.now()) {
  const { n } = db.prepare('SELECT COUNT(*) n FROM watch_groups WHERE owner_id = ?').get(ownerId);
  if (n >= MAX_GROUPS) return null;
  const r = db
    .prepare('INSERT INTO watch_groups (owner_id, kind, name, code, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(ownerId, kind, name, newCode(), now);
  return ownGroup(db, ownerId, Number(r.lastInsertRowid));
}

/** Faqat egasiga: boshqa odamning guruhi — undefined. */
export function ownGroup(db, ownerId, groupId) {
  return db.prepare('SELECT * FROM watch_groups WHERE id = ? AND owner_id = ?').get(groupId, ownerId);
}

export function listGroups(db, ownerId) {
  return db.prepare('SELECT * FROM watch_groups WHERE owner_id = ? ORDER BY id').all(ownerId);
}

export function deleteGroup(db, groupId) {
  db.prepare('DELETE FROM watch_groups WHERE id = ?').run(groupId);
}

/** Yangi havola; eskisi ishlamay qoladi. */
export function renewCode(db, groupId) {
  const code = newCode();
  db.prepare('UPDATE watch_groups SET code = ? WHERE id = ?').run(code, groupId);
  return code;
}

// ---------- A'zolar ----------

export function members(db, groupId) {
  return db.prepare('SELECT user_id, name FROM watch_members WHERE group_id = ? ORDER BY joined_at, user_id').all(groupId);
}

export function getMember(db, groupId, userId) {
  return db.prepare('SELECT user_id, name FROM watch_members WHERE group_id = ? AND user_id = ?').get(groupId, userId);
}

export function removeMember(db, groupId, userId) {
  return Number(db.prepare('DELETE FROM watch_members WHERE group_id = ? AND user_id = ?').run(groupId, userId).changes);
}

export function findInvite(db, code) {
  return db
    .prepare('SELECT g.*, u.first_name owner_name FROM watch_groups g JOIN users u ON u.id = g.owner_id WHERE g.code = ?')
    .get(String(code));
}

/**
 * Taklifni qabul qilish (faqat bolaning o'zi chaqiradi).
 * @returns {'ok'|'already'|'own'|'full'}
 */
export function join(db, group, userId, name, now = Date.now()) {
  if (group.owner_id === userId) return 'own';
  return tx(db, () => {
    if (getMember(db, group.id, userId)) return 'already';
    if (members(db, group.id).length >= (group.kind === 'child' ? 1 : MAX_MEMBERS)) return 'full';
    db.prepare('INSERT INTO watch_members (group_id, user_id, name, joined_at) VALUES (?, ?, ?, ?)').run(group.id, userId, name, now);
    if (group.kind === 'child') db.prepare('UPDATE watch_groups SET code = NULL WHERE id = ?').run(group.id);
    return 'ok';
  });
}

/** Meni kimlar kuzatyapti. */
export function watchersOf(db, userId) {
  return db
    .prepare(
      `SELECT g.id, g.kind, g.name, g.owner_id, u.first_name owner_name, m.name member_name FROM watch_members m
       JOIN watch_groups g ON g.id = m.group_id JOIN users u ON u.id = g.owner_id
       WHERE m.user_id = ? ORDER BY m.joined_at`,
    )
    .all(userId);
}

/** Eslatma kuniga bir marta (hamma kuzatuvchilar uchun umumiy). true — bugun hali yuborilmagan edi. */
export function claimNudge(db, userId, now = Date.now()) {
  const today = localDate(now);
  return (
    Number(
      db.prepare('UPDATE users SET last_nudge_date = ? WHERE id = ? AND (last_nudge_date IS NULL OR last_nudge_date != ?)').run(today, userId, today)
        .changes,
    ) === 1
  );
}

/** Eslatma yetib bormadi — bugun yana urinish mumkin. */
export function releaseNudge(db, userId) {
  db.prepare('UPDATE users SET last_nudge_date = NULL WHERE id = ?').run(userId);
}

// ---------- Natijalar ----------

/**
 * Javoblar vaqtidan mashqlar va davomiylik (taxminiy): uzoq tanaffus hisobga olinmaydi.
 * @param {{at:number, correct:number}[]} rows vaqt bo'yicha o'sish tartibida
 * @returns {{sessions:{start:number,end:number,ms:number,n:number,ok:number}[], msByDay:Map<string,number>}}
 */
export function activity(rows) {
  const sessions = [];
  const msByDay = new Map();
  let cur = null;
  for (const r of rows) {
    const gap = cur ? r.at - cur.end : Infinity;
    let ms;
    if (gap > SESSION_GAP_MS) {
      ms = FIRST_ANSWER_MS;
      cur = { start: r.at, end: r.at, ms: 0, n: 0, ok: 0 };
      sessions.push(cur);
    } else ms = Math.min(gap, IDLE_CAP_MS);
    cur.end = r.at;
    cur.ms += ms;
    cur.n++;
    cur.ok += r.correct ? 1 : 0;
    const day = localDate(r.at);
    msByDay.set(day, (msByDay.get(day) ?? 0) + ms);
  }
  return { sessions, msByDay };
}

const minutes = (ms) => (ms > 0 ? Math.max(1, Math.round(ms / 60_000)) : 0);

function reviewsSince(db, userId, since) {
  return db.prepare('SELECT at, correct FROM reviews WHERE user_id = ? AND at >= ? ORDER BY at, id').all(userId, since);
}

function overview(db, userId, now, act) {
  const user = repo.getUser(db, userId);
  const st = repo.stats(db, userId, now);
  const lastPractice = db.prepare('SELECT MAX(at) at FROM reviews WHERE user_id = ?').get(userId).at;
  // Oxirgi 7 kun, bugun — oxirgisi. weekday: 0 — dushanba.
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = localDate(now - (6 - i) * DAY_MS);
    return { weekday: (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7, minutes: minutes(act.msByDay.get(date)) };
  });
  return {
    streak: st.streak,
    today: { n: st.today.n, pct: st.today.pct, minutes: days[6].minutes },
    week: { n: st.week.n, pct: st.week.pct, minutes: days.reduce((a, d) => a + d.minutes, 0), activeDays: days.filter((d) => d.minutes).length },
    days,
    left: st.due + st.newAvailable,
    lastSeen: Math.max(user.last_seen ?? 0, lastPractice ?? 0) || null,
    idleDays: lastPractice ? Math.round((startOfLocalDay(now) - startOfLocalDay(lastPractice)) / DAY_MS) : null,
    stats: st,
  };
}

/** Ro'yxat uchun qisqa natija. */
export function memberSummary(db, userId, now = Date.now()) {
  const { stats, ...rest } = overview(db, userId, now, activity(reviewsSince(db, userId, startOfLocalDay(now) - 6 * DAY_MS)));
  return rest;
}

/** Bitta bolaning to'liq natijasi: qutilar, qiyin so'zlar, mashqlar tarixi. */
export function memberDetail(db, userId, now = Date.now()) {
  const since = startOfLocalDay(now) - (HISTORY_DAYS - 1) * DAY_MS;
  const act = activity(reviewsSince(db, userId, since));
  const { stats, ...rest } = overview(db, userId, now, act);
  const hard = db
    .prepare(
      `SELECT c.word, c.translation, COUNT(*) wrong FROM reviews r JOIN cards c ON c.id = r.card_id AND c.user_id = r.user_id
       WHERE r.user_id = ? AND r.at >= ? AND r.correct = 0 GROUP BY c.id HAVING wrong >= 2 ORDER BY wrong DESC, MAX(r.at) DESC LIMIT 7`,
    )
    .all(userId, since);
  return {
    ...rest,
    total: stats.total,
    boxes: stats.boxes,
    mastered: stats.mastered,
    hard,
    sessions: act.sessions.slice(-10).reverse().map((s) => ({ start: s.start, end: s.end, minutes: minutes(s.ms), n: s.n, pct: Math.round((100 * s.ok) / s.n) })),
  };
}

/** E'tibor kerak bo'lganlar oldinda: 3+ kun mashq qilmagan (yoki umuman), keyin aniqligi past. */
export function byAttention(a, b) {
  const idle = (x) => (x.idleDays === null ? Infinity : x.idleDays >= 3 ? x.idleDays : 0);
  const [ia, ib] = [idle(a), idle(b)];
  if (ia !== ib) return ib > ia ? 1 : -1;
  return (a.week.pct ?? 101) - (b.week.pct ?? 101);
}
