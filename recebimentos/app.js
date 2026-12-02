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
        amount: r.amount, balance: r.balance, status_id: r.status_id, is_deleted: r.is_deleted };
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
    if (!window.crypto || !crypto.subtle) return Promise.resolve('k' + t.length + t.slice(-6));
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(function (b) {
      return 'c-' + Array.from(new Uint8Array(b)).slice(0, 12).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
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
          if (n) { fillClients(); fillPrefixes(); render(); }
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
    EXPORTS.porMes = comp
      ? [['mes', 'Mês de competência'], ['faturado', 'Faturado', 'n'], ['recebido', 'Recebido', 'n'], ['emAberto', 'Em aberto', 'n']]
      : [['mes', 'Mês'], ['recebido', 'Recebido', 'n'], ['previsto', 'Previsto', 'n'], ['aReceber', 'A receber', 'n']];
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
  function render() {
    if (!DATA) return;
    var start = $('start').value, end = $('end').value;
    if (!start || !end || start > end) return;
    var sel = selectedPrefixes();
    var regime = getRegime();
    RESULT = Metrics.compute(DATA, { start: start, end: end, today: todayIso(), clientId: $('cliente').value,
      prefixes: sel.length === allPrefixes.length ? null : sel, regime: regime });
    applyRegimeTexts(regime);
    renderKpis(RESULT.kpis);
    chartMes(RESULT.porMes, regime);
    hbars($('chart-forma'), RESULT.porForma.map(function (r) { return { label: r.forma, value: r.valor }; }), 'var(--s1)');
    hbars($('chart-aging'), RESULT.aging.map(function (r, i) {
      return { label: r.faixa, value: r.valor, extra: r.qtd + (r.qtd === 1 ? ' fatura' : ' faturas'), color: 'var(--ord' + (i + 1) + ')' };
    }));
    renderTables();
  }

  function renderKpis(k) {
    var tiles = [
      RESULT.regime === 'competencia'
        ? ['Recebido (competência)', BRL.format(k.recebido), (k.faturado > 0 ? PCT.format(k.recebido / k.faturado) + ' do faturado no período' : 'das faturas emitidas no período')]
        : ['Recebido no período (caixa)', BRL.format(k.recebido), k.qtdPagamentos + ' pagamentos · ticket médio ' + BRL.format(k.ticketMedio)],
      ['Faturado no período', BRL.format(k.faturado), k.qtdFaturas + ' faturas emitidas'],
      ['Em aberto hoje', BRL.format(k.emAberto), BRL.format(k.aVencer) + ' a vencer ou sem vencimento'],
      ['Vencido hoje', BRL.format(k.vencido), k.clientesInadimplentes + ' cliente(s) inadimplente(s)', k.vencido > 0],
      ['Inadimplência do período', PCT.format(k.taxaInadimplencia), BRL.format(k.vencPeriodoAberto) + ' de ' + BRL.format(k.vencPeriodoTotal) + ' vencidos', k.taxaInadimplencia > 0.05],
      ['Inadimplência da carteira', PCT.format(k.taxaCarteira), 'vencido ÷ total em aberto', k.taxaCarteira > 0.2],
      ['Atraso médio de pagamento', NUM1.format(k.atrasoMedio) + ' dias', k.pctEmDia === null ? 'sem faturas quitadas no período' : PCT.format(k.pctEmDia) + ' das faturas pagas em dia']
    ];
    $('kpis').innerHTML = tiles.map(function (t) {
      return '<div class="kpi"><div class="lbl">' + esc(t[0]) + '</div><div class="val' + (t[3] ? ' bad' : '') + '">' +
        esc(t[1]) + '</div><div class="sub">' + esc(t[2]) + '</div></div>';
    }).join('');
    fitValues();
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
    var W = Math.max(box.clientWidth, 300), H = 280, ml = 64, mr = 8, mt = 10, mb = 28;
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
    var W = Math.max(box.clientWidth, 260), rowH = 34, H = rows.length * rowH + 4;
    var labelW = Math.min(150, W * 0.42), valW = 74;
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
      vt.textContent = compact(r.value);
      vt.style.fill = 'var(--text)';
      g.addEventListener('pointermove', function (ev) {
        var rr = [{ label: 'Valor', value: BRL.format(r.value), color: r.color || color }];
        if (r.extra) rr.push({ label: 'Quantidade', value: r.extra });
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
  TABLES.melhores.cols = [['cliente', 'Cliente', 'cliente'], ['score', 'Nota', 'score'], ['recebido', 'Recebido', 'money'],
    ['pontualidade', 'Pagas em dia', 'pct'], ['atrasoMedio', 'Atraso médio', 'dec']];
  TABLES.piores.cols = [['cliente', 'Cliente', 'cliente'], ['score', 'Nota', 'score'], ['vencido', 'Vencido', 'money'],
    ['maiorAtraso', 'Maior atraso', 'int'], ['pontualidade', 'Pagas em dia', 'pct']];

  var NUMERIC = { money: 1, int: 1, dec: 1, pct: 1, score: 1, dias: 1 };

  function cell(type, v, row) {
    switch (type) {
      case 'money': return BRL.format(v || 0);
      case 'int': return String(v || 0);
      case 'dec': return NUM1.format(v || 0);
      case 'pct': return v === null || v === undefined ? '—' : PCT.format(v);
      case 'date': return fmtDate(v);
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
        if (x === null || x === undefined) x = -Infinity;
        if (y === null || y === undefined) y = -Infinity;
        if (typeof x === 'string') return d * x.localeCompare(y, 'pt-BR');
        return d * (x - y);
      });
    }
    var box = $(cfg.el);
    if (!rows.length) {
      box.innerHTML = '<div class="empty">' + (key === 'vencidas' ? 'Nenhuma fatura vencida. 🎉' : 'Sem dados no período.') + '</div>';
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
    aging: [['faixa', 'Faixa de atraso'], ['qtd', 'Faturas'], ['valor', 'Valor', 'n']]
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
