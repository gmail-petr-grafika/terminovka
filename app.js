'use strict';

/* =========================================================
   Termínovka – termíny představení a zkoušek.
   Data a přihlašování zajišťuje Firebase (nastavení je
   v souboru firebase-config.js).
   ========================================================= */

const ROLE_LABELS = { admin: 'Správce', editor: 'Editor', user: 'Uživatel' };
// Typy termínů: představení a zkouška
const TYPE_LABELS = { show: 'Představení', rehearsal: 'Zkouška' };

// ----- Pomocné funkce pro datum -----

// Datum jako text RRRR-MM-DD (podle místního času)
function toKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// Text RRRR-MM-DD zpět na datum
function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
// Datum posunuté o daný počet dní od dneška
function dayFromToday(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return toKey(d);
}

// ----- Data (načítají se živě z Firebase) -----
let users = [];   // { id: e-mail, name, email, role }
let events = [];  // { id, type, title, date, time, end, place, people: [e-maily], cancelled, changedFields, updatedBy, createdAt, updatedAt }
let usersLoaded = false;
let eventsLoaded = false;
let unsubUsers = null;  // vypínače živého sledování dat
let unsubEvents = null;

// Je config vyplněný? Dokud ne, aplikace se k Firebase nepřipojí.
const configReady = typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey && firebaseConfig.apiKey !== 'SEM_VLOZTE';
let auth = null;
let db = null;
if (configReady) {
  firebase.initializeApp(firebaseConfig);
  auth = firebase.auth();
  auth.languageCode = 'cs'; // e-maily od Firebase budou česky
  db = firebase.firestore();
}

// ----- Stav aplikace -----
const state = {
  me: null,          // přihlášený uživatel
  view: 'shows',     // 'shows' | 'rehearsals' | 'calendar' | 'users'
  calMonth: null,    // zobrazený měsíc v kalendáři (1. den měsíce)
  selectedDay: null, // vybraný den v kalendáři (RRRR-MM-DD)
  since: null,       // čas minulé návštěvy (ms) – co je novější, dostane štítek
};

// ----- Drobné pomocníky -----
const $ = (sel) => document.querySelector(sel);

// Ochrana textu před vložením jako HTML
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const canEdit = () => state.me && (state.me.role === 'admin' || state.me.role === 'editor');
const isAdmin = () => state.me && state.me.role === 'admin';

function userName(id) {
  const u = users.find((x) => x.id === id);
  return u ? u.name : '(odebraný uživatel)';
}

// Termíny, které přihlášený vidí: editor a správce všechny, uživatel jen své
function visibleEvents() {
  const list = canEdit() ? events : events.filter((e) => e.people.includes(state.me.id));
  return list.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// České formáty data
const fmtDay = new Intl.DateTimeFormat('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtMonth = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' });

function dayLabel(key) {
  const text = fmtDay.format(fromKey(key));
  if (key === dayFromToday(0)) return 'Dnes · ' + text;
  if (key === dayFromToday(1)) return 'Zítra · ' + text;
  return cap(text);
}

// ----- Ikony (jednoduché obrázky v kódu) -----
const ICON_PIN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>';
const ICON_PEOPLE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/></svg>';
const TAB_ICONS = {
  // hvězda = představení
  shows: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
  // seznam = zkoušky
  rehearsals: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
  calendar: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  users: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/></svg>',
};

/* =========================================================
   Přihlášení (Firebase – e-mail a heslo)
   ========================================================= */
let loginMode = 'login';  // 'login' | 'setup' (první přihlášení) | 'reset' (zapomenuté heslo)
let loginMessage = null;  // { kind: 'error' | 'ok', text }
let lastEmail = '';       // e-mail zůstane vyplněný i po přepnutí režimu
let authBusy = false;     // během zakládání účtu nereagovat na změnu přihlášení

// Přeložení chyb z Firebase do češtiny
function errorText(err) {
  const map = {
    'auth/invalid-credential': 'Špatný e-mail nebo heslo.',
    'auth/wrong-password': 'Špatný e-mail nebo heslo.',
    'auth/user-not-found': 'Špatný e-mail nebo heslo.',
    'auth/invalid-email': 'Zadejte platný e-mail.',
    'auth/missing-password': 'Zadejte heslo.',
    'auth/email-already-in-use': 'Tento e-mail už heslo má. Přihlaste se, nebo použijte „Zapomenuté heslo“.',
    'auth/weak-password': 'Heslo musí mít aspoň 6 znaků.',
    'auth/too-many-requests': 'Příliš mnoho pokusů. Zkuste to za chvíli.',
    'auth/network-request-failed': 'Nejde se připojit k internetu.',
    'auth/operation-not-supported-in-this-environment': 'Prohlížeč nepovolil přihlášení u souboru otevřeného dvojklikem.',
    'permission-denied': 'Na tuto akci nemáte oprávnění.',
    'unavailable': 'Nejde se připojit k internetu.',
  };
  if (err && map[err.code]) return map[err.code];
  if (err && err.czech) return err.czech;
  return 'Něco se nepovedlo' + (err && err.code ? ' (' + err.code + ')' : '') + '.';
}

function showLoginScreen() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  closeSheet();
  window.scrollTo(0, 0);
}

// Hlavička přihlašovací obrazovky
const LOGIN_HEAD = `
  <img src="logo.png" alt="Suterén – Neubuzské ochotnické divadlo" class="login-logo">
  <h1 class="brand brand-lg">Termínovka</h1>
  <p class="muted">Termíny představení a zkoušek</p>`;

