(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  var BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  var PCT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  var NUM1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var SVGNS = 'http://www.w3.org/2000/svg';

  var DATA = null;
  var RESULT = null;

  // ---------- Sessão do Invoice Ninja ----------
  function token() {
    try {
      return sessionStorage.getItem('X-NINJA-TOKEN') || localStorage.getItem('X-NINJA-TOKEN');
    } catch (e) { return null; }
  }

  function showState(html) {
    $('app').classList.add('hidden');
    $('state').classList.remove('hidden');
    $('state').innerHTML = html;
  }

  function needLogin() {
    // sem sessão: apaga a cópia local dos dados deste navegador
    try { indexedDB.deleteDatabase('recebimentos'); } catch (e) {}
    DATA = null; RESULT = null;
    showState('<h2>Entre no Invoice Ninja primeiro</h2>' +
      '<p>Esta tela usa a mesma sessão do Invoice Ninja. Faça login e volte aqui.</p>' +
      '<p><a href="/login"><button class="primary">Ir para o login</button></a></p>');
  }

  function api(path) {
    return fetch(path, {
      headers: { 'X-API-TOKEN': token(), 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' },
      credentials: 'same-origin'
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) { var e = new Error('auth'); e.auth = true; throw e; }
      if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + path.split('?')[0]);
      return r.json();
    });
  }

  // ---------- Carregamento rápido: cache local (IndexedDB) + sincronização incremental ----------
  var ENTITIES = ['clients', 'invoices', 'payments'];
  var PER_PAGE = 500, CONCURRENCY = 6;

  function slim(entity, r) {
    if (entity === 'clients') {
      return { id: r.id, name: r.name, display_name: r.display_name, is_deleted: r.is_deleted };
    }
    if (entity === 'invoices') {
      return { id: r.id, client_id: r.client_id, number: r.number, date: r.date, due_date: r.due_date,
        amount: r.amount, balance: r.balance, status_id: r.status_id, is_deleted: r.is_deleted,
        tags: (r.tags || []).map(function (t) { return { name: t.name, color: t.color }; }) };
    }
    return { id: r.id, number: r.number, client_id: r.client_id, date: r.date, amount: r.amount,
      refunded: r.refunded, status_id: r.status_id, type_id: r.type_id, is_deleted: r.is_deleted,
      paymentables: (r.paymentables || []).filter(function (pa) { return pa.invoice_id; })
        .map(function (pa) { return { invoice_id: pa.invoice_id, amount: pa.amount, refunded: pa.refunded }; }) };
  }

  // IndexedDB mínimo (um registro por empresa)
  function idb() {
    return new Promise(function (res, rej) {
      var rq = indexedDB.open('recebimentos', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('cache'); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error); };
    });
  }
  function cacheGet(key) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var r = db.transaction('cache').objectStore('cache').get(key);
        r.onsuccess = function () { res(r.result || null); };
        r.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function cachePut(key, val) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction('cache', 'readwrite');
        tx.objectStore('cache').put(val, key);
        tx.oncomplete = res; tx.onerror = res;
      });
    }).catch(function () {});
  }
  function cacheKey() {
    var t = token() || '';
    if (!window.crypto || !crypto.subtle) return Promise.resolve('k2' + t.length + t.slice(-6));
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(function (b) {
      return 'c2-' + Array.from(new Uint8Array(b)).slice(0, 12).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    });
  }

  // Busca todas as páginas de uma entidade: 1ª página revela o total, o resto vai em paralelo.
  function fetchEntity(entity, query, onProgress) {
    var base = '/api/v1/' + entity + '?per_page=' + PER_PAGE + query + (entity === 'payments' ? '&include=paymentables' : '');
    var maxUpd = 0;
    function take(j, out) {
      (j.data || []).forEach(function (r) {
        if (r.updated_at > maxUpd) maxUpd = r.updated_at;
        out.push(slim(entity, r));
      });
    }
    return api(base + '&page=1').then(function (j) {
      var out = [];
      take(j, out);
      onProgress(entity, out.length);
      var pg = j.meta && j.meta.pagination;
      var total = pg ? pg.total_pages : 1;
      var pages = [];
      for (var p = 2; p <= total; p++) pages.push(p);
      var results = [];
      function worker() {
        var p = pages.shift();
        if (!p) return Promise.resolve();
        return api(base + '&page=' + p).then(function (jj) {
          results[p] = jj; var tmp = []; take(jj, tmp); results[p] = tmp;
          onProgress(entity, null, tmp.length);
          return worker();
        });
      }
      var ws = [];
      for (var w = 0; w < CONCURRENCY; w++) ws.push(worker());
      return Promise.all(ws).then(function () {
        for (var p2 = 2; p2 <= total; p2++) out = out.concat(results[p2] || []);
        return { rows: out, maxUpd: maxUpd };
      });
    });
  }

  var counts = {};
  function progress(entity, set, add) {
    counts[entity] = set !== null && set !== undefined ? set : (counts[entity] || 0) + add;
    var el = $('progress');
    if (el) el.textContent = 'Carregando… ' + (counts.invoices || 0) + ' faturas, ' +
      (counts.payments || 0) + ' pagamentos, ' + (counts.clients || 0) + ' clientes';
  }

  function fullLoad() {
    counts = {};
    return Promise.all(ENTITIES.map(function (e) {
      return fetchEntity(e, '&status=active,archived', progress);
    })).then(function (rs) {
      var d = { syncedAt: 0 };
      ENTITIES.forEach(function (e, i) { d[e] = rs[i].rows; d.syncedAt = Math.max(d.syncedAt, rs[i].maxUpd); });
      return d;
    });
  }

  // Só o que mudou desde a última sincronização (inclui excluídos, para removê-los).
  function deltaSync(d) {
    var since = Math.max(0, (d.syncedAt || 0) - 120);
    return Promise.all(ENTITIES.map(function (e) {
      return fetchEntity(e, '&status=active,archived,deleted&updated_at=' + since, function () {});
    })).then(function (rs) {
      var changed = 0;
      ENTITIES.forEach(function (e, i) {
        var upd = rs[i].rows;
        if (!upd.length) return;
        changed += upd.length;
        var idx = {};
        d[e].forEach(function (r, k) { idx[r.id] = k; });
        upd.forEach(function (r) {
          if (idx[r.id] !== undefined) d[e][idx[r.id]] = r;
          else { idx[r.id] = d[e].length; d[e].push(r); }
        });
        d[e] = d[e].filter(function (r) { return !r.is_deleted; });
        d.syncedAt = Math.max(d.syncedAt, rs[i].maxUpd);
      });
      return changed;
    });
  }

  var syncing = false;
  function setUpdated(text) { $('updated').textContent = text; }

  function showData() {
    fillClients();
    fillPrefixes();
    fillTags();
    $('state').classList.add('hidden');
    $('app').classList.remove('hidden');
    render();
  }

  function handleErr(e) {
    syncing = false;
    if (e && e.auth) { needLogin(); return; }
    if (DATA) { setUpdated('Falha ao atualizar: ' + (e && e.message)); return; }
    showState('<h2>Não foi possível carregar os dados</h2><p>' + esc(e && e.message) +
      '</p><p><button class="primary" onclick="location.reload()">Tentar de novo</button></p>');
  }

  function load(forceFull) {
    if (!token()) { needLogin(); return; }
    if (syncing) return;
    syncing = true;
    var key;
    cacheKey().then(function (k) {
      key = k;
      return forceFull ? null : cacheGet(key);
    }).then(function (cached) {
      if (cached && cached.invoices) {
        DATA = cached;
        showData();
        setUpdated('Sincronizando…');
        return deltaSync(DATA).then(function (n) {
          if (n) { fillClients(); fillPrefixes(); fillTags(); render(); }
          return cachePut(key, DATA);
        });
      }
      showState('<p class="progress" id="progress">Carregando dados…</p>');
      return fullLoad().then(function (d) {
        DATA = d;
        showData();
        return cachePut(key, DATA);
      });
    }).then(function () {
      syncing = false;
      setUpdated('Atualizado em ' + new Date().toLocaleString('pt-BR'));
    }).catch(handleErr);
  }

  // ---------- Filtros ----------
  function iso(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayIso() { return iso(new Date()); }

  function presetRange(p) {
    var t = new Date(), y = t.getFullYear(), m = t.getMonth();
    var endMonth = new Date(y, m + 1, 0);
    switch (p) {
      case 'vence':
        if (v === null || v === undefined) return '<span class="badge">sem vencimento</span>';
        if (v <= 0) return '<span class="badge mid">' + (v === 0 ? 'hoje' : 'em tolerância') + '</span>';
        return '<span class="badge' + (v <= 7 ? ' mid' : '') + '">em ' + v + (v === 1 ? ' dia' : ' dias') + '</span>';
      case 'mes': return [new Date(y, m, 1), endMonth];
      case 'mes-passado': return [new Date(y, m - 1, 1), new Date(y, m, 0)];
      case '3m': return [new Date(y, m - 2, 1), endMonth];
      case '6m': return [new Date(y, m - 5, 1), endMonth];
      case '12m': return [new Date(y, m - 11, 1), endMonth];
      case 'ano': return [new Date(y, 0, 1), new Date(y, 11, 31)];
      case 'ano-passado': return [new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)];
      case 'proj3': return [new Date(y, m, 1), new Date(y, m + 3, 0)];
      case 'proj6': return [new Date(y, m - 2, 1), new Date(y, m + 4, 0)];
    }
    return null;
  }

  function applyPreset() {
    var r = presetRange($('preset').value);
    if (r) { $('start').value = iso(r[0]); $('end').value = iso(r[1]); }
  }

  function fillClients() {
    var sel = $('cliente'), cur = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    DATA.clients.filter(function (c) { return !c.is_deleted; })
      .map(function (c) { return { id: c.id, n: c.display_name || c.name || '(sem nome)' }; })
      .sort(function (a, b) { return a.n.localeCompare(b.n, 'pt-BR'); })
      .forEach(function (c) { sel.add(new Option(c.n, c.id)); });
    sel.value = cur;
  }

  // ---------- Base da análise: prefixos de fatura (salvo no navegador) ----------
  var PREFIX_KEY = 'recebimentos.prefixos';
  var allPrefixes = [];
  function savedPrefixes() {
    try { var v = JSON.parse(localStorage.getItem(PREFIX_KEY)); return Array.isArray(v) ? v : null; } catch (e) { return null; }
  }
  function selectedPrefixes() {
    var s = savedPrefixes();
    if (!s) return allPrefixes.slice();
    var sel = allPrefixes.filter(function (p) { return s.indexOf(p) >= 0; });
    return sel.length ? sel : allPrefixes.slice();
  }
  function fillPrefixes() {
    var cnt = {};
    DATA.invoices.forEach(function (i) {
      if (i.is_deleted || i.status_id === '1') return;
      var p = Metrics.prefixOf(i.number); cnt[p] = (cnt[p] || 0) + 1;
    });
    allPrefixes = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; });
    var sel = selectedPrefixes();
    var box = $('prefixos'); box.innerHTML = '';
    allPrefixes.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip';
      b.setAttribute('aria-pressed', sel.indexOf(p) >= 0 ? 'true' : 'false');
      b.innerHTML = '<span class="ck" aria-hidden="true">✓</span><span></span><span class="cnt"></span>';
      b.children[1].textContent = p === '(sem prefixo)' ? p : p + '-';
      b.children[2].textContent = cnt[p].toLocaleString('pt-BR');
      b.addEventListener('click', function () {
        var cur = selectedPrefixes();
        var i = cur.indexOf(p);
        if (i >= 0) { if (cur.length === 1) return; cur.splice(i, 1); } else cur.push(p);
        try { localStorage.setItem(PREFIX_KEY, JSON.stringify(cur)); } catch (e) {}
        fillPrefixes();
        render();
      });
      box.appendChild(b);
    });
  }

  // ---------- Regime da análise: caixa x competência (salvo no navegador) ----------
  var REGIME_KEY = 'recebimentos.regime';
  function getRegime() {
    try { return localStorage.getItem(REGIME_KEY) === 'competencia' ? 'competencia' : 'caixa'; } catch (e) { return 'caixa'; }
  }
  function paintRegime() {
    var r = getRegime();
    document.querySelectorAll('#regime button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-regime') === r ? 'true' : 'false');
    });
  }
  function applyRegimeTexts(r) {
    var comp = r === 'competencia';
    $('mes-title').textContent = comp ? 'Faturado x recebido por mês de competência' : 'Fluxo de caixa por mês';
    $('mes-desc').textContent = comp
      ? 'Cada recebimento entra no mês em que a fatura foi emitida, mesmo que o dinheiro tenha entrado depois.'
      : 'Recebido = pagamentos na data em que entraram. Previsto = faturas com vencimento no mês. A receber = saldo em aberto pelo vencimento (meses com * são projeção).';
    $('forma-desc').textContent = comp ? 'Recebido das faturas emitidas no período.' : 'Recebido no período.';
    $('rec-title').textContent = comp ? 'Recebimentos das faturas do período' : 'Recebimentos do período';
    TABLES.recebimentos.cols = comp
      ? [['competencia', 'Competência', 'date'], ['data', 'Pago em', 'date'], ['fatura', 'Fatura', 'fatura'],
         ['cliente', 'Cliente', 'cliente'], ['forma', 'Forma', 'text'], ['valor', 'Valor', 'money']]
      : [['data', 'Data', 'date'], ['numero', 'Pagamento', 'text'], ['cliente', 'Cliente', 'cliente'],
         ['forma', 'Forma', 'text'], ['valor', 'Valor', 'money']];
    TABLES.porMes.cols = (comp
      ? [['mes', 'Mês de competência', 'mes'], ['faturado', 'Faturado', 'money'], ['recebido', 'Recebido', 'money'], ['emAberto', 'Em aberto', 'money']]
      : [['mes', 'Mês', 'mes'], ['recebido', 'Recebido', 'money'], ['previsto', 'Previsto', 'money'], ['aReceber', 'A receber', 'money']])
      .concat([['clientes', 'Clientes faturados', 'int']]);
    $('mensal-title').textContent = comp ? 'Tabela mensal (competência)' : 'Tabela mensal (caixa)';
    EXPORTS.porMes = comp
      ? [['mes', 'Mês de competência'], ['faturado', 'Faturado', 'n'], ['recebido', 'Recebido', 'n'], ['emAberto', 'Em aberto', 'n']]
      : [['mes', 'Mês'], ['recebido', 'Recebido', 'n'], ['previsto', 'Previsto', 'n'], ['aReceber', 'A receber', 'n'], ['clientes', 'Clientes', 'n']];
  }

  // ---------- Base da análise: etiquetas da fatura (salvo no navegador) ----------
  var TAG_KEY = 'recebimentos.etiquetas';
  var allTags = [], tagColors = {};
  function savedTags() {
    try { var v = JSON.parse(localStorage.getItem(TAG_KEY)); return Array.isArray(v) ? v : null; } catch (e) { return null; }
  }
  function selectedTags() {
    var s2 = savedTags();
    if (!s2) return allTags.slice();
    var sel = allTags.filter(function (t) { return s2.indexOf(t) >= 0; });
    return sel.length ? sel : allTags.slice();
  }
  function fillTags() {
    var cnt = {};
    DATA.invoices.forEach(function (i) {
      if (i.is_deleted || i.status_id === '1') return;
      (i.tags || []).forEach(function (t) { if (t.color) tagColors[t.name] = t.color; });
      Metrics.tagsOf(i).forEach(function (t) { cnt[t] = (cnt[t] || 0) + 1; });
    });
    allTags = Object.keys(cnt).sort(function (a, b) {
      if (a === Metrics.SEM_ETIQUETA) return 1; if (b === Metrics.SEM_ETIQUETA) return -1;
      return cnt[b] - cnt[a];
    });
    var row = $('row-etiquetas');
    row.hidden = !(allTags.length > 1 || (allTags.length === 1 && allTags[0] !== Metrics.SEM_ETIQUETA));
    var sel = selectedTags();
    var box = $('etiquetas'); box.innerHTML = '';
    allTags.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip';
      b.setAttribute('aria-pressed', sel.indexOf(t) >= 0 ? 'true' : 'false');
      b.innerHTML = '<span class="ck" aria-hidden="true">✓</span><span class="dot" aria-hidden="true"></span><span></span><span class="cnt"></span>';
      b.children[1].style.background = tagColors[t] || 'transparent';
      if (!tagColors[t]) b.children[1].style.border = '1px dashed var(--text-2)';
      b.children[2].textContent = t;
      b.children[3].textContent = cnt[t].toLocaleString('pt-BR');
      b.addEventListener('click', function () {
        var cur = selectedTags();
        var i = cur.indexOf(t);
        if (i >= 0) { if (cur.length === 1) return; cur.splice(i, 1); } else cur.push(t);
        try { localStorage.setItem(TAG_KEY, JSON.stringify(cur)); } catch (e) {}
        fillTags();
        render();
      });
      box.appendChild(b);
    });
  }
  function tagsLabel() {
    var sel = selectedTags();
    return sel.length === allTags.length ? 'todas' : sel.join(', ');
  }

  // ---------- Formatação ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; }
  function fmtMes(s) { return MESES[+s.slice(5, 7) - 1] + '/' + s.slice(2, 4); }
  function compact(v) {
    var a = Math.abs(v);
    if (a >= 1e6) return 'R$ ' + NUM1.format(v / 1e6) + ' mi';
    if (a >= 1e3) return 'R$ ' + NUM1.format(v / 1e3) + ' mil';
    return BRL0.format(v);
  }

  // ---------- Render ----------
  // ---------- Compensação (tolerância de liquidação) ----------
  var COMP_KEY = 'recebimentos.compensacao';
  function getComp() {
    var d = { tol: 0, uteis: true };
    try { var v = JSON.parse(localStorage.getItem(COMP_KEY)); if (v) { d.tol = Math.max(0, Math.min(15, parseInt(v.tol, 10) || 0)); d.uteis = v.uteis !== false; } } catch (e) {}
    return d;
  }
  function saveComp() {
    var v = { tol: Math.max(0, Math.min(15, parseInt($('tol').value, 10) || 0)), uteis: $('uteis').checked };
    try { localStorage.setItem(COMP_KEY, JSON.stringify(v)); } catch (e) {}
  }
  function compLabel(c) {
    if (!c.tol && !c.uteis) return 'sem tolerância';
    return (c.uteis ? 'vencimento no próximo dia útil' : '') + (c.tol ? (c.uteis ? ' + ' : '') + c.tol + (c.tol === 1 ? ' dia' : ' dias') + (c.uteis ? (c.tol === 1 ? ' útil' : ' úteis') : '') + ' de compensação' : '');
  }

  // Período anterior equivalente (mês fechado -> mesmos meses antes; senão mesmo nº de dias antes)
  function prevRange(start, end) {
    var s0 = new Date(start + 'T00:00:00'), e0 = new Date(end + 'T00:00:00');
    var lastOfMonth = new Date(e0.getFullYear(), e0.getMonth() + 1, 0).getDate() === e0.getDate();
    if (s0.getDate() === 1 && lastOfMonth) {
      var months = (e0.getFullYear() - s0.getFullYear()) * 12 + e0.getMonth() - s0.getMonth() + 1;
      return [iso(new Date(s0.getFullYear(), s0.getMonth() - months, 1)), iso(new Date(s0.getFullYear(), s0.getMonth(), 0))];
    }
    var days = Math.round((e0 - s0) / 86400000) + 1;
    return [iso(new Date(s0.getTime() - days * 86400000)), iso(new Date(s0.getTime() - 86400000))];
  }

  function screenT() {
    var attr = document.documentElement.getAttribute('data-theme');
    var dark = attr ? attr === 'dark' : (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    return Object.assign({}, Dossie.THEMES[dark ? 'dark' : 'light'], { bg: dark ? '#191919' : '#ffffff' });
  }

  var PREV = null;
  function render() {
    if (!DATA) return;
    var start = $('start').value, end = $('end').value;
    if (!start || !end || start > end) return;
    var sel = selectedPrefixes();
    var regime = getRegime();
    var comp = getComp();
    var base = { today: todayIso(), clientId: $('cliente').value,
      prefixes: sel.length === allPrefixes.length ? null : sel, regime: regime, tolerancia: comp.tol, diasUteis: comp.uteis,
      tags: (function () { var t = selectedTags(); return t.length === allTags.length ? null : t; })() };
    RESULT = Metrics.compute(DATA, Object.assign({ start: start, end: end }, base));
    var pr = prevRange(start, end);
    PREV = Metrics.compute(DATA, Object.assign({ start: pr[0], end: pr[1] }, base));
    PREV.range = pr;
    // Base de clientes: novos e perdidos em relação ao período anterior
    var cur = {}, prev = {};
    RESULT.clientesFaturadosIds.forEach(function (id) { cur[id] = true; });
    PREV.clientesFaturadosIds.forEach(function (id) { prev[id] = true; });
    RESULT.novos = RESULT.clientesFaturadosIds.filter(function (id) { return !prev[id]; }).map(function (id) {
      return { client_id: id, cliente: RESULT.nomes[id] || '—', faturado: RESULT.faturadoPorCliente[id] };
    }).sort(function (a, b) { return b.faturado - a.faturado; });
    if (!PREV.kpis.clientesFaturados) RESULT.novos = [];
    RESULT.perdidos = PREV.clientesFaturadosIds.filter(function (id) { return !cur[id]; }).map(function (id) {
      return { client_id: id, cliente: PREV.nomes[id] || '—', faturadoAnterior: PREV.faturadoPorCliente[id] };
    }).sort(function (a, b) { return b.faturadoAnterior - a.faturadoAnterior; });

    applyRegimeTexts(regime);
    $('pont-desc').textContent = 'Faturas quitadas no período, por dias de atraso (' + compLabel(comp) + ').';
    renderKpis(RESULT.kpis, PREV.kpis);
    renderResumo(comp);
    chartMes(RESULT.porMes, regime);
    hbars($('chart-forma'), RESULT.porForma.map(function (r) {
      return { label: r.forma, value: r.valor, pct: RESULT.kpis.recebido ? r.valor / RESULT.kpis.recebido : null };
    }), 'var(--s1)');
    hbars($('chart-aging'), RESULT.aging.map(function (r, i) {
      return { label: r.faixa, value: r.valor, extra: r.qtd + (r.qtd === 1 ? ' fatura' : ' faturas'), color: 'var(--ord' + (i + 1) + ')' };
    }));
    renderVisuals();
    renderAbcResumo();
    renderBase();
    renderReceber();
    renderTables();
  }

  function delta(cur, prev, kind, goodUp) {
    if (prev === null || prev === undefined || cur === null || cur === undefined) return null;
    var diff, txt;
    if (kind === 'pct') {
      if (!prev) return null;
      diff = (cur - prev) / Math.abs(prev);
      txt = PCT.format(Math.abs(diff));
    } else if (kind === 'pp') {
      diff = (cur - prev) * 100;
      txt = NUM1.format(Math.abs(diff)) + ' p.p.';
    } else {
      diff = cur - prev;
      txt = NUM1.format(Math.abs(diff)) + (Math.abs(diff) === 1 ? ' dia' : ' dias');
    }
    if (Math.abs(diff) < 0.0005) return { cls: 'flat', html: '<span aria-hidden="true">●</span> estável vs anterior' };
    var up = diff > 0, good = up === goodUp;
    return { cls: good ? 'good' : 'bad', html: '<span aria-hidden="true">' + (up ? '▲' : '▼') + '</span> ' + txt + ' vs anterior' +
      '<span class="sr"> (' + (good ? 'melhora' : 'piora') + ')</span>' };
  }

  function renderKpis(k, p) {
    var tiles = [
      RESULT.regime === 'competencia'
        ? { l: 'Recebido (competência)', v: BRL.format(k.recebido), s: (k.faturado > 0 ? PCT.format(k.recebido / k.faturado) + ' do faturado no período' : 'das faturas emitidas no período'), d: delta(k.recebido, p.recebido, 'pct', true) }
        : { l: 'Recebido no período (caixa)', v: BRL.format(k.recebido), s: k.qtdPagamentos + ' pagamentos · ticket médio ' + BRL.format(k.ticketMedio), d: delta(k.recebido, p.recebido, 'pct', true) },
      { l: 'Faturado no período', v: BRL.format(k.faturado), s: k.qtdFaturas + ' faturas · ' + k.clientesFaturados + ' clientes', d: delta(k.faturado, p.faturado, 'pct', true),
        sp: Dossie.charts.sparkline(screenT(), RESULT.porMes.map(function (m) { return m.faturado; }), 200, 28, screenT().s2) },
      { l: 'Em aberto hoje', v: BRL.format(k.emAberto), s: BRL.format(k.aVencer) + ' a vencer ou sem vencimento' },
      { l: 'Vencido hoje', v: BRL.format(k.vencido), s: k.clientesInadimplentes + ' cliente(s) inadimplente(s)', bad: k.vencido > 0 },
      { l: 'Inadimplência do período', v: PCT.format(k.taxaInadimplencia), s: BRL.format(k.vencPeriodoAberto) + ' de ' + BRL.format(k.vencPeriodoTotal) + ' vencidos', bad: k.taxaInadimplencia > 0.05, d: delta(k.taxaInadimplencia, p.vencPeriodoTotal > 0 ? p.taxaInadimplencia : null, 'pp', false) },
      { l: 'Inadimplência da carteira', v: PCT.format(k.taxaCarteira), s: 'vencido ÷ total em aberto', bad: k.taxaCarteira > 0.2 },
      { l: 'Pontualidade', v: k.pctEmDia === null ? '—' : PCT.format(k.pctEmDia), s: k.pctEmDia === null ? 'sem faturas quitadas no período' : 'pagas em dia · atraso médio ' + NUM1.format(k.atrasoMedio) + ' dias', d: delta(k.pctEmDia, p.pctEmDia, 'pp', true) },
      { l: 'Prazo médio de recebimento', v: k.pmr === null ? '—' : NUM1.format(k.pmr) + ' dias', s: 'da emissão da fatura ao pagamento', d: delta(k.pmr, p.pmr, 'days', false) }
    ];
    tiles[0].sp = Dossie.charts.sparkline(screenT(), RESULT.porMes.map(function (m) { return m.recebido; }), 200, 28, screenT().s1);
    $('kpis').innerHTML = tiles.map(function (t) {
      return '<div class="kpi"><div class="lbl">' + esc(t.l) + '</div><div class="val' + (t.bad ? ' bad' : '') + '">' +
        esc(t.v) + '</div><div class="sub">' + esc(t.s) + '</div>' +
        (t.d ? '<div class="delta ' + t.d.cls + '">' + t.d.html + '</div>' : '') +
        (t.sp ? '<div class="k-sp" aria-hidden="true">' + t.sp + '</div>' : '') + '</div>';
    }).join('');
    $('prev-label').textContent = 'Comparação com ' + fmtDate(PREV.range[0]) + ' a ' + fmtDate(PREV.range[1]) + '.';
    fitValues();
  }

  // ---------- Resumo executivo (gerado a partir dos números) ----------
  function renderResumo(comp) {
    var k = RESULT.kpis, p = PREV.kpis, items = [];
    function add(level, html) { items.push({ level: level, html: html }); }
    var L = { ok: ['ok', '✓', 'Ok'], warn: ['mid', '!', 'Atenção'], bad: ['bad', '✕', 'Risco'], info: ['info', 'i', 'Info'] };

    if (p.recebido > 0) {
      var vr = (k.recebido - p.recebido) / p.recebido;
      add(vr >= -0.05 ? 'ok' : (vr >= -0.2 ? 'warn' : 'bad'), 'Recebimentos ' + (vr >= 0 ? 'subiram ' : 'caíram ') + '<b>' + PCT.format(Math.abs(vr)) +
        '</b> em relação ao período anterior (' + BRL.format(k.recebido) + ' contra ' + BRL.format(p.recebido) + ').');
    }
    if (k.vencPeriodoTotal > 0) {
      var t = k.taxaInadimplencia;
      add(t <= 0.03 ? 'ok' : (t <= 0.08 ? 'warn' : 'bad'), 'Inadimplência do período em <b>' + PCT.format(t) + '</b>' +
        (p.vencPeriodoTotal > 0 ? ' (' + (t > p.taxaInadimplencia ? 'era ' : 'era ') + PCT.format(p.taxaInadimplencia) + ' no período anterior)' : '') +
        (t <= 0.03 ? ' — patamar saudável.' : t <= 0.08 ? ' — acompanhar a cobrança.' : ' — acima do aceitável, priorizar cobrança.'));
    }
    if (k.pctEmDia !== null) {
      var d = RESULT.distAtraso, tot = k.pagasPeriodo || 1, leve = d[1].qtd / tot, grave = (d[3].qtd + d[4].qtd) / tot;
      add(k.pctEmDia >= 0.8 ? 'ok' : (grave < 0.1 ? 'warn' : 'bad'), '<b>' + PCT.format(k.pctEmDia) + '</b> das faturas quitadas foram pagas em dia (' + esc(compLabel(comp)) + ').' +
        (leve > 0.25 ? ' ' + PCT.format(leve) + ' atrasam só 1–3 dias: provável efeito de compensação bancária ou data de baixa — teste aumentar a tolerância.' : '') +
        (grave > 0 ? ' ' + PCT.format(grave) + ' atrasam mais de 10 dias.' : ''));
    }
    if (k.pmr !== null) {
      add('info', 'Prazo médio de recebimento de <b>' + NUM1.format(k.pmr) + ' dias</b> entre a emissão e o pagamento' +
        (p.pmr !== null ? ' (' + NUM1.format(p.pmr) + ' dias no período anterior)' : '') + '.');
    }
    if (k.clientesFaturados > 0) {
      add(k.top1 > 0.2 || (k.clientesFaturados > 15 && k.top10 > 0.6) ? 'warn' : 'ok', 'Concentração: o maior cliente responde por <b>' + PCT.format(k.top1) + '</b> do faturado e os 10 maiores por <b>' +
        PCT.format(k.top10) + '</b>. ' + RESULT.abcResumo[0].clientes + ' clientes (classe A) formam ' + PCT.format(RESULT.abcResumo[0].participacao) + ' da receita.' +
        (k.top1 > 0.2 ? ' Dependência alta de um único cliente.' : ''));
    }
    var perdidoValor = RESULT.perdidos.reduce(function (s2, r) { return s2 + r.faturadoAnterior; }, 0);
    var novoValor = RESULT.novos.reduce(function (s2, r) { return s2 + r.faturado; }, 0);
    if (PREV.kpis.clientesFaturados > 0) {
      add(RESULT.perdidos.length > RESULT.novos.length ? 'warn' : 'ok', '<b>' + k.clientesFaturados + '</b> clientes faturados no período: <b>' + RESULT.novos.length +
        '</b> novos ou reativados (' + BRL.format(novoValor) + ') e <b>' + RESULT.perdidos.length + '</b> que faturaram no período anterior e não neste (' + BRL.format(perdidoValor) + ').');
    }
    var mais90 = RESULT.aging[3].valor;
    if (k.vencido > 0) {
      add(mais90 / k.vencido > 0.3 ? 'bad' : 'warn', BRL.format(k.vencido) + ' vencidos hoje em ' + k.clientesInadimplentes + ' clientes' +
        (mais90 > 0 ? '; ' + BRL.format(mais90) + ' há mais de 90 dias (risco alto de perda — avaliar provisão ou negociação).' : '.'));
    }
    if (k.atrasadoresRecorrentes > 0) {
      add('warn', '<b>' + k.atrasadoresRecorrentes + '</b> ' + (k.atrasadoresRecorrentes === 1 ? 'cliente atrasa' : 'clientes atrasam') + ' a maioria das faturas (3+ faturas, menos da metade em dia). Veja a lista em "Atrasadores recorrentes".');
    }
    $('resumo').innerHTML = items.length ? items.map(function (it) {
      var l = L[it.level];
      return '<li class="ins ' + l[0] + '"><span class="ins-ic" aria-hidden="true">' + l[1] + '</span><span class="sr">' + l[2] + ': </span><span>' + it.html + '</span></li>';
    }).join('') : '<li class="empty">Sem dados suficientes no período.</li>';
  }

  function renderVisuals() {
    var T = screenT(), C = Dossie.charts, k = RESULT.kpis;
    // Medidores
    $('gauges').innerHTML = '<div>' + C.gauge(T, k.pctEmDia, 200, 'faturas pagas em dia', true, [0.6, 0.8]) + '</div>' +
      '<div>' + C.gauge(T, k.taxaInadimplencia, 200, 'inadimplência do período', false, [0.03, 0.08], 0.15) + '</div>' +
      '<div>' + C.gauge(T, k.taxaCarteira, 200, 'inadimplência da carteira', false, [0.05, 0.2], 0.5) + '</div>';
    // Pontualidade (rosca)
    var cols = [T.good, T.ord[0], T.ord[1], T.ord[2], T.ord[3]];
    var tot = RESULT.distAtraso.reduce(function (s2, d) { return s2 + d.qtd; }, 0);
    $('pont-donut').innerHTML = C.donut(T, RESULT.distAtraso.map(function (d, i) { return { value: d.qtd, color: cols[i] }; }), 130, String(tot), 'faturas') +
      '<ul class="leg">' + RESULT.distAtraso.map(function (d, i) {
        return '<li title="' + esc(BRL.format(d.valor)) + '"><i style="background:' + cols[i] + '"></i><span>' + esc(d.faixa) + '</span><b>' + d.qtd + '</b><em>' + (tot ? PCT.format(d.qtd / tot) : '—') + '</em></li>';
      }).join('') + '</ul>';
    // ABC: rosca + curva
    var abcCols = [T.s1, T.ord[0], T.panel2];
    $('abc-donut').innerHTML = C.donut(T, RESULT.abcResumo.map(function (c, i) { return { value: c.valor, color: abcCols[i] }; }), 130, String(k.clientesFaturados), 'clientes') +
      '<ul class="leg">' + RESULT.abcResumo.map(function (c, i) {
        return '<li><i style="background:' + abcCols[i] + '"></i><span>Classe ' + c.classe + '</span><b>' + PCT.format(c.participacao) + '</b><em>' + c.clientes + ' cli.</em></li>';
      }).join('') + '</ul>';
    var cw = Math.max(280, $('abc-curve').clientWidth || 460);
    $('abc-curve').innerHTML = C.concentracao(T, RESULT.abc, cw, Math.round(Math.min(260, Math.max(180, cw * 0.45))));
  }

  function tit(n) { return n + (n === 1 ? ' título' : ' títulos'); }
  function renderReceber() {
    var f = RESULT.receberFaixas, tot = f.reduce(function (s2, x) { return s2 + x.valor; }, 0);
    var qtd = RESULT.aReceber.length;
    var clientes = {}; RESULT.aReceber.forEach(function (r) { clientes[r.client_id] = true; });
    $('receber-resumo').innerHTML = [
      ['Total a receber', BRL.format(tot), tit(qtd) + ' · ' + Object.keys(clientes).length + ' clientes'],
      ['Vence em até 7 dias', BRL.format(f[0].valor), tit(f[0].qtd)],
      ['Vence em 8 a 30 dias', BRL.format(f[1].valor + f[2].valor), tit(f[1].qtd + f[2].qtd)],
      ['Vence em mais de 30 dias', BRL.format(f[3].valor + f[4].valor), tit(f[3].qtd + f[4].qtd)],
      ['Sem vencimento', BRL.format(f[5].valor), tit(f[5].qtd)]
    ].map(function (t) {
      return '<div class="mini"><div class="lbl">' + esc(t[0]) + '</div><div class="mv">' + esc(t[1]) + '</div><div class="sub">' + esc(t[2]) + '</div></div>';
    }).join('');
    hbars($('chart-receber'), f.map(function (x, i) {
      return { label: x.faixa, value: x.valor, extra: x.qtd + (x.qtd === 1 ? ' título' : ' títulos'), color: i === 5 ? 'var(--text-2)' : 'var(--ord' + Math.min(4, i + 1) + ')' };
    }));
  }

  function renderAbcResumo() {
    var k = RESULT.kpis;
    $('abc-resumo').innerHTML = [['Maior cliente', k.top1], ['5 maiores', k.top5], ['10 maiores', k.top10]].map(function (t) {
      return '<div class="mini"><div class="lbl">' + t[0] + '</div><div class="mv">' + PCT.format(t[1]) + '</div><div class="sub">do faturado no período</div></div>';
    }).join('') + RESULT.abcResumo.map(function (r) {
      return '<div class="mini"><div class="lbl">Classe ' + r.classe + '</div><div class="mv">' + r.clientes + ' clientes</div><div class="sub">' +
        PCT.format(r.participacao) + ' do faturado · ' + BRL.format(r.valor) + '</div></div>';
    }).join('');
  }

  function renderBase() {
    var k = RESULT.kpis;
    var perdidoValor = RESULT.perdidos.reduce(function (s2, r) { return s2 + r.faturadoAnterior; }, 0);
    var novoValor = RESULT.novos.reduce(function (s2, r) { return s2 + r.faturado; }, 0);
    $('base-resumo').innerHTML = [
      ['Clientes faturados', String(k.clientesFaturados), 'anterior: ' + PREV.kpis.clientesFaturados],
      PREV.kpis.clientesFaturados > 0 ? ['Novos ou reativados', String(RESULT.novos.length), BRL.format(novoValor)] : ['Novos ou reativados', '—', 'sem dados no período anterior'],
      PREV.kpis.clientesFaturados > 0 ? ['Sem faturamento agora', String(RESULT.perdidos.length), BRL.format(perdidoValor) + ' no anterior'] : ['Sem faturamento agora', '—', 'sem dados no período anterior'],
      ['Faturamento médio por cliente', BRL.format(k.ticketCliente), 'anterior: ' + BRL.format(PREV.kpis.ticketCliente)]
    ].map(function (t) {
      return '<div class="mini"><div class="lbl">' + esc(t[0]) + '</div><div class="mv">' + esc(t[1]) + '</div><div class="sub">' + esc(t[2]) + '</div></div>';
    }).join('');
  }

  // Garante que o número caiba no quadro: reduz a fonte até não transbordar.
  function fitValues() {
    var els = Array.prototype.slice.call(document.querySelectorAll('.kpi .val'));
    var min = Infinity;
    els.forEach(function (el) {
      el.style.fontSize = '';
      var size = parseFloat(getComputedStyle(el).fontSize);
      var guard = 0;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > 11 && guard++ < 40) {
        size -= 0.5;
        el.style.fontSize = size + 'px';
      }
      min = Math.min(min, size);
      el.title = el.textContent;
    });
    // mesmo tamanho em todos os quadros, para ficar uniforme
    if (isFinite(min)) els.forEach(function (el) { el.style.fontSize = min + 'px'; });
  }

  // ---------- Tooltip ----------
  var tip = $('tip');
  function showTip(ev, title, rows) {
    tip.innerHTML = '';
    var t = document.createElement('div'); t.className = 't'; t.textContent = title; tip.appendChild(t);
    rows.forEach(function (r) {
      var row = document.createElement('div'); row.className = 'row';
      var l = document.createElement('span');
      if (r.color) { var i = document.createElement('i'); i.style.setProperty('--c', r.color); l.appendChild(i); }
      l.appendChild(document.createTextNode(r.label));
      var b = document.createElement('b'); b.textContent = r.value;
      row.appendChild(l); row.appendChild(b); tip.appendChild(row);
    });
    tip.style.display = 'block';
    moveTip(ev);
  }
  function moveTip(ev) {
    var x = ev.clientX + 14, y = ev.clientY + 14;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
    if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hideTip() { tip.style.display = 'none'; }

  function el(name, attrs, parent) {
    var e = document.createElementNS(SVGNS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / p;
    var s = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return s * p;
  }

  // Barra com topo arredondado (4px) e base reta no eixo
  function barPath(x, y, w, h) {
    var r = Math.min(4, w / 2, h);
    if (h <= 0) return '';
    return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
  }
  function hbarPath(x, y, w, h) {
    var r = Math.min(4, h / 2, w);
    if (w <= 0) return '';
    return 'M' + x + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
      'V' + (y + h - r) + 'Q' + (x + w) + ',' + (y + h) + ' ' + (x + w - r) + ',' + (y + h) + 'H' + x + 'Z';
  }

  // Séries do gráfico mensal conforme o regime
  function seriesMes(regime) {
    if (regime === 'competencia') return [
      { k: 'faturado', label: 'Faturado no mês', c: 'var(--s2)' },
      { k: 'recebido', label: 'Já recebido dessas faturas', c: 'var(--s1)' },
      { k: 'emAberto', label: 'Ainda em aberto', c: 'var(--s3)' }
    ];
    return [
      { k: 'recebido', label: 'Recebido', c: 'var(--s1)' },
      { k: 'previsto', label: 'Previsto (vencimentos)', c: 'var(--s2)' },
      { k: 'aReceber', label: 'A receber (em aberto)', c: 'var(--s3)' }
    ];
  }

  function chartMes(rows, regime) {
    var box = $('chart-mes');
    box.innerHTML = '';
    var S = seriesMes(regime);
    $('legend-mes').innerHTML = '';
    S.forEach(function (s) {
      var sp = document.createElement('span'); sp.style.setProperty('--c', s.c); sp.textContent = s.label;
      $('legend-mes').appendChild(sp);
    });
    var W = Math.max(box.clientWidth || 300, 200), H = 280, ml = 64, mr = 8, mt = 10, mb = 28;
    var svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': 'Valores por mês' }, box);
    var max = niceMax(rows.reduce(function (m, r) {
      return Math.max.apply(null, [m].concat(S.map(function (s) { return r[s.k]; })));
    }, 0));
    var ph = H - mt - mb, pw = W - ml - mr;
    var mant = max / Math.pow(10, Math.floor(Math.log10(max)));
    var ticks = (Math.abs(mant - 2.5) < 1e-9 || Math.abs(mant - 5) < 1e-9 || Math.abs(mant - 10) < 1e-9) ? 5 : 4;
    for (var i = 0; i <= ticks; i++) {
      var v = max * i / ticks, y = mt + ph - ph * i / ticks;
      el('line', { x1: ml, x2: W - mr, y1: y, y2: y, 'class': i === 0 ? 'axis-line' : 'grid-line' }, svg);
      var t = el('text', { x: ml - 8, y: y + 4, 'text-anchor': 'end' }, svg); t.textContent = compact(v);
    }
    var n = rows.length || 1, band = pw / n, gap = 2, k = S.length;
    var bw = Math.max(2, Math.min(22, (band * 0.75 - gap * (k - 1)) / k));
    var groupW = bw * k + gap * (k - 1);
    var step = Math.max(1, Math.ceil(n / Math.floor(pw / 48)));
    var curMonth = todayIso().slice(0, 7);
    rows.forEach(function (r, idx) {
      var cx = ml + band * idx + band / 2;
      var g = el('g', { 'class': 'col' }, svg);
      var hit = el('rect', { x: ml + band * idx, y: mt, width: band, height: ph, fill: 'transparent', tabindex: 0 }, g);
      S.forEach(function (s, j) {
        var h = ph * (r[s.k] || 0) / max;
        var x = cx - groupW / 2 + j * (bw + gap);
        el('path', { d: barPath(x, mt + ph - h, bw, h), fill: s.c, 'class': 'bar' }, g);
      });
      if (idx % step === 0) {
        var lt = el('text', { x: cx, y: H - 8, 'text-anchor': 'middle' }, svg);
        lt.textContent = fmtMes(r.mes) + (r.mes > curMonth ? '*' : '');
      }
      var show = function (ev) {
        var rowsTip = S.map(function (s) { return { label: s.label, value: BRL.format(r[s.k] || 0), color: s.c }; });
        rowsTip.push({ label: 'Clientes faturados', value: String(r.clientes || 0) });
        if (regime === 'competencia' && r.faturado > 0) rowsTip.push({ label: 'Recebido do faturado', value: PCT.format(r.recebido / r.faturado) });
        if (regime !== 'competencia' && r.previsto > 0) rowsTip.push({ label: 'Recebido ÷ previsto', value: PCT.format(r.recebido / r.previsto) });
        showTip(ev, fmtMes(r.mes) + (r.mes > curMonth ? ' (projeção)' : ''), rowsTip);
      };
      g.addEventListener('pointermove', show);
      g.addEventListener('pointerleave', hideTip);
      hit.addEventListener('focus', function () {
        var bb = hit.getBoundingClientRect(); show({ clientX: bb.left + bb.width / 2, clientY: bb.top + 20 });
      });
      hit.addEventListener('blur', hideTip);
    });
  }

  function hbars(box, rows, color) {
    box.innerHTML = '';
    if (!rows.length || rows.every(function (r) { return !r.value; })) {
      box.innerHTML = '<div class="empty">Nada no período.</div>'; return;
    }
    var W = Math.max(box.clientWidth || 260, 180), rowH = 34, H = rows.length * rowH + 4;
    var hasPct = rows.some(function (r) { return r.pct != null; });
    var labelW = Math.min(150, W * 0.4), valW = hasPct ? 118 : 74;
    var svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img' }, box);
    var max = rows.reduce(function (m, r) { return Math.max(m, r.value); }, 0) || 1;
    var pw = W - labelW - valW - 8;
    el('line', { x1: labelW, x2: labelW, y1: 0, y2: H, 'class': 'axis-line' }, svg);
    rows.forEach(function (r, i) {
      var y = i * rowH + 4, h = 18;
      var g = el('g', { 'class': 'col' }, svg);
      el('rect', { x: 0, y: y - 4, width: W, height: rowH, fill: 'transparent' }, g);
      var lt = el('text', { x: labelW - 8, y: y + 13, 'text-anchor': 'end' }, g);
      lt.textContent = r.label.length > 22 ? r.label.slice(0, 21) + '…' : r.label;
      var w = pw * r.value / max;
      el('path', { d: hbarPath(labelW, y, Math.max(w, r.value > 0 ? 2 : 0), h), fill: r.color || color, 'class': 'bar' }, g);
      var vt = el('text', { x: labelW + w + 6, y: y + 13 }, g);
      vt.textContent = r.count ? String(r.value) : compact(r.value) + (r.pct != null ? ' · ' + PCT.format(r.pct) : '');
      vt.style.fill = 'var(--text)';
      g.addEventListener('pointermove', function (ev) {
        var rr = r.count
          ? [{ label: 'Faturas', value: String(r.value), color: r.color || color }, { label: 'Valor', value: r.extra }]
          : [{ label: 'Valor', value: BRL.format(r.value), color: r.color || color }];
        if (r.extra && !r.count) rr.push({ label: 'Quantidade', value: r.extra });
        showTip(ev, r.label, rr);
      });
      g.addEventListener('pointerleave', hideTip);
    });
  }

  // ---------- Tabelas ----------
  var TABLES = {
    vencidas: {
      el: 'tbl-vencidas', sort: ['dias', -1],
      cols: [
        ['cliente', 'Cliente', 'cliente'], ['numero', 'Fatura', 'fatura'], ['vencimento', 'Vencimento', 'date'],
        ['dias', 'Dias de atraso', 'dias'], ['valor', 'Valor', 'money'], ['saldo', 'Saldo vencido', 'money']
      ]
    },
    melhores: { el: 'tbl-melhores', sort: null, cols: 'rank' },
    piores: { el: 'tbl-piores', sort: null, cols: 'rankBad' },
    ranking: {
      el: 'tbl-ranking', sort: ['score', -1],
      cols: [
        ['cliente', 'Cliente', 'cliente'], ['score', 'Nota', 'score'], ['faturado', 'Faturado', 'money'],
        ['recebido', 'Recebido', 'money'], ['emAberto', 'Em aberto', 'money'], ['vencido', 'Vencido', 'money'],
        ['faturasVencidas', 'Faturas vencidas', 'int'], ['maiorAtraso', 'Maior atraso (dias)', 'int'],
        ['pontualidade', 'Pagas em dia', 'pct'], ['atrasoMedio', 'Atraso médio (dias)', 'dec']
      ]
    },
    recebimentos: {
      el: 'tbl-recebimentos', sort: ['data', -1],
      cols: [['data', 'Data', 'date'], ['numero', 'Pagamento', 'text'], ['cliente', 'Cliente', 'text'],
        ['forma', 'Forma', 'text'], ['valor', 'Valor', 'money']]
    }
  };
  TABLES.aReceber = { el: 'tbl-receber', sort: ['venceEm', 1], cols: [['cliente', 'Cliente', 'cliente'], ['numero', 'Fatura', 'fatura'],
    ['emissao', 'Emissão', 'date'], ['vencimento', 'Vencimento', 'date'], ['venceEm', 'Vence em', 'vence'], ['valor', 'Valor', 'money'], ['saldo', 'Saldo a receber', 'money']] };
  TABLES.porMes = { el: 'tbl-mensal', sort: ['mes', 1], cols: [] };
  TABLES.abc = { el: 'tbl-abc', sort: ['faturado', -1], cols: [['posicao', '#', 'int'], ['cliente', 'Cliente', 'cliente'], ['classe', 'Classe', 'text'],
    ['faturado', 'Faturado', 'money'], ['participacao', 'Participação', 'pct'], ['acumulado', 'Acumulado', 'pct'], ['pontualidade', 'Pagas em dia', 'pct'], ['vencido', 'Vencido', 'money']] };
  TABLES.novos = { el: 'tbl-novos', sort: ['faturado', -1], cols: [['cliente', 'Cliente', 'cliente'], ['faturado', 'Faturado no período', 'money']] };
  TABLES.perdidos = { el: 'tbl-perdidos', sort: ['faturadoAnterior', -1], cols: [['cliente', 'Cliente', 'cliente'], ['faturadoAnterior', 'Faturado no período anterior', 'money']] };
  TABLES.recorrentes = { el: 'tbl-recorrentes', sort: ['pontualidade', 1], cols: [['cliente', 'Cliente', 'cliente'], ['faturasPagas', 'Faturas pagas', 'int'],
    ['pontualidade', 'Pagas em dia', 'pct'], ['atrasoMedio', 'Atraso médio (dias)', 'dec'], ['vencido', 'Vencido hoje', 'money']] };
  TABLES.melhores.cols = [['cliente', 'Cliente', 'cliente'], ['score', 'Nota', 'score'], ['recebido', 'Recebido', 'money'],
    ['pontualidade', 'Pagas em dia', 'pct'], ['atrasoMedio', 'Atraso médio', 'dec']];
  TABLES.piores.cols = [['cliente', 'Cliente', 'cliente'], ['score', 'Nota', 'score'], ['vencido', 'Vencido', 'money'],
    ['maiorAtraso', 'Maior atraso', 'int'], ['pontualidade', 'Pagas em dia', 'pct']];

  var NUMERIC = { money: 1, int: 1, dec: 1, pct: 1, score: 1, dias: 1, vence: 1 };

  function cell(type, v, row) {
    switch (type) {
      case 'money': return BRL.format(v || 0);
      case 'int': return String(v || 0);
      case 'dec': return NUM1.format(v || 0);
      case 'pct': return v === null || v === undefined ? '—' : PCT.format(v);
      case 'date': return fmtDate(v);
      case 'vence':
        if (v === null || v === undefined) return '<span class="badge">sem vencimento</span>';
        if (v <= 0) return '<span class="badge mid">' + (v === 0 ? 'hoje' : 'em tolerância') + '</span>';
        return '<span class="badge' + (v <= 7 ? ' mid' : '') + '">em ' + v + (v === 1 ? ' dia' : ' dias') + '</span>';
      case 'mes': return fmtMes(v) + (v > todayIso().slice(0, 7) ? ' (projeção)' : '');
      case 'dias':
        var cls = v > 60 ? 'bad' : v > 30 ? 'mid' : '';
        return '<span class="badge ' + cls + '">' + v + ' dias</span>';
      case 'score':
        var c = v >= 70 ? 'ok' : v < 40 ? 'bad' : 'mid';
        var ic = v >= 70 ? '▲' : v < 40 ? '▼' : '●';
        return '<span class="badge ' + c + '"><span aria-hidden="true">' + ic + '</span><span class="score">' + v + '</span></span>';
      case 'cliente': return row.client_id ? '<a href="/clients/' + encodeURIComponent(row.client_id) + '">' + esc(v) + '</a>' : esc(v);
      case 'fatura':
        var iid = row.invoice_id !== undefined ? row.invoice_id : row.id;
        return iid ? '<a href="/invoices/' + encodeURIComponent(iid) + '/edit">' + esc(v) + '</a>' : (v ? esc(v) : '<span style="color:var(--text-2)">sem fatura</span>');
      default: return esc(v);
    }
  }

  function renderTable(key) {
    var cfg = TABLES[key], rows = RESULT[key].slice();
    if (cfg.sort) {
      var f = cfg.sort[0], d = cfg.sort[1];
      rows.sort(function (a, b) {
        var x = a[f], y = b[f];
        var nullv = f === 'venceEm' ? (d > 0 ? Infinity : -Infinity) : -Infinity;
        if (x === null || x === undefined) x = nullv;
        if (y === null || y === undefined) y = nullv;
        if (typeof x === 'string') return d * x.localeCompare(y, 'pt-BR');
        return d * (x - y);
      });
    }
    var box = $(cfg.el);
    if (!rows.length) {
      box.innerHTML = '<div class="empty">' + (key === 'vencidas' ? 'Nenhuma fatura vencida.' : key === 'recorrentes' ? 'Nenhum cliente com atraso recorrente.' : 'Sem dados no período.') + '</div>';
      return;
    }
    var h = '<table><thead><tr>' + cfg.cols.map(function (c) {
      var arrow = cfg.sort && cfg.sort[0] === c[0] ? '<span class="arrow">' + (cfg.sort[1] > 0 ? '↑' : '↓') + '</span>' : '';
      return '<th data-k="' + c[0] + '" class="' + (NUMERIC[c[2]] ? 'num' : '') + '">' + esc(c[1]) + arrow + '</th>';
    }).join('') + '</tr></thead><tbody>';
    h += rows.map(function (r) {
      return '<tr>' + cfg.cols.map(function (c) {
        return '<td class="' + (NUMERIC[c[2]] ? 'num' : '') + '">' + cell(c[2], r[c[0]], r) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    box.innerHTML = h + '</tbody></table>';
    box.querySelectorAll('th').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-k');
        cfg.sort = cfg.sort && cfg.sort[0] === k ? [k, -cfg.sort[1]] : [k, -1];
        renderTable(key);
      });
    });
  }

  function renderTables() { Object.keys(TABLES).forEach(renderTable); }

  // ---------- Exportação CSV (padrão Excel Brasil: ; e vírgula decimal) ----------
  var EXPORTS = {
    porMes: [['mes', 'Mês'], ['recebido', 'Recebido', 'n'], ['previsto', 'Previsto', 'n']],
    porForma: [['forma', 'Forma de pagamento'], ['valor', 'Valor', 'n']],
    aging: [['faixa', 'Faixa de atraso'], ['qtd', 'Faturas'], ['valor', 'Valor', 'n']],
    distAtraso: [['faixa', 'Atraso no pagamento'], ['qtd', 'Faturas', 'n'], ['valor', 'Valor', 'n']],
    aReceber: [['cliente', 'Cliente'], ['numero', 'Fatura'], ['emissao', 'Emissão'], ['vencimento', 'Vencimento'], ['venceEm', 'Dias até o vencimento', 'n'], ['valor', 'Valor', 'n'], ['saldo', 'Saldo a receber', 'n']]
  };

  function csvVal(v, numeric) {
    if (v === null || v === undefined) return '';
    if (numeric && typeof v === 'number') return String(v).replace('.', ',');
    var s = String(v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCsv(key) {
    if (!RESULT) return;
    var cols = EXPORTS[key] || TABLES[key].cols.map(function (c) {
      return [c[0], c[1], NUMERIC[c[2]] ? 'n' : ''];
    });
    var lines = [cols.map(function (c) { return csvVal(c[1]); }).join(';')];
    RESULT[key].forEach(function (r) {
      lines.push(cols.map(function (c) { return csvVal(r[c[0]], c[2] === 'n'); }).join(';'));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = key + '_' + $('start').value + '_a_' + $('end').value + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ---------- Eventos ----------
  $('preset').addEventListener('change', function () { applyPreset(); render(); });
  ['start', 'end'].forEach(function (id) {
    $(id).addEventListener('change', function () { $('preset').value = 'custom'; render(); });
  });
  $('cliente').addEventListener('change', render);
  document.querySelectorAll('#regime button').forEach(function (b) {
    b.addEventListener('click', function () {
      try { localStorage.setItem(REGIME_KEY, b.getAttribute('data-regime')); } catch (e) {}
      paintRegime(); render();
    });
  });
  paintRegime();

  // Altura do cabeçalho fixo, para o salto parar logo abaixo dele
  function hdr() { var h = document.querySelector('header.top'); if (h) document.documentElement.style.setProperty('--hdr', (h.offsetHeight + 10) + 'px'); }
  hdr(); window.addEventListener('resize', hdr);

  // Índice suspenso: ir para o bloco
  $('nav-jump').addEventListener('change', function () {
    var id = this.value; this.value = '';
    if (!id) return;
    if (id === 'top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    var el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 1400);
    var h = el.querySelector('h2'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  });

  // Compensação
  (function () {
    var c = getComp(); $('tol').value = c.tol; $('uteis').checked = c.uteis;
    $('tol').addEventListener('change', function () { saveComp(); render(); });
    $('uteis').addEventListener('change', function () { saveComp(); render(); });
  })();

  // Tema da tela
  (function () {
    var KEY = 'recebimentos.tema';
    function cur() { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } }
    function apply() {
      var t = cur();
      if (t === 'auto') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', t);
      document.querySelectorAll('#theme button').forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-theme-opt') === t ? 'true' : 'false');
      });
    }
    document.querySelectorAll('#theme button').forEach(function (b) {
      b.addEventListener('click', function () {
        try { localStorage.setItem(KEY, b.getAttribute('data-theme-opt')); } catch (e) {}
        apply(); if (RESULT) render();
      });
    });
    apply();
  })();

  // Relatórios PDF (dossiê e simples)
  (function () {
    var dlg = $('dlg-dossie');
    $('btn-dossie').addEventListener('click', function () {
      if (!RESULT) return;
      $('dlg-msg').hidden = true;
      if (dlg.showModal) dlg.showModal(); else Dossie.open(opts());
    });
    dlg.querySelectorAll('input[name=dmode]').forEach(function (r) {
      r.addEventListener('change', function () {
        var simples = dlg.querySelector('input[name=dmode]:checked').value === 'simples';
        $('fs-simples').hidden = !simples; $('fs-dossie').hidden = simples;
      });
    });
    function opts() {
      var theme = (dlg.querySelector('input[name=dtheme]:checked') || {}).value || 'light';
      var mode = (dlg.querySelector('input[name=dmode]:checked') || {}).value || 'dossie';
      var secs = {};
      dlg.querySelectorAll('input[name=dsec]').forEach(function (c) { secs[c.value] = c.checked; });
      var sel = selectedPrefixes();
      var cliSel = $('cliente');
      return {
        theme: theme, sections: secs, mode: mode, report: $('dreport').value, result: RESULT, prev: PREV,
        start: $('start').value, end: $('end').value, regime: getRegime(), comp: getComp(), compLabel: compLabel(getComp()),
        prefixes: sel.length === allPrefixes.length ? 'todos' : sel.map(function (p) { return p + '-'; }).join(' '),
        cliente: cliSel.value ? cliSel.options[cliSel.selectedIndex].text : 'todos os clientes',
        etiquetas: tagsLabel(),
        insights: Array.prototype.map.call(document.querySelectorAll('#resumo .ins'), function (li) {
          return { level: li.className.replace('ins ', ''), html: li.lastElementChild.innerHTML };
        }),
        geradoEm: new Date().toLocaleString('pt-BR')
      };
    }
    function msg(text, err) {
      var m = $('dlg-msg'); m.hidden = !text; m.textContent = text || ''; m.className = 'dlg-msg' + (err ? ' err' : '');
    }
    function gerar() {
      var ok = $('dlg-ok');
      ok.disabled = true; ok.textContent = 'Gerando…';
      msg('Gerando o PDF no servidor. Pode levar alguns segundos.');
      Dossie.download(opts(), token()).then(function () {
        msg(''); dlg.close();
      }).catch(function (e) {
        msg('Não foi possível gerar o PDF no servidor (' + e.message + '). Use "Imprimir pelo navegador".', true);
      }).then(function () { ok.disabled = false; ok.textContent = 'Baixar PDF'; });
    }
    $('dlg-ok').addEventListener('click', function (e) { e.preventDefault(); gerar(); });
    // Alternativa: versão para imprimir (window.open precisa acontecer dentro do clique)
    $('dlg-print').addEventListener('click', function () { Dossie.open(opts()); dlg.close(); });
  })();
  $('reload').addEventListener('click', function () { load(false); });
  $('reload-full').addEventListener('click', function () { DATA = null; load(true); });
  document.querySelectorAll('[data-export]').forEach(function (b) {
    b.addEventListener('click', function () { exportCsv(b.getAttribute('data-export')); });
  });
  var rt;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
      if (!RESULT) return;
      render();
    }, 150);
  });

  applyPreset();
  load(false);
})();
