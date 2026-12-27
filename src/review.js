// Takrorlash sessiyasi: navbat, savol turi, javobni qayd qilish.
// Telegram'ga bog'liq emas — testlarda to'g'ridan-to'g'ri ishlatiladi.
import * as repo from './repo.js';
import { checkAnswer, sameTranslation } from './check.js';

export const SESSION_MAX = 30;
export const MODES = ['card', 'choice', 'type', 'mixed'];

/** Aralash rejimda savol turini tanlash. 4 variant uchun kamida 3 ta boshqa tarjima kerak. */
export function pickMode(userMode, canChoice, rand = Math.random) {
  let mode = userMode;
  if (mode === 'mixed') mode = ['card', 'choice', 'type'][Math.floor(rand() * 3)];
  if (mode === 'choice' && !canChoice) mode = 'card';
  return mode;
}

export function shuffle(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Bitta savol: tur, 4 variant (kerak bo'lsa).
 * Yangi so'z bilan birinchi tanishuv — doim kartochka.
 */
export function makeQuestion(db, userId, card, userMode, practice = false, rand = Math.random) {
  const others = repo.distractors(db, userId, card, 3);
  const isNew = card.box === 0 && !practice;
  const mode = isNew ? 'card' : pickMode(userMode, others.length === 3, rand);
  const q = { card, mode, practice, isNew };
  if (mode === 'choice') {
    q.options = shuffle([card.translation, ...others], rand);
    q.correctIndex = q.options.indexOf(card.translation);
  }
  return q;
}

/** Mini App uchun: bugungi savollar ro'yxati (vaqti kelganlar, keyin yangilar). */
export function buildQuestions(db, user, now = Date.now(), max = SESSION_MAX, rand = Math.random) {
  const due = repo.dueCards(db, user.id, now, max);
  const fresh = repo.newCards(db, user.id, Math.min(repo.newQuotaLeft(user, now), max - due.length));
  const qs = [...due, ...fresh].map((c) => makeQuestion(db, user.id, c, user.mode, false, rand));
  // Yangi so'z avval kartochkada tanishtiriladi; tanlangan test turi (variant/yozish) shu sessiya
  // oxirida mashq sifatida so'raladi — jadvalga ta'sir qilmaydi.
  if (user.mode !== 'card') {
    for (const c of fresh) {
      const q = makeQuestion(db, user.id, c, user.mode, true, rand);
      if (q.mode !== 'card') qs.push(q);
    }
  }
  return qs;
}

export const ASSIGN_WORDS = 10;

/**
 * Vazifa mashqi: yangi so'z avval kartochkada, keyin 4 variant yoki yozishda so'raladi (kunlik limitga qaramaydi).
 * Takrorlash vaqti kelmagan so'z — mashq sifatida, jadvali o'zgarmaydi.
 */
export function buildAssignmentQuestions(db, user, cards, now = Date.now(), rand = Math.random) {
  const mode = user.mode === 'card' ? 'mixed' : user.mode;
  const test = (c, practice) => {
    const q = makeQuestion(db, user.id, c, mode, practice, rand);
    return q.mode === 'card' ? makeQuestion(db, user.id, c, 'type', practice, rand) : q;
  };
  const fresh = cards.filter((c) => c.box === 0);
  return [
    ...cards.filter((c) => c.box !== 0).map((c) => test(c, c.due_at > now)),
    ...fresh.map((c) => makeQuestion(db, user.id, c, mode, false, rand)),
    ...fresh.map((c) => test(c, true)),
  ];
}

/**
 * Yozish rejimi: tarjima ko'rsatiladi, foydalanuvchi so'zning o'zini yozadi.
 * Tarjimasi aynan bir xil boshqa so'zi — 'synonym' (savoldan farqlab bo'lmaydi, to'g'ri).
 * Boshqa ma'noli so'zi esa bitta harf farq qilsa ham (house / horse) imlo xatosi emas — 'wrong'.
 * @returns {'exact'|'typo'|'synonym'|'wrong'}
 */
export function checkWord(db, userId, card, text) {
  const res = checkAnswer(text, card.word);
  if (res === 'exact') return res;
  const typed = repo.otherWords(db, userId, card.id).filter((c) => checkAnswer(text, c.word) === 'exact');
  if (typed.some((c) => sameTranslation(c.translation, card.translation))) return 'synonym';
  return typed.length ? 'wrong' : res;
}

/**
 * Javobni tekshirish: kartochka — o'zi baholaydi, variant — matn bo'yicha, yozish — checkWord.
 * @returns {'exact'|'typo'|'synonym'|'wrong'}
 */
export function gradeAnswer(db, userId, card, mode, { known, choice, text } = {}) {
  if (mode === 'card') return known ? 'exact' : 'wrong';
  if (mode === 'choice') return choice === card.translation ? 'exact' : 'wrong';
  if (mode === 'type') return checkWord(db, userId, card, text ?? '');
  throw new Error('bad mode');
}

export class ReviewSession {
  constructor(userId, items) {
    this.userId = userId;
    this.queue = items; // [{cardId, practice}]
    this.pos = 0;
    this.seq = 0;
    this.current = null;
    this.ok = 0;
    this.wrong = 0;
    this.requeued = new Set();
    this.messageId = null;
  }

  /** Bugungi navbat: avval vaqti kelgan so'zlar, keyin limit doirasida yangilari. */
  static start(db, user, now = Date.now(), max = SESSION_MAX) {
    const due = repo.dueCards(db, user.id, now, max);
    const fresh = repo.newCards(db, user.id, Math.min(repo.newQuotaLeft(user, now), max - due.length));
    const items = [...due, ...fresh].map((c) => ({ cardId: c.id, practice: false }));
    return new ReviewSession(user.id, items);
  }

  get size() {
    return this.queue.length;
  }

  get remaining() {
    return this.queue.length - this.pos;
  }

  /**
   * Keyingi savol yoki null (sessiya tugadi).
   * @returns {{seq, card, mode, options?, correctIndex?, practice, isNew}|null}
   */
  next(db, userMode, rand = Math.random) {
    while (this.pos < this.queue.length) {
      const item = this.queue[this.pos++];
      const card = repo.getCard(db, this.userId, item.cardId);
      if (!card) continue; // o'chirilgan
      const q = { seq: ++this.seq, ...makeQuestion(db, this.userId, card, userMode, item.practice, rand) };
      this.current = q;
      return q;
    }
    this.current = null;
    return null;
  }

  /** Joriy savolga javob. Xato javob berilgan so'z sessiya oxirida yana bir marta so'raladi. */
  answer(db, correct, now = Date.now()) {
    const q = this.current;
    if (!q) return null;
    this.current = null;
    if (correct) this.ok++;
    else this.wrong++;
    const st = repo.recordAnswer(db, this.userId, q.card, correct, q.mode, now, { practice: q.practice });
    if (!correct && !this.requeued.has(q.card.id)) {
      this.requeued.add(q.card.id);
      this.queue.push({ cardId: q.card.id, practice: true });
    }
    return { question: q, state: st };
  }
}