function renderLogin() {
  showLoginScreen();

  // Config ještě není vyplněný
  if (!configReady) {
    $('#login').innerHTML = `<div class="login-inner">${LOGIN_HEAD}
      <p class="login-msg login-msg-error">Aplikace zatím není napojená na Firebase. Vyplňte údaje v souboru firebase-config.js.</p></div>`;
    return;
  }

  const title = { login: 'Přihlášení', setup: 'První přihlášení', reset: 'Zapomenuté heslo' }[loginMode];
  const hint = {
    login: '',
    setup: '<p class="login-hint">Správce vás přidal do aplikace? Zadejte svůj e-mail a vymyslete si heslo (aspoň 6 znaků).</p>',
    reset: '<p class="login-hint">Pošleme vám e-mail s odkazem, přes který si nastavíte nové heslo.</p>',
  }[loginMode];
  const submit = { login: 'Přihlásit', setup: 'Nastavit heslo', reset: 'Poslat odkaz' }[loginMode];

  let fields = `<label>E-mail<input type="email" name="email" autocomplete="username" value="${esc(lastEmail)}"></label>`;
  if (loginMode !== 'reset') {
    fields += `<label>Heslo<input type="password" name="password" autocomplete="${loginMode === 'setup' ? 'new-password' : 'current-password'}"></label>`;
  }
  if (loginMode === 'setup') {
    fields += '<label>Heslo znovu<input type="password" name="password2" autocomplete="new-password"></label>';
  }

  const links = loginMode === 'login'
    ? '<button type="button" class="link-btn" data-mode="setup">První přihlášení – nastavit heslo</button><button type="button" class="link-btn" data-mode="reset">Zapomenuté heslo</button>'
    : '<button type="button" class="link-btn" data-mode="login">Zpět na přihlášení</button>';

  $('#login').innerHTML = `
    <div class="login-inner">
      ${LOGIN_HEAD}
      <form id="login-form" class="form login-form" novalidate>
        <h2 class="login-title">${title}</h2>
        ${hint}
        ${fields}
        ${loginMessage ? `<p class="login-msg login-msg-${loginMessage.kind}">${esc(loginMessage.text)}</p>` : ''}
        <button type="submit" class="btn btn-primary">${submit}</button>
      </form>
      <div class="login-links">${links}</div>
    </div>`;

  $('#login').querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    const emailInput = $('#login-form').elements.email;
    lastEmail = emailInput.value.trim();
    loginMode = b.dataset.mode;
    loginMessage = null;
    renderLogin();
  }));
  $('#login-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    submitLogin(ev.target);
  });
}

async function submitLogin(form) {
  const email = form.elements.email.value.trim().toLowerCase();
  lastEmail = email;
  loginMessage = null;
  form.querySelector('[type="submit"]').disabled = true;

  try {
    if (!/^\S+@\S+\.\S+$/.test(email)) throw { code: 'auth/invalid-email' };

    if (loginMode === 'login') {
      await auth.signInWithEmailAndPassword(email, form.elements.password.value);
      // pokračuje se v handleUser (spustí ho změna přihlášení)

    } else if (loginMode === 'setup') {
      const p1 = form.elements.password.value;
      const p2 = form.elements.password2.value;
      if (p1.length < 6) throw { code: 'auth/weak-password' };
      if (p1 !== p2) throw { czech: 'Hesla se neshodují.' };

      // Založení účtu – dál pokračuje handleUser (pozvánka → čekání na schválení)
      authBusy = true;
      try {
        await auth.createUserWithEmailAndPassword(email, p1);
      } finally {
        authBusy = false;
      }
      await handleUser(auth.currentUser);

    } else {
      await auth.sendPasswordResetEmail(email);
      loginMode = 'login';
      loginMessage = { kind: 'ok', text: 'Pokud k tomuto e-mailu existuje účet, přišel na něj odkaz na nové heslo. Zkontrolujte i spam.' };
      renderLogin();
    }
  } catch (err) {
    loginMessage = { kind: 'error', text: errorText(err) };
    renderLogin();
  }
}

/* Co dělat, když se někdo přihlásí nebo odhlásí:
   1. má pozvánku (záznam v „users“)? Jinak ho nepustit.
   2. k pozvánce se zapíše jeho účet (uid) – tím ji „obsadí“.
   3. pustit dovnitř, pokud má ověřený e-mail NEBO ho schválil správce.
      Jinak ukázat „Čekáte na schválení“. */
async function handleUser(user) {
  stopListening();
  if (!user) {
    state.me = null;
    renderLogin();
    return;
  }

  const email = user.email.toLowerCase();
  try {
    let invite = await db.collection('users').doc(email).get();

    // Zakladatel je v configu jen při úplně prvním spuštění (jinak prázdný)
    const ownerEmail = typeof OWNER_EMAIL !== 'undefined' ? OWNER_EMAIL : '';
    if (!invite.exists && email !== ownerEmail) {
      // Bez pozvánky – účet smažeme, aby se dal po pozvání založit znovu
      loginMessage = { kind: 'error', text: 'Tento e-mail nemá pozvánku. Požádejte správce, aby vás do aplikace přidal.' };
      await user.delete().catch(() => auth.signOut());
      return; // odhlášení znovu spustí handleUser(null)
    }

    // Zakladatel se při prvním přihlášení sám zapíše jako správce (musí mít ověřený e-mail)
    if (!invite.exists) {
      if (!user.emailVerified) {
        renderVerify(user);
        return;
      }
      await db.collection('users').doc(email).set({ name: typeof OWNER_NAME !== 'undefined' ? OWNER_NAME : email, email, role: 'admin', uid: user.uid, approved: true });
      invite = await db.collection('users').doc(email).get();
    }

    const data = invite.data();

    // Obsazení pozvánky: zapsat k ní tento účet
    if (!data.uid) {
      await db.collection('users').doc(email).update({ uid: user.uid });
      data.uid = user.uid;
    }

    // K pozvánce se už přihlásil jiný účet (a e-mail není ověřený) – nepustit
    if (data.uid !== user.uid && !user.emailVerified) {
      loginMessage = { kind: 'error', text: 'K této pozvánce je už přihlášený jiný účet. Kontaktujte správce.' };
      await auth.signOut();
      return;
    }

    if (user.emailVerified || data.approved === true) {
      startApp(email, data);
    } else {
      renderPending(user, email);
    }
  } catch (err) {
    loginMessage = { kind: 'error', text: errorText(err) };
    await auth.signOut();
  }
}

