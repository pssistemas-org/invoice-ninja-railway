/*
 * Dossiê financeiro em PDF: monta páginas A4 (branco ou escuro) com gráficos
 * vetoriais e abre a janela de impressão do navegador ("Salvar como PDF").
 */
(function (root) {
  'use strict';

  var THEMES = {
    light: {
      bg: '#ffffff', panel: '#f6f7f9', panel2: '#eef1f5', border: 'rgba(11,11,11,0.10)',
      text: '#14161a', text2: '#5f6670', text3: '#8a919b', grid: '#e7e7e7', axis: '#c2c2c2',
      s1: '#257de0', s2: '#f47230', s3: '#00b894', ord: ['#84b9f3', '#519ced', '#2370cd', '#1757ac'],
      good: '#0aac23', goodText: '#006c10', bad: '#dc3c3d', warn: '#fbb315', info: '#257de0',
      accent1: '#257de0', accent2: '#00b894', coverBg: '#f3f6fb', coverText: '#0e1a2b', coverText2: '#5f6670', coverLine: '14,26,43'
    },
    dark: {
      bg: '#121316', panel: '#1b1d21', panel2: '#23262b', border: 'rgba(255,255,255,0.10)',
      text: '#eef0f3', text2: '#a3a9b2', text3: '#7c838d', grid: '#2c2f34', axis: '#474a50',
      s1: '#338ced', s2: '#e76624', s3: '#00a888', ord: ['#6aabf1', '#338ced', '#2370cd', '#1757ac'],
      good: '#0aac23', goodText: '#53c556', bad: '#eb6263', warn: '#fbb315', info: '#338ced',
      accent1: '#338ced', accent2: '#00a888', coverBg: '#07090c', coverText: '#ffffff', coverText2: '#8f9aa8', coverLine: '255,255,255'
    }
  };

  var BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  var BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  var PCT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  var NUM1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var MESES_L = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; }
  function fmtMes(s) { return MESES[+s.slice(5, 7) - 1] + '/' + s.slice(2, 4); }
  function longDate(s) { return +s.slice(8, 10) + ' de ' + MESES_L[+s.slice(5, 7) - 1] + ' de ' + s.slice(0, 4); }
  function compact(v) {
    var a = Math.abs(v);
    if (a >= 1e6) return 'R$ ' + NUM1.format(v / 1e6) + ' mi';
    if (a >= 1e3) return 'R$ ' + NUM1.format(v / 1e3) + ' mil';
    return BRL0.format(v);
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
  function ticksFor(max) {
    var m = max / Math.pow(10, Math.floor(Math.log10(max)));
    return (Math.abs(m - 2.5) < 1e-9 || Math.abs(m - 5) < 1e-9 || Math.abs(m - 10) < 1e-9) ? 5 : 4;
  }

  // ---------------- Componentes SVG ----------------
  function barPath(x, y, w, h) {
    var r = Math.min(3, w / 2, h);
    if (h <= 0) return '';
    return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
  }
  function hbarPath(x, y, w, h) {
    var r = Math.min(3, h / 2, w);
    if (w <= 0) return '';
    return 'M' + x + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
      'V' + (y + h - r) + 'Q' + (x + w) + ',' + (y + h) + ' ' + (x + w - r) + ',' + (y + h) + 'H' + x + 'Z';
  }
  function txt(x, y, s, attrs) {
    return '<text x="' + x + '" y="' + y + '"' + (attrs || '') + '>' + esc(s) + '</text>';
  }

  function groupedBars(T, rows, series, W, H) {
    var ml = 58, mr = 6, mt = 8, mb = 22, ph = H - mt - mb, pw = W - ml - mr;
    var max = niceMax(rows.reduce(function (m, r) {
      return Math.max.apply(null, [m].concat(series.map(function (s) { return r[s.k] || 0; })));
    }, 0));
    var tk = ticksFor(max), out = '';
    for (var i = 0; i <= tk; i++) {
      var y = mt + ph - ph * i / tk;
      out += '<line x1="' + ml + '" x2="' + (W - mr) + '" y1="' + y + '" y2="' + y + '" stroke="' + (i ? T.grid : T.axis) + '" stroke-width="1"/>';
      out += txt(ml - 6, y + 3.5, compact(max * i / tk), ' text-anchor="end" class="ax"');
    }
    var n = rows.length || 1, band = pw / n, gap = 1.5, k = series.length;
    var bw = Math.max(2, Math.min(18, (band * 0.76 - gap * (k - 1)) / k)), gw = bw * k + gap * (k - 1);
    var step = Math.max(1, Math.ceil(n / Math.floor(pw / 40)));
    rows.forEach(function (r, idx) {
      var cx = ml + band * idx + band / 2;
      series.forEach(function (s, j) {
        var h = ph * (r[s.k] || 0) / max;
        out += '<path d="' + barPath(cx - gw / 2 + j * (bw + gap), mt + ph - h, bw, h) + '" fill="' + s.c + '"/>';
      });
      if (idx % step === 0) out += txt(cx, H - 6, fmtMes(r.mes), ' text-anchor="middle" class="ax"');
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" xmlns="http://www.w3.org/2000/svg">' + out + '</svg>';
  }

  function hbars(T, rows, W, opts) {
    opts = opts || {};
    var rowH = opts.rowH || 22, h = 12, labelW = opts.labelW || 120, valW = opts.valW || (rows.some(function (r) { return r.display != null; }) ? 120 : 70);
    var H = rows.length * rowH + 2, pw = W - labelW - valW - 6;
    var max = rows.reduce(function (m, r) { return Math.max(m, r.value); }, 0) || 1, out = '';
    out += '<line x1="' + labelW + '" x2="' + labelW + '" y1="0" y2="' + H + '" stroke="' + T.axis + '"/>';
    rows.forEach(function (r, i) {
      var y = i * rowH + (rowH - h) / 2, w = pw * r.value / max;
      out += txt(labelW - 6, y + 9.5, r.label.length > 24 ? r.label.slice(0, 23) + '…' : r.label, ' text-anchor="end" class="lb"');
      out += '<path d="' + hbarPath(labelW, y, Math.max(w, r.value > 0 ? 1.5 : 0), h) + '" fill="' + (r.color || T.s1) + '"/>';
      out += txt(labelW + w + 5, y + 9.5, r.display != null ? r.display : compact(r.value), ' class="vl"');
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" xmlns="http://www.w3.org/2000/svg">' + out + '</svg>';
  }

  function donut(T, segs, size, center, sub) {
    var r = size / 2, ro = r - 2, ri = ro * 0.64, total = segs.reduce(function (s, x) { return s + x.value; }, 0);
    var out = '', a0 = -Math.PI / 2;
    if (total <= 0) {
      out += '<circle cx="' + r + '" cy="' + r + '" r="' + ((ro + ri) / 2) + '" fill="none" stroke="' + T.grid + '" stroke-width="' + (ro - ri) + '"/>';
    } else {
      segs.forEach(function (sg) {
        if (sg.value <= 0) return;
        var frac = sg.value / total, a1 = a0 + frac * Math.PI * 2;
        if (frac > 0.9999) {
          out += '<circle cx="' + r + '" cy="' + r + '" r="' + ((ro + ri) / 2) + '" fill="none" stroke="' + sg.color + '" stroke-width="' + (ro - ri) + '"/>';
        } else {
          var large = a1 - a0 > Math.PI ? 1 : 0;
          var p = function (rad, a) { return (r + rad * Math.cos(a)).toFixed(2) + ',' + (r + rad * Math.sin(a)).toFixed(2); };
          out += '<path d="M' + p(ro, a0) + 'A' + ro + ',' + ro + ' 0 ' + large + ' 1 ' + p(ro, a1) + 'L' + p(ri, a1) +
            'A' + ri + ',' + ri + ' 0 ' + large + ' 0 ' + p(ri, a0) + 'Z" fill="' + sg.color + '" stroke="' + T.bg + '" stroke-width="1.5"/>';
        }
        a0 = a1;
      });
    }
    out += txt(r, r + 2, center, ' text-anchor="middle" class="dn-c"');
    if (sub) out += txt(r, r + 15, sub, ' text-anchor="middle" class="dn-s"');
    return '<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" xmlns="http://www.w3.org/2000/svg">' + out + '</svg>';
  }

  function gauge(T, value, W, label, goodHigh, thresholds, maxV) {
    maxV = maxV || 1;
    thresholds = [thresholds[0] / maxV, thresholds[1] / maxV];
    // Semicírculo 0–100% com faixas de referência e ponteiro
    var H = W * 0.62, cx = W / 2, cy = W * 0.52, ro = W * 0.42, ri = ro * 0.74, out = '';
    var bands = goodHigh
      ? [[0, thresholds[0], T.bad], [thresholds[0], thresholds[1], T.warn], [thresholds[1], 1, T.good]]
      : [[0, thresholds[0], T.good], [thresholds[0], thresholds[1], T.warn], [thresholds[1], 1, T.bad]];
    function pt(rad, f) { var a = Math.PI + f * Math.PI; return (cx + rad * Math.cos(a)).toFixed(2) + ',' + (cy + rad * Math.sin(a)).toFixed(2); }
    bands.forEach(function (b) {
      out += '<path d="M' + pt(ro, b[0]) + 'A' + ro + ',' + ro + ' 0 0 1 ' + pt(ro, b[1]) + 'L' + pt(ri, b[1]) +
        'A' + ri + ',' + ri + ' 0 0 0 ' + pt(ri, b[0]) + 'Z" fill="' + b[2] + '" opacity="0.28"/>';
    });
    var v = Math.max(0, Math.min(1, (value || 0) / maxV));
    out += '<path d="M' + pt(ro, 0) + 'A' + ro + ',' + ro + ' 0 0 1 ' + pt(ro, Math.max(v, 0.001)) + 'L' + pt(ri, Math.max(v, 0.001)) +
      'A' + ri + ',' + ri + ' 0 0 0 ' + pt(ri, 0) + 'Z" fill="' + T.s1 + '"/>';
    out += '<line x1="' + cx + '" y1="' + cy + '" x2="' + pt(ri - 4, v).split(',')[0] + '" y2="' + pt(ri - 4, v).split(',')[1] + '" stroke="' + T.text + '" stroke-width="2" stroke-linecap="round"/>';
    out += '<circle cx="' + cx + '" cy="' + cy + '" r="3.5" fill="' + T.text + '"/>';
    out += txt(cx, cy + 18, value == null ? '—' : PCT.format(value), ' text-anchor="middle" class="g-v"');
    out += txt(cx, cy + 31, label, ' text-anchor="middle" class="g-l"');
    out += txt(cx - (ro + ri) / 2, cy + 11, '0%', ' text-anchor="middle" class="ax"');
    out += txt(cx + (ro + ri) / 2, cy + 11, (maxV < 1 ? '≥' : '') + PCT.format(maxV), ' text-anchor="middle" class="ax"');
    return '<svg viewBox="0 0 ' + W + ' ' + (H + 22) + '" width="100%" xmlns="http://www.w3.org/2000/svg">' + out + '</svg>';
  }

  function sparkline(T, values, W, H, color) {
    if (!values.length) return '';
    var max = Math.max.apply(null, values), min = Math.min.apply(null, values.concat([0]));
    var rng = max - min || 1, step = values.length > 1 ? W / (values.length - 1) : 0;
    var pts = values.map(function (v, i) { return [i * step, H - 2 - (H - 4) * (v - min) / rng]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join('');
    var area = d + 'L' + W + ',' + H + 'L0,' + H + 'Z';
    var last = pts[pts.length - 1];
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="' + area + '" fill="' + color + '" opacity="0.12"/><path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2.4" fill="' + color + '"/></svg>';
  }

  // Curva de concentração: % de clientes (do maior para o menor) x % do faturado acumulado
  function concentracao(T, abc, W, H) {
    var ml = 34, mr = 8, mt = 8, mb = 26, ph = H - mt - mb, pw = W - ml - mr, out = '', n = abc.length;
    if (!n) return '<p class="empty">Sem faturamento no período.</p>';
    function X(f) { return ml + pw * f; } function Y(f) { return mt + ph - ph * f; }
    // faixas A/B/C pelo eixo x
    var lastA = 0, lastB = 0;
    abc.forEach(function (r, i) { if (r.classe === 'A') lastA = i + 1; if (r.classe !== 'C') lastB = i + 1; });
    var fa = lastA / n, fb = lastB / n;
    out += '<rect x="' + X(0) + '" y="' + mt + '" width="' + (pw * fa) + '" height="' + ph + '" fill="' + T.s1 + '" opacity="0.10"/>';
    out += '<rect x="' + X(fa) + '" y="' + mt + '" width="' + (pw * (fb - fa)) + '" height="' + ph + '" fill="' + T.ord[0] + '" opacity="0.10"/>';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (f, i) {
      out += '<line x1="' + ml + '" x2="' + (W - mr) + '" y1="' + Y(f) + '" y2="' + Y(f) + '" stroke="' + (i ? T.grid : T.axis) + '"/>';
      out += txt(ml - 5, Y(f) + 3.5, PCT.format(f), ' text-anchor="end" class="ax"');
      out += txt(X(f), H - 12, PCT.format(f), ' text-anchor="middle" class="ax"');
    });
    out += txt(ml + pw / 2, H - 2, '% dos clientes, do maior para o menor', ' text-anchor="middle" class="ax"');
    out += '<line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(1) + '" y2="' + Y(1) + '" stroke="' + T.text3 + '" stroke-dasharray="3 3"/>';
    var d = 'M' + X(0) + ',' + Y(0), step = Math.max(1, Math.floor(n / 300));
    for (var i = 0; i < n; i += step) d += 'L' + X((i + 1) / n).toFixed(1) + ',' + Y(abc[i].acumulado).toFixed(1);
    d += 'L' + X(1) + ',' + Y(1);
    out += '<path d="' + d + 'L' + X(1) + ',' + Y(0) + 'Z" fill="' + T.s1 + '" opacity="0.12"/>';
    out += '<path d="' + d + '" fill="none" stroke="' + T.s1 + '" stroke-width="2"/>';
    // marcadores 80% e 95%
    [[fa, abc[Math.max(0, lastA - 1)].acumulado, 'A'], [fb, abc[Math.max(0, lastB - 1)].acumulado, 'B']].forEach(function (m) {
      if (!m[0]) return;
      out += '<circle cx="' + X(m[0]) + '" cy="' + Y(m[1]) + '" r="3" fill="' + T.s2 + '" stroke="' + T.bg + '" stroke-width="1"/>';
      var right = X(m[0]) > ml + pw * 0.6;
      out += txt(X(m[0]) + (right ? -6 : 6), Y(m[1]) + (m[2] === 'A' ? 13 : -6), PCT.format(m[0]) + ' dos clientes = ' + PCT.format(m[1]) + ' do faturado', right ? ' class="ax" text-anchor="end"' : ' class="ax"');
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" xmlns="http://www.w3.org/2000/svg">' + out + '</svg>';
  }

  // ---------------- Blocos HTML ----------------
  function delta(cur, prev, kind, goodUp) {
    if (prev == null || cur == null) return '';
    var diff, t;
    if (kind === 'pct') { if (!prev) return ''; diff = (cur - prev) / Math.abs(prev); t = PCT.format(Math.abs(diff)); }
    else if (kind === 'pp') { diff = (cur - prev) * 100; t = NUM1.format(Math.abs(diff)) + ' p.p.'; }
    else { diff = cur - prev; t = NUM1.format(Math.abs(diff)) + ' dias'; }
    if (Math.abs(diff) < 0.0005) return '<span class="dl flat">● estável</span>';
    var up = diff > 0, good = up === goodUp;
    return '<span class="dl ' + (good ? 'good' : 'bad') + '">' + (up ? '▲' : '▼') + ' ' + t + ' <em>' + (good ? 'melhora' : 'piora') + '</em></span>';
  }

  function kpi(label, value, sub, d, spark, bad) {
    return '<div class="kpi"><div class="k-l">' + esc(label) + '</div><div class="k-v' + (bad ? ' bad' : '') + '">' + esc(value) + '</div>' +
      '<div class="k-s">' + esc(sub) + '</div>' + (d ? '<div class="k-d">' + d + '</div>' : '') +
      (spark ? '<div class="k-sp">' + spark + '</div>' : '') + '</div>';
  }

  function table(cols, rows, opts) {
    opts = opts || {};
    var h = '<table class="tb"><thead><tr>' + cols.map(function (c) {
      return '<th class="' + (c.num ? 'n' : '') + '"' + (c.w ? ' style="width:' + c.w + '"' : '') + '>' + esc(c.t) + '</th>';
    }).join('') + '</tr></thead><tbody>';
    h += rows.map(function (r) {
      return '<tr>' + cols.map(function (c) { return '<td class="' + (c.num ? 'n' : '') + '">' + c.f(r) + '</td>'; }).join('') + '</tr>';
    }).join('');
    if (!rows.length) h += '<tr><td colspan="' + cols.length + '" class="empty">' + esc(opts.empty || 'Sem dados no período.') + '</td></tr>';
    return h + '</tbody></table>';
  }

  function scoreBadge(v) {
    var c = v >= 70 ? 'ok' : v < 40 ? 'bad' : 'mid', ic = v >= 70 ? '▲' : v < 40 ? '▼' : '●';
    return '<span class="bd ' + c + '">' + ic + ' ' + v + '</span>';
  }
  function pct(v) { return v == null ? '—' : PCT.format(v); }

  // Reduz a fonte dos números até caberem no quadro (roda também no Chrome do servidor)
  var FIT = '<script>(function(){function fit(){document.querySelectorAll(".k-v,.mini b,.cv-hv").forEach(function(e){e.style.fontSize="";' +
    'var s=parseFloat(getComputedStyle(e).fontSize),g=0;while(e.scrollWidth>e.clientWidth+0.5&&s>7&&g++<60){s-=0.5;e.style.fontSize=s+"px"}})}' +
    'fit();if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);})();<\/script>';

  function nm(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // ---------------- Montagem ----------------
  function build(o) {
    var T = THEMES[o.theme] || THEMES.light;
    var R = o.result, P = o.prev, k = R.kpis, pk = P.kpis, comp = o.regime === 'competencia';
    var pages = [];
    var periodo = fmtDate(o.start) + ' a ' + fmtDate(o.end);

    // 1. Capa
    var hero = [
      [comp ? 'Recebido das faturas do período' : 'Recebido no período', BRL.format(k.recebido)],
      ['Faturado no período', BRL.format(k.faturado)],
      ['Inadimplência do período', PCT.format(k.taxaInadimplencia)]
    ];
    pages.push({ cover: true, html:
      '<div class="cv">' +
        '<svg class="cv-art" viewBox="0 0 600 420" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMaxYMin slice">' +
          '<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + T.accent1 + '" stop-opacity=".55"/><stop offset="1" stop-color="' + T.accent2 + '" stop-opacity=".15"/></linearGradient></defs>' +
          '<circle cx="520" cy="60" r="210" fill="url(#g1)"/><circle cx="600" cy="260" r="150" fill="' + T.accent2 + '" opacity=".14"/>' +
          '<circle cx="380" cy="-40" r="120" fill="none" stroke="rgb(' + T.coverLine + ')" stroke-opacity=".14" stroke-width="1"/>' +
          '<circle cx="380" cy="-40" r="170" fill="none" stroke="rgb(' + T.coverLine + ')" stroke-opacity=".09" stroke-width="1"/>' +
        '</svg>' +
        '<div class="cv-top"><span class="cv-tag">Dossiê financeiro</span></div>' +
        '<div class="cv-main">' +
          '<h1>Recebimentos,<br>inadimplência<br>e clientes</h1>' +
          '<p class="cv-per">' + esc(longDate(o.start)) + ' a ' + esc(longDate(o.end)) + '</p>' +
        '</div>' +
        '<div class="cv-hero">' + hero.map(function (h) {
          return '<div><div class="cv-hl">' + esc(h[0]) + '</div><div class="cv-hv">' + esc(h[1]) + '</div></div>';
        }).join('') + '</div>' +
        '<div class="cv-params">' +
          '<div><span>Regime</span><b>' + (comp ? 'Competência (mês da fatura)' : 'Caixa (data do pagamento)') + '</b></div>' +
          '<div><span>Compensação</span><b>' + esc(o.compLabel.charAt(0).toUpperCase() + o.compLabel.slice(1)) + '</b></div>' +
          '<div><span>Prefixos</span><b>' + esc(o.prefixes) + '</b></div>' +
          '<div><span>Etiquetas</span><b>' + esc(o.etiquetas || 'todas') + '</b></div>' +
          '<div><span>Clientes</span><b>' + esc(o.cliente) + '</b></div>' +
          '<div><span>Comparação</span><b>' + esc(fmtDate(P.range[0]) + ' a ' + fmtDate(P.range[1])) + '</b></div>' +
          '<div><span>Gerado em</span><b>' + esc(o.geradoEm) + '</b></div>' +
        '</div>' +
      '</div>' });

    // 2. Resumo executivo + indicadores
    var recS = R.porMes.map(function (m) { return m.recebido; }), fatS = R.porMes.map(function (m) { return m.faturado; });
    var kpis = [
      kpi(comp ? 'Recebido (competência)' : 'Recebido no período', BRL.format(k.recebido),
        comp ? (k.faturado ? PCT.format(k.recebido / k.faturado) + ' do faturado' : '') : k.qtdPagamentos + ' pagamentos · ticket ' + BRL.format(k.ticketMedio),
        delta(k.recebido, pk.recebido, 'pct', true), sparkline(T, recS, 160, 26, T.s1)),
      kpi('Faturado no período', BRL.format(k.faturado), k.qtdFaturas + ' faturas · ' + k.clientesFaturados + ' clientes',
        delta(k.faturado, pk.faturado, 'pct', true), sparkline(T, fatS, 160, 26, T.s2)),
      kpi('Em aberto hoje', BRL.format(k.emAberto), BRL.format(k.aVencer) + ' a vencer ou sem vencimento'),
      kpi('Vencido hoje', BRL.format(k.vencido), k.clientesInadimplentes + ' cliente(s) inadimplente(s)', '', '', k.vencido > 0),
      kpi('Inadimplência do período', PCT.format(k.taxaInadimplencia), BRL.format(k.vencPeriodoAberto) + ' de ' + BRL.format(k.vencPeriodoTotal),
        delta(k.taxaInadimplencia, pk.vencPeriodoTotal > 0 ? pk.taxaInadimplencia : null, 'pp', false), '', k.taxaInadimplencia > 0.05),
      kpi('Inadimplência da carteira', PCT.format(k.taxaCarteira), 'vencido ÷ total em aberto', '', '', k.taxaCarteira > 0.2),
      kpi('Pontualidade', pct(k.pctEmDia), 'atraso médio ' + NUM1.format(k.atrasoMedio) + ' dias', delta(k.pctEmDia, pk.pctEmDia, 'pp', true)),
      kpi('Prazo médio de recebimento', k.pmr == null ? '—' : NUM1.format(k.pmr) + ' dias', 'da emissão ao pagamento', delta(k.pmr, pk.pmr, 'days', false))
    ];
    var L = { ok: ['ok', '✓'], mid: ['mid', '!'], bad: ['bad', '✕'], info: ['info', 'i'] };
    pages.push({ title: 'Resumo executivo', html:
      '<h2 class="sec">Resumo executivo</h2>' +
      '<p class="lead">Leitura dos números de ' + esc(periodo) + ', comparados com ' + esc(fmtDate(P.range[0]) + ' a ' + fmtDate(P.range[1])) + '.</p>' +
      '<ul class="ins">' + (o.insights.length ? o.insights.map(function (it) {
        var l = L[it.level] || L.info;
        return '<li class="' + l[0] + '"><span class="ic">' + l[1] + '</span><span>' + it.html + '</span></li>';
      }).join('') : '<li class="info"><span class="ic">i</span><span>Sem dados suficientes no período.</span></li>') + '</ul>' +
      '<h3 class="sub">Indicadores</h3><div class="kpis">' + kpis.join('') + '</div>' });

    // 3. Fluxo mensal + formas
    var series = comp
      ? [{ k: 'faturado', label: 'Faturado no mês', c: T.s2 }, { k: 'recebido', label: 'Já recebido dessas faturas', c: T.s1 }, { k: 'emAberto', label: 'Ainda em aberto', c: T.s3 }]
      : [{ k: 'recebido', label: 'Recebido', c: T.s1 }, { k: 'previsto', label: 'Previsto (vencimentos)', c: T.s2 }, { k: 'aReceber', label: 'A receber (em aberto)', c: T.s3 }];
    var mesCols = [{ t: 'Mês', f: function (r) { return fmtMes(r.mes); } }].concat(series.map(function (s) {
      return { t: s.label, num: true, f: function (r) { return BRL.format(r[s.k] || 0); } };
    })).concat([{ t: 'Clientes', num: true, f: function (r) { return String(r.clientes || 0); } }]);
    pages.push({ title: comp ? 'Competência mensal' : 'Fluxo de caixa', html:
      '<h2 class="sec">' + (comp ? 'Faturado x recebido por mês de competência' : 'Fluxo de caixa por mês') + '</h2>' +
      '<p class="lead">' + (comp ? 'Cada recebimento entra no mês em que a fatura foi emitida.' : 'Recebido na data do pagamento, previsto pelos vencimentos e saldo em aberto a receber pelo mês de vencimento.') + '</p>' +
      '<div class="panel"><div class="lg">' + series.map(function (s) { return '<span><i style="background:' + s.c + '"></i>' + esc(s.label) + '</span>'; }).join('') + '</div>' +
      groupedBars(T, R.porMes, series, 680, 230) + '</div>' +
      '<div class="panel"><h3 class="ph">Tabela mensal</h3>' + table(mesCols, R.porMes.slice(-12)) + '</div>' +
      '<div class="panel"><h3 class="ph">Recebido por forma de pagamento</h3>' +
        (R.porForma.length ? hbars(T, R.porForma.slice(0, 8).map(function (r) { return { label: r.forma, value: r.valor,
          display: compact(r.valor) + (k.recebido ? '  ·  ' + PCT.format(r.valor / k.recebido) : '') }; }), 680, { labelW: 150, rowH: 20 }) : '<p class="empty">Nada no período.</p>') +
      '</div>' });

    // 4. Inadimplência e pontualidade
    var distCols = [T.good, T.ord[0], T.ord[1], T.ord[2], T.ord[3]];
    var totPag = R.distAtraso.reduce(function (s, d) { return s + d.qtd; }, 0);
    pages.push({ title: 'Inadimplência e pontualidade', html:
      '<h2 class="sec">Inadimplência e pontualidade</h2>' +
      '<p class="lead">Compensação considerada: ' + esc(o.compLabel) + '.</p>' +
      '<div class="cols3">' +
        '<div class="panel c">' + gauge(T, k.pctEmDia, 200, 'faturas pagas em dia', true, [0.6, 0.8]) + '</div>' +
        '<div class="panel c">' + gauge(T, k.taxaInadimplencia, 200, 'inadimplência do período', false, [0.03, 0.08], 0.15) + '</div>' +
        '<div class="panel c">' + gauge(T, k.taxaCarteira, 200, 'inadimplência da carteira', false, [0.05, 0.2], 0.5) + '</div>' +
      '</div>' +
      '<div class="cols"><div class="panel"><h3 class="ph">Distribuição dos atrasos (faturas quitadas)</h3><div class="dn-row">' +
        donut(T, R.distAtraso.map(function (d, i) { return { value: d.qtd, color: distCols[i] }; }), 120, String(totPag), 'faturas') +
        '<ul class="leg">' + R.distAtraso.map(function (d, i) {
          return '<li><i style="background:' + distCols[i] + '"></i><span>' + esc(d.faixa) + '</span><b>' + d.qtd + '</b><em>' + (totPag ? PCT.format(d.qtd / totPag) : '—') + '</em></li>';
        }).join('') + '</ul></div></div>' +
      '<div class="panel"><h3 class="ph">Aging do saldo vencido hoje</h3>' +
        hbars(T, R.aging.map(function (a, i) { return { label: a.faixa, value: a.valor, color: T.ord[i] }; }), 320, { labelW: 96, rowH: 26 }) +
        '<p class="note">' + BRL.format(k.vencido) + ' vencidos em ' + k.clientesInadimplentes + ' clientes.</p></div></div>' +
      '<div class="panel"><h3 class="ph">Atrasadores recorrentes</h3><p class="note">3 ou mais faturas pagas no período e menos da metade em dia.</p>' +
        table([
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Faturas pagas', num: true, f: function (r) { return String(r.faturasPagas); } },
          { t: 'Pagas em dia', num: true, f: function (r) { return pct(r.pontualidade); } },
          { t: 'Atraso médio', num: true, f: function (r) { return NUM1.format(r.atrasoMedio) + ' d'; } },
          { t: 'Vencido hoje', num: true, f: function (r) { return BRL.format(r.vencido); } }
        ], R.recorrentes.slice(0, 10), { empty: 'Nenhum cliente com atraso recorrente.' }) + '</div>' });

    // 5. Clientes: ABC + melhores/piores
    if (o.sections.clientes !== false) {
      var abcCols = [T.s1, T.ord[0], T.panel2];
      pages.push({ title: 'Concentração de receita', html:
        '<h2 class="sec">Concentração de receita (curva ABC)</h2>' +
        '<p class="lead">O maior cliente responde por ' + PCT.format(k.top1) + ' do faturado; os 5 maiores por ' + PCT.format(k.top5) + '; os 10 maiores por ' + PCT.format(k.top10) + '.</p>' +
        '<div class="cols ab"><div class="panel"><h3 class="ph">Classes</h3><div class="dn-row">' +
          donut(T, R.abcResumo.map(function (c, i) { return { value: c.valor, color: abcCols[i] }; }), 120, String(k.clientesFaturados), 'clientes') +
          '<ul class="leg">' + R.abcResumo.map(function (c, i) {
            return '<li><i style="background:' + abcCols[i] + '"></i><span>Classe ' + c.classe + '</span><b>' + PCT.format(c.participacao) + '</b><em>' + c.clientes + ' cli.</em></li>';
          }).join('') + '</ul></div></div>' +
        '<div class="panel"><h3 class="ph">Curva de concentração</h3><div class="lg"><span><i style="background:' + T.s1 + '"></i>Faturado acumulado</span><span><i style="background:' + T.text3 + '"></i>Distribuição igual (referência)</span></div>' +
          concentracao(T, R.abc, 440, 200) + '</div></div>' +
        '<div class="panel"><h3 class="ph">Ranking de faturamento</h3>' + table([
          { t: '#', num: true, w: '6%', f: function (r) { return String(r.posicao); } },
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Classe', f: function (r) { return '<span class="cl cl' + r.classe + '">' + r.classe + '</span>'; } },
          { t: 'Faturado', num: true, f: function (r) { return BRL.format(r.faturado); } },
          { t: 'Part.', num: true, f: function (r) { return PCT.format(r.participacao); } },
          { t: 'Acum.', num: true, f: function (r) { return PCT.format(r.acumulado); } },
          { t: 'Pagas em dia', num: true, f: function (r) { return pct(r.pontualidade); } },
          { t: 'Vencido', num: true, f: function (r) { return BRL.format(r.vencido); } }
        ], R.abc.slice(0, 18)) + '</div>' });

      var base = k.clientesFaturados, novoV = R.novos.reduce(function (s, r) { return s + r.faturado; }, 0),
          perdV = R.perdidos.reduce(function (s, r) { return s + r.faturadoAnterior; }, 0);
      pages.push({ title: 'Clientes', html:
        '<h2 class="sec">Clientes</h2>' +
        '<div class="minis">' +
          '<div class="mini"><span>Clientes faturados</span><b>' + base + '</b><em>anterior: ' + pk.clientesFaturados + '</em></div>' +
          (pk.clientesFaturados > 0
            ? '<div class="mini"><span>Novos ou reativados</span><b>' + R.novos.length + '</b><em>' + BRL.format(novoV) + '</em></div>' +
              '<div class="mini"><span>Sem faturamento agora</span><b>' + R.perdidos.length + '</b><em>' + BRL.format(perdV) + ' no anterior</em></div>'
            : '<div class="mini"><span>Novos ou reativados</span><b>—</b><em>sem dados no período anterior</em></div>' +
              '<div class="mini"><span>Sem faturamento agora</span><b>—</b><em>sem dados no período anterior</em></div>') +
          '<div class="mini"><span>Faturamento médio por cliente</span><b>' + BRL.format(k.ticketCliente) + '</b><em>anterior: ' + BRL.format(pk.ticketCliente) + '</em></div>' +
        '</div>' +
        '<div class="cols"><div class="panel"><h3 class="ph">Melhores clientes</h3>' + table([
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Nota', num: true, f: function (r) { return scoreBadge(r.score); } },
          { t: 'Recebido', num: true, f: function (r) { return BRL.format(r.recebido); } },
          { t: 'Em dia', num: true, f: function (r) { return pct(r.pontualidade); } }
        ], R.melhores.slice(0, 10)) + '</div>' +
        '<div class="panel"><h3 class="ph">Piores clientes</h3>' + table([
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Nota', num: true, f: function (r) { return scoreBadge(r.score); } },
          { t: 'Vencido', num: true, f: function (r) { return BRL.format(r.vencido); } },
          { t: 'Maior atraso', num: true, f: function (r) { return r.maiorAtraso + ' d'; } }
        ], R.piores.slice(0, 10)) + '</div></div>' +
        (pk.clientesFaturados > 0 ? '<div class="cols"><div class="panel"><h3 class="ph">Novos ou reativados</h3>' + table([
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Faturado', num: true, f: function (r) { return BRL.format(r.faturado); } }
        ], R.novos.slice(0, 8), { empty: 'Nenhum.' }) + '</div>' +
        '<div class="panel"><h3 class="ph">Faturaram antes e não neste período</h3>' + table([
          { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
          { t: 'Faturado antes', num: true, f: function (r) { return BRL.format(r.faturadoAnterior); } }
        ], R.perdidos.slice(0, 8), { empty: 'Nenhum.' }) + '</div></div>' : '<p class="note">Não há faturamento no período anterior (' + esc(fmtDate(P.range[0]) + ' a ' + fmtDate(P.range[1])) + ') para comparar novos e perdidos.</p>') });
    }

    // 6. Faturas vencidas (paginado)
    function chunked(title, lead, cols, rows, per) {
      if (!rows.length) { pages.push({ title: title, html: '<h2 class="sec">' + esc(title) + '</h2><p class="lead">' + esc(lead) + '</p><p class="empty">Nada a listar.</p>' }); return; }
      for (var i = 0; i < rows.length; i += per) {
        var part = rows.slice(i, i + per), first = i === 0;
        pages.push({ title: title, html: (first ? '<h2 class="sec">' + esc(title) + '</h2><p class="lead">' + esc(lead) + '</p>' : '<h2 class="sec sm">' + esc(title) + ' (continuação)</h2>') +
          '<div class="panel">' + table(cols, part) + '</div>' });
      }
    }
    // Títulos a receber
    (function () {
      var f = R.receberFaixas, tot = f.reduce(function (a, x) { return a + x.valor; }, 0);
      var head = '<div class="minis">' +
        '<div class="mini"><span>Total a receber</span><b>' + BRL.format(tot) + '</b><em>' + R.aReceber.length + ' títulos</em></div>' +
        '<div class="mini"><span>Até 7 dias</span><b>' + BRL.format(f[0].valor) + '</b><em>' + f[0].qtd + ' títulos</em></div>' +
        '<div class="mini"><span>8 a 30 dias</span><b>' + BRL.format(f[1].valor + f[2].valor) + '</b><em>' + (f[1].qtd + f[2].qtd) + ' títulos</em></div>' +
        '<div class="mini"><span>Sem vencimento</span><b>' + BRL.format(f[5].valor) + '</b><em>' + f[5].qtd + ' títulos</em></div></div>' +
        '<div class="panel"><h3 class="ph">Próximos vencimentos</h3>' +
        hbars(T, f.map(function (x, i) { return { label: x.faixa, value: x.valor, color: i === 5 ? T.text3 : T.ord[Math.min(3, i)],
          display: compact(x.valor) + '  ·  ' + x.qtd + ' títulos' }; }), 680, { labelW: 110, rowH: 20 }) + '</div>';
      var cols = [
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Fatura', f: function (r) { return esc(r.numero); } },
        { t: 'Vencimento', f: function (r) { return r.vencimento ? fmtDate(r.vencimento) : '—'; } },
        { t: 'Vence em', num: true, f: function (r) { return r.venceEm == null ? 'sem venc.' : r.venceEm <= 0 ? 'hoje' : r.venceEm + ' d'; } },
        { t: 'Saldo', num: true, f: function (r) { return BRL.format(r.saldo); } }
      ];
      var lead = 'Faturas em aberto que ainda não venceram, mais as sem vencimento. Situação de hoje.';
      if (o.sections.receber === false) {
        pages.push({ title: 'Títulos a receber', html: '<h2 class="sec">Títulos a receber</h2><p class="lead">' + lead + '</p>' + head +
          '<div class="panel"><h3 class="ph">Próximos 15 títulos</h3>' + table(cols, R.aReceber.slice(0, 15), { empty: 'Nenhum título a receber.' }) + '</div>' });
        return;
      }
      pages.push({ title: 'Títulos a receber', html: '<h2 class="sec">Títulos a receber</h2><p class="lead">' + lead + '</p>' + head +
        '<div class="panel">' + table(cols, R.aReceber.slice(0, 12), { empty: 'Nenhum título a receber.' }) + '</div>' });
      var rest = R.aReceber.slice(12);
      for (var i = 0; i < rest.length; i += 26) {
        pages.push({ title: 'Títulos a receber', html: '<h2 class="sec sm">Títulos a receber (continuação)</h2><div class="panel">' + table(cols, rest.slice(i, i + 26)) + '</div>' });
      }
    })();

    if (o.sections.vencidas !== false) {
      chunked('Faturas vencidas em aberto', R.vencidas.length + ' faturas, ' + BRL.format(k.vencido) + ' no total, da mais antiga para a mais recente.', [
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Fatura', f: function (r) { return esc(r.numero); } },
        { t: 'Vencimento', f: function (r) { return fmtDate(r.vencimento); } },
        { t: 'Atraso', num: true, f: function (r) { return '<span class="bd ' + (r.dias > 60 ? 'bad' : r.dias > 30 ? 'mid' : 'n') + '">' + r.dias + ' d</span>'; } },
        { t: 'Saldo', num: true, f: function (r) { return BRL.format(r.saldo); } }
      ], R.vencidas, 26);
    }
    if (o.sections.recebimentos) {
      chunked(comp ? 'Recebimentos das faturas do período' : 'Recebimentos do período', R.recebimentos.length + ' lançamentos, ' + BRL.format(k.recebido) + '.', [
        { t: comp ? 'Pago em' : 'Data', f: function (r) { return fmtDate(r.data); } },
        { t: comp ? 'Fatura' : 'Pagamento', f: function (r) { return esc(comp ? (r.fatura || '—') : r.numero); } },
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Forma', f: function (r) { return esc(r.forma); } },
        { t: 'Valor', num: true, f: function (r) { return BRL.format(r.valor); } }
      ], R.recebimentos, 30);
    }

    // 7. Metodologia
    pages.push({ title: 'Metodologia', html:
      '<h2 class="sec">Metodologia</h2><div class="meth">' +
      '<p><b>Fonte.</b> Dados do Invoice Ninja (faturas, pagamentos e clientes) na data de geração. Faturas em rascunho, canceladas, revertidas ou excluídas ficam de fora.</p>' +
      '<p><b>Regime de caixa.</b> Cada recebimento conta na data do pagamento. <b>Regime de competência.</b> Conta no mês de emissão da fatura quitada; pagamento sem fatura vinculada fica na data do pagamento.</p>' +
      '<p><b>Vencimento efetivo.</b> Vencimento da fatura, levado ao próximo dia útil quando cai em fim de semana ou feriado nacional (se configurado), somado à tolerância de compensação. Usado em atraso, pontualidade, vencido e aging. Faturas sem data de vencimento nunca contam como vencidas.</p>' +
      '<p><b>Inadimplência do período.</b> Das faturas que venceram no período (caixa) ou foram emitidas no período (competência), já vencidas até hoje, a parte ainda em aberto. <b>Inadimplência da carteira.</b> Saldo vencido dividido pelo saldo total em aberto hoje.</p>' +
      '<p><b>Pontualidade e atraso médio.</b> Faturas quitadas do período; atraso é a diferença entre o último pagamento e o vencimento efetivo, ponderado pelo valor. <b>Prazo médio de recebimento.</b> Dias da emissão ao pagamento, ponderado pelo valor.</p>' +
      '<p><b>Curva ABC.</b> Clientes ordenados pelo faturado no período; A soma os primeiros 80%, B os 15% seguintes e C os 5% finais. <b>Nota do cliente (0–100).</b> 35% pontualidade, 25% ausência de saldo vencido, 25% receita no período (relativa ao maior cliente) e 15% dias de atraso.</p>' +
      '<p><b>Comparação.</b> Período imediatamente anterior de mesmo tamanho; meses fechados comparam com os mesmos meses anteriores. <b>Prefixos e etiquetas.</b> Com filtro, os recebimentos contam só a parte aplicada às faturas selecionadas.</p>' +
      '</div>' });

    // Monta HTML final
    var N = pages.length;
    var body = pages.map(function (pg, i) {
      if (pg.cover) return '<section class="page cover">' + pg.html + '</section>';
      return '<section class="page"><header class="ph-h"><span class="ph-t"><i></i>Dossiê financeiro · ' + esc(periodo) + '</span><span class="ph-s">' + esc(pg.title) + '</span></header>' +
        '<div class="ph-b">' + pg.html + '</div>' +
        '<footer class="ph-f"><span>Recebimentos e Inadimplência · gerado em ' + esc(o.geradoEm) + '</span><span>' + (i + 1) + ' / ' + N + '</span></footer></section>';
    }).join('');

    var css = '' +
      '@page{size:A4;margin:0}' +
      '*{box-sizing:border-box}' +
      'html,body{margin:0;padding:0}' +
      'body{font-family:Inter,"Helvetica Neue",Arial,"Liberation Sans",sans-serif;color:' + T.text + ';background:#6b7280;font-feature-settings:"tnum" 1;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.bar{position:sticky;top:0;z-index:9;display:flex;gap:12px;align-items:center;justify-content:center;padding:10px;background:#111827;color:#fff;font-size:13px}' +
      '.bar button{font:inherit;font-weight:600;background:#fff;color:#111;border:0;border-radius:6px;padding:8px 14px;cursor:pointer}' +
      '.wrap{padding:16px 0}' +
      '.page{width:210mm;height:297mm;margin:0 auto 16px;background:' + T.bg + ';position:relative;overflow:hidden;page-break-after:always;break-after:page;box-shadow:0 4px 24px rgba(0,0,0,.25);display:flex;flex-direction:column}' +
      '@media print{html,body{background:' + T.bg + '}.bar{display:none}.wrap{padding:0}.page{margin:0;box-shadow:none}}' +
      '.ph-h{display:flex;justify-content:space-between;align-items:center;padding:9mm 13mm 0;font-size:8.5pt;color:' + T.text2 + '}' +
      '.ph-t{display:flex;align-items:center;gap:6px;font-weight:600;color:' + T.text + '}' +
      '.ph-t i{width:8px;height:8px;border-radius:2px;background:linear-gradient(135deg,' + T.accent1 + ',' + T.accent2 + ')}' +
      '.ph-b{flex:1;padding:6mm 13mm 0;overflow:hidden}' +
      '.ph-f{display:flex;justify-content:space-between;padding:0 13mm 8mm;font-size:7.5pt;color:' + T.text3 + ';border-top:0}' +
      '.sec{font-size:17pt;font-weight:700;letter-spacing:-.01em;margin:0 0 2mm}' +
      '.sec.sm{font-size:12pt}' +
      '.lead{font-size:9.5pt;color:' + T.text2 + ';margin:0 0 5mm;line-height:1.5}' +
      '.sub{font-size:11pt;font-weight:600;margin:6mm 0 3mm}' +
      '.ph{font-size:9.5pt;font-weight:600;margin:0 0 3mm}' +
      '.panel{background:' + T.panel + ';border:1px solid ' + T.border + ';border-radius:8px;padding:4mm;margin-bottom:4mm;break-inside:avoid}' +
      '.panel.c{display:flex;justify-content:center;padding:3mm}' +
      '.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:4mm}.cols>.panel{margin-bottom:4mm;min-width:0}' +
      '.cols.ab{grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr)}' +
      '.cols3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4mm}' +
      '.ins{list-style:none;margin:0;padding:0;display:grid;gap:2.2mm}' +
      '.ins li{display:flex;gap:3mm;align-items:flex-start;background:' + T.panel + ';border:1px solid ' + T.border + ';border-radius:7px;padding:2.6mm 3mm;font-size:9pt;line-height:1.5}' +
      '.ins .ic{flex:none;width:16px;height:16px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:8pt;font-weight:700;color:#fff;margin-top:1px}' +
      '.ins .ok .ic,.ins li.ok .ic{background:' + T.good + '}.ins li.mid .ic{background:' + T.warn + ';color:#111}.ins li.bad .ic{background:' + T.bad + '}.ins li.info .ic{background:' + T.info + '}' +
      '.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3mm}' +
      '.kpi{background:' + T.panel + ';border:1px solid ' + T.border + ';border-radius:8px;padding:3mm 3.2mm;min-width:0;display:flex;flex-direction:column;container-type:inline-size}' +
      '.k-l{font-size:7.5pt;color:' + T.text2 + '}' +
      '.k-v{font-size:min(13pt,9.5cqi);font-weight:700;margin-top:1.2mm;white-space:nowrap;overflow:hidden;letter-spacing:-.01em}' +
      '.k-v.bad{color:' + T.bad + '}' +
      '.k-s{font-size:7pt;color:' + T.text2 + ';margin-top:.8mm;line-height:1.35}' +
      '.k-d{margin-top:1.2mm}.k-sp{margin-top:auto;padding-top:2mm}' +
      '.dl{font-size:7.5pt;font-weight:600}.dl em{font-style:normal;font-weight:400;opacity:.8}' +
      '.dl.good{color:' + T.goodText + '}.dl.bad{color:' + T.bad + '}.dl.flat{color:' + T.text2 + '}' +
      '.lg{display:flex;flex-wrap:wrap;gap:4mm;font-size:8pt;color:' + T.text2 + ';margin-bottom:2mm}' +
      '.lg i,.leg i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:0}' +
      'svg text{font-family:inherit}' +
      '.ax{fill:' + T.text2 + ';font-size:8px}.lb{fill:' + T.text2 + ';font-size:8.5px}.vl{fill:' + T.text + ';font-size:8.5px;font-weight:600}' +
      '.dn-c{fill:' + T.text + ';font-size:17px;font-weight:700}.dn-s{fill:' + T.text2 + ';font-size:8px}' +
      '.g-v{fill:' + T.text + ';font-size:18px;font-weight:700}.g-l{fill:' + T.text2 + ';font-size:8.5px}' +
      '.dn-row{display:flex;align-items:center;gap:5mm}' +
      '.leg{list-style:none;margin:0;padding:0;flex:1;display:grid;gap:1.6mm;font-size:8.5pt}' +
      '.leg li{display:grid;grid-template-columns:auto 1fr auto auto;gap:2mm;align-items:center}.leg span{white-space:nowrap}' +
      '.leg b{font-weight:600}.leg em{font-style:normal;color:' + T.text2 + ';min-width:10mm;text-align:right}' +
      '.tb{width:100%;border-collapse:collapse;font-size:8pt}' +
      '.tb th{text-align:left;font-weight:500;color:' + T.text2 + ';padding:1.6mm 1.8mm;border-bottom:1px solid ' + T.axis + '}' +
      '.tb td{padding:1.6mm 1.8mm;border-bottom:1px solid ' + T.grid + ';overflow-wrap:anywhere}' +
      '.tb .n{text-align:right;white-space:nowrap}.tb th.n{white-space:normal}.tb .empty{text-align:center;color:' + T.text2 + ';padding:5mm}' +
      '.bd{display:inline-block;padding:.3mm 2mm;border-radius:99px;background:' + T.panel2 + ';font-weight:600;font-size:7.5pt}' +
      '.bd.ok{color:' + T.goodText + '}.bd.bad{color:' + T.bad + '}.bd.mid{color:' + (o.theme === 'dark' ? T.warn : '#9a6700') + '}' +
      '.cl{display:inline-block;width:5mm;text-align:center;border-radius:3px;font-weight:700;font-size:7.5pt}' +
      '.clA{background:' + T.s1 + ';color:#fff}.clB{background:' + T.ord[0] + ';color:#0b0b0b}.clC{background:' + T.panel2 + ';color:' + T.text + '}' +
      '.note{font-size:8pt;color:' + T.text2 + ';margin:2mm 0 0}' +
      '.empty{color:' + T.text2 + ';font-size:9pt}' +
      '.minis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3mm;margin-bottom:4mm}' +
      '.mini{background:' + T.panel + ';border:1px solid ' + T.border + ';border-radius:8px;padding:3mm;display:flex;flex-direction:column;gap:1mm;min-width:0;container-type:inline-size}' +
      '.mini span{font-size:7.5pt;color:' + T.text2 + '}.mini b{display:block;font-size:min(13pt,9.5cqi);white-space:nowrap;overflow:hidden}.mini em{font-style:normal;font-size:7.5pt;color:' + T.text2 + '}' +
      '.meth p{font-size:9pt;line-height:1.6;margin:0 0 3mm;color:' + T.text + '}.meth b{font-weight:600}' +
      // capa
      '.cover{background:' + T.coverBg + ';color:' + T.coverText + '}' +
      '.cv{position:relative;height:100%;padding:16mm 15mm;display:flex;flex-direction:column}' +
      '.cv-art{position:absolute;top:0;right:0;width:100%;height:60%}' +
      '.cv-top{position:relative}.cv-tag{display:inline-block;font-size:8.5pt;letter-spacing:.14em;text-transform:uppercase;color:' + T.coverText2 + ';border:1px solid rgba(' + T.coverLine + ',.2);border-radius:99px;padding:1.5mm 4mm}' +
      '.cv-main{position:relative;margin-top:52mm}' +
      '.cv-main h1{font-size:38pt;line-height:1.05;letter-spacing:-.02em;margin:0;font-weight:700}' +
      '.cv-per{font-size:13pt;color:' + T.coverText2 + ';margin:6mm 0 0}' +
      '.cv-hero{position:relative;display:grid;grid-template-columns:repeat(3,1fr);gap:5mm;margin-top:18mm;padding-top:7mm;border-top:1px solid rgba(' + T.coverLine + ',.15)}' +
      '.cv-hl{font-size:8.5pt;color:' + T.coverText2 + '}.cv-hv{font-size:min(17pt,8.5cqi);font-weight:700;margin-top:2mm;white-space:nowrap;overflow:hidden}.cv-hero>div{min-width:0;container-type:inline-size}' +
      '.cv-params{position:relative;margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:3mm 8mm;font-size:8.5pt}' +
      '.cv-params span{display:block;color:' + T.coverText2 + ';margin-bottom:.8mm}.cv-params b{font-weight:500}';

    var title = 'Dossie-financeiro_' + o.start + '_a_' + o.end;
    return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title><link rel="stylesheet" href="' + location.origin + '/rsms/inter.css"><style>' + css + '</style></head><body>' +
      (o.server ? '' : '<div class="bar"><span>Dossiê pronto (' + N + ' páginas). Na janela de impressão, escolha <b>Salvar como PDF</b>, papel A4 e margens nenhuma, com gráficos de fundo ativados.</span><button onclick="window.print()">Salvar como PDF</button></div>') +
      '<div class="wrap">' + body + '</div>' + (o.server ? '' :
      '<script>(function(){function fit(){var w=window.innerWidth,p=794;document.querySelector(".wrap").style.zoom=w<p+20?((w-12)/p):"";}fit();addEventListener("resize",fit);' +
      'addEventListener("beforeprint",function(){document.querySelector(".wrap").style.zoom="";});addEventListener("afterprint",fit);' +
      'var go=function(){setTimeout(function(){try{window.print()}catch(e){}},350)};if(document.fonts&&document.fonts.ready)document.fonts.ready.then(go);else go();})();<\/script>') +
      '</body></html>';
  }

  // ---------------- Relatórios simples (documento corrido, tabelas) ----------------
  function simple(o) {
    var T = THEMES[o.theme] || THEMES.light;
    var R = o.result, P = o.prev, k = R.kpis, pk = P.kpis, comp = o.regime === 'competencia';
    var periodo = fmtDate(o.start) + ' a ' + fmtDate(o.end);
    var titulo = '', html = '';
    function money(v) { return BRL.format(v || 0); }
    var kind = o.report || 'resumo';

    if (kind === 'resumo') {
      titulo = 'Resumo de indicadores';
      var linhas = [
        [comp ? 'Recebido (competência)' : 'Recebido no período', money(k.recebido), money(pk.recebido)],
        ['Faturado no período', money(k.faturado), money(pk.faturado)],
        ['Faturas emitidas', String(k.qtdFaturas), String(pk.qtdFaturas)],
        ['Clientes faturados', String(k.clientesFaturados), String(pk.clientesFaturados)],
        ['Em aberto hoje', money(k.emAberto), '—'],
        ['Vencido hoje', money(k.vencido), '—'],
        ['Clientes inadimplentes', String(k.clientesInadimplentes), '—'],
        ['Inadimplência do período', PCT.format(k.taxaInadimplencia), pk.vencPeriodoTotal > 0 ? PCT.format(pk.taxaInadimplencia) : '—'],
        ['Inadimplência da carteira', PCT.format(k.taxaCarteira), '—'],
        ['Pontualidade (pagas em dia)', pct(k.pctEmDia), pct(pk.pctEmDia)],
        ['Atraso médio de pagamento', NUM1.format(k.atrasoMedio) + ' dias', NUM1.format(pk.atrasoMedio) + ' dias'],
        ['Prazo médio de recebimento', k.pmr == null ? '—' : NUM1.format(k.pmr) + ' dias', pk.pmr == null ? '—' : NUM1.format(pk.pmr) + ' dias'],
        ['Concentração: maior cliente', PCT.format(k.top1), PCT.format(pk.top1)],
        ['Concentração: 10 maiores', PCT.format(k.top10), PCT.format(pk.top10)]
      ];
      html += table([
        { t: 'Indicador', f: function (r) { return esc(r[0]); } },
        { t: 'Período', num: true, f: function (r) { return '<b>' + esc(r[1]) + '</b>'; } },
        { t: 'Período anterior', num: true, f: function (r) { return esc(r[2]); } }
      ], linhas);
      html += '<h3 class="s-h">Aging do vencido</h3>' + table([
        { t: 'Faixa', f: function (r) { return esc(r.faixa); } },
        { t: 'Faturas', num: true, f: function (r) { return String(r.qtd); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } }
      ], R.aging);
      html += '<h3 class="s-h">Pontualidade dos pagamentos</h3>' + table([
        { t: 'Atraso', f: function (r) { return esc(r.faixa); } },
        { t: 'Faturas', num: true, f: function (r) { return String(r.qtd); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } }
      ], R.distAtraso);
    } else if (kind === 'mensal') {
      titulo = comp ? 'Faturado x recebido por mês de competência' : 'Fluxo de caixa mensal';
      var cols = comp
        ? [['faturado', 'Faturado'], ['recebido', 'Recebido'], ['emAberto', 'Em aberto']]
        : [['recebido', 'Recebido'], ['previsto', 'Previsto'], ['aReceber', 'A receber']];
      var tot = {};
      R.porMes.forEach(function (m) { cols.forEach(function (c) { tot[c[0]] = (tot[c[0]] || 0) + (m[c[0]] || 0); }); });
      html += table([{ t: 'Mês', f: function (r) { return r.total ? '<b>Total</b>' : fmtMes(r.mes); } }].concat(cols.map(function (c) {
        return { t: c[1], num: true, f: function (r) { return r.total ? '<b>' + money(tot[c[0]]) + '</b>' : money(r[c[0]]); } };
      })).concat([{ t: 'Clientes', num: true, f: function (r) { return r.total ? '' : String(r.clientes || 0); } }]), R.porMes.concat([{ total: true }]));
      html += '<h3 class="s-h">Por forma de pagamento</h3>' + table([
        { t: 'Forma', f: function (r) { return esc(r.forma); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } },
        { t: 'Part.', num: true, f: function (r) { return k.recebido ? PCT.format(r.valor / k.recebido) : '—'; } }
      ], R.porForma);
    } else if (kind === 'receber') {
      titulo = 'Títulos a receber';
      var tr = R.receberFaixas.reduce(function (a, x) { return a + x.valor; }, 0);
      html += '<p class="s-l">' + R.aReceber.length + ' títulos · ' + money(tr) + ' · situação de hoje</p>';
      html += table([
        { t: 'Faixa', f: function (r) { return esc(r.faixa); } },
        { t: 'Títulos', num: true, f: function (r) { return String(r.qtd); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } }
      ], R.receberFaixas);
      html += '<h3 class="s-h">Títulos</h3>' + table([
        { t: 'Cliente', f: function (r) { return esc(r.cliente); } },
        { t: 'Fatura', f: function (r) { return esc(r.numero); } },
        { t: 'Emissão', f: function (r) { return fmtDate(r.emissao); } },
        { t: 'Vencimento', f: function (r) { return r.vencimento ? fmtDate(r.vencimento) : '—'; } },
        { t: 'Vence em', num: true, f: function (r) { return r.venceEm == null ? 'sem venc.' : r.venceEm <= 0 ? 'hoje' : r.venceEm + ' dias'; } },
        { t: 'Saldo', num: true, f: function (r) { return money(r.saldo); } }
      ], R.aReceber, { empty: 'Nenhum título a receber.' });
    } else if (kind === 'vencidas') {
      titulo = 'Faturas vencidas em aberto';
      html += '<p class="s-l">' + R.vencidas.length + ' faturas · ' + money(k.vencido) + ' · ' + k.clientesInadimplentes + ' clientes · compensação: ' + esc(o.compLabel) + '</p>';
      html += table([
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Fatura', f: function (r) { return esc(r.numero); } },
        { t: 'Emissão', f: function (r) { return fmtDate(r.emissao); } },
        { t: 'Vencimento', f: function (r) { return fmtDate(r.vencimento); } },
        { t: 'Dias', num: true, f: function (r) { return String(r.dias); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } },
        { t: 'Saldo', num: true, f: function (r) { return money(r.saldo); } }
      ], R.vencidas, { empty: 'Nenhuma fatura vencida.' });
    } else if (kind === 'recebimentos') {
      titulo = comp ? 'Recebimentos das faturas do período' : 'Recebimentos do período';
      html += '<p class="s-l">' + R.recebimentos.length + ' lançamentos · ' + money(k.recebido) + '</p>';
      html += table([
        { t: comp ? 'Pago em' : 'Data', f: function (r) { return fmtDate(r.data); } }
      ].concat(comp ? [{ t: 'Emissão', f: function (r) { return fmtDate(r.competencia); } }, { t: 'Fatura', f: function (r) { return esc(r.fatura || '—'); } }]
                    : [{ t: 'Pagamento', f: function (r) { return esc(r.numero); } }]).concat([
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Forma', f: function (r) { return esc(r.forma); } },
        { t: 'Valor', num: true, f: function (r) { return money(r.valor); } }
      ]), R.recebimentos);
    } else if (kind === 'ranking') {
      titulo = 'Ranking de clientes';
      html += table([
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Nota', num: true, f: function (r) { return String(r.score); } },
        { t: 'Faturado', num: true, f: function (r) { return money(r.faturado); } },
        { t: 'Recebido', num: true, f: function (r) { return money(r.recebido); } },
        { t: 'Em aberto', num: true, f: function (r) { return money(r.emAberto); } },
        { t: 'Vencido', num: true, f: function (r) { return money(r.vencido); } },
        { t: 'Em dia', num: true, f: function (r) { return pct(r.pontualidade); } },
        { t: 'Atraso méd.', num: true, f: function (r) { return NUM1.format(r.atrasoMedio); } }
      ], R.ranking);
    } else if (kind === 'abc') {
      titulo = 'Curva ABC de clientes';
      html += '<p class="s-l">' + R.abcResumo.map(function (c) { return 'Classe ' + c.classe + ': ' + c.clientes + ' clientes (' + PCT.format(c.participacao) + ')'; }).join(' · ') + '</p>';
      html += table([
        { t: '#', num: true, f: function (r) { return String(r.posicao); } },
        { t: 'Cliente', f: function (r) { return esc(nm(r.cliente, 34)); } },
        { t: 'Classe', f: function (r) { return r.classe; } },
        { t: 'Faturado', num: true, f: function (r) { return money(r.faturado); } },
        { t: 'Part.', num: true, f: function (r) { return PCT.format(r.participacao); } },
        { t: 'Acum.', num: true, f: function (r) { return PCT.format(r.acumulado); } },
        { t: 'Em dia', num: true, f: function (r) { return pct(r.pontualidade); } },
        { t: 'Vencido', num: true, f: function (r) { return money(r.vencido); } }
      ], R.abc);
    }

    var params = 'Período ' + periodo + ' · ' + (comp ? 'competência' : 'caixa') + ' · prefixos: ' + o.prefixes + ' · etiquetas: ' + (o.etiquetas || 'todas') + ' · ' + o.cliente;
    var css = '@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0}html{background:' + T.bg + '}' +
      'body{font-family:Inter,"Helvetica Neue",Arial,"Liberation Sans",sans-serif;background:' + T.bg + ';color:' + T.text + ';font-size:9pt;font-feature-settings:"tnum" 1;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.bar{position:sticky;top:0;z-index:9;display:flex;gap:12px;align-items:center;justify-content:center;padding:10px;background:#111827;color:#fff;font-size:13px}' +
      '.bar button{font:inherit;font-weight:600;background:#fff;color:#111;border:0;border-radius:6px;padding:8px 14px;cursor:pointer}' +
      '@media print{.bar{display:none}}' +
      // tabela externa: thead/tfoot repetem em toda página e funcionam como margem
      '.doc{width:100%;border-collapse:collapse}.doc>thead td{height:14mm;padding:0 14mm;vertical-align:bottom}.doc>tfoot td{height:12mm;padding:0 14mm;vertical-align:middle}' +
      '.doc>tbody>tr>td{padding:0 14mm}' +
      '.rh{display:flex;justify-content:space-between;font-size:7.5pt;color:' + T.text3 + ';padding-bottom:2mm;border-bottom:1px solid ' + T.grid + '}' +
      '.rf{display:flex;justify-content:space-between;font-size:7.5pt;color:' + T.text3 + '}' +
      'h1{font-size:16pt;margin:5mm 0 1mm;letter-spacing:-.01em}.s-p{color:' + T.text2 + ';margin:0 0 5mm;font-size:8.5pt}' +
      '.s-h{font-size:10.5pt;margin:6mm 0 2mm}.s-l{color:' + T.text2 + ';margin:0 0 3mm}' +
      '.tb{width:100%;border-collapse:collapse;font-size:8.3pt}.tb td{overflow-wrap:anywhere}.tb td.n{white-space:nowrap}.tb thead{display:table-header-group}.tb tr{break-inside:avoid}' +
      '.tb th{text-align:left;font-weight:600;color:' + T.text2 + ';padding:1.5mm 1.8mm;border-bottom:1px solid ' + T.axis + ';background:' + T.panel + '}' +
      '.tb td{padding:1.4mm 1.8mm;border-bottom:1px solid ' + T.grid + '}' +
      '.tb .n{text-align:right;white-space:nowrap}.tb .empty{text-align:center;color:' + T.text2 + ';padding:5mm}';
    var title = (titulo.normalize ? titulo.normalize('NFD').replace(/[̀-ͯ]/g, '') : titulo).replace(/\s+/g, '-') + '_' + o.start + '_a_' + o.end;
    var doc = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title><link rel="stylesheet" href="' + location.origin + '/rsms/inter.css"><style>' + css + '</style></head><body>' +
      (o.server ? '' : '<div class="bar"><span>Relatório pronto. Na janela de impressão, escolha <b>Salvar como PDF</b> e margens nenhuma.</span><button onclick="window.print()">Salvar como PDF</button></div>') +
      '<table class="doc"><thead><tr><td><div class="rh"><span>' + esc(titulo) + '</span><span>' + esc(periodo) + '</span></div></td></tr></thead>' +
      '<tfoot><tr><td><div class="rf"><span>Recebimentos e Inadimplência · Invoice Ninja</span><span>Gerado em ' + esc(o.geradoEm) + '</span></div></td></tr></tfoot>' +
      '<tbody><tr><td><h1>' + esc(titulo) + '</h1><p class="s-p">' + esc(params) + '</p>' + html + '</td></tr></tbody></table>' +
      (o.server ? '' : '<script>(function(){var go=function(){setTimeout(function(){try{window.print()}catch(e){}},300)};if(document.fonts&&document.fonts.ready)document.fonts.ready.then(go);else go();})();<\/script>') +
      '</body></html>';
    return doc;
  }

  function htmlFor(o) { return o.mode === 'simples' ? simple(o) : build(o); }

  function fileName(o) {
    var base = o.mode === 'simples' ? ('Relatorio-' + (o.report || 'resumo')) : 'Dossie-financeiro';
    return base + '_' + o.start + '_a_' + o.end + (o.theme === 'dark' ? '_escuro' : '');
  }

  // Gera o PDF no servidor e baixa. Retorna uma Promise.
  function download(o, token) {
    var html = htmlFor(Object.assign({}, o, { server: true }));
    return fetch('/recebimentos/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-TOKEN': token, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ html: html, filename: fileName(o) })
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || ('Erro ' + r.status)); });
      return r.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = fileName(o) + '.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    });
  }

  // Alternativa: abre a versão para imprimir no navegador
  function open(o) {
    var html = htmlFor(o);
    var w = window.open('', '_blank');
    if (!w) {
      var blob = new Blob([html], { type: 'text/html' });
      location.href = URL.createObjectURL(blob);
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  root.Dossie = { open: open, download: download, build: build, simple: simple, THEMES: THEMES,
    charts: { gauge: gauge, donut: donut, concentracao: concentracao, sparkline: sparkline } };
})(this);
