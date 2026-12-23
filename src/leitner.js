// Leitner tizimi: 5 quti + "o'zlashtirilgan" (6).
// 0 — yangi so'z (hali o'rganilmagan).
import { dayStartAfter } from './time.js';

export const NEW_BOX = 0;
export const MASTERED_BOX = 6;
/** Quti -> necha kundan keyin takrorlanadi. */
export const INTERVAL_DAYS = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 30 };

/**
 * Javobdan keyingi holat.
 * To'g'ri: keyingi qutiga (5-dan keyin — o'zlashtirilgan, 30 kunda bir).
 * Xato: 1-qutiga, ertaga yana.
 * @returns {{box:number, dueAt:number}}
 */
export function nextState(box, correct, now = Date.now()) {
  let next;
  if (!correct) next = 1;
  else next = Math.min(Math.max(box, 0) + 1, MASTERED_BOX);
  return { box: next, dueAt: dayStartAfter(now, INTERVAL_DAYS[next]) };
}