// Čekání na schválení správcem – jakmile správce schválí, aplikace se sama otevře
let unsubPending = null;
function renderPending(user, email) {
  showLoginScreen();
  $('#login').innerHTML = `
    <div class="login-inner">
      ${LOGIN_HEAD}
      <div class="form login-form">
        <h2 class="login-title">Čekáte na schválení</h2>
        <p class="login-hint">Heslo máte nastavené. Dejte vědět správci, ať vás v aplikaci schválí. Pak se Termínovka otevře sama, stačí nechat tuto stránku otevřenou.</p>
      </div>
      <div class="login-links">
        <button type="button" class="link-btn" id="pending-logout">Odhlásit</button>
      </div>
    </div>`;
  $('#pending-logout').addEventListener('click', () => auth.signOut());

  // Sledovat vlastní pozvánku – po schválení pustit dovnitř
  unsubPending = db.collection('users').doc(email).onSnapshot((snap) => {
    if (snap.exists && snap.data().approved === true) handleUser(auth.currentUser);
  }, () => {});
}

// Výzva k ověření e-mailu (už jen pro zakladatele při úplně prvním spuštění)
function renderVerify(user, message) {
  showLoginScreen();
  $('#login').innerHTML = `
    <div class="login-inner">
      ${LOGIN_HEAD}
      <div class="form login-form">
        <h2 class="login-title">Ověřte svůj e-mail</h2>
        <p class="login-hint">Na adresu <strong>${esc(user.email)}</strong> jsme poslali odkaz. Klikněte na něj (zkontrolujte i spam) a pak tady klepněte na Pokračovat.</p>
        ${message ? `<p class="login-msg login-msg-${message.kind}">${esc(message.text)}</p>` : ''}
        <button type="button" class="btn btn-primary" id="verify-continue">Pokračovat</button>
      </div>
      <div class="login-links">
        <button type="button" class="link-btn" id="verify-resend">Poslat odkaz znovu</button>
        <button type="button" class="link-btn" id="verify-logout">Odhlásit</button>
      </div>
    </div>`;

  $('#verify-continue').addEventListener('click', async () => {
    try {
      await user.reload();
      if (!auth.currentUser.emailVerified) {
        renderVerify(auth.currentUser, { kind: 'error', text: 'E-mail zatím není ověřený. Klikněte na odkaz v e-mailu.' });
        return;
      }
      await auth.currentUser.getIdToken(true); // obnovit přihlášení, aby databáze věděla o ověření
      handleUser(auth.currentUser);
    } catch (err) {
      renderVerify(user, { kind: 'error', text: errorText(err) });
    }
  });
  $('#verify-resend').addEventListener('click', async () => {
    try {
      await user.sendEmailVerification();
      renderVerify(user, { kind: 'ok', text: 'Odkaz jsme poslali znovu.' });
    } catch (err) {
      renderVerify(user, { kind: 'error', text: errorText(err) });
    }
  });
  $('#verify-logout').addEventListener('click', () => auth.signOut());
}

// Spuštění aplikace po úspěšném přihlášení
function startApp(email, data) {
  state.me = { id: email, ...data };
  state.view = 'shows';
  const now = new Date();
  state.calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  state.selectedDay = toKey(now);
  loginMessage = null;
  loginMode = 'login';
  $('#login').hidden = true;
  $('#app').hidden = false;
  state.since = null;
  listenUsers();
  listenEvents();
  loadSince();
  render();
}

/* ----- Minulá návštěva (pro štítky „Nové“ / „Změna“) -----
   Načte, kdy tu člověk byl naposledy, a uloží teď jako novou návštěvu. */
async function loadSince() {
  try {
    const ref = db.collection('visits').doc(state.me.id);
    const snap = await ref.get();
    const last = snap.exists && snap.data().lastVisit;
    state.since = last && last.toMillis ? last.toMillis() : null; // úplně poprvé nic neoznačovat
    await ref.set({ lastVisit: firebase.firestore.FieldValue.serverTimestamp() });
  } catch (err) {
    state.since = null;
  }
  render();
}

// Aplikace otevřená na pozadí (např. na ploše mobilu): po návratu
// po více než 30 minutách to bereme jako novou návštěvu
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenAt = Date.now();
  } else if (state.me && hiddenAt && Date.now() - hiddenAt > 30 * 60 * 1000) {
    loadSince();
  }
});

function logout() {
  auth.signOut(); // zbytek zařídí handleUser(null)
}

/* =========================================================
   Živé načítání dat z Firebase
   ========================================================= */
function listenUsers() {
  usersLoaded = false;
  unsubUsers = db.collection('users').onSnapshot((snap) => {
    users = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
    usersLoaded = true;

    // Mohla se změnit moje role, nebo mě správce odebral
    const me = users.find((u) => u.id === state.me.id);
    if (!me) {
      loginMessage = { kind: 'error', text: 'Váš účet byl z aplikace odebrán.' };
      auth.signOut();
      return;
    }
    const roleChanged = me.role !== state.me.role;
    state.me = me;
    if (roleChanged) listenEvents(); // jiná role = jiný rozsah termínů
    render();
  }, onDataError);
}

