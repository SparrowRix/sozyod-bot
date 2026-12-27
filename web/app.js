// So'z yodlash — Telegram Mini App (kutubxonasiz).
(() => {
  'use strict';

  const tg = window.Telegram?.WebApp;
  const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
  const AUTH = tg?.initData ? `tma ${tg.initData}` : isLocal ? 'dev' : null;

  const MODES = { mixed: 'Aralash', card: 'Kartochka', choice: '4 variant', type: 'Yozish' };
  const INTERVALS = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 30 };
  const $app = document.getElementById('app');
  const $tabs = document.getElementById('tabs');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const haptic = (type) => tg?.HapticFeedback?.notificationOccurred?.(type);
  const tap = () => tg?.HapticFeedback?.selectionChanged?.();

  const ICONS = {
    flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
  };
  const ic = (n, s = 20, w = 2) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;
  const DAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
  const DAY_NAMES = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
  const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

  let toastTimer;
  function toast(text) {
    const el = document.getElementById('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 2200);
  }

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: { Authorization: AUTH || '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
    }).catch((e) => {
      throw new Error(e.name === 'TimeoutError' ? 'server javob bermadi' : 'tarmoq xatosi');
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function confirmDialog(text) {
    return new Promise((resolve) => (tg?.showConfirm ? tg.showConfirm(text, resolve) : resolve(window.confirm(text))));
  }

  function boxLabel(box) {
    if (box === 0) return 'Y';
    if (box === 6) return '★';
    return `${box}`;
  }

  function boxInfo(box) {
    if (box == null) return '';
    const d = INTERVALS[box];
    const when = d === 1 ? 'ertaga' : `${d} kundan keyin`;
    return box === 6 ? `O'zlashtirilgan — ${when}` : `${box}-quti — ${when}`;
  }

  /** TOG usuli: obraz va garmonizatsiya bloki. */
  function notesHtml(x) {
    if (!x.imagery && !x.mnemonic) return '';
    return `<div class="notes">${x.imagery ? `<div><span>Obraz</span>${esc(x.imagery)}</div>` : ''}${
      x.mnemonic ? `<div><span>Garmonizatsiya</span>${esc(x.mnemonic)}</div>` : ''}</div>`;
  }

  // ---------------- Holat va navigatsiya ----------------

  let state = null; // {user, stats}
  let tab = 'home';

  async function loadState() {
    state = await api('GET', '/api/state');
  }

  function setTab(name) {
    tab = name;
    for (const b of $tabs.querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === name);
    window.scrollTo(0, 0);
    render();
  }

  $tabs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b && b.dataset.tab !== tab) {
      tap();
      setTab(b.dataset.tab);
    }
  });

  function render() {
    $tabs.hidden = false;
    tg?.BackButton?.hide();
    ({ home: renderHome, words: renderWords, decks: renderDecks, settings: renderSettings })[tab]();
  }

  // ---------------- Bosh sahifa ----------------

  async function renderHome() {
    try {
      await loadState();
    } catch (e) {
      return showError(e);
    }
    const s = state.stats;
    const todo = s.due + s.newAvailable;
    const b = s.boxes;
    const pct = (x) => (x.pct == null ? '—' : `${x.pct}%`);
    const d = new Date(Date.now() + 5 * 3600e3);
    const dateStr = `${DAY_NAMES[s.weekday]}, ${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}`;
    const title = todo ? [`${todo} so'z`, 'sizni kutmoqda'] : s.total ? ['Bugungi reja', 'bajarildi'] : ["Hali so'z", "yo'q"];
    const segs = [0, 1, 2, 3, 4, 5, 6].filter((k) => b[k])
      .map((k) => `<div class="b${k}" style="flex:${b[k]}"></div>`).join('');
    const week = DAYS.map((n, i) => `<div class="day ${s.weekDays[i] ? 'done' : i === s.weekday ? 'today' : ''} ${i <= s.weekday ? 'past' : ''}">
      <div class="dot">${s.weekDays[i] ? ic('check', 18, 2.6) : ''}</div><span>${n}</span></div>`).join('');
    $app.innerHTML = `
      <div class="home-top"><span class="muted">${dateStr}</span><span class="streak">${ic('flame', 18)} ${s.streak} kun</span></div>
      <h1 class="display">${title[0]}<br><span>${title[1]}</span></h1>
      ${todo
        ? `<button class="cta" id="start"><span class="txt"><b>Mashqni boshlash</b>
            <small>${s.due} ta takror · ${s.newAvailable} ta yangi · ~${Math.max(1, Math.round(todo / 4))} daqiqa</small></span>
            <span class="go">${ic('arrow', 22)}</span></button>`
        : s.total
          ? `<div class="card muted">Ertaga davom etamiz. Yangi so'z qo'shishingiz mumkin.</div>`
          : `<div class="btns" style="margin-bottom:14px"><button class="btn" data-go="words">So'z qo'shish</button><button class="btn secondary" data-go="decks">To'plam tanlash</button></div>`}
      <div class="card">
        <div class="card-head"><b>Shu hafta</b><span class="muted">${s.week.n} ta javob</span></div>
        <div class="week">${week}</div>
      </div>
      <div class="card">
        <div class="card-head"><b>Qutilar</b><span class="muted">${s.total} ta so'z</span></div>
        <div class="segbar">${segs}</div>
        <div class="nums">
          <div><b>${b[0]}</b><span>Yangi</span></div>
          <div><b>${b[1] + b[2]}</b><span>1–2 quti</span></div>
          <div><b>${b[3] + b[4] + b[5]}</b><span>3–5 quti</span></div>
          <div><b>${b[6]}</b><span>Yodlangan</span></div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><b>Aniqlik</b><span class="muted">bugun ${s.today.n} ta javob</span></div>
        <div class="nums three">
          <div><b>${pct(s.today)}</b><span>Bugun</span></div>
          <div><b>${pct(s.week)}</b><span>7 kun</span></div>
          <div><b>${pct(s.all)}</b><span>Jami</span></div>
        </div>
      </div>`;
    $app.querySelector('#start')?.addEventListener('click', startReview);
    for (const el of $app.querySelectorAll('[data-go]')) el.addEventListener('click', () => setTab(el.dataset.go));
  }

  // ---------------- Takrorlash ----------------

  let session = null;

  async function startReview() {
    tap();
    let data;
    try {
      data = await api('GET', '/api/review');
    } catch (e) {
      return showError(e);
    }
    if (!data.questions.length) {
      toast("Hozircha takrorlanadigan so'z yo'q");
      return render();
    }
    session = { queue: data.questions, pos: 0, ok: 0, wrong: 0, requeued: new Set(), answered: false };
    $tabs.hidden = true;
    if (tg?.BackButton) {
      tg.BackButton.show();
      tg.BackButton.onClick(exitReview);
    }
    showQuestion();
  }

  function exitReview() {
    tg?.BackButton?.offClick(exitReview);
    session = null;
    render();
  }

  function showQuestion() {
    const s = session;
    if (s.pos >= s.queue.length) return showSummary();
    const q = s.queue[s.pos];
    s.answered = false;
    const tag = q.practice ? "takror" : q.isNew ? "yangi so'z" : q.box === 6 ? "o'zlashtirilgan" : `${q.box}-quti`;
    let body = '';
    if (q.mode === 'card') {
      body = `<button class="btn" id="reveal">Javobni ko'rsatish</button>`;
    } else if (q.mode === 'choice') {
      body = `<div class="options">${q.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
    } else {
      body = `<form id="typeForm"><input id="answer" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Chet tilida yozing"></form>
        <div class="spacer"></div>
        <div class="btns"><button class="btn secondary" id="dunno">Bilmayman</button><button class="btn" id="check">Tekshirish</button></div>`;
    }
    $app.innerHTML = `
      <div class="review-top">
        <button class="icon-btn" id="close" aria-label="Yopish">${ic('x')}</button>
        <div class="progress"><div style="width:${(s.pos / s.queue.length) * 100}%"></div></div>
        <div class="muted">${s.pos + 1}/${s.queue.length}</div>
      </div>
      <div class="qcard"><div class="tag">${tag}</div><div class="word">${esc(q.mode === 'type' ? q.translation : q.word)}</div>
        ${q.mode !== 'card' && (q.imagery || q.mnemonic) ? `<div id="hint-area"><button class="link" id="hint">${ic('bulb', 18)} Ishora</button></div>` : ''}
        <div id="reveal-area"></div></div>
      <div id="controls">${body}</div>`;
    $app.querySelector('#close').addEventListener('click', exitReview);
    $app.querySelector('#hint')?.addEventListener('click', () => {
      tap();
      $app.querySelector('#hint-area').innerHTML = notesHtml(q);
    });

    if (q.mode === 'card') {
      $app.querySelector('#reveal').addEventListener('click', () => {
        tap();
        $app.querySelector('#reveal-area').innerHTML = `<div class="tr">${esc(q.translation)}</div>${notesHtml(q)}`;
        $app.querySelector('#controls').innerHTML = `<div class="btns">
          <button class="btn bad" id="no">Bilmadim</button><button class="btn ok" id="yes">Bildim</button></div>`;
        $app.querySelector('#no').addEventListener('click', () => answer({ known: false }));
        $app.querySelector('#yes').addEventListener('click', () => answer({ known: true }));
      });
    } else if (q.mode === 'choice') {
      for (const b of $app.querySelectorAll('.options button')) {
        b.addEventListener('click', () => answer({ choice: q.options[Number(b.dataset.i)] }, b));
      }
    } else {
      const input = $app.querySelector('#answer');
      setTimeout(() => input.focus(), 50);
      const submit = (e) => {
        e?.preventDefault();
        if (!input.value.trim()) return input.focus();
        answer({ text: input.value });
      };
      $app.querySelector('#typeForm').addEventListener('submit', submit);
      $app.querySelector('#check').addEventListener('click', submit);
      $app.querySelector('#dunno').addEventListener('click', () => answer({ text: '' }));
    }
  }

  async function answer(payload, chosenBtn) {
    const s = session;
    if (!s || s.answered) return;
    s.answered = true;
    const q = s.queue[s.pos];
    let r;
    try {
      r = await api('POST', '/api/answer', { cardId: q.id, mode: q.mode, practice: !!q.practice, ...payload });
    } catch (e) {
      s.answered = false;
      return toast(`Xato: ${e.message}`);
    }
    haptic(r.correct ? 'success' : 'error');
    if (r.correct) s.ok++;
    else s.wrong++;
    // Xato so'z sessiya oxirida yana bir marta (kartochka ko'rinishida) so'raladi.
    if (!r.correct && !s.requeued.has(q.id)) {
      s.requeued.add(q.id);
      s.queue.push({
        id: q.id, word: r.word, translation: r.translation, imagery: r.imagery, mnemonic: r.mnemonic,
        mode: 'card', practice: true, box: 1,
      });
    }

    if (q.mode === 'choice') {
      for (const b of $app.querySelectorAll('.options button')) {
        b.disabled = true;
        if (q.options[Number(b.dataset.i)] === r.translation) b.classList.add('right');
      }
      if (!r.correct) chosenBtn?.classList.add('wrong');
    }
    const verdict = r.correct ? ({ typo: "To'g'ri (kichik xato bilan)", synonym: `«${esc(payload.text)}» ham to'g'ri` }[r.result] ?? "To'g'ri") : 'Xato';
    $app.querySelector('#reveal-area').innerHTML = `
      ${q.mode !== 'choice' ? `<div class="tr">${esc(q.mode === 'type' ? r.word : r.translation)}</div>` : ''}
      ${q.mode === 'type' && !r.correct && payload.text ? `<div class="muted">Siz: ${esc(payload.text)}</div>` : ''}
      <div class="verdict ${r.correct ? 'ok' : 'bad'}">${verdict}</div>
      <div class="boxinfo">${q.practice ? 'mashq — jadval o\'zgarmaydi' : esc(boxInfo(r.box))}</div>
      ${notesHtml(r)}`;
    $app.querySelector('#hint-area')?.remove();
    const controls = $app.querySelector('#controls');
    const keepOptions = q.mode === 'choice' ? controls.querySelector('.options').outerHTML : '';
    controls.innerHTML = `${keepOptions}<button class="btn" id="next">Keyingi →</button>`;
    const next = () => {
      if (session !== s) return;
      s.pos++;
      showQuestion();
    };
    controls.querySelector('#next').addEventListener('click', next);
    controls.querySelector('#next').focus();
  }

  async function showSummary() {
    const s = session;
    tg?.BackButton?.offClick(exitReview);
    tg?.BackButton?.hide();
    await loadState().catch(() => {});
    const more = state ? state.stats.due + state.stats.newAvailable : 0;
    const total = s.ok + s.wrong;
    $app.innerHTML = `
      <div class="card summary">
        <div class="big">${ic('check', 34, 2.6)}</div>
        <h1>Sessiya tugadi!</h1>
        <p>To'g'ri: <b>${s.ok}</b> &nbsp;·&nbsp; Xato: <b>${s.wrong}</b></p>
        <p class="muted">Aniqlik: ${total ? Math.round((100 * s.ok) / total) : 0}% · ${state?.stats.streak ?? 0} kun ketma-ket</p>
        <div class="spacer"></div>
        ${more ? `<button class="btn" id="again">Yana ${more} ta so'z →</button><div class="spacer"></div>` : ''}
        <button class="btn secondary" id="home">Bosh sahifa</button>
      </div>`;
    session = null;
    $app.querySelector('#again')?.addEventListener('click', startReview);
    $app.querySelector('#home').addEventListener('click', () => setTab('home'));
  }

  // ---------------- So'zlar ----------------

  let wordsQuery = '';
  let addMode = 'one'; // one — bitta so'z (TOG maydonlari bilan), list — ro'yxat
  const cardsById = new Map();

  const TOG_HELP = `<b>TOG usuli:</b> <b>T</b>arjima → <b>O</b>braz (ma'noni ko'z oldiga keltiradigan tasvir) →
    <b>G</b>armonizatsiya (so'z tovushini tanish so'zga bog'lab, hammasini bitta sahnaga birlashtirish).`;

  function tabsHtml() {
    return `<div class="seg" id="addMode" style="margin-bottom:12px">
      <button data-v="one" class="${addMode === 'one' ? 'on' : ''}">Bitta so'z</button>
      <button data-v="list" class="${addMode === 'list' ? 'on' : ''}">Ro'yxat</button></div>`;
  }

  function addFormHtml() {
    if (addMode === 'list') {
      return `<textarea id="newWords" placeholder="apple - olma&#10;book - kitob | qalin qizil kitob | kitob — «buk», bukilib qolgan kitob"></textarea>
        <div class="muted" style="margin:6px 2px 10px">Har qatorda bitta: <b>so'z - tarjima</b>, xohlasangiz
          <b>| obraz | garmonizatsiya</b>. Bir nechta tarjima vergul bilan.</div>
        <button class="btn" id="addBtn">Qo'shish</button>`;
    }
    return `<div class="form">
        <input id="fWord" placeholder="So'z (masalan: apple)" autocomplete="off" autocapitalize="off">
        <input id="fTr" placeholder="Tarjima (masalan: olma)" autocomplete="off">
        <textarea id="fIm" rows="2" placeholder="Obraz (ixtiyoriy): qip-qizil, yaltiroq olma"></textarea>
        <textarea id="fMn" rows="2" placeholder="Garmonizatsiya (ixtiyoriy): «ep-pl» — olmani epchillik bilan plastikka o'radim"></textarea>
      </div>
      <div class="muted" style="margin:6px 2px 10px">${TOG_HELP}</div>
      <button class="btn" id="addBtn">Qo'shish</button>`;
  }

  async function renderWords() {
    $app.innerHTML = `
      <h1>So'zlar</h1>
      <div class="card">${tabsHtml()}<div id="addForm">${addFormHtml()}</div></div>
      <input id="search" type="search" placeholder="Qidirish" value="${esc(wordsQuery)}">
      <div class="spacer"></div>
      <div id="wordList"><div class="loading">Yuklanmoqda…</div></div>`;
    $app.querySelector('#addMode').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.dataset.v === addMode) return;
      tap();
      addMode = b.dataset.v;
      renderWords();
    });
    $app.querySelector('#addBtn').addEventListener('click', addWords);
    let t;
    $app.querySelector('#search').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        wordsQuery = e.target.value;
        loadWords(true);
      }, 250);
    });
    loadWords(true);
  }

  async function addWords() {
    let body;
    if (addMode === 'list') {
      const ta = $app.querySelector('#newWords');
      if (!ta.value.trim()) return ta.focus();
      body = { text: ta.value };
    } else {
      const w = $app.querySelector('#fWord');
      const tr = $app.querySelector('#fTr');
      if (!w.value.trim()) return w.focus();
      if (!tr.value.trim()) return tr.focus();
      body = { items: [{ word: w.value, translation: tr.value, imagery: $app.querySelector('#fIm').value, mnemonic: $app.querySelector('#fMn').value }] };
    }
    try {
      const r = await api('POST', '/api/cards', body);
      let msg = `Qo'shildi: ${r.added}`;
      if (r.updated) msg += ` · yangilandi: ${r.updated}`;
      if (r.skipped) msg += ` · bor edi: ${r.skipped}`;
      if (r.bad.length) msg += ` · tushunilmadi: ${r.bad.length}`;
      haptic(r.added || r.updated ? 'success' : 'warning');
      toast(msg);
      if (addMode === 'list') $app.querySelector('#newWords').value = r.bad.join('\n');
      else {
        for (const id of ['#fWord', '#fTr', '#fIm', '#fMn']) $app.querySelector(id).value = '';
        $app.querySelector('#fWord').focus();
      }
      loadWords(true);
    } catch (e) {
      toast(`Xato: ${e.message}`);
    }
  }

  let wordsOffset = 0;
  async function loadWords(reset) {
    const box = document.getElementById('wordList');
    if (!box) return;
    if (reset) {
      wordsOffset = 0;
      cardsById.clear();
    }
    let r;
    try {
      r = await api('GET', `/api/cards?offset=${wordsOffset}&q=${encodeURIComponent(wordsQuery)}`);
    } catch (e) {
      box.innerHTML = `<div class="empty">Xato: ${esc(e.message)}</div>`;
      return;
    }
    for (const c of r.items) cardsById.set(c.id, c);
    const items = r.items
      .map((c) => `<div class="item tappable" data-id="${c.id}">
        <span class="badge">${boxLabel(c.box)}</span>
        <div class="grow"><div class="w">${esc(c.word)}${c.imagery || c.mnemonic ? ' <span class="tog">TOG</span>' : ''}</div>
          <div class="t">${esc(c.translation)}</div></div>
        <span class="chev">›</span></div>`)
      .join('');
    if (reset) {
      box.innerHTML = r.total
        ? `<div class="muted" style="margin:0 4px 6px">Jami: ${r.total} · tahrirlash uchun so'zni bosing</div><div class="list">${items}</div><div id="more"></div>`
        : `<div class="empty">${wordsQuery ? 'Hech narsa topilmadi' : "Hali so'z yo'q. Yuqoriga yozing yoki «To'plamlar» bo'limidan tanlang."}</div>`;
      box.querySelector('.list')?.addEventListener('click', (e) => {
        const row = e.target.closest('.item');
        if (row) editCard(cardsById.get(Number(row.dataset.id)));
      });
    } else {
      box.querySelector('.list').insertAdjacentHTML('beforeend', items);
    }
    wordsOffset += r.items.length;
    const more = box.querySelector('#more');
    if (more) {
      more.innerHTML = wordsOffset < r.total ? `<button class="btn secondary" style="margin-top:10px">Yana yuklash</button>` : '';
      more.querySelector('button')?.addEventListener('click', () => loadWords(false));
    }
  }

  function editCard(c) {
    if (!c) return;
    tap();
    $tabs.hidden = true;
    const back = () => {
      tg?.BackButton?.offClick(back);
      render();
    };
    if (tg?.BackButton) {
      tg.BackButton.show();
      tg.BackButton.onClick(back);
    }
    window.scrollTo(0, 0);
    $app.innerHTML = `
      <div class="review-top"><button class="icon-btn" id="close" aria-label="Orqaga">${ic('back')}</button>
        <div class="grow"><b>So'zni tahrirlash</b></div><span class="badge">${boxLabel(c.box)}</span></div>
      <div class="card form">
        <label>So'z<input id="eWord" value="${esc(c.word)}" autocomplete="off" autocapitalize="off"></label>
        <label>Tarjima<input id="eTr" value="${esc(c.translation)}" autocomplete="off"></label>
        <label>Obraz<textarea id="eIm" rows="3" placeholder="Ma'noni ko'z oldiga keltiradigan tasvir">${esc(c.imagery || '')}</textarea></label>
        <label>Garmonizatsiya<textarea id="eMn" rows="3" placeholder="So'z tovushini tanish so'zga bog'lovchi ibora">${esc(c.mnemonic || '')}</textarea></label>
        <div class="muted">${TOG_HELP}</div>
      </div>
      <button class="btn" id="save">Saqlash</button>
      <div class="spacer"></div>
      <button class="btn secondary" id="del" style="color:var(--danger)">O'chirish</button>`;
    $app.querySelector('#close').addEventListener('click', back);
    $app.querySelector('#save').addEventListener('click', async () => {
      const word = $app.querySelector('#eWord').value.trim();
      const translation = $app.querySelector('#eTr').value.trim();
      if (!word || !translation) return toast("So'z va tarjima bo'sh bo'lmasin");
      try {
        await api('PATCH', `/api/cards/${c.id}`, {
          word, translation, imagery: $app.querySelector('#eIm').value, mnemonic: $app.querySelector('#eMn').value,
        });
        haptic('success');
        toast('Saqlandi');
        back();
      } catch (e) {
        toast(e.message === 'duplicate' ? "Bunday so'z allaqachon bor" : `Xato: ${e.message}`);
      }
    });
    $app.querySelector('#del').addEventListener('click', async () => {
      if (!(await confirmDialog(`«${c.word}» o'chirilsinmi?`))) return;
      try {
        await api('DELETE', `/api/cards/${c.id}`);
        toast("O'chirildi");
        back();
      } catch (e) {
        toast(`Xato: ${e.message}`);
      }
    });
  }

  // ---------------- To'plamlar ----------------

  async function renderDecks() {
    $app.innerHTML = `<h1>To'plamlar</h1><div id="deckList"><div class="loading">Yuklanmoqda…</div></div>`;
    let r;
    try {
      r = await api('GET', '/api/decks');
    } catch (e) {
      return showError(e);
    }
    const box = $app.querySelector('#deckList');
    if (!r.decks.length) {
      box.innerHTML = `<div class="empty">Hozircha tayyor to'plam yo'q.${state?.user.isAdmin ? '<br>Admin: botga .txt fayl yuboring.' : ''}</div>`;
      return;
    }
    box.innerHTML = `<div class="list">${r.decks
      .map((d) => `<div class="item deck" data-id="${d.id}">
        <div class="grow"><div class="w">${esc(d.name)}</div>
        <div class="t">${d.words} so'z${d.description ? ` · ${esc(d.description)}` : ''}</div></div>
        <button class="toggle ${d.subscribed ? 'on' : ''}">${d.subscribed ? '✓ Qo\'shilgan' : '+ Qo\'shish'}</button></div>`)
      .join('')}</div>
      <p class="muted" style="margin:10px 4px">To'plamni olib tashlasangiz, hali boshlanmagan so'zlari o'chadi, o'rganilayotganlari qoladi.</p>`;
    for (const b of box.querySelectorAll('.toggle')) {
      b.addEventListener('click', async () => {
        const row = b.closest('.deck');
        const on = b.classList.contains('on');
        if (on && !(await confirmDialog("To'plam olib tashlansinmi?"))) return;
        try {
          const res = await api('POST', `/api/decks/${row.dataset.id}/${on ? 'unsubscribe' : 'subscribe'}`);
          toast(on ? `${res.removed} ta yangi so'z olib tashlandi` : `${res.added} ta so'z qo'shildi`);
          haptic('success');
          renderDecks();
        } catch (e) {
          toast(`Xato: ${e.message}`);
        }
      });
    }
  }

  // ---------------- Sozlamalar ----------------

  async function renderSettings() {
    if (!state) {
      try {
        await loadState();
      } catch (e) {
        return showError(e);
      }
    }
    const u = state.user;
    $app.innerHTML = `
      <h1>Sozlamalar</h1>
      <h2>Test turi</h2>
      <div class="card"><div class="seg" id="mode">${Object.entries(MODES)
        .map(([k, v]) => `<button data-v="${k}" class="${u.mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="muted" style="margin-top:8px">Yangi so'z avval kartochkada ko'rsatiladi, so'ng sessiya oxirida tanlangan turda so'raladi.</div></div>
      <h2>Kuniga yangi so'zlar</h2>
      <div class="card"><div class="seg" id="newPerDay">${[5, 10, 15, 20, 30]
        .map((n) => `<button data-v="${n}" class="${u.newPerDay === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <h2>Eslatma</h2>
      <div class="card">
        <div class="row"><div class="grow">Har kuni eslatish</div><button class="switch ${u.remindEnabled ? 'on' : ''}" id="remind" aria-label="Eslatma"></button></div>
        <div class="spacer"></div>
        <div class="row"><div class="grow">Vaqt (Toshkent)</div><input type="time" id="time" value="${esc(u.remindTime)}"></div>
      </div>
      <p class="muted" style="margin:10px 4px">Leitner usuli: to'g'ri javob — so'z keyingi qutiga (1, 2, 4, 8, 16 kun), xato — 1-qutiga qaytadi. 5-qutidan keyin so'z o'zlashtirilgan hisoblanadi va 30 kunda bir so'raladi.</p>`;

    const save = async (patch) => {
      try {
        const r = await api('PATCH', '/api/settings', patch);
        state.user = r.user;
        tap();
        toast('Saqlandi');
        renderSettings();
      } catch (e) {
        toast(`Xato: ${e.message}`);
      }
    };
    $app.querySelector('#mode').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) save({ mode: b.dataset.v });
    });
    $app.querySelector('#newPerDay').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) save({ newPerDay: Number(b.dataset.v) });
    });
    $app.querySelector('#remind').addEventListener('click', () => save({ remindEnabled: !u.remindEnabled }));
    $app.querySelector('#time').addEventListener('change', (e) => e.target.value && save({ remindTime: e.target.value }));
  }

  function showError(e) {
    $app.innerHTML = `<div class="card empty">${esc(e.message === 'unauthorized'
      ? "Ilovani Telegram ichidan oching."
      : `Xato: ${e.message}`)}<div class="spacer"></div><button class="btn secondary" id="retry">Qayta urinish</button></div>`;
    $app.querySelector('#retry').addEventListener('click', render);
  }

  // ---------------- Ishga tushirish ----------------
  if (tg) {
    for (const f of ['setHeaderColor', 'setBackgroundColor', 'setBottomBarColor']) {
      try { tg[f]?.('#0D0F13'); } catch { /* eski Telegram */ }
    }
    tg.ready();
    tg.expand();
  }
  if (!AUTH) {
    $app.innerHTML = `<div class="card empty">Bu ilova Telegram ichida ishlaydi.<br>Botni oching va «Ochish» tugmasini bosing.</div>`;
  } else {
    render();
  }
})();
