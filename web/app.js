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
    syncWatchTab();
  }

  /** «Kuzatuv» bo'limi faqat ota-ona yoki ustoz ekanini yoqqanlarga ko'rinadi. */
  function syncWatchTab() {
    $tabs.querySelector('[data-tab="watch"]').hidden = !state?.user.observer;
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
    view++;
    $tabs.hidden = false;
    setBack(null);
    tg?.BackButton?.hide();
    ({ home: renderHome, words: renderWords, decks: renderDecks, watch: renderWatch, settings: renderSettings })[tab]();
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
      ${homeAssignments(state.assignments)}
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
    $app.querySelector('#start')?.addEventListener('click', () => startReview());
    for (const el of $app.querySelectorAll('[data-task]')) el.addEventListener('click', () => startReview(Number(el.dataset.task)));
    for (const el of $app.querySelectorAll('[data-go]')) el.addEventListener('click', () => setTab(el.dataset.go));
  }

  // ---------------- Takrorlash ----------------

  let session = null;

  /** taskId — ustoz vazifasi; berilmasa — odatdagi takrorlash. */
  async function startReview(taskId = null) {
    tap();
    let data;
    try {
      data = await api('GET', taskId ? `/api/assignments/${taskId}/review` : '/api/review');
    } catch (e) {
      return showError(e);
    }
    if (!data.questions.length) {
      toast("Hozircha takrorlanadigan so'z yo'q");
      return render();
    }
    session = { taskId, queue: data.questions, pos: 0, ok: 0, wrong: 0, requeued: new Set(), answered: false };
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
    const task = s.taskId && state?.assignments?.find((a) => a.id === s.taskId);
    const taskLeft = task ? task.total - task.done : 0;
    $app.innerHTML = `
      <div class="card summary">
        <div class="big">${ic('check', 34, 2.6)}</div>
        <h1>Sessiya tugadi!</h1>
        <p>To'g'ri: <b>${s.ok}</b> &nbsp;·&nbsp; Xato: <b>${s.wrong}</b></p>
        <p class="muted">Aniqlik: ${total ? Math.round((100 * s.ok) / total) : 0}% · ${state?.stats.streak ?? 0} kun ketma-ket</p>
        <div class="spacer"></div>
        ${task ? `<p>${taskLeft ? `Vazifa: ${task.done} / ${task.total} ta so'z` : '<b>Vazifa tugatildi!</b>'}</p>` : ''}
        ${taskLeft ? `<button class="btn" id="moreTask">Vazifani davom ettirish</button><div class="spacer"></div>` : ''}
        ${more && !taskLeft ? `<button class="btn" id="again">Yana ${more} ta so'z →</button><div class="spacer"></div>` : ''}
        <button class="btn secondary" id="home">Bosh sahifa</button>
      </div>`;
    session = null;
    $app.querySelector('#again')?.addEventListener('click', () => startReview());
    $app.querySelector('#moreTask')?.addEventListener('click', () => startReview(s.taskId));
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

  const DECK_TABS = { topic: 'Mavzular', level: 'Darajalar', freq: "Ko'p ishlatiladigan", other: 'Boshqalar' };
  const deckCat = (d) => (DECK_TABS[d.category] ? d.category : 'other');
  let deckTab = 'topic';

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
    const cats = Object.keys(DECK_TABS).filter((k) => r.decks.some((d) => deckCat(d) === k));
    if (!cats.includes(deckTab)) deckTab = cats[0];
    box.innerHTML = `${cats.length > 1 ? `<div class="seg" id="deckTabs" style="margin-bottom:12px">${cats
      .map((k) => `<button data-v="${k}" class="${k === deckTab ? 'on' : ''}">${DECK_TABS[k]}</button>`).join('')}</div>` : ''}<div class="list">${r.decks
      .filter((d) => deckCat(d) === deckTab)
      .map((d) => `<div class="item deck" data-id="${d.id}" data-words="${d.words}">
        <div class="grow"><div class="w">${esc(d.name)}</div>
        <div class="t">${d.level && d.category === 'topic' ? `${d.level} · ` : ''}${d.words} so'z${d.description ? ` · ${esc(d.description)}` : ''}</div></div>
        <button class="toggle ${d.subscribed ? 'on' : ''}">${d.subscribed ? '✓ Qo\'shilgan' : '+ Qo\'shish'}</button></div>`)
      .join('')}</div>
      <p class="muted" style="margin:10px 4px">To'plamni olib tashlasangiz, hali boshlanmagan so'zlari o'chadi, o'rganilayotganlari qoladi.</p>`;
    box.querySelector('#deckTabs')?.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.dataset.v === deckTab) return;
      tap();
      deckTab = b.dataset.v;
      renderDecks();
    });
    for (const b of box.querySelectorAll('.toggle')) {
      b.addEventListener('click', async () => {
        const row = b.closest('.deck');
        const on = b.classList.contains('on');
        if (on && !(await confirmDialog("To'plam olib tashlansinmi?"))) return;
        try {
          const res = await api('POST', `/api/decks/${row.dataset.id}/${on ? 'unsubscribe' : 'subscribe'}`);
          toast(on ? `${res.removed} ta yangi so'z olib tashlandi` : `${res.added} ta yangi so'z qo'shildi${row.dataset.words > res.added ? `, ${row.dataset.words - res.added} tasi bor edi` : ''}`);
          haptic('success');
          renderDecks();
        } catch (e) {
          toast(`Xato: ${e.message}`);
        }
      });
    }
  }

  // ---------------- Kuzatuv (ota-ona, ustoz) ----------------

  let view = 0; // har ekran almashganda oshadi — kech kelgan javob boshqa ekranni bosib ketmasin
  let backFn = null;
  function setBack(fn) {
    if (backFn) tg?.BackButton?.offClick(backFn);
    backFn = fn;
    if (!tg?.BackButton) return;
    if (fn) {
      tg.BackButton.onClick(fn);
      tg.BackButton.show();
    } else tg.BackButton.hide();
  }

  /** Ichki ekran: ma'lumotni yuklaydi, eskirgan bo'lsa null qaytaradi. */
  async function openSub(back, path) {
    const v = ++view;
    $tabs.hidden = true;
    setBack(back);
    window.scrollTo(0, 0);
    $app.innerHTML = '<div class="loading">Yuklanmoqda…</div>';
    try {
      const r = path ? await api('GET', path) : {};
      return v === view ? r : null;
    } catch (e) {
      if (v === view) {
        $app.innerHTML = `${subHead('')}<div class="card empty">Xato: ${esc(e.message)}</div>`;
        bindClose(back);
      }
      return null;
    }
  }
  const subHead = (title, right = '') => `<div class="review-top"><button class="icon-btn" id="close" aria-label="Orqaga">${ic('back')}</button>
    <div class="grow"><b class="sub-title">${esc(title)}</b></div>${right}</div>`;
  const bindClose = (back) => $app.querySelector('#close').addEventListener('click', back);

  const tz = (ms) => new Date(ms + 5 * 3600e3);
  const hm = (ms) => tz(ms).toISOString().slice(11, 16);
  function dayName(ms) {
    const diff = Math.floor(tz(Date.now()).getTime() / 864e5) - Math.floor(tz(ms).getTime() / 864e5);
    if (diff <= 0) return 'bugun';
    if (diff === 1) return 'kecha';
    return `${tz(ms).getUTCDate()}-${MONTHS[tz(ms).getUTCMonth()]}`;
  }
  const seenText = (ms) => (ms ? `${dayName(ms)} ${hm(ms)}` : 'hali kirmagan');
  const pctText = (p) => (p == null ? '—' : `${p}%`);
  const initials = (name) => esc([...name.trim()].slice(0, 2).join('').toUpperCase());
  const last7 = (days) => `<div class="week">${days.map((d, i) => `<div class="day past ${d.minutes ? 'done' : i === 6 ? 'today' : ''}">
    <div class="dot">${d.minutes ? ic('check', 18, 2.6) : ''}</div><span>${DAYS[d.weekday]}</span></div>`).join('')}</div>`;

  function todayStatus(x) {
    if (x.today.n && !x.left) return '<span class="st ok">Bajardi</span>';
    if (x.today.n) return '<span class="st ok">Boshladi</span>';
    return x.left ? '<span class="st bad">Hali yo\'q</span>' : '<span class="st">So\'z yo\'q</span>';
  }

  async function renderWatch() {
    const v = view;
    $app.innerHTML = '<h1>Kuzatuv</h1><div class="loading">Yuklanmoqda…</div>';
    let r;
    try {
      r = await api('GET', '/api/watch');
    } catch (e) {
      if (v === view) showError(e);
      return;
    }
    if (v !== view) return;
    const kids = r.groups.filter((g) => g.kind === 'child');
    const classes = r.groups.filter((g) => g.kind === 'class');
    $app.innerHTML = `
      <h1>Kuzatuv</h1>
      ${r.groups.length ? '' : `<div class="card muted">Farzandingiz yoki o'quvchilaringizga havola yuborasiz. Ular rozi bo'lgach, natijalari shu yerda ko'rinadi.</div>`}
      ${kids.length ? '<h2>Farzandlarim</h2>' : ''}
      ${kids.map((g) => (g.child
        ? `<button class="card tap" data-kid="${g.id}">
            <div class="row"><span class="ava">${initials(g.name)}</span><div class="grow"><b>${esc(g.name)}</b>
              <div class="muted">Kirgan: ${seenText(g.child.lastSeen)}</div></div>${todayStatus(g.child)}</div>
            <div class="spacer"></div>${last7(g.child.days)}
            <div class="row split muted"><span>7 kunda ${g.child.week.minutes} daqiqa</span><span>${pctText(g.child.week.pct)} to'g'ri</span></div></button>`
        : `<button class="card tap" data-invite="${g.id}"><div class="row"><span class="ava">${initials(g.name)}</span>
            <div class="grow"><b>${esc(g.name)}</b><div class="muted">Taklif hali qabul qilinmagan</div></div><span class="st ok">Havola</span></div></button>`)).join('')}
      ${classes.length ? '<h2>Guruhlarim</h2>' : ''}
      ${classes.map((g) => `<button class="card tap" data-class="${g.id}"><div class="row"><div class="grow"><b>${esc(g.name)}</b>
        <div class="muted">${g.count} o'quvchi · bugun ${g.activeToday} tasi mashq qildi</div></div><span class="chev">›</span></div></button>`).join('')}
      <div class="btns"><button class="btn secondary" id="addKid">+ Farzand</button><button class="btn secondary" id="addClass">+ Guruh</button></div>`;
    const on = (attr, fn) => {
      for (const el of $app.querySelectorAll(`[data-${attr}]`)) el.addEventListener('click', () => { tap(); fn(Number(el.dataset[attr])); });
    };
    on('kid', (id) => showMember(id, kids.find((g) => g.id === id).child.id, true));
    on('invite', (id) => showInvite(kids.find((g) => g.id === id), render));
    on('class', showClass);
    $app.querySelector('#addKid').addEventListener('click', () => newGroup('child'));
    $app.querySelector('#addClass').addEventListener('click', () => newGroup('class'));
  }

  async function newGroup(kind) {
    tap();
    await openSub(render);
    const kid = kind === 'child';
    $app.innerHTML = `${subHead(kid ? "Farzand qo'shish" : 'Yangi guruh')}
      <form class="card form" id="gForm"><label>${kid ? 'Farzandingiz ismi' : 'Guruh nomi'}
        <input id="gName" maxlength="60" autocomplete="off" placeholder="${kid ? 'Masalan: Madina' : 'Masalan: 5-B ingliz tili'}"></label></form>
      <button class="btn" id="create">Havola olish</button>`;
    bindClose(render);
    const input = $app.querySelector('#gName');
    input.focus();
    let busy = false;
    const submit = async (e) => {
      e?.preventDefault();
      if (!input.value.trim()) return input.focus();
      if (busy) return;
      busy = true;
      try {
        const r = await api('POST', '/api/watch/groups', { kind, name: input.value });
        haptic('success');
        showInvite(r.group, kid ? render : () => showClass(r.group.id));
      } catch (err) {
        busy = false;
        toast(err.message === 'limit' ? "Guruhlar soni chegaraga yetdi" : `Xato: ${err.message}`);
      }
    };
    $app.querySelector('#gForm').addEventListener('submit', submit);
    $app.querySelector('#create').addEventListener('click', submit);
  }

  function qrSvg(text) {
    const m = globalThis.qrMatrix(text);
    const d = m.map((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('');
    return `<svg class="qr" role="img" aria-label="QR kod" viewBox="0 0 ${m.length + 8} ${m.length + 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  async function showInvite(g, back) {
    await openSub(back);
    const kid = g.kind === 'child';
    $app.innerHTML = `${subHead(g.name)}
      <div class="card center">${g.link ? `${qrSvg(g.link)}<div class="muted link-text">${esc(g.link)}</div>` : "Havola hozir tayyor emas. Birozdan keyin qayta oching."}</div>
      ${g.link ? `<div class="btns"><button class="btn secondary" id="copy">Nusxalash</button><button class="btn" id="share">Yuborish</button></div>` : ''}
      <p class="muted">${kid
        ? "Havolani farzandingizga yuboring yoki QR kodni uning telefonida skaner qiling. Havola bir martalik."
        : "Havolani sinf guruhiga tashlang yoki QR kodni darsda ko'rsating. Bitta havola hamma o'quvchilar uchun."}</p>
      <button class="link" id="renew">Havolani yangilash</button><br>
      ${kid ? '<button class="link danger" id="drop">Taklifni o\'chirish</button>' : ''}`;
    bindClose(back);
    $app.querySelector('#copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(g.link);
        toast('Nusxalandi');
      } catch {
        toast("Nusxalab bo'lmadi. Havolani bosib turing");
      }
    });
    $app.querySelector('#share')?.addEventListener('click', () => {
      const text = kid ? "So'z yodlash natijalaringni ko'rib borishim uchun havolani och" : `«${g.name}» guruhiga qo'shiling`;
      const url = `https://t.me/share/url?url=${encodeURIComponent(g.link)}&text=${encodeURIComponent(text)}`;
      if (tg?.openTelegramLink) tg.openTelegramLink(url);
      else window.open(url, '_blank', 'noopener');
    });
    $app.querySelector('#renew').addEventListener('click', async () => {
      if (!(await confirmDialog('Eski havola ishlamay qoladi. Yangilansinmi?'))) return;
      try {
        const r = await api('POST', `/api/watch/groups/${g.id}/code`);
        toast('Havola yangilandi');
        showInvite(r.group, back);
      } catch (e) {
        toast(e.message === 'joined' ? 'Taklif allaqachon qabul qilingan' : `Xato: ${e.message}`);
      }
    });
    $app.querySelector('#drop')?.addEventListener('click', () => dropGroup(g));
  }

  async function dropGroup(g) {
    if (!(await confirmDialog(g.kind === 'child' ? `«${g.name}» kuzatuvdan olib tashlansinmi?` : `«${g.name}» guruhi o'chirilsinmi? O'quvchilarning so'zlari o'zida qoladi.`))) return;
    try {
      await api('DELETE', `/api/watch/groups/${g.id}`);
      toast("O'chirildi");
      render();
    } catch (e) {
      toast(`Xato: ${e.message}`);
    }
  }

  async function showClass(id) {
    const r = await openSub(render, `/api/watch/groups/${id}`);
    if (!r) return;
    const list = r.members;
    const answered = list.reduce((a, x) => a + x.week.n, 0);
    const right = list.reduce((a, x) => a + ((x.week.pct ?? 0) * x.week.n) / 100, 0);
    const idle = list.filter((x) => x.idleDays === null || x.idleDays >= 3).length;
    $app.innerHTML = `${subHead(r.group.name)}
      ${list.length ? `<div class="card"><div class="nums three">
        <div><b>${list.filter((x) => x.today.n).length} / ${list.length}</b><span>bugun mashq qildi</span></div>
        <div><b>${answered ? `${Math.round((100 * right) / answered)}%` : '—'}</b><span>7 kun aniqlik</span></div>
        <div><b>${idle}</b><span>3+ kun mashqsiz</span></div></div></div>
      <div class="list">${list.map((x) => `<button class="item" data-id="${x.id}"><span class="ava">${initials(x.name)}</span>
        <span class="grow"><span class="w">${esc(x.name)}</span><span class="t">${seenText(x.lastSeen)} · 7 kunda ${x.week.minutes} daq</span></span>
        <span class="st ${x.idleDays === null || x.idleDays >= 3 || (x.week.pct ?? 100) < 60 ? 'bad' : 'ok'}">${pctText(x.week.pct)}</span></button>`).join('')}</div>`
        : `<div class="card empty">Hali hech kim qo'shilmagan.<br>Havolani o'quvchilarga yuboring.</div>`}
      ${r.assignments.length ? `<h2>Vazifalar</h2><div class="list">${r.assignments.map((a) => `<button class="item" data-task="${a.id}"><span class="grow"><span class="w">${esc(a.title)}</span>
        <span class="t">${dueText(a)}</span></span><span class="st ${a.members && a.finished === a.members ? 'ok' : ''}">${a.finished} / ${a.members} tugatdi</span></button>`).join('')}</div>` : ''}
      <div class="spacer"></div>
      <div class="btns"><button class="btn secondary" id="inviteBtn">Taklif qilish</button><button class="btn" id="taskBtn">Vazifa berish</button></div>
      <button class="link danger" id="drop">Guruhni o'chirish</button>`;
    bindClose(render);
    for (const b of $app.querySelectorAll('[data-id]')) b.addEventListener('click', () => { tap(); showMember(id, Number(b.dataset.id), false); });
    for (const b of $app.querySelectorAll('[data-task]')) b.addEventListener('click', () => { tap(); showAssignment(r.group, Number(b.dataset.task)); });
    $app.querySelector('#taskBtn').addEventListener('click', () => { tap(); newAssignment(r.group, list.length); });
    $app.querySelector('#inviteBtn').addEventListener('click', () => showInvite(r.group, () => showClass(id)));
    $app.querySelector('#drop').addEventListener('click', () => dropGroup(r.group));
  }

  async function showMember(groupId, userId, kid) {
    const back = kid ? render : () => showClass(groupId);
    const path = `/api/watch/groups/${groupId}/members/${userId}`;
    const x = await openSub(back, path);
    if (!x) return;
    const max = Math.max(...x.days.map((d) => d.minutes), 1);
    const b = x.boxes;
    $app.innerHTML = `${subHead(x.name)}
      <p class="muted">Oxirgi marta kirgan: ${seenText(x.lastSeen)}</p>
      <div class="card"><div class="nums three">
        <div><b>${x.today.minutes} daq</b><span>bugun</span></div>
        <div><b>${x.week.minutes} daq</b><span>7 kunda</span></div>
        <div><b>${x.week.activeDays} / 7</b><span>faol kun</span></div></div></div>
      <div class="card"><div class="card-head"><b>Oxirgi 7 kun</b><span class="muted">daqiqa</span></div>
        <div class="bars">${x.days.map((d) => `<div><span>${d.minutes}</span><i class="${d.minutes ? '' : 'zero'}" style="height:${d.minutes ? Math.max(6, Math.round((64 * d.minutes) / max)) : 3}px"></i><span>${DAYS[d.weekday]}</span></div>`).join('')}</div></div>
      <div class="card"><div class="nums three">
        <div><b>${pctText(x.week.pct)}</b><span>7 kun aniqlik</span></div>
        <div><b>${x.streak}</b><span>kun ketma-ket</span></div>
        <div><b>${x.left}</b><span>bugun qolgan so'z</span></div></div></div>
      <div class="card"><div class="card-head"><b>Qutilar</b><span class="muted">${x.total} ta so'z</span></div>
        <div class="segbar">${[0, 1, 2, 3, 4, 5, 6].filter((k) => b[k]).map((k) => `<div class="b${k}" style="flex:${b[k]}"></div>`).join('')}</div>
        <div class="nums"><div><b>${b[0]}</b><span>Yangi</span></div><div><b>${b[1] + b[2]}</b><span>1–2 quti</span></div>
          <div><b>${b[3] + b[4] + b[5]}</b><span>3–5 quti</span></div><div><b>${b[6]}</b><span>Yodlangan</span></div></div></div>
      ${x.hard.length ? `<h2>Qiynalayotgan so'zlar</h2><div class="list">${x.hard.map((h) => `<div class="item"><div class="grow"><div class="w">${esc(h.word)}</div>
        <div class="t">${esc(h.translation)}</div></div><span class="st bad">${h.wrong} xato</span></div>`).join('')}</div>` : ''}
      <h2>Mashqlar tarixi</h2>
      ${x.sessions.length ? `<div class="list">${x.sessions.map((s) => `<div class="item"><div class="grow"><div class="w">${dayName(s.start)}, ${hm(s.start)}–${hm(s.end)}</div>
        <div class="t">${s.n} ta javob, ${s.pct}% to'g'ri</div></div><span class="muted">${s.minutes} daq</span></div>`).join('')}</div>`
        : `<div class="card muted">Oxirgi 30 kunda mashq qilmagan.</div>`}
      <p class="muted">Vaqt javoblar orasidan taxminan hisoblanadi, uzoq tanaffus qo'shilmaydi.</p>
      <button class="btn" id="nudge">Mashqni eslatish</button>
      <button class="link danger" id="remove">Kuzatuvdan olib tashlash</button>`;
    bindClose(back);
    const nudge = $app.querySelector('#nudge');
    nudge.addEventListener('click', async () => {
      nudge.disabled = true;
      try {
        await api('POST', `${path}/nudge`);
        haptic('success');
        toast('Eslatma yuborildi');
      } catch (e) {
        toast({ 'already nudged': 'Bugun eslatma yuborilgan', 'not delivered': 'Yetib bormadi: botni bloklagan bo\'lishi mumkin' }[e.message] ?? `Xato: ${e.message}`);
        nudge.disabled = e.message === 'already nudged';
      }
    });
    $app.querySelector('#remove').addEventListener('click', async () => {
      if (kid) return dropGroup({ id: groupId, kind: 'child', name: x.name });
      if (!(await confirmDialog(`«${x.name}» guruhdan chiqarilsinmi?`))) return;
      try {
        await api('DELETE', path);
        toast('Chiqarildi');
        back();
      } catch (e) {
        toast(`Xato: ${e.message}`);
      }
    });
  }

  // ---------------- Vazifalar (ustoz) ----------------

  const dateText = (iso) => `${Number(iso.slice(8))}-${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
  const dueText = (a) => (a.overdue ? `muddati o'tgan (${dateText(a.due)})` : `${dateText(a.due)} gacha`);
  const isoIn = (days) => tz(Date.now() + days * 864e5).toISOString().slice(0, 10);
  const bar = (done, total) => `<div class="progress thin"><div style="width:${total ? (100 * done) / total : 0}%"></div></div>`;

  async function newAssignment(group, count) {
    const back = () => showClass(group.id);
    const r = await openSub(back, `/api/watch/groups/${group.id}/decks`);
    if (!r) return;
    const decks = r.decks.filter((d) => d.used < d.words);
    const f = { source: decks.length ? 'deck' : 'list', deckId: decks[0]?.id, count: 20, titled: false };
    $app.innerHTML = `${subHead('Yangi vazifa')}
      <div class="card form"><div class="seg" id="aSource"><button data-v="deck">To'plamdan</button><button data-v="list">O'z ro'yxatim</button></div>
        <div id="aDeck" class="form">${decks.length ? `<label>To'plam<select id="aDeckId">${Object.entries(DECK_TABS).map(([k, label]) => [label, decks.filter((d) => deckCat(d) === k)]).filter(([, l]) => l.length)
            .map(([label, l]) => `<optgroup label="${label}">${l.map((d) => `<option value="${d.id}">${esc(d.name)}${d.level && d.category === 'topic' ? ` (${d.level})` : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
          <div class="seg" id="aCount">${[10, 20, 30, 50].map((n) => `<button data-v="${n}">${n} ta</button>`).join('')}</div>
          <div class="muted" id="aPreview"></div>` : `<div class="muted">Tayyor to'plam qolmagan. O'z ro'yxatingizni yozing.</div>`}</div>
        <label id="aList">So'zlar, har qatorda bittadan<textarea id="aText" rows="7" placeholder="apple - olma&#10;bread - non"></textarea></label></div>
      <div class="card form"><label>Vazifa nomi<input id="aTitle" maxlength="60" autocomplete="off" placeholder="Masalan: Unit 4, Food"></label>
        <label>Muddat<input type="date" id="aDue" min="${isoIn(0)}" max="${isoIn(180)}" value="${isoIn(7)}"></label></div>
      <button class="btn" id="aSend">Guruhga yuborish</button>
      <p class="muted">${count ? `${count} o'quvchiga xabar boradi. ` : ''}Keyin qo'shilgan o'quvchi ham muddati o'tmagan vazifani oladi.</p>`;
    bindClose(back);
    const $ = (sel) => $app.querySelector(sel);
    const v = view;
    let asked = 0;
    async function sync() {
      for (const [id, val] of [['#aSource', f.source], ['#aCount', f.count]]) {
        for (const b of $(id)?.querySelectorAll('button') ?? []) b.classList.toggle('on', b.dataset.v === String(val));
      }
      $('#aDeck').hidden = f.source !== 'deck';
      $('#aList').hidden = f.source !== 'list';
      if (f.source !== 'deck' || !f.deckId) return;
      const n = ++asked;
      const p = await api('GET', `/api/watch/groups/${group.id}/decks/${f.deckId}?count=${f.count}`).catch(() => null);
      if (!p || n !== asked || v !== view) return;
      const range = `${p.from + 1}–${p.from + p.words.length}`;
      $('#aPreview').innerHTML = `${range}-so'zlar: ${p.words.map((w) => `<b>${esc(w.word)}</b> ${esc(w.translation)}`).join(' · ')}`;
      if (!f.titled) $('#aTitle').value = `${[...decks.find((d) => d.id === f.deckId).name].slice(0, 45).join('')}: ${range}`;
    }
    $('#aSource').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      f.source = b.dataset.v;
      if (!f.titled) $('#aTitle').value = '';
      sync();
    });
    $('#aCount')?.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) { f.count = Number(b.dataset.v); sync(); }
    });
    $('#aDeckId')?.addEventListener('change', (e) => { f.deckId = Number(e.target.value); sync(); });
    $('#aTitle').addEventListener('input', (e) => { f.titled = !!e.target.value.trim(); });
    const send = $('#aSend');
    send.addEventListener('click', async () => {
      if (f.source === 'list' && !$('#aText').value.trim()) return $('#aText').focus();
      if (!$('#aTitle').value.trim()) return $('#aTitle').focus();
      if (!$('#aDue').value) return $('#aDue').focus();
      send.disabled = true;
      try {
        await api('POST', `/api/watch/groups/${group.id}/assignments`, {
          title: $('#aTitle').value, due: $('#aDue').value,
          ...(f.source === 'deck' ? { deckId: f.deckId, count: f.count } : { text: $('#aText').value }),
        });
        haptic('success');
        toast('Vazifa yuborildi');
        back();
      } catch (e) {
        send.disabled = false;
        const known = { 'no words': "So'z topilmadi", 'too many words': "Ko'pi bilan 100 ta so'z", 'bad due': "Muddat bugundan 180 kungacha bo'lsin" };
        toast(e.message.startsWith('bad lines: ') ? `Tushunilmadi: ${e.message.slice(11)}` : known[e.message] ?? `Xato: ${e.message}`);
      }
    });
    sync();
  }

  async function showAssignment(group, id) {
    const back = () => showClass(group.id);
    const path = `/api/watch/groups/${group.id}/assignments/${id}`;
    const r = await openSub(back, path);
    if (!r) return;
    const a = r.assignment;
    $app.innerHTML = `${subHead(a.title)}
      <p class="muted">${a.total} ta so'z · ${dueText(a)}</p>
      <h2>O'quvchilar</h2>
      ${r.members.length ? `<div class="list">${r.members.map((x) => `<div class="item"><div class="grow"><div class="w">${esc(x.name)}</div>${bar(x.done, x.total)}</div>
        <span class="st ${x.done === x.total ? 'ok' : a.overdue ? 'bad' : ''}">${x.done === x.total ? 'Tugatdi' : `${x.done} / ${x.total}`}</span></div>`).join('')}</div>` : '<div class="card muted">Guruhda hali o\'quvchi yo\'q.</div>'}
      <p class="muted">So'z 4 variant yoki yozishda to'g'ri topilganda hisobga olinadi.</p>
      <h2>So'zlar</h2>
      <div class="list">${r.words.map((w) => `<div class="item"><div class="grow"><div class="w">${esc(w.word)}</div><div class="t">${esc(w.translation)}</div></div></div>`).join('')}</div>
      <div class="spacer"></div><button class="link danger" id="drop">Vazifani o'chirish</button>`;
    bindClose(back);
    $app.querySelector('#drop').addEventListener('click', async () => {
      if (!(await confirmDialog(`«${a.title}» o'chirilsinmi? So'zlar o'quvchilarda qoladi.`))) return;
      try {
        await api('DELETE', path);
        toast("O'chirildi");
        back();
      } catch (e) {
        toast(`Xato: ${e.message}`);
      }
    });
  }

  /** O'quvchining bosh sahifasidagi vazifalar. */
  const homeAssignments = (list) => (list ?? []).map((a) => `<div class="card task"><div class="row"><div class="grow"><b>${esc(a.title)}</b>
      <div class="muted">${esc(a.group)} · <span class="${a.overdue ? 'danger' : ''}">${dueText(a)}</span></div></div>
      ${a.done === a.total ? '<span class="st ok">Tugatildi</span>' : `<button class="btn small" data-task="${a.id}">Boshlash</button>`}</div>
      ${bar(a.done, a.total)}<div class="muted">${a.done} / ${a.total} ta so'z</div></div>`).join('');

  // ---------------- Taklif: bola yoki o'quvchi roziligi ----------------

  async function showJoin(code) {
    const done = () => {
      const url = new URL(location.href);
      url.searchParams.delete('join');
      history.replaceState(null, '', url);
      setTab('home');
    };
    const r = await openSub(done, `/api/join/${encodeURIComponent(code)}`).catch(() => null);
    if (!r) {
      const box = $app.querySelector('.empty');
      if (box?.textContent.includes('invite not found')) box.textContent = "Taklif havolasi eskirgan yoki ishlatilgan. Yangisini so'rang.";
      return;
    }
    const kid = r.kind === 'child';
    if (r.own || r.already) {
      $app.innerHTML = `${subHead(r.name)}<div class="card empty">${r.own ? "Bu o'zingiz yaratgan havola. Uni farzandingiz yoki o'quvchilaringizga yuboring." : "Siz bu guruhga qo'shilgansiz."}</div>`;
      return bindClose(done);
    }
    $app.innerHTML = `<h1>${kid ? 'Kuzatuvga rozimisiz?' : "Guruhga qo'shilasizmi?"}</h1>
      <div class="card row"><span class="ava">${initials(r.owner || '?')}</span><div class="grow"><b>${esc(r.owner || 'Ismi yo\'q')}</b>
        <div class="muted">${kid ? 'Natijalaringizni kuzatmoqchi' : `Guruh: ${esc(r.name)}`}</div></div></div>
      ${kid ? '' : `<div class="card form"><label>Guruhda ko'rinadigan ismingiz<input id="jName" maxlength="60" autocomplete="name" value="${esc(tg?.initDataUnsafe?.user ? [tg.initDataUnsafe.user.first_name, tg.initDataUnsafe.user.last_name].filter(Boolean).join(' ') : '')}"></label></div>`}
      <div class="card"><b>Nimani ko'radi</b><ul class="ticks">
        <li>Kirgan vaqtingiz va mashq davomiyligi</li><li>Mashq qilgan kunlaringiz, oldingilari ham</li>
        <li>Aniqlik va qutilar</li><li>Ko'p xato qilgan so'zlaringiz</li></ul>
        ${kid ? '' : `<div class="spacer"></div><b>Nima qila oladi</b><ul class="ticks"><li>Vazifa berish: so'zlari ro'yxatingizga qo'shiladi</li></ul>`}
        <div class="spacer"></div><b>Nimani qila olmaydi</b><ul class="ticks no"><li>So'zlaringizni o'zgartirish yoki o'chirish</li></ul></div>
      <p class="muted">Tanimagan odam bo'lsa, rozi bo'lmang. Istalgan payt Sozlamalarda chiqib ketasiz.</p>
      <button class="btn" id="yes">Roziman</button><div class="spacer"></div><button class="btn secondary" id="no">Yo'q</button>`;
    $app.querySelector('#no').addEventListener('click', done);
    const yes = $app.querySelector('#yes');
    yes.addEventListener('click', async () => {
      const name = $app.querySelector('#jName');
      if (name && !name.value.trim()) return name.focus();
      yes.disabled = true;
      try {
        await api('POST', `/api/join/${encodeURIComponent(code)}`, { name: name?.value });
        haptic('success');
        toast("Qo'shildingiz");
        done();
      } catch (e) {
        yes.disabled = false;
        toast({ full: "Guruhda joy qolmagan", 'invite not found': 'Havola eskirgan' }[e.message] ?? `Xato: ${e.message}`);
      }
    });
  }

  /** Sozlamalar: meni kimlar kuzatyapti. */
  async function loadWatchers() {
    const box = document.getElementById('watchers');
    const r = await api('GET', '/api/watchers').catch(() => null);
    if (!r?.watchers.length || !box?.isConnected) return;
    box.innerHTML = `<h2>Meni kuzatadi</h2><div class="list">${r.watchers.map((w) => `<div class="item"><div class="grow"><div class="w">${esc(w.owner || 'Ismi yo\'q')}</div>
      <div class="t">${w.kind === 'child' ? 'Ota-ona' : `Guruh: ${esc(w.name)}`}</div></div><button class="link danger" data-id="${w.id}">Chiqish</button></div>`).join('')}</div>`;
    for (const b of box.querySelectorAll('button')) b.addEventListener('click', async () => {
      if (!(await confirmDialog("Kuzatuvdan chiqasizmi? Kuzatuvchiga xabar boradi."))) return;
      try {
        await api('DELETE', `/api/watchers/${b.dataset.id}`);
        toast('Chiqdingiz');
        renderSettings();
      } catch (e) {
        toast(`Xato: ${e.message}`);
      }
    });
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
      <h2>Kuzatuv</h2>
      <div class="card"><div class="row"><div class="grow">Ota-ona yoki ustozman
        <div class="muted">Farzand yoki o'quvchilar natijasini ko'rish uchun</div></div><button class="switch ${u.observer ? 'on' : ''}" id="observer" aria-label="Ota-ona yoki ustozman"></button></div></div>
      <div id="watchers"></div>
      <p class="muted" style="margin:10px 4px">Leitner usuli: to'g'ri javob — so'z keyingi qutiga (1, 2, 4, 8, 16 kun), xato — 1-qutiga qaytadi. 5-qutidan keyin so'z o'zlashtirilgan hisoblanadi va 30 kunda bir so'raladi.</p>`;

    const save = async (patch) => {
      try {
        const r = await api('PATCH', '/api/settings', patch);
        state.user = r.user;
        syncWatchTab();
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
    $app.querySelector('#observer').addEventListener('click', () => save({ observer: !u.observer }));
    loadWatchers();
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
    const joinCode = new URLSearchParams(location.search).get('join');
    if (joinCode) showJoin(joinCode);
    else render();
  }
})();