function listenEvents() {
  if (unsubEvents) unsubEvents();
  eventsLoaded = false;
  // Uživatel načítá jen termíny, kterých se týká; editor a správce všechny
  let query = db.collection('events');
  if (!canEdit()) query = query.where('people', 'array-contains', state.me.id);
  unsubEvents = query.onSnapshot((snap) => {
    events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    eventsLoaded = true;
    render();
  }, onDataError);
}

function stopListening() {
  if (unsubUsers) unsubUsers();
  if (unsubEvents) unsubEvents();
  if (unsubPending) unsubPending();
  unsubUsers = unsubEvents = unsubPending = null;
  users = [];
  events = [];
  usersLoaded = eventsLoaded = false;
}

function onDataError(err) {
  showToast('Data se nepodařilo načíst: ' + errorText(err));
}

// Krátká hláška dole na obrazovce
let toastTimer = null;
function showToast(text) {
  $('#toast').textContent = text;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 5000);
}

/* =========================================================
   Hlavní vykreslení
   ========================================================= */
function render() {
  if (!state.me) return;
  if (state.view === 'users' && !isAdmin()) state.view = 'shows';
  $('#who').textContent = state.me.name + ' · ' + ROLE_LABELS[state.me.role];
  renderTabs();
  // Dokud nedorazí data z Firebase, ukázat „Načítám…“
  if (!usersLoaded || !eventsLoaded) {
    $('#view').innerHTML = '<div class="empty">Načítám…</div>';
    $('#fab').hidden = true;
    return;
  }
  if (state.view === 'shows') renderList('show');
  else if (state.view === 'rehearsals') renderList('rehearsal');
  else if (state.view === 'calendar') renderCalendar();
  else renderUsers();
  $('#fab').hidden = !(canEdit() && state.view !== 'users');
}

/* ----- Štítky novinek a zrušení ----- */
const FIELD_LABELS = { type: 'typ', title: 'název', date: 'datum', time: 'čas', end: 'čas', place: 'místo', people: 'obsazení' };
const toMs = (t) => (t && t.toMillis ? t.toMillis() : 0);

// Co se změnilo od minulé návštěvy („Nové“, „Změna: čas, místo“…), jinak ''
function newsLabel(e) {
  if (!state.since || !state.me || e.updatedBy === state.me.id) return ''; // vlastní změny neoznačovat
  if (e.cancelled) return toMs(e.cancelledAt) > state.since ? 'Zrušeno' : '';
  if (toMs(e.createdAt) > state.since) return 'Nové';
  if (toMs(e.updatedAt) > state.since) {
    if ((e.changedFields || []).includes('restored')) return 'Obnoveno';
    const fields = [...new Set((e.changedFields || []).map((k) => FIELD_LABELS[k]).filter(Boolean))];
    return fields.length ? 'Změna: ' + fields.join(', ') : 'Změna';
  }
  return '';
}

// Štítky za nadpisem karty
function badges(e) {
  if (e.cancelled) return `<span class="badge badge-cancelled${newsLabel(e) ? ' is-news' : ''}">Zrušeno</span>`;
  const news = newsLabel(e);
  return news ? `<span class="badge">${esc(news)}</span>` : '';
}

function renderTabs() {
  const tabs = [['shows', 'Představení'], ['rehearsals', 'Zkoušky'], ['calendar', 'Kalendář']];
  if (isAdmin()) tabs.push(['users', 'Uživatelé']);
  // Počet novinek u Představení a Zkoušek
  const today = dayFromToday(0);
  const count = (type) => visibleEvents().filter((e) => e.type === type && e.date >= today && newsLabel(e)).length;
  const counts = { shows: count('show'), rehearsals: count('rehearsal') };
  $('#tabs').innerHTML = tabs.map(([key, label]) => `
    <button class="tab ${state.view === key ? 'is-active' : ''}" type="button" data-view="${key}">
      <span class="tab-icon">${TAB_ICONS[key]}${counts[key] ? `<span class="tab-count">${counts[key]}</span>` : ''}</span><span>${label}</span>
    </button>`).join('');
  $('#tabs').querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view;
    render();
    window.scrollTo(0, 0);
  }));
}

// Karta jednoho termínu (showType = ukázat i štítek typu, např. v kalendáři)
function eventCard(e, showType) {
  const people = !e.people.length ? 'Obsazení zatím nedoplněno'
    : e.people.length === users.length ? 'Všichni'
    : e.people.map(userName).join(', ');
  const editable = canEdit();
  return `
    <article class="card type-${e.type}${e.cancelled ? ' is-cancelled' : ''} ${editable ? 'card-editable' : ''}" data-id="${e.id}" ${editable ? 'tabindex="0" role="button" aria-label="Upravit termín"' : ''}>
      <div class="card-time">${esc(e.time)}<span class="card-end">– ${esc(e.end)}</span></div>
      <div class="card-main">
        ${showType ? `<span class="type-tag">${TYPE_LABELS[e.type]}</span>` : ''}
        <h3 class="card-title">${esc(e.title)}${badges(e)}</h3>
        <p class="card-place">${ICON_PIN}<span>${esc(e.place)}</span></p>
        <p class="card-people">${ICON_PEOPLE}<span>${esc(people)}</span></p>
      </div>
    </article>`;
}

// Kliknutí na kartu otevře úpravu (jen editor a správce)
function bindCards() {
  if (!canEdit()) return;
  $('#view').querySelectorAll('.card-editable').forEach((c) => {
    c.addEventListener('click', () => openEventForm(c.dataset.id));
    c.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') openEventForm(c.dataset.id); });
  });
}

/* ----- Velká karta s nejbližším termínem ----- */

