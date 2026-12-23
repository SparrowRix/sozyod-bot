// Telegram Mini App initData tekshiruvi.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';

export const MAX_AGE_SEC = 24 * 60 * 60;

/** Test va lokal ishlab chiqish uchun: imzolangan initData yaratish. */
export function signInitData(token, fields) {
  const params = new URLSearchParams(fields);
  params.set('hash', computeHash(token, params));
  return params.toString();
}

function computeHash(token, params) {
  const check = [...params.entries()]
    .filter(([k]) => k !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  return crypto.createHmac('sha256', secret).update(check).digest('hex');
}

/**
 * @returns {{id:number, first_name?:string}|null} — imzo to'g'ri va eskirmagan bo'lsa foydalanuvchi
 */
export function verifyInitData(initData, token, nowSec = Math.floor(Date.now() / 1000), maxAge = MAX_AGE_SEC) {
  if (!initData || typeof initData !== 'string') return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const expected = computeHash(token, params);
  if (!crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expected, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAge) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !Number.isSafeInteger(user.id)) return null;
    return user;
  } catch {
    return null;
  }
}
