/* harma.com.ru - клиент сайта Гробовщика. Ванильный JS, без сборщика.
   Текст страниц уже в HTML (SEO без JS); здесь только то, что требует входа: панель «Попробовать»,
   кабинет, чат, лента. Вся работа - у бота (site_bridge.py) через API сайта (worker/site.js). */
(function () {
  'use strict';
  var C = window.HARMA || {};
  var API = C.api || '';
  var B = C.base || '';
  var TG = 'https://t.me/' + (C.bot || 'harecrypta_digest_bot');
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} }
  };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var tok = function () { return store.get('harma.tok') || ''; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // ── сеть ──
  function api(path, opt) {
    opt = opt || {};
    var h = opt.headers || {};
    if (tok()) h.Authorization = 'Bearer ' + tok();
    if (opt.json !== undefined) { h['Content-Type'] = 'application/json'; opt.body = JSON.stringify(opt.json); }
    return fetch(API + path, { method: opt.method || 'GET', headers: h, body: opt.body }).then(function (r) {
      if (r.status === 401) { store.del('harma.tok'); store.del('harma.me'); }
      return r.json().catch(function () { return { ok: false, why: 'ответ не JSON' }; }).then(function (j) { j._status = r.status; return j; });
    });
  }
  function hit(key) {
    if (!API) return;
    try { fetch(API + '/api/hit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key }), keepalive: true }).catch(function () {}); } catch (e) {}
  }
  async function job(kind, data, onPart) {
    var r = await api('/api/job', { method: 'POST', json: { kind: kind, data: data || {} } });
    if (!r.ok) return { ok: false, text: r.why || 'не принято', _status: r._status };
    var t0 = Date.now(), lastPart = '';
    while (Date.now() - t0 < 12 * 60 * 1000) {
      await sleep(1500);
      var s = await api('/api/job/' + r.id);
      if (s.state === 'done') return s.res || { ok: false, text: 'пустой ответ' };
      if (s.state === 'gone') return { ok: false, text: 'Задание потерялось. Результат, если был, пришёл в бота.' };
      if (s.part && s.part.text && s.part.text !== lastPart && onPart) { lastPart = s.part.text; onPart(lastPart); }
    }
    return { ok: false, text: 'Слишком долго. Если результат будет, он придёт в бота.' };
  }
  // фото с телефона: ужимаем до 1600 px, JPEG ~0.88 - быстрее грузится и влезает в лимиты
  function shrink(file) {
    return new Promise(function (res, rej) {
      if (!/^image\//.test(file.type)) return rej(new Error('нужна картинка'));
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('не сжалось')); }, 'image/jpeg', 0.88);
      };
      img.onerror = function () { rej(new Error('не открылось как картинка')); };
      img.src = url;
    });
  }
  async function upload(file) {
    var b = await shrink(file);
    var r = await fetch(API + '/api/upload', { method: 'POST', headers: { 'Authorization': 'Bearer ' + tok(), 'Content-Type': 'image/jpeg' }, body: b });
    var j = await r.json();
    if (!j.ok) throw new Error(j.why || 'загрузка не прошла');
    return j.id;
  }
  var blobId = function (url) { var m = String(url).match(/\/w\/([0-9a-f]{24})\./); return m ? m[1] : ''; };

  // ── экраны состояния с Хармой ──
  function harma(name) {
    return '<figure class="harma" aria-hidden="true"><img src="' + B + '/static/img/' + name + '.webp" alt="" width="440" height="653">' +
      '<img class="glow" src="' + B + '/static/img/' + name + '_glow.webp" alt="" width="440" height="653"></figure>';
  }
  function waiting(el, text) {
    el.innerHTML = '<div class="wait">' + harma('harma_stand') + '<div><p class="status" aria-live="polite">' + esc(text || 'Работаю. Харма следит за огнём.') + '</p><p class="mut small">Можно закрыть страницу: результат придёт и в бота.</p></div></div>';
    return function (t) { var s = $('.status', el); if (s) s.textContent = t; };
  }
  function failed(el, res) {
    var extra = res && res.need_consent ? '<p><a class="btn btn-main" href="' + TG + '?start=site_consent" rel="noopener" data-tobot="consent">Подтвердить в боте</a></p>' : '';
    var low = /звёзд|баланс|лимит|кончилось/i.test((res && res.text) || '') ? '<p><a class="btn btn-ghost" href="' + TG + '?start=topup" rel="noopener" data-tobot="topup">Пополнить в Telegram</a></p>' : '';
    el.insertAdjacentHTML('beforeend', '<div class="empty">' + harma('harma_walk') + '<div><p class="err">' + esc((res && res.text) || 'Не вышло.') + '</p>' + extra + low + '</div></div>');
  }
  function results(el, res, tool) {
    var h = '';
    if (res.text) h += '<p>' + esc(res.text) + '</p>';
    if ((res.images || []).length) {
      h += '<div class="grid ex-grid">' + res.images.map(function (u, i) {
        return '<figure class="ex"><img src="' + esc(u) + '" alt="Результат ' + (i + 1) + '" loading="lazy"><figcaption class="row">' +
          '<a href="' + esc(u) + '" download>Скачать</a> · <button class="btn btn-ghost" data-anim="' + esc(u) + '">Оживить</button> · ' +
          '<button class="btn btn-ghost" data-feed-add="' + esc(u) + '" data-tool="' + esc(tool || '') + '">В ленту</button></figcaption></figure>';
      }).join('') + '</div>';
    }
    (res.videos || []).forEach(function (v) { h += '<video src="' + esc(v) + '" controls playsinline loop></video>'; });
    if (res.ok) h += '<p class="mut small">Это же лежит в «Моих работах» и в боте.</p>';
    el.innerHTML = h;
    if (!res.ok && !(res.images || []).length) failed(el, res);
  }

  // ── шапка: кто я ──
  async function me(force) {
    if (!tok()) return null;
    var c = store.get('harma.me');
    if (c && !force) { try { var o = JSON.parse(c); if (Date.now() - o._t < 60000) return o; } catch (e) {} }
    var r = await job('me', {});
    if (r && r.ok) { r._t = Date.now(); store.set('harma.me', JSON.stringify(r)); }
    return r;
  }
  async function header() {
    var box = $('#me');
    if (!box || !tok()) return;
    var name = store.get('harma.name') || 'Кабинет', photo = store.get('harma.photo') || '';
    box.innerHTML = (photo ? '<img class="ava" src="' + esc(photo) + '" alt="" width="34" height="34">' : '') +
      '<span class="bal" id="bal"></span><a class="btn btn-ghost" href="' + B + '/kabinet/">' + esc(name) + '</a>';
    var m = await me();
    if (m && m.ok && m.balance != null) $('#bal').textContent = m.balance + ' ⭐';
  }

  // ── вход ──
  window.harmaAuth = async function (user) {
    var box = $('#login-box');
    if (box) box.insertAdjacentHTML('beforeend', '<p class="status">Проверяю подпись Telegram…</p>');
    var r = await fetch(API + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(user) }).then(function (x) { return x.json(); });
    if (!r.ok) { if (box) box.insertAdjacentHTML('beforeend', '<p class="err">' + esc(r.why || 'вход не удался') + '</p>'); return; }
    store.set('harma.tok', r.token); store.set('harma.name', r.name || ''); store.set('harma.photo', r.photo || '');
    var next = new URLSearchParams(location.search).get('next') || '/kabinet/';
    if (!/^\/[a-z0-9\-\/]*$/.test(next)) next = '/kabinet/';
    location.href = B + next + (next.indexOf('#') < 0 && next !== '/kabinet/' ? '#try' : '');
  };
  // вход ссылкой из бота (слово «сайт» в личке): одноразовый код во фрагменте адреса -> сессия
  async function codeLogin(box) {
    var m = (location.hash || '').match(/(?:^#|&)c=([0-9a-f]{32})/);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);   // код не остаётся в адресе
    box.innerHTML = '<p class="status">Вхожу по ссылке из бота…</p>';
    var r = await fetch(API + '/api/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: m[1] }) })
      .then(function (x) { return x.json(); }).catch(function () { return { ok: false, why: 'сеть не ответила' }; });
    if (!r.ok) { box.innerHTML = '<p class="err">' + esc(r.why || 'вход не удался') + '</p>'; return false; }
    store.set('harma.tok', r.token); store.set('harma.name', r.name || ''); store.set('harma.photo', '');
    location.href = B + '/kabinet/';
    return true;
  }
  async function loginBox() {
    var box = $('#login-box');
    if (!box) return;
    if (!API) { box.innerHTML = '<p class="err">Вход ещё не подключён: API сайта не выложен.</p>'; return; }
    if (await codeLogin(box)) return;
    // ВХОД TELEGRAM БЕЗ ВСПЛЫВАЮЩЕГО ОКНА: кнопка входа в боте (login_url) и режим виджета с переходом
    // приносят ту же подписанную запись, что и виджет, только в адресе (?id=…&auth_date=…&hash=…).
    // Берём ровно поля Telegram: чужой параметр в адресе сломал бы строку проверки подписи.
    var q = new URLSearchParams(location.search);
    if (q.get('hash') && q.get('id') && q.get('auth_date')) {
      var u = {};
      ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date', 'hash'].forEach(function (k) { if (q.get(k) != null) u[k] = q.get(k); });
      history.replaceState(null, '', location.pathname);   // подпись не остаётся в адресе
      box.innerHTML = '';
      return window.harmaAuth(u);
    }
    box.innerHTML = '<p>Нажми кнопку - Telegram спросит, пускать ли сайт. Бот получит право писать тебе: туда же придут результаты.</p>';
    var s = document.createElement('script');
    s.async = true; s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.setAttribute('data-telegram-login', C.bot); s.setAttribute('data-size', 'large');
    s.setAttribute('data-radius', '12'); s.setAttribute('data-onauth', 'harmaAuth(user)');
    s.setAttribute('data-request-access', 'write');
    box.appendChild(s);
    box.insertAdjacentHTML('beforeend', '<p class="mut small">Или напиши боту «сайт» - пришлёт ссылку, которая сразу откроет кабинет: ' +
      '<a href="' + TG + '?start=site_login" rel="noopener" data-tobot="login">открыть бота</a>.</p>');
  }

  // ── панели инструментов ──
  var FORMATS = [['916', '9:16', 'Вертикаль 9:16'], ['11', '1:1', 'Квадрат'], ['34', '3:4', '3:4'], ['169', '16:9', 'Горизонталь']];
  function fileField(name, label, multiple) {
    return '<label>' + label + '<input type="file" name="' + name + '" accept="image/*"' + (multiple ? ' multiple' : '') + ' required></label>';
  }
  async function catalog() {
    var c = store.get('harma.cat');
    if (c) { try { var o = JSON.parse(c); if (Date.now() - o._t < 3600000) return o; } catch (e) {} }
    var r = await job('catalog', {});
    if (r.ok) { r._t = Date.now(); store.set('harma.cat', JSON.stringify(r)); }
    return r;
  }
  async function panel(el) {
    var tool = el.getAttribute('data-tool');
    if (!tool) return;
    if (!tok()) return;               // гость видит кнопку входа из HTML
    if (tool === 'chat') return chat(el);
    var sid = el.getAttribute('data-sid'), pair = !!el.getAttribute('data-pair');
    var f = '', m = await me();
    if (tool === 'photoset') {
      if (!sid) {
        var cat = await catalog();
        f += '<label>Сет<select name="sid">' + (cat.sets || []).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.title) + '</option>'; }).join('') + '</select></label>';
      }
      f += '<label>Для кого<select name="who">' + (pair ? '<option value="pair">Мы вдвоём (мой аватар + второй)</option>' :
        '<option value="me">Для меня (мой аватар)</option><option value="other">Для другого человека (его фото, без сохранения)</option>') + '</select></label>';
      f += '<label>Формат<select name="fmt">' + FORMATS.map(function (x) { return '<option value="' + x[1] + '">' + x[2] + '</option>'; }).join('') + '</select></label>';
      f += '<div class="other" hidden>' + fileField('photos', 'Фото человека (1-4)', true) + '</div>';
      if (m && m.ok && !m.avatar) f += '<p class="mut">Аватара пока нет. Сделай его в <a href="' + B + '/kabinet/#avatar">кабинете</a> - это 1-4 селфи, один раз.</p>';
      if (m && m.ok && m.first_free) f += '<p class="ok">Первый сет - бесплатно.</p>';
    } else if (tool === 'bg') {
      var cat2 = await catalog();
      f += fileField('photo', 'Фото') + '<label>Фон<select name="bg">' + (cat2.bgs || []).map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.title) + '</option>'; }).join('') + '</select></label>';
    } else if (tool === 'edit') {
      f += fileField('photo', 'Фото') + '<label>Что поменять<textarea name="text" required placeholder="Добавь надпись «Привет» сверху"></textarea></label>';
    } else if (tool === 'animate') {
      f += fileField('photo', 'Фото') + '<label>Движение (можно пусто)<input type="text" name="motion" placeholder="улыбается и машет рукой"></label>';
    } else if (tool === 'tryon') {
      f += fileField('person', 'Твоё фото (в полный рост или по пояс)') + fileField('garment', 'Фото вещи') + '<label>Что за вещь<input type="text" name="item" placeholder="худи, кроссовки, сумка"></label>';
    } else if (tool === 'retouch') {
      f += fileField('photo', 'Портрет');
    } else if (tool === 'putme') {
      f += fileField('photo', 'Снимок, куда тебя поставить');
      if (m && m.ok && !m.avatar) f += '<p class="mut">Сначала нужен аватар: <a href="' + B + '/kabinet/#avatar">кабинет</a>.</p>';
    }
    el.innerHTML = '<form>' + f + '<button class="btn btn-main" type="submit">Сделать</button></form><div class="out" aria-live="polite"></div>';
    var form = $('form', el), out = $('.out', el);
    var who = $('select[name=who]', form);
    if (who) who.addEventListener('change', function () { var o = $('.other', form); o.hidden = who.value !== 'other'; $$('input', o).forEach(function (i) { i.required = !o.hidden; }); });
    if (who) $$('.other input', form).forEach(function (i) { i.required = false; });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var btn = $('button[type=submit]', form); btn.disabled = true;
      var set = waiting(out, 'Загружаю фото…');
      try {
        var d = {}, fd = new FormData(form);
        for (var pair2 of fd.entries()) { if (typeof pair2[1] === 'string') d[pair2[0]] = pair2[1]; }
        for (var inp of $$('input[type=file]', form)) {
          if (!inp.files.length) continue;
          if (inp.multiple) { d[inp.name] = []; for (var fl of Array.prototype.slice.call(inp.files, 0, 4)) d[inp.name].push(await upload(fl)); }
          else d[inp.name] = await upload(inp.files[0]);
        }
        if (tool === 'photoset') { d.sid = d.sid || sid; d.aspect = d.fmt || '9:16'; }
        set('Работаю. Харма следит за огнём.');
        var res = await job(tool, d, set);
        results(out, res, tool);
        store.del('harma.me'); header();
      } catch (e) { out.innerHTML = ''; failed(out, { text: e.message }); }
      btn.disabled = false;
    });
  }

  // ── чат: тот же агент, общая история ──
  async function chat(el) {
    el.innerHTML = '<div class="chat" id="chat" aria-live="polite"></div><form class="row"><input type="text" name="q" required placeholder="Спроси Гробовщика" autocomplete="off"><button class="btn btn-main" type="submit">Отправить</button></form>' +
      '<p class="mut small">Созвоны, группы и рассылки живут в Telegram: <a href="' + TG + '?start=site_chat" rel="noopener" data-tobot="chat">открыть в боте</a>.</p>';
    var box = $('#chat', el), form = $('form', el);
    var add = function (who, text) { var d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text; box.appendChild(d); box.scrollTop = box.scrollHeight; return d; };
    var h = await job('history', {});
    if (h.ok && (h.items || []).length) h.items.forEach(function (x) { add('me', x.q); add('bot', x.a); });
    else box.innerHTML = '<div class="empty">' + harma('harma_stand') + '<p>Пусто. Спроси что-нибудь: про крипту, про ончейн, про смысл жизни. На последнее отвечу короче.</p></div>';
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var q = form.q.value.trim(); if (!q) return;
      if ($('.empty', box)) box.innerHTML = '';
      form.q.value = ''; add('me', q);
      var pending = add('bot', 'думаю…');
      var res = await job('chat', { text: q, name: store.get('harma.name') || '' }, function (t) { pending.textContent = t; });
      pending.textContent = res.text || (res.ok ? '' : 'Не вышло ответить.');
      if (res.need_consent) pending.insertAdjacentHTML('beforeend', ' <a href="' + TG + '?start=site_consent" rel="noopener">Подтвердить в боте</a>');
    });
  }

  // ── кабинет ──
  async function cabinet() {
    var el = $('#cabinet');
    if (!el || !tok()) return;
    var m = await me(true);
    if (!m || !m.ok) { el.innerHTML = ''; failed(el, m || {}); return; }
    el.innerHTML =
      '<h2>Баланс</h2><p><b class="status">' + (m.balance != null ? m.balance + ' ⭐' : '?') + '</b> · бесплатного на сегодня осталось ' + (m.free_left_pct != null ? m.free_left_pct + '%' : '?') + '</p>' +
      '<p><a class="btn btn-main" href="' + TG + '?start=topup" rel="noopener" data-tobot="topup">Пополнить в Telegram</a></p>' +
      (m.consent === false ? '<p class="err">Нужно согласие на обработку данных: <a href="' + TG + '?start=site_consent" rel="noopener">подтвердить в боте</a>.</p>' : '') +
      '<h2 id="avatar">Аватар</h2><p>Фото в аватаре: ' + m.avatar + ' из 4. Второй человек (парные сеты): ' + m.avatar2 + '.</p>' +
      '<form id="av-form"><label>1-4 селфи: лицо видно, без очков и масок<input type="file" name="photos" accept="image/*" multiple required></label>' +
      '<label><input type="checkbox" name="consent" required> Согласен хранить эти фото для моих задач. Удаляются кнопкой.</label>' +
      '<label>Чьи фото<select name="slot"><option value="me">Мои</option><option value="pair">Второго человека (он согласен)</option></select></label>' +
      '<button class="btn btn-main" type="submit">Сохранить в аватар</button></form>' +
      '<p class="row"><button class="btn btn-ghost" data-av-del="me">Удалить мой аватар</button><button class="btn btn-ghost" data-av-del="pair">Удалить второго</button></p>' +
      '<h2>Мои работы</h2><div class="grid ex-grid" id="works"><p class="mut">Загружаю…</p></div>' +
      '<h2>Данные</h2><p class="row"><button class="btn btn-ghost" id="logout">Выйти</button><button class="btn btn-ghost" id="wipe">Удалить всё моё</button></p>';
    $('#av-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var f = ev.target, ids = [];
      var set = waiting(f.nextElementSibling || f, 'Загружаю фото…');
      for (var fl of Array.prototype.slice.call(f.photos.files, 0, 4)) ids.push(await upload(fl));
      set('Кладу в аватар…');
      var r = await job('avatar_add', { photos: ids, consent: f.consent.checked, slot: f.slot.value });
      alert(r.text || (r.ok ? 'Готово' : 'Не вышло')); cabinet();
    });
    $$('[data-av-del]').forEach(function (b) {
      b.addEventListener('click', async function () {
        if (!confirm('Удалить фото аватара? Это навсегда.')) return;
        var r = await job('avatar_del', { slot: b.getAttribute('data-av-del') }); alert(r.text || 'Готово'); cabinet();
      });
    });
    $('#logout').addEventListener('click', async function () {
      await api('/api/logout', { method: 'POST' }); store.del('harma.tok'); store.del('harma.me'); location.href = B + '/';
    });
    $('#wipe').addEventListener('click', async function () {
      if (!confirm('Стереть всё: аватар, историю, работы, сессии сайта и ленту? Обратно не вернуть.')) return;
      var r = await job('delete_me', { confirm: true }); alert(r.text || 'Готово'); store.del('harma.tok'); location.href = B + '/';
    });
    var w = await job('works', {});
    var wb = $('#works');
    if (!w.ok || !(w.items || []).length) { wb.innerHTML = '<div class="empty">' + harma('harma_stand') + '<p>Работ пока нет. Склеп пуст, но это ненадолго.</p></div>'; return; }
    wb.innerHTML = w.items.map(function (x) {
      return '<figure class="ex"><img src="' + esc(x.url) + '" alt="' + esc(x.title || 'Работа') + '" loading="lazy"><figcaption class="row"><a href="' + esc(x.url) + '" download>Скачать</a> · ' +
        '<button class="btn btn-ghost" data-feed-add="' + esc(x.url) + '">В ленту</button></figcaption></figure>';
    }).join('');
  }

  // ── лента ──
  async function feed(el) {
    if (!API) return;
    var n = parseInt(el.getAttribute('data-feed'), 10) || 12;
    try {
      var r = await fetch(API + '/api/feed').then(function (x) { return x.json(); });
      var items = (r.items || []).slice(0, n);
      el.innerHTML = items.length ? items.map(function (x) {
        return '<figure class="ex"><img src="' + API + esc(x.img) + '" alt="' + esc(x.title || 'Работа из ленты') + '" loading="lazy" width="300" height="400">' + (x.title ? '<figcaption>' + esc(x.title) + '</figcaption>' : '') + '</figure>';
      }).join('') : '<div class="empty">' + harma('harma_stand') + '<p>Лента пуста. Никто ещё не решился. Будь первым, если не страшно.</p></div>';
    } catch (e) { el.innerHTML = '<p class="mut">Лента сейчас не грузится.</p>'; }
  }

  // ── общие кнопки ──
  document.addEventListener('click', async function (ev) {
    var t = ev.target.closest('[data-tobot],[data-cta],[data-anim],[data-feed-add],[data-cookie]');
    if (!t) return;
    if (t.hasAttribute('data-tobot')) hit('tobot:' + (t.getAttribute('data-tobot') || 'x').replace(/[^a-z0-9_]/g, '_'));
    if (t.hasAttribute('data-cta')) hit('cta:' + (t.getAttribute('data-cta') || 'x').replace(/[^a-z0-9_]/g, '_'));
    if (t.hasAttribute('data-anim')) {
      ev.preventDefault();
      var out = t.closest('.out') || t.closest('figure');
      var holder = document.createElement('div'); out.appendChild(holder);
      var set = waiting(holder, 'Оживляю кадр, пару минут…');
      var r = await job('animate', { photo: blobId(t.getAttribute('data-anim')) }, set);
      results(holder, r, 'animate');
    }
    if (t.hasAttribute('data-feed-add')) {
      ev.preventDefault();
      if (!confirm('Показать эту работу всем в ленте? Убрать можно в любой момент. Если на фото другой человек - только с его согласия.')) return;
      t.disabled = true;
      var r2 = await job('feed_add', { url: t.getAttribute('data-feed-add'), consent: true, tool: t.getAttribute('data-tool') || '' });
      alert(r2.text || (r2.ok ? 'В ленте' : 'Не вышло')); t.disabled = false;
    }
    if (t.hasAttribute('data-cookie')) {
      store.set('harma.cookie', t.getAttribute('data-cookie'));
      $('#cookie').hidden = true;
      if (t.getAttribute('data-cookie') === 'yes') metrika();
    }
  });

  function metrika() {
    var id = C.metrika;
    if (!id || store.get('harma.cookie') !== 'yes') return;
    /* Яндекс.Метрика - только по ручке владельца и после согласия на cookie */
    (function (m, e, t, r, i, k, a) { m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); }; m[i].l = 1 * new Date(); k = e.createElement(t), a = e.getElementsByTagName(t)[0], k.async = 1, k.src = r, a.parentNode.insertBefore(k, a); })(window, document, 'script', 'https://mc.yandex.ru/metrika/tag.js', 'ym');
    window.ym(parseInt(id, 10), 'init', { clickmap: true, trackLinks: true, accurateTrackBounce: true });
  }

  // ── старт ──
  hit('visit:' + (location.pathname.replace(B, '') || '/').slice(0, 80));
  if (C.metrika) { if (!store.get('harma.cookie') && $('#cookie')) $('#cookie').hidden = false; else metrika(); }
  header();
  loginBox();
  if (tok()) $$('[data-login]').forEach(function (a) { if (a.closest('.guest')) a.closest('.guest').hidden = true; });
  $$('.app').forEach(panel);
  $$('[data-feed]').forEach(feed);
  cabinet();
})();