// „Dnes“, „Zítra“, „Za 3 dny“, „Za 12 dní“
function daysText(key) {
  const n = Math.round((fromKey(key) - fromKey(dayFromToday(0))) / 86400000);
  if (n === 0) return 'Dnes';
  if (n === 1) return 'Zítra';
  if (n <= 4) return `Za ${n} dny`;
  return `Za ${n} dní`;
}

function nextCard(e) {
  const editable = canEdit();
  const isShow = e.type === 'show';
  const people = !e.people.length ? 'Obsazení zatím nedoplněno'
    : e.people.length === users.length ? 'Všichni'
    : e.people.map(userName).join(', ');
  // U představení je nejdůležitější místo, u zkoušky název
  const main = isShow ? e.place : e.title;
  const second = isShow ? e.title : e.place;
  return `
    <article class="next type-${e.type}${e.cancelled ? ' is-cancelled' : ''} ${editable ? 'card-editable' : ''}" data-id="${e.id}" ${editable ? 'tabindex="0" role="button" aria-label="Upravit termín"' : ''}>
      <div class="next-top">
        <span class="next-label">${isShow ? 'Příští představení' : 'Příští zkouška'}</span>
        <span class="next-count">${daysText(e.date)}</span>
      </div>
      <h3 class="next-main">${esc(main)}${badges(e)}</h3>
      <p class="next-second">${esc(second)}</p>
      <p class="next-when">${cap(fmtDay.format(fromKey(e.date)))} · ${esc(e.time)}–${esc(e.end)}</p>
      <p class="next-people">${ICON_PEOPLE}<span>${esc(people)}</span></p>
    </article>`;
}

/* ----- Karta představení s datem vlevo (jako na plakátu) ----- */
const MONTHS_SHORT = ['LED', 'ÚNO', 'BŘE', 'DUB', 'KVĚ', 'ČVN', 'ČVC', 'SRP', 'ZÁŘ', 'ŘÍJ', 'LIS', 'PRO'];
const WEEKDAYS_SHORT = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
const ICON_CLOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

function showCard(e) {
  const d = fromKey(e.date);
  const editable = canEdit();
  const people = !e.people.length ? 'Obsazení zatím nedoplněno'
    : e.people.length === users.length ? 'Všichni'
    : e.people.map(userName).join(', ');
  // Hlavním nadpisem je místo – název hry bývá u více představení stejný
  return `
    <article class="card type-show${e.cancelled ? ' is-cancelled' : ''} ${editable ? 'card-editable' : ''}" data-id="${e.id}" ${editable ? 'tabindex="0" role="button" aria-label="Upravit termín"' : ''}>
      <div class="card-date">
        <span class="cd-day">${d.getDate()}</span>
        <span class="cd-month">${MONTHS_SHORT[d.getMonth()]}</span>
        <span class="cd-wd">${WEEKDAYS_SHORT[d.getDay()]}</span>
      </div>
      <div class="card-main">
        <h3 class="card-title">${esc(e.place)}${badges(e)}</h3>
        <p class="card-sub">${esc(e.title)}</p>
        <p class="card-place">${ICON_CLOCK}<span>${esc(e.time)}–${esc(e.end)}</span></p>
        <p class="card-people">${ICON_PEOPLE}<span>${esc(people)}</span></p>
      </div>
    </article>`;
}

/* ----- Seznam nadcházejících představení nebo zkoušek ----- */
function renderList(type) {
  const today = dayFromToday(0);
  const list = visibleEvents().filter((e) => e.type === type && e.date >= today);
  let html = `<h2 class="view-title">${type === 'show' ? 'Představení' : 'Zkoušky'}</h2>`;

  if (!list.length) {
    html += `<div class="empty">${type === 'show' ? 'Žádná nadcházející představení.' : 'Žádné nadcházející zkoušky.'}</div>`;
  } else {
    // Nejbližší (nezrušený) termín velkou kartou nahoře, ostatní pod ním
    const heroIndex = list.findIndex((e) => !e.cancelled);
    if (heroIndex >= 0) html += nextCard(list[heroIndex]);
    const rest = list.filter((e, i) => i !== heroIndex);
    // Seskupení podle dne
    const groups = {};
    rest.forEach((e) => (groups[e.date] = groups[e.date] || []).push(e));
    let lastMonth = '';
    // Představení: karty s datem, celý měsíc pohromadě (bez nadpisů dnů)
    let monthCards = '';
    const flushMonth = () => {
      if (monthCards) html += `<div class="day-group month-group">${monthCards}</div>`;
      monthCards = '';
    };
    for (const day of Object.keys(groups)) {
      // Nadpis měsíce, když začíná nový (např. „Březen 2027“)
      const month = day.slice(0, 7);
      if (month !== lastMonth) {
        flushMonth();
        html += `<h2 class="month-head">${cap(fmtMonth.format(fromKey(day)))}</h2>`;
        lastMonth = month;
      }
      if (type === 'show') {
        monthCards += groups[day].map(showCard).join('');
      } else {
        html += `<h2 class="day-head">${dayLabel(day)}</h2><div class="day-group">${groups[day].map((e) => eventCard(e, false)).join('')}</div>`;
      }
    }
    flushMonth();
  }
  $('#view').innerHTML = html;
  bindCards();
}

