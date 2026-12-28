/* PHFR SOP Challenge Hub — app logic.
 * Everything runs in the browser. Progress is stored in localStorage on this device.
 * Question banks: window.QUESTIONS (Department SOPs), window.LEGACY_QUESTIONS (County 600 + MOMs),
 * window.SOPS (Department SOP library). Custom questions added in Admin are merged at runtime. */
(() => {
  'use strict';

  const KEY = 'phfr_hub_v2';
  const PASS = 80;
  const CHALLENGE_SECS = 20;
  const BANKS = {
    dept: 'Department SOPs',
    county: 'County 600 SOPs',
    mom: 'EMS Medical MOMs',
    mixed: 'Mixed review'
  };
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = p => p + Math.random().toString(36).slice(2, 10);
  const fmtDate = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* ---------- storage ---------- */
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  const db = Object.assign({ profiles: {}, custom: [], adminHash: null, currentId: null }, load());
  function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
  function me() { return db.currentId && db.profiles[db.currentId] ? db.profiles[db.currentId] : null; }

  async function sha(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- question pool ---------- */
  function allQuestions() {
    const dept = (window.QUESTIONS || []).map(q => Object.assign({ bank: 'dept' }, q));
    const legacy = (window.LEGACY_QUESTIONS || []).concat(window.COUNTY_NEW || []);
    return dept.concat(legacy, db.custom);
  }
  function poolFor(bank) {
    return allQuestions().filter(q => bank === 'mixed' || q.bank === bank);
  }
  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function seenSet(prof) { return new Set(prof.seen || []); }

  /* No-repeat selection: unseen questions first; only repeat when the bank is used up. */
  function pickQuestions(bank, n, mode, prof) {
    const pool = poolFor(bank);
    const seen = seenSet(prof);
    const unseen = shuffle(pool.filter(q => !seen.has(q.id)));
    let chosen = [];
    if (mode === 'challenge') {
      // Ramp: 3 recall, 4 apply, 3 detail (scaled to n), taken from unseen first.
      const plan = [[1, 0.3], [2, 0.4], [3, 0.3]];
      for (const [d, share] of plan) {
        const want = Math.round(n * share);
        const got = unseen.filter(q => q.diff === d && !chosen.includes(q)).slice(0, want);
        chosen = chosen.concat(got);
      }
    } else {
      chosen = unseen.slice(0, n);
    }
    if (chosen.length < n) {
      const rest = shuffle(pool.filter(q => !chosen.includes(q) && !unseen.includes(q)));
      chosen = chosen.concat(unseen.filter(q => !chosen.includes(q)), rest).slice(0, n);
    }
    return { list: shuffle(chosen).slice(0, n), repeated: chosen.some(q => seen.has(q.id)), poolSize: pool.length, unseenCount: unseen.length };
  }
  function prepare(q) {
    const order = shuffle(q.options.map((_, i) => i));
    return { id: q.id, q: q.q, sop: q.sop, diff: q.diff || 2, exp: q.exp || '', shown: order.map(i => q.options[i]), correct: order.indexOf(q.a) };
  }

  /* ---------- session ---------- */
  let S = null; // active quiz session
  let timer = null;

  function startQuiz(bank, n, mode) {
    const prof = me();
    if (!prof) return go('home', 'Sign in first to save your scores.');
    const pick = pickQuestions(bank, n, mode, prof);
    if (!pick.list.length) return toast('No questions in this test yet.');
    S = { bank, n: pick.list.length, mode, list: pick.list.map(prepare), i: 0, correct: 0, points: 0, streak: 0, bestStreak: 0, missed: [], answered: false, repeated: pick.repeated, poolSize: pick.poolSize, unseenAtStart: pick.unseenCount, chosen: null };
    location.hash = '#quiz';
    render();
  }
  function curQ() { return S.list[S.i]; }

  function startTimer() {
    stopTimer();
    if (S.mode !== 'challenge') return;
    S.deadline = Date.now() + CHALLENGE_SECS * 1000;
    timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((S.deadline - Date.now()) / 1000));
      const el = $('#timer');
      if (el) { el.textContent = left + 's'; el.classList.toggle('warn', left <= 5); }
      if (left <= 0) { stopTimer(); answer(-1); }
    }, 200);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  function answer(idx) {
    if (!S || S.answered) return;
    stopTimer();
    const q = curQ();
    S.answered = true;
    S.chosen = idx;
    const ok = idx === q.correct;
    const prof = me();
    if (prof) { prof.seen = Array.from(new Set([...(prof.seen || []), q.id])); save(); }
    if (ok) {
      S.correct++;
      S.streak++;
      S.bestStreak = Math.max(S.bestStreak, S.streak);
      if (S.mode === 'challenge') {
        const left = S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : 0;
        S.points += q.diff * 10 + left + (S.streak >= 3 ? 5 : 0);
      }
    } else {
      S.streak = 0;
      S.missed.push({ id: q.id, q: q.q, chosen: idx < 0 ? null : q.shown[idx], right: q.shown[q.correct], exp: q.exp, sop: q.sop });
    }
    render();
    const fb = $('#feedback');
    if (fb) fb.focus && fb.focus();
  }

  function next() {
    if (!S) return;
    if (S.i + 1 >= S.n) return finish();
    S.i++;
    S.answered = false;
    S.chosen = null;
    render();
  }

  function finish() {
    stopTimer();
    const prof = me();
    const pct = Math.round((S.correct / S.n) * 100);
    const rec = { id: uid('r'), date: Date.now(), bank: S.bank, mode: S.mode, n: S.n, correct: S.correct, pct, points: S.points, bestStreak: S.bestStreak, missed: S.missed };
    if (prof) { prof.results = (prof.results || []).concat(rec); save(); }
    S.done = rec;
    render();
  }

  /* Ending early discards the unfinished quiz; only completed quizzes are scored. */
  function quit() {
    stopTimer();
    if (S && !S.done && S.i > 0 && !confirm('End this quiz? Unfinished questions will not be scored.')) return;
    S = null;
    render();
  }

  /* ---------- auth ---------- */
  async function signIn(name, pin) {
    name = name.trim();
    if (!name) return 'Enter your name.';
    if (!/^\d{4}$/.test(pin)) return 'PIN must be 4 digits.';
    const existing = Object.values(db.profiles).find(p => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if ((await sha(existing.salt + pin)) !== existing.pinHash) return 'Wrong PIN for that name.';
      db.currentId = existing.id; save(); return null;
    }
    const salt = uid('s');
    const id = uid('p');
    db.profiles[id] = { id, name, salt, pinHash: await sha(salt + pin), created: Date.now(), results: [], seen: [] };
    db.currentId = id; save(); return null;
  }
  function signOut() { db.currentId = null; save(); S = null; go('home'); }

  /* ---------- helpers ---------- */
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2400);
  }
  function go(view, msg) { location.hash = '#' + view; if (msg) toast(msg); }

  function stats(prof, bank) {
    const pool = poolFor(bank);
    const seen = seenSet(prof);
    const done = pool.filter(q => seen.has(q.id)).length;
    return { total: pool.length, done, left: pool.length - done };
  }
  function bestPoints(prof) {
    const ch = (prof.results || []).filter(r => r.mode === 'challenge');
    return ch.length ? Math.max(...ch.map(r => r.points)) : 0;
  }

  /* ---------- views ---------- */
  let selBank = 'dept', selMode = 'practice', selN = 10;

  function viewHome() {
    const prof = me();
    const signed = !!prof;
    const cards = [
      ['dept', 'Department SOPs', 'Current 2026 Department SOP manual, numbered 100 to 907.'],
      ['county', 'County 600 SOPs', 'Pinellas County 600-series operating procedures.'],
      ['mom', 'EMS Medical MOMs', 'Pinellas County EMS medical operating model questions.'],
      ['mixed', 'Mixed review', 'All three tests together, no repeats until the pool is used up.']
    ];
    const choose = cards.map(([k, t, d]) => {
      const s = prof ? stats(prof, k) : null;
      return `<button class="choice" data-bank="${k}" aria-pressed="${selBank === k}">
        <span class="tag">${k === 'mixed' ? 'All' : k === 'dept' ? 'SOP' : k === 'county' ? '600' : 'MOM'}</span>
        <strong>${esc(t)}</strong><span>${esc(d)}</span>
        ${s ? `<span>${s.left} of ${s.total} unseen</span>` : ''}
      </button>`;
    }).join('');
    const results = prof ? (prof.results || []) : [];
    const last = results.slice(-1)[0];
    return `
      <section class="hero" aria-labelledby="h-home">
        <h2 id="h-home">Test yourself. Beat your score.</h2>
        <p>Pick a test, then choose Practice to learn or Challenge to be timed and scored. Questions you have already answered won't come back until you've seen the whole bank.</p>
      </section>
      ${signed ? '' : signInForm()}
      <h2 class="section">1. Choose your test</h2>
      <div class="grid" role="group" aria-label="Choose a test">${choose}</div>
      <h2 class="section">2. Choose a mode</h2>
      <div class="modes">
        <div class="seg" role="group" aria-label="Mode">
          <button data-mode="practice" aria-pressed="${selMode === 'practice'}">Practice</button>
          <button data-mode="challenge" aria-pressed="${selMode === 'challenge'}">Challenge</button>
        </div>
        <div class="seg" role="group" aria-label="Number of questions">
          ${[5, 10, 15].map(n => `<button data-n="${n}" aria-pressed="${selN === n}">${n} questions</button>`).join('')}
        </div>
      </div>
      <p class="notice" style="margin-top:14px"><strong>${esc(selMode === 'challenge' ? 'Challenge:' : 'Practice:')}</strong> ${selMode === 'challenge'
        ? `${CHALLENGE_SECS} seconds per question, harder questions later, points for speed and streaks.`
        : 'Instant feedback with the SOP explanation after each question.'}</p>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" id="start" ${signed ? '' : 'disabled'}>Start ${esc(BANKS[selBank])} · ${selMode}</button>
        ${signed ? '' : '<span class="err">Sign in above to start and save scores.</span>'}
      </div>
      <h2 class="section">Your progress</h2>
      <div class="grid">
        <div class="card"><p class="stat-label">Tests taken</p><p class="stat">${results.length}</p></div>
        <div class="card"><p class="stat-label">Best challenge points</p><p class="stat">${prof ? bestPoints(prof) : '—'}</p></div>
        <div class="card"><p class="stat-label">Last score</p><p class="stat">${last ? last.pct + '%' : '—'}</p><p>${last ? esc(BANKS[last.bank]) : 'No tests yet'}</p></div>
      </div>`;
  }

  function signInForm() {
    return `<section class="card" style="margin-top:16px" aria-labelledby="h-si">
      <h2 id="h-si" class="section" style="margin-top:0">Sign in to save your scores</h2>
      <p>Enter your name and a 4-digit PIN. New names create a profile on this device.</p>
      <form id="signin" class="row" style="margin-top:12px" novalidate>
        <div class="field" style="flex:1;min-width:180px"><label for="su-name">Name</label><input id="su-name" autocomplete="name" required></div>
        <div class="field" style="width:140px"><label for="su-pin">PIN (4 digits)</label><input id="su-pin" inputmode="numeric" maxlength="4" autocomplete="off" required></div>
        <button class="btn primary" type="submit" style="align-self:end">Sign in</button>
      </form>
      <p class="err" id="su-err" aria-live="polite"></p>
    </section>`;
  }

  function viewLibrary(q) {
    const term = (q || '').trim().toLowerCase();
    const secs = (window.SOPS || []).filter(s => !term || (s.num + ' ' + s.title + ' ' + s.text).toLowerCase().includes(term));
    const items = secs.map(s => `<details class="sop">
        <summary><span class="num">${esc(s.num)}</span><span class="t">${esc(s.title || 'Untitled')}</span></summary>
        <div class="body">${s.text ? esc(s.text) : '<span class="empty">Text for this SOP could not be read from the PDF. Check the original page.</span>'}</div>
      </details>`).join('');
    return `<h2 class="section" style="margin-top:0">Department SOP library</h2>
      <p>${(window.SOPS || []).length} sections from the July 2026 manual. Search by number, title or wording.</p>
      <label for="lib-q" class="sr-only" style="position:absolute;left:-9999px">Search SOPs</label>
      <input id="lib-q" class="search" type="search" placeholder="Search SOP number, title or text" value="${esc(q || '')}">
      <p class="stat-label" style="margin-top:10px">${secs.length} shown</p>
      <div class="sop-list">${items || '<p>No SOPs match that search.</p>'}</div>`;
  }

  function viewQuiz() {
    const prof = me();
    if (!prof) return `<p class="notice">Sign in on the Home page to take a test.</p>`;
    if (!S) return `<section class="hero"><h2>No quiz running</h2><p>Choose a test and mode on the Home page to start.</p></section>
      <div class="row" style="margin-top:14px"><a class="btn primary" href="#home">Go to Home</a></div>`;
    if (S.done) return viewResult();
    const q = curQ();
    const pct = Math.round((S.i / S.n) * 100);
    const letters = ['A', 'B', 'C', 'D'];
    const opts = q.shown.map((o, i) => {
      let cls = 'opt';
      if (S.answered) {
        if (i === q.correct) cls += ' right';
        else if (i === S.chosen) cls += ' wrong';
      }
      return `<button class="${cls}" data-opt="${i}" ${S.answered ? 'disabled' : ''}><span class="k" aria-hidden="true">${letters[i]}</span><span>${esc(o)}</span></button>`;
    }).join('');
    let fb = '';
    if (S.answered) {
      const ok = S.chosen === q.correct;
      const head = ok ? 'Correct.' : (S.chosen < 0 ? 'Time is up.' : 'Not quite.');
      fb = `<div id="feedback" class="feedback ${ok ? 'ok' : 'bad'}" tabindex="-1" aria-live="polite">
        <strong>${head} The answer is ${letters[q.correct]}.</strong>${esc(q.exp)}
        ${q.sop ? `<div style="margin-top:6px;font-size:13px;color:var(--mute)">Source: SOP ${esc(q.sop)}</div>` : ''}
      </div>
      <div class="actions"><button class="btn dark" id="next">${S.i + 1 >= S.n ? 'See results' : 'Next question'}</button></div>`;
    }
    const pts = S.mode === 'challenge' ? `<span class="pill ok">${S.points} pts</span>` : '';
    const streak = S.streak >= 2 ? `<span class="pill ok">Streak ${S.streak}</span>` : '';
    return `<div class="quiz-head">
        <div><p class="qmeta">${esc(BANKS[S.bank])} · ${S.mode === 'challenge' ? 'Challenge' : 'Practice'}</p>
          <div class="row">${pts} ${streak}</div></div>
        <div class="row">${S.mode === 'challenge' && !S.answered ? `<span class="timer" id="timer" aria-label="Time left">${CHALLENGE_SECS}s</span>` : ''}
          <button class="btn small" id="quit">End quiz</button></div>
      </div>
      <div class="progress" aria-hidden="true"><div style="width:${pct}%"></div></div>
      <p class="stat-label">Question ${S.i + 1} of ${S.n} · difficulty ${q.diff}/3</p>
      ${S.repeated ? '<p class="notice">Your unseen questions for this test are running low, so some older questions may come back.</p>' : ''}
      <section class="qcard" aria-labelledby="qtext">
        <p class="qmeta">${q.sop ? 'SOP ' + esc(q.sop) : 'Question'}</p>
        <h2 class="qtext" id="qtext">${esc(q.q)}</h2>
        <div class="opts" role="group" aria-label="Answer choices">${opts}</div>
        ${fb}
      </section>`;
  }

  function viewResult() {
    const d = S.done;
    const pass = d.pct >= PASS;
    const best = (me().results || []).filter(r => r.mode === 'challenge' && r.bank === d.bank);
    const bestPts = best.length ? Math.max(...best.map(r => r.points)) : 0;
    const beat = d.mode === 'challenge' && best.length > 1 && d.points >= bestPts;
    const missed = d.missed.length ? d.missed.map(m => `<li><strong>${esc(m.q)}</strong><br><span>Your answer: ${esc(m.chosen || 'no answer (time)')} · Correct: ${esc(m.right)}</span>${m.exp ? `<br><span style="color:var(--mute)">${esc(m.exp)}</span>` : ''}</li>`).join('') : '';
    return `<section class="hero"><h2>${d.mode === 'challenge' ? 'Challenge complete' : 'Practice complete'}</h2>
        <p>${esc(BANKS[d.bank])}</p></section>
      <div class="grid" style="margin-top:16px">
        <div class="card"><p class="stat-label">Score</p><p class="score-big">${d.pct}%</p><p>${d.correct} of ${d.n} correct</p></div>
        ${d.mode === 'challenge' ? `<div class="card"><p class="stat-label">Points</p><p class="score-big">${d.points}</p><p>Best streak ${d.bestStreak}${beat ? ' · New best for this test' : ''}</p></div>` : ''}
        <div class="card"><p class="stat-label">Result</p><p class="score-big" style="font-size:34px">${pass ? 'Pass' : 'Study'}</p><p>Pass mark is ${PASS}%.</p></div>
      </div>
      ${missed ? `<h2 class="section">Review what you missed</h2><ol class="card" style="padding:14px 14px 14px 32px;display:grid;gap:12px">${missed}</ol>` : '<p class="notice" style="margin-top:14px">No misses. Nice work.</p>'}
      <div class="row" style="margin-top:18px">
        <button class="btn primary" id="again">Play again</button>
        <a class="btn" href="#scores">View all scores</a>
        <a class="btn" href="#home">Home</a>
      </div>`;
  }

  function viewScores() {
    const prof = me();
    if (!prof) return `<p class="notice">Sign in on the Home page to see your scores.</p>`;
    const rows = (prof.results || []).slice().reverse().map(r => `<tr>
        <td>${esc(fmtDate(r.date))}</td>
        <td>${esc(BANKS[r.bank])}</td>
        <td>${r.mode === 'challenge' ? 'Challenge' : 'Practice'}</td>
        <td><strong>${r.pct}%</strong> <span style="color:var(--mute)">(${r.correct}/${r.n})</span></td>
        <td>${r.mode === 'challenge' ? r.points : '—'}</td>
        <td>${r.pct >= PASS ? '<span class="pill ok">Pass</span>' : '<span class="pill bad">Study</span>'}</td>
      </tr>`).join('');
    const seenTotal = (prof.seen || []).length;
    return `<h2 class="section" style="margin-top:0">${esc(prof.name)}'s scores</h2>
      <div class="grid">
        <div class="card"><p class="stat-label">Tests taken</p><p class="stat">${(prof.results || []).length}</p></div>
        <div class="card"><p class="stat-label">Questions seen</p><p class="stat">${seenTotal}</p></div>
        <div class="card"><p class="stat-label">Best challenge points</p><p class="stat">${bestPoints(prof)}</p></div>
      </div>
      <div class="row" style="margin:16px 0">
        <button class="btn" id="exp-csv">Export CSV</button>
        <button class="btn" id="reset-hist">Reset question history for all tests</button>
      </div>
      ${rows ? `<div class="card" style="padding:4px 12px;overflow-x:auto"><table><thead><tr><th>Date</th><th>Test</th><th>Mode</th><th>Score</th><th>Points</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p>No tests yet. Start one from Home.</p>'}`;
  }

  function viewAdmin() {
    if (!db.adminHash) {
      return `<section class="card" aria-labelledby="h-ad"><h2 id="h-ad" class="section" style="margin-top:0">Create the admin password</h2>
        <p>Used on this device to open the Admin page. Minimum 8 characters.</p>
        <form id="ad-setup" class="field" style="margin-top:10px" novalidate>
          <label for="ad-p1">New admin password</label><input id="ad-p1" type="password" autocomplete="new-password">
          <label for="ad-p2">Confirm password</label><input id="ad-p2" type="password" autocomplete="new-password">
          <div><button class="btn primary" type="submit">Create password</button></div>
        </form><p class="err" id="ad-err" aria-live="polite"></p></section>`;
    }
    if (!window.__adminOK) {
      return `<section class="card" aria-labelledby="h-ad2"><h2 id="h-ad2" class="section" style="margin-top:0">Admin sign-in</h2>
        <form id="ad-login" class="field" style="margin-top:10px" novalidate>
          <label for="ad-pw">Admin password</label><input id="ad-pw" type="password" autocomplete="current-password">
          <div><button class="btn primary" type="submit">Open admin</button></div>
        </form><p class="err" id="ad-err" aria-live="polite"></p></section>`;
    }
    const counts = {};
    for (const q of allQuestions()) counts[q.bank] = (counts[q.bank] || 0) + 1;
    return `<h2 class="section" style="margin-top:0">Admin</h2>
      <div class="grid">
        <div class="card"><p class="stat-label">Department questions</p><p class="stat">${counts.dept || 0}</p></div>
        <div class="card"><p class="stat-label">County 600 questions</p><p class="stat">${counts.county || 0}</p></div>
        <div class="card"><p class="stat-label">MOM questions</p><p class="stat">${counts.mom || 0}</p></div>
        <div class="card"><p class="stat-label">Custom added</p><p class="stat">${db.custom.length}</p></div>
      </div>
      <h2 class="section">Add questions</h2>
      <p>Paste a JSON array. Each item needs <code>bank</code> (dept, county or mom), <code>sop</code>, <code>diff</code> (1 to 3), <code>q</code>, <code>options</code> (exactly 4), <code>a</code> (index 0 to 3) and <code>exp</code>.</p>
      <div class="field"><label for="ad-json">Questions JSON</label><textarea id="ad-json" spellcheck="false"></textarea></div>
      <p class="err" id="ad-imp-err" aria-live="polite"></p>
      <div class="row"><button class="btn primary" id="ad-import">Add questions</button><button class="btn" id="ad-export">Export all data (JSON)</button><button class="btn danger" id="ad-reset">Erase all data on this device</button><button class="btn" id="ad-lock">Lock admin</button></div>`;
  }

  /* ---------- router + render ---------- */
  const views = { home: viewHome, library: () => viewLibrary(window.__libQ || ''), quiz: viewQuiz, scores: viewScores, admin: viewAdmin };

  function route() {
    const v = (location.hash || '#home').slice(1).split('?')[0];
    return views[v] ? v : 'home';
  }

  function render() {
    const v = route();
    const view = $('#view');
    view.innerHTML = views[v]();
    document.querySelectorAll('.nav a').forEach(a => { if (a.dataset.link === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const w = $('#who');
    const prof = me();
    w.innerHTML = prof ? `Signed in as <strong>${esc(prof.name)}</strong> <button class="btn small" id="signout">Sign out</button>` : 'Not signed in';
    bind(v);
    if (v === 'quiz' && S && S.mode === 'challenge' && !S.answered && !S.done) startTimer();
  }

  function bind(v) {
    const on = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
    on('#signout', signOut);
    document.querySelectorAll('[data-bank]').forEach(b => b.addEventListener('click', () => { selBank = b.dataset.bank; render(); }));
    document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { selMode = b.dataset.mode; render(); }));
    document.querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', () => { selN = +b.dataset.n; render(); }));
    on('#start', () => startQuiz(selBank, selN, selMode));
    const si = $('#signin');
    if (si) si.addEventListener('submit', async e => {
      e.preventDefault();
      const err = await signIn($('#su-name').value, $('#su-pin').value.trim());
      if (err) { $('#su-err').textContent = err; return; }
      toast('Signed in.'); render();
    });
    document.querySelectorAll('[data-opt]').forEach(b => b.addEventListener('click', () => answer(+b.dataset.opt)));
    on('#next', next);
    on('#quit', quit);
    on('#again', () => { const d = S.done; S = null; startQuiz(d.bank, d.n, d.mode); });
    const lq = $('#lib-q');
    if (lq) lq.addEventListener('input', () => { window.__libQ = lq.value; const pos = lq.selectionStart; render(); const again = $('#lib-q'); again.focus(); again.setSelectionRange(pos, pos); });
    on('#exp-csv', exportCSV);
    on('#reset-hist', () => { if (confirm('Reset your question history? All questions will be eligible again. Scores are kept.')) { const p = me(); p.seen = []; save(); toast('History reset.'); render(); } });
    bindAdmin();
  }

  function exportCSV() {
    const p = me(); if (!p) return;
    const head = ['date', 'test', 'mode', 'questions', 'correct', 'percent', 'points', 'best_streak'];
    const rows = (p.results || []).map(r => [new Date(r.date).toISOString(), BANKS[r.bank], r.mode, r.n, r.correct, r.pct, r.points, r.bestStreak]);
    const csv = [head, ...rows].map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'phfr-scores-' + p.name.replace(/\W+/g, '-') + '.csv';
    a.click();
  }

  function bindAdmin() {
    const setup = $('#ad-setup');
    if (setup) setup.addEventListener('submit', async e => {
      e.preventDefault();
      const a = $('#ad-p1').value, b = $('#ad-p2').value;
      if (a.length < 8) return ($('#ad-err').textContent = 'Use at least 8 characters.');
      if (a !== b) return ($('#ad-err').textContent = 'Passwords do not match.');
      db.adminHash = await sha('admin:' + a); save(); window.__adminOK = true; toast('Admin password created.'); render();
    });
    const login = $('#ad-login');
    if (login) login.addEventListener('submit', async e => {
      e.preventDefault();
      if ((await sha('admin:' + $('#ad-pw').value)) !== db.adminHash) return ($('#ad-err').textContent = 'Wrong password.');
      window.__adminOK = true; render();
    });
    const imp = $('#ad-import');
    if (imp) imp.addEventListener('click', () => {
      const err = $('#ad-imp-err');
      let arr;
      try { arr = JSON.parse($('#ad-json').value); } catch (e) { err.textContent = 'That is not valid JSON.'; return; }
      if (!Array.isArray(arr)) { err.textContent = 'The JSON must be an array of questions.'; return; }
      const bad = arr.findIndex(q => !q || !['dept', 'county', 'mom'].includes(q.bank) || !q.q || !Array.isArray(q.options) || q.options.length !== 4 || !(q.a >= 0 && q.a <= 3) || !q.exp);
      if (bad >= 0) { err.textContent = 'Question ' + (bad + 1) + ' is missing a field or has the wrong shape.'; return; }
      const added = arr.map((q, i) => Object.assign({}, q, { id: 'x-' + Date.now().toString(36) + '-' + i, diff: q.diff || 2, sop: String(q.sop || '') }));
      db.custom = db.custom.concat(added); save(); toast(added.length + ' questions added.'); render();
    });
    const exp = $('#ad-export');
    if (exp) exp.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }));
      a.download = 'phfr-hub-backup.json'; a.click();
    });
    const rst = $('#ad-reset');
    if (rst) rst.addEventListener('click', () => {
      if (!confirm('Erase all profiles, scores, custom questions and the admin password on this device? This cannot be undone.')) return;
      localStorage.removeItem(KEY); location.reload();
    });
    const lock = $('#ad-lock');
    if (lock) lock.addEventListener('click', () => { window.__adminOK = false; render(); });
  }

  window.addEventListener('hashchange', render);
  document.addEventListener('keydown', e => {
    if (!S || S.done || route() !== 'quiz') return;
    if (!S.answered && /^[1-4]$/.test(e.key)) answer(+e.key - 1);
    else if (S.answered && (e.key === 'Enter')) next();
  });
  render();
})();
