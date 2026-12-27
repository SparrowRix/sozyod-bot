// Kichik QR generator (kutubxonasiz): faqat 4-versiya, L daraja, 78 baytgacha matn — taklif havolasi uchun yetarli.
globalThis.qrMatrix = (text) => {
  const SIZE = 33, DATA = 80, ECC = 20;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 78) throw new Error('QR: matn uzun');

  // Ma'lumot: bayt rejimi (0100), uzunlik, matn, to'ldirgich
  const bits = [];
  const push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  push(4, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, 4);
  const code = [];
  for (let i = 0; i < bits.length; i += 8) code.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0xec; code.length < DATA; p ^= 0xec ^ 0x11) code.push(p);

  // Rid-Solomon, GF(256), 0x11D
  const mul = (a, b) => {
    let r = 0;
    for (; b; b >>= 1, a = (a << 1) ^ (a & 128 ? 0x11d : 0)) if (b & 1) r ^= a;
    return r;
  };
  let gen = [1];
  for (let i = 0, root = 1; i < ECC; i++, root = mul(root, 2)) {
    const next = [...gen, 0];
    gen.forEach((g, j) => (next[j + 1] ^= mul(g, root)));
    gen = next;
  }
  const rem = [...code, ...Array(ECC).fill(0)];
  for (let i = 0; i < DATA; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, j) => (rem[i + j] ^= mul(g, f)));
  }
  const all = [...code, ...rem.slice(DATA)];

  // Xizmat naqshlari
  const m = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) m[y][x] = v ? 1 : 0; };
  for (let i = 0; i < SIZE; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(26 + dx, 26 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  // Format: L daraja (01), 0-niqob
  const fmt = 0b01 << 3;
  let bch = fmt;
  for (let i = 0; i < 10; i++) bch = (bch << 1) ^ ((bch >> 9) * 0x537);
  const f = ((fmt << 10) | bch) ^ 0x5412;
  const fb = (i) => (f >> i) & 1;
  for (let i = 0; i < 6; i++) set(8, i, fb(i));
  set(8, 7, fb(6)); set(8, 8, fb(7)); set(7, 8, fb(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, fb(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, fb(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, fb(i));
  set(8, SIZE - 8, 1);

  // Ma'lumotni ilon izi bo'ylab joylash
  let k = 0;
  for (let right = SIZE - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let v = 0; v < SIZE; v++) for (const x of [right, right - 1]) {
      const y = up ? SIZE - 1 - v : v;
      if (m[y][x] !== null) continue;
      const bit = k < all.length * 8 ? (all[k >> 3] >> (7 - (k & 7))) & 1 : 0;
      k++;
      m[y][x] = bit ^ ((x + y) % 2 === 0 ? 1 : 0);
    }
  }
  return m;
};