/* ----- Měsíční kalendář ----- */
function renderCalendar() {
  const first = state.calMonth;
  const y = first.getFullYear();
  const m = first.getMonth();
  const startOffset = (first.getDay() + 6) % 7; // týden začíná pondělím
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const today = dayFromToday(0);

  const byDay = {};
  visibleEvents().forEach((e) => (byDay[e.date] = byDay[e.date] || []).push(e));

  let cells = '';
  for (let i = 0; i < startOffset; i++) cells += '<div class="cal-cell empty-cell"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const key = toKey(new Date(y, m, d));
    const dayEvs = byDay[key] || [];
    const count = dayEvs.length;
    const cls = (key === today ? ' is-today' : '') + (key === state.selectedDay ? ' is-selected' : '');
    // Tečky obarvené podle typu (nejvýš 3)
    const dots = dayEvs.slice(0, 3).map((e) => `<i class="dot-${e.type}${e.cancelled ? ' dot-cancelled' : ''}"></i>`).join('');
    cells += `
      <button class="cal-cell${cls}" type="button" data-day="${key}" aria-label="${d}.${count ? ' – počet termínů: ' + count : ''}">
        <span>${d}</span>
        ${count ? `<span class="dots">${dots}</span>` : ''}
      </button>`;
  }

  const dayEvents = byDay[state.selectedDay] || [];
  $('#view').innerHTML = `
    <div class="cal-head">
      <button class="icon-btn" id="prev-month" type="button" aria-label="Předchozí měsíc">‹</button>
      <h2 class="view-title">${cap(fmtMonth.format(first))}</h2>
      <button class="icon-btn" id="next-month" type="button" aria-label="Další měsíc">›</button>
    </div>
    <div class="cal-grid cal-weekdays">${['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'].map((w) => `<div>${w}</div>`).join('')}</div>
    <div class="cal-grid">${cells}</div>
    <div class="legend"><span><i class="dot-show"></i>Představení</span><span><i class="dot-rehearsal"></i>Zkouška</span></div>
    <h2 class="day-head">${dayLabel(state.selectedDay)}</h2>
    <div class="day-group">${dayEvents.length ? dayEvents.map((e) => eventCard(e, true)).join('') : '<div class="empty small">V tento den nic není.</div>'}</div>`;

  $('#prev-month').addEventListener('click', () => { state.calMonth = new Date(y, m - 1, 1); renderCalendar(); });
  $('#next-month').addEventListener('click', () => { state.calMonth = new Date(y, m + 1, 1); renderCalendar(); });
  $('#view').querySelectorAll('.cal-cell[data-day]').forEach((b) => b.addEventListener('click', () => {
    state.selectedDay = b.dataset.day;
    renderCalendar();
  }));
  bindCards();
}

/* ----- Správa uživatelů (jen správce) ----- */
// Stav pozvaného: ještě nemá heslo / čeká na schválení (s tlačítkem Schválit)
function userStatus(u) {
  if (u.id === state.me.id) return '';
  if (!u.uid) return '<span class="user-status">Zatím si nenastavil heslo</span>';
  if (u.approved !== true) {
    return `<span class="user-status user-status-wait">Čeká na schválení
      <button class="btn btn-primary btn-xs" type="button" data-approve="${u.id}">Schválit</button></span>`;
  }
  return '';
}

function renderUsers() {
  const roleOptions = (current) => Object.entries(ROLE_LABELS)
    .map(([k, v]) => `<option value="${k}" ${k === current ? 'selected' : ''}>${v}</option>`).join('');

  $('#view').innerHTML = `
    <div class="view-head">
      <h2 class="view-title">Uživatelé</h2>
      <button class="btn btn-primary btn-sm" id="add-user" type="button">Přidat</button>
    </div>
    <ul class="user-list">
      ${users.map((u) => `
        <li class="user-row">
          <div>
            <strong>${esc(u.name)}</strong>
            <span class="muted small">${esc(u.email)}</span>
            ${userStatus(u)}
          </div>
          <div class="user-actions">
            ${u.id === state.me.id
              ? `<span class="role-tag role-${u.role}">${ROLE_LABELS[u.role]} (vy)</span>`
              : `<select data-role="${u.id}" aria-label="Role uživatele ${esc(u.name)}">${roleOptions(u.role)}</select>
                 <button class="icon-btn danger" type="button" data-del-user="${u.id}" aria-label="Odebrat ${esc(u.name)}">×</button>`}
          </div>
        </li>`).join('')}
    </ul>
    <p class="muted small">Správce spravuje uživatele i termíny. Editor přidává a upravuje termíny. Uživatel termíny jen vidí.</p>`;

  $('#add-user').addEventListener('click', openUserForm);
  // Schválení nového uživatele
  $('#view').querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await db.collection('users').doc(b.dataset.approve).update({ approved: true });
    } catch (err) {
      showToast('Schválení se nepovedlo: ' + errorText(err));
      b.disabled = false;
    }
  }));
  // Změna role → uložit do Firebase
  $('#view').querySelectorAll('select[data-role]').forEach((s) => s.addEventListener('change', async () => {
    try {
      await db.collection('users').doc(s.dataset.role).update({ role: s.value });
    } catch (err) {
      showToast('Roli se nepodařilo změnit: ' + errorText(err));
      render();
    }
  }));
  // Odebrání uživatele → smazat ho a vyřadit ze všech termínů
  $('#view').querySelectorAll('[data-del-user]').forEach((b) => b.addEventListener('click', async () => {
    const u = users.find((x) => x.id === b.dataset.delUser);
    if (!confirm(`Opravdu odebrat uživatele ${u.name}?`)) return;
    try {
      const batch = db.batch();
      batch.delete(db.collection('users').doc(u.id));
      events.filter((e) => e.people.includes(u.id)).forEach((e) => {
        batch.update(db.collection('events').doc(e.id), { people: firebase.firestore.FieldValue.arrayRemove(u.id) });
      });
      await batch.commit();
    } catch (err) {
      showToast('Uživatele se nepodařilo odebrat: ' + errorText(err));
    }
  }));
}

/* =========================================================
   Vysouvací panel s formulářem
   ========================================================= */
function openSheet(html) {
  $('#sheet-body').innerHTML = html;
  $('#sheet-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#sheet-body').querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
}
function closeSheet() {
  $('#sheet-backdrop').hidden = true;
  $('#sheet-body').innerHTML = '';
  document.body.style.overflow = '';
}

/* ----- Hledání překryvu termínů -----
   Vrátí termíny ve stejný den, které se časově překrývají
   a mají aspoň jednoho společného člověka. */
function findConflicts(data, ignoreId) {
  return events
    .filter((ev) => ev.id !== ignoreId && !ev.cancelled && ev.date === data.date && ev.time < data.end && data.time < ev.end)
    .map((ev) => ({ ev, shared: ev.people.filter((p) => data.people.includes(p)) }))
    .filter((c) => c.shared.length > 0)
    .sort((a, b) => a.ev.time.localeCompare(b.ev.time));
}

/* ----- Formulář termínu (nový i úprava) ----- */
function openEventForm(id) {
  const existing = id ? events.find((e) => e.id === id) : null;
  // Nový termín dostane typ podle otevřené záložky (v kalendáři se musí vybrat)
  const defaultType = state.view === 'shows' ? 'show' : state.view === 'rehearsals' ? 'rehearsal' : '';
  const e = existing || {
    type: defaultType,
    title: '',
    date: state.view === 'calendar' ? state.selectedDay : dayFromToday(0),
    time: '',
    end: '',
    place: '',
    people: [],
  };

  openSheet(`
    <form id="event-form" class="form" novalidate>
      <div class="sheet-head">
        <h2>${existing ? 'Upravit termín' : 'Nový termín'}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Zavřít">×</button>
      </div>
      <div class="segmented" role="radiogroup" aria-label="Typ termínu">
        ${Object.entries(TYPE_LABELS).map(([k, v]) => `
          <label class="seg seg-${k}"><input type="radio" name="type" value="${k}" ${e.type === k ? 'checked' : ''}><span>${v}</span></label>`).join('')}
      </div>
      <label>Název<input name="title" value="${esc(e.title)}" placeholder="např. Racek, 1. dějství"></label>
      <label>Datum<input type="date" name="date" value="${e.date}"></label>
      <div class="row">
        <label>Od<input type="time" name="time" value="${e.time}"></label>
        <label>Do<input type="time" name="end" value="${e.end}"></label>
      </div>
      <label>Místo<input name="place" value="${esc(e.place)}" placeholder="např. Velká zkušebna"></label>
      <fieldset>
        <legend>Koho se týká</legend>
        <label class="check check-all"><input type="checkbox" id="all-people"> Všichni</label>
        ${users.map((u) => `<label class="check"><input type="checkbox" name="people" value="${u.id}" ${e.people.includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('')}
      </fieldset>
      <p class="form-error" id="form-error" hidden></p>
      <div class="form-warning" id="form-warning" hidden></div>
      <div class="actions">
        ${existing && !existing.cancelled ? '<button type="button" class="btn btn-danger" id="cancel-event">Zrušit termín</button>' : ''}
        ${existing && existing.cancelled ? '<button type="button" class="btn btn-danger" id="restore-event">Obnovit</button>' : ''}
        <button type="submit" class="btn btn-primary" id="save-event">Uložit</button>
      </div>
      ${existing ? '<button type="button" class="link-btn delete-link" id="delete-event">Smazat úplně (např. když byl zadaný omylem)</button>' : ''}
    </form>`);

  const form = $('#event-form');
  const all = $('#all-people');
  let confirmedKey = null; // termín, u kterého už editor překryv potvrdil

  // Když se změní datum, čas nebo lidé, upozornění zmizí a zkontroluje se znovu
  form.addEventListener('change', (ev) => {
    if (ev.target.name === 'title' || ev.target.name === 'place' || ev.target.name === 'type') return;
    $('#form-warning').hidden = true;
    $('#save-event').textContent = 'Uložit';
  });
  const boxes = [...form.querySelectorAll('input[name="people"]')];

  // Zaškrtávátko „Všichni“ ovládá všechna ostatní
  const syncAll = () => { all.checked = boxes.every((b) => b.checked); };
  syncAll();
  all.addEventListener('change', () => boxes.forEach((b) => (b.checked = all.checked)));
  boxes.forEach((b) => b.addEventListener('change', syncAll));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = {
      type: form.elements.type.value,
      title: form.elements.title.value.trim(),
      date: form.elements.date.value,
      time: form.elements.time.value,
      end: form.elements.end.value,
      place: form.elements.place.value.trim(),
      people: boxes.filter((b) => b.checked).map((b) => b.value),
    };
    // Kontrola vyplnění
    let error = '';
    if (!data.type) error = 'Vyberte, jestli jde o představení, nebo zkoušku.';
    else if (!data.title) error = 'Vyplňte název.';
    else if (!data.date) error = 'Vyberte datum.';
    else if (!data.time) error = 'Vyberte čas začátku.';
    else if (!data.end) error = 'Vyberte čas konce.';
    else if (data.end <= data.time) error = 'Konec musí být později než začátek.';
    else if (!data.place) error = 'Vyplňte místo.';
    else if (!data.people.length) error = 'Vyberte aspoň jednu osobu.';
    if (error) {
      $('#form-error').textContent = error;
      $('#form-error').hidden = false;
      return;
    }
    $('#form-error').hidden = true;

    // Upozornění na překryv: stejný den, překrývající se čas a aspoň jeden společný člověk.
    // Poprvé jen upozorní, druhé klepnutí („Uložit i tak“) už uloží.
    const conflicts = findConflicts(data, existing ? existing.id : null);
    const checkKey = JSON.stringify([data.date, data.time, data.end, data.people]);
    if (conflicts.length && confirmedKey !== checkKey) {
      confirmedKey = checkKey;
      $('#form-warning').innerHTML = `<strong>Pozor, termín se překrývá:</strong><ul>${conflicts.map(({ ev, shared }) => `
        <li>${TYPE_LABELS[ev.type]}: ${esc(ev.title)}, ${esc(ev.time)}–${esc(ev.end)}<br><span>${esc(shared.map(userName).join(', '))}</span></li>`).join('')}</ul>`;
      $('#form-warning').hidden = false;
      $('#save-event').textContent = 'Uložit i tak';
      $('#form-warning').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Uložení do Firebase (seznam se pak obnoví sám)
    const now = firebase.firestore.FieldValue.serverTimestamp();
    $('#save-event').disabled = true;
    try {
      if (existing) {
        // Zjistit, co se změnilo (pro štítek „Změna: čas, místo…“)
        const changedFields = Object.keys(data).filter((k) => JSON.stringify(data[k]) !== JSON.stringify(existing[k]));
        if (!changedFields.length) { closeSheet(); return; } // nic se nezměnilo
        await db.collection('events').doc(existing.id).update({ ...data, changedFields, updatedAt: now, updatedBy: state.me.id });
      } else {
        await db.collection('events').add({ ...data, cancelled: false, changedFields: [], createdAt: now, updatedAt: now, updatedBy: state.me.id });
      }
      closeSheet();
    } catch (err) {
      $('#form-error').textContent = 'Uložení se nepovedlo: ' + errorText(err);
      $('#form-error').hidden = false;
      $('#save-event').disabled = false;
    }
  });

  // Zrušení / obnovení termínu (zůstane v seznamu přeškrtnutý se štítkem „Zrušeno“)
  async function setCancelled(cancelled) {
    const now = firebase.firestore.FieldValue.serverTimestamp();
    const change = cancelled
      ? { cancelled: true, cancelledAt: now, changedFields: ['cancelled'] }
      : { cancelled: false, changedFields: ['restored'] };
    try {
      await db.collection('events').doc(existing.id).update({ ...change, updatedAt: now, updatedBy: state.me.id });
      closeSheet();
    } catch (err) {
      $('#form-error').textContent = 'Uložení se nepovedlo: ' + errorText(err);
      $('#form-error').hidden = false;
    }
  }
  if (existing && !existing.cancelled) {
    $('#cancel-event').addEventListener('click', () => {
      if (confirm(`Zrušit termín „${existing.title}“? Zůstane v seznamu označený jako zrušený.`)) setCancelled(true);
    });
  }
  if (existing && existing.cancelled) {
    $('#restore-event').addEventListener('click', () => setCancelled(false));
  }

  if (existing) {
    $('#delete-event').addEventListener('click', async () => {
      if (!confirm(`Opravdu úplně smazat termín „${existing.title}“? Nikdo se nedozví, že byl zrušený.`)) return;
      try {
        await db.collection('events').doc(existing.id).delete();
        closeSheet();
      } catch (err) {
        $('#form-error').textContent = 'Smazání se nepovedlo: ' + errorText(err);
        $('#form-error').hidden = false;
      }
    });
  }
}

/* ----- Formulář nového uživatele ----- */
function openUserForm() {
  openSheet(`
    <form id="user-form" class="form" novalidate>
      <div class="sheet-head">
        <h2>Nový uživatel</h2>
        <button type="button" class="icon-btn" data-close aria-label="Zavřít">×</button>
      </div>
      <label>Jméno a příjmení<input name="name" autocomplete="off"></label>
      <label>E-mail<input type="email" name="email" autocomplete="off"></label>
      <label>Role<select name="role">
        ${Object.entries(ROLE_LABELS).map(([k, v]) => `<option value="${k}" ${k === 'user' ? 'selected' : ''}>${v}</option>`).join('')}
      </select></label>
      <p class="form-error" id="form-error" hidden></p>
      <div class="actions"><button type="submit" class="btn btn-primary">Přidat</button></div>
    </form>`);

  const form = $('#user-form');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = form.elements.name.value.trim();
    const email = form.elements.email.value.trim().toLowerCase();
    let error = '';
    if (!name) error = 'Vyplňte jméno.';
    else if (!/^\S+@\S+\.\S+$/.test(email)) error = 'Zadejte platný e-mail.';
    else if (users.some((u) => u.id === email)) error = 'Tento e-mail už někdo má.';
    if (error) {
      $('#form-error').textContent = error;
      $('#form-error').hidden = false;
      return;
    }
    // Pozvánka = záznam v „users“ (klíčem je e-mail). Pozvaný si pak nastaví heslo sám.
    try {
      await db.collection('users').doc(email).set({ name, email, role: form.elements.role.value });
      closeSheet();
      showToast(`${name} je přidaný. Ať si v aplikaci zvolí „První přihlášení – nastavit heslo“, pak ho tady schválíte.`);
    } catch (err) {
      $('#form-error').textContent = 'Přidání se nepovedlo: ' + errorText(err);
      $('#form-error').hidden = false;
    }
  });
}

/* =========================================================
   Spuštění
   ========================================================= */
$('#logout').addEventListener('click', logout);
$('#fab').addEventListener('click', () => openEventForm(null));
// Zavření panelu klepnutím mimo něj nebo klávesou Esc
$('#sheet-backdrop').addEventListener('click', (ev) => { if (ev.target.id === 'sheet-backdrop') closeSheet(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#sheet-backdrop').hidden) closeSheet(); });

if (configReady) {
  // Firebase si přihlášení pamatuje – po otevření rovnou pustí dovnitř
  $('#login').innerHTML = `<div class="login-inner">${LOGIN_HEAD}<p class="muted">Načítám…</p></div>`;
  auth.onAuthStateChanged((user) => { if (!authBusy) handleUser(user); });
} else {
  renderLogin();
}
