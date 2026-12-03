/*
 * Cálculos de recebimentos, inadimplência e ranking de clientes
 * a partir dos dados da API v1 do Invoice Ninja.
 * Funciona no navegador (window.Metrics) e no Node (module.exports) para testes.
 */
(function (root) {
  'use strict';

  // Invoice status_id
  var INV_DRAFT = '1', INV_SENT = '2', INV_PARTIAL = '3', INV_PAID = '4',
      INV_CANCELLED = '5', INV_REVERSED = '6';
  // Payment status_id válidos (concluído, parcialmente estornado, estornado)
  var PAY_OK = { '4': true, '5': true, '6': true };

  var PAYMENT_TYPES = {
    '1': 'Transferência bancária', '2': 'Dinheiro', '3': 'Débito', '4': 'ACH',
    '5': 'Visa', '6': 'Mastercard', '7': 'American Express', '8': 'Discover',
    '9': 'Diners', '10': 'Eurocard', '11': 'Nova', '12': 'Cartão de crédito',
    '13': 'PayPal', '14': 'Google Pay', '15': 'Cheque', '16': 'Carte Blanche',
    '17': 'UnionPay', '18': 'JCB', '19': 'Laser', '20': 'Maestro', '21': 'Solo',
    '22': 'Switch', '23': 'iZettle', '24': 'Swish', '25': 'Venmo',
    '26': 'Ordem de pagamento', '27': 'Alipay', '28': 'Sofort', '29': 'SEPA',
    '30': 'GoCardless', '31': 'Cripto', '32': 'Crédito', '33': 'Zelle',
    '34': 'Transferência Mollie', '38': 'Página hospedada', '42': 'Débito direto',
    '45': 'Pagamento instantâneo', '47': 'Klarna', '50': 'Transferência Stripe',
    '53': 'Pagamento móvel'
  };

  function dayNum(iso) {
    if (!iso) return null;
    var p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return null;
    return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
  }

  /** Prefixo do número da fatura: "R-000123-AB" -> "R". Sem hífen -> "(sem prefixo)". */
  function prefixOf(number) {
    var m = /^\s*([^-\s]+)-/.exec(number || '');
    return m ? m[1].toUpperCase() : '(sem prefixo)';
  }

  // ---------- Calendário bancário (feriados nacionais) ----------
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
        f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
        i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
        month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return Math.floor(Date.UTC(y, month - 1, day) / 86400000);
  }
  var holidayCache = {};
  function holidays(y) {
    if (holidayCache[y]) return holidayCache[y];
    var set = {};
    ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].forEach(function (md) {
      set[dayNum(y + '-' + md)] = true;
    });
    var e = easter(y);
    [e - 48, e - 47, e - 2, e + 60].forEach(function (d) { set[d] = true; }); // Carnaval (seg/ter), Sexta Santa, Corpus Christi
    holidayCache[y] = set;
    return set;
  }
  function isBusinessDay(dn) {
    var dow = (dn + 4) % 7; // 1970-01-01 foi quinta-feira (4)
    if (dow === 0 || dow === 6) return false;
    var y = new Date(dn * 86400000).getUTCFullYear();
    return !holidays(y)[dn];
  }

  /** Etiquetas da fatura (nomes). Sem etiqueta -> ["(sem etiqueta)"]. */
  var SEM_ETIQUETA = '(sem etiqueta)';
  function tagsOf(inv) {
    var t = (inv.tags || []).map(function (x) { return typeof x === 'string' ? x : (x && x.name) || ''; }).filter(Boolean);
    return t.length ? t : [SEM_ETIQUETA];
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  function isValidInvoice(inv) {
    return !inv.is_deleted && inv.status_id !== INV_DRAFT &&
      inv.status_id !== INV_CANCELLED && inv.status_id !== INV_REVERSED;
  }

  // Vencimento previsto (para "previsto por mês"): sem vencimento, usa a emissão.
  function dueOf(inv) { return (inv.due_date || inv.date || '').slice(0, 10); }
  // Vencimento real: faturas sem vencimento nunca ficam vencidas (mesma regra do Invoice Ninja).
  function dueStrict(inv) { return (inv.due_date || '').slice(0, 10); }

  function isOpen(inv) {
    return isValidInvoice(inv) &&
      (inv.status_id === INV_SENT || inv.status_id === INV_PARTIAL) &&
      inv.balance > 0.004;
  }

  function netPayment(p) { return (p.amount || 0) - (p.refunded || 0); }

  function isValidPayment(p) { return !p.is_deleted && PAY_OK[String(p.status_id)]; }

  function monthKey(iso) { return String(iso).slice(0, 7); }

  function monthsBetween(start, end) {
    var out = [];
    var y = +start.slice(0, 4), m = +start.slice(5, 7);
    var ey = +end.slice(0, 4), em = +end.slice(5, 7);
    while (y < ey || (y === ey && m <= em)) {
      out.push(y + '-' + (m < 10 ? '0' : '') + m);
      m++; if (m > 12) { m = 1; y++; }
      if (out.length > 240) break;
    }
    return out;
  }

  function inRange(iso, start, end) {
    if (!iso) return false;
    var d = iso.slice(0, 10);
    return d >= start && d <= end;
  }

  /** Mapa invoice_id -> data (ISO) do último pagamento aplicado. */
  function paidDates(payments) {
    var map = {};
    payments.forEach(function (p) {
      if (!isValidPayment(p)) return;
      (p.paymentables || []).forEach(function (pa) {
        if (!pa.invoice_id || (pa.amount - (pa.refunded || 0)) <= 0) return;
        var d = (p.date || '').slice(0, 10);
        if (!map[pa.invoice_id] || d > map[pa.invoice_id]) map[pa.invoice_id] = d;
      });
    });
    return map;
  }

  /**
   * data: { invoices, payments, clients }
   * opts: { start, end, today, clientId }
   */
  function compute(data, opts) {
    var start = opts.start, end = opts.end, today = opts.today;
    var todayN = dayNum(today);
    var clientId = opts.clientId || '';

    // Vencimento efetivo: se cair em fim de semana/feriado vai para o próximo dia útil,
    // e soma a tolerância de compensação (em dias úteis ou corridos).
    var tol = Math.max(0, Math.min(30, parseInt(opts.tolerancia, 10) || 0));
    var uteis = opts.diasUteis !== false;
    var effMemo = {};
    function effDueN(inv) {
      var due = dueStrict(inv);
      if (!due) return null;
      if (effMemo[due] !== undefined) return effMemo[due];
      var dn = dayNum(due);
      if (uteis) {
        while (!isBusinessDay(dn)) dn++;
        for (var t = 0; t < tol; t++) { dn++; while (!isBusinessDay(dn)) dn++; }
      } else dn += tol;
      effMemo[due] = dn;
      return dn;
    }

    var clientsById = {};
    (data.clients || []).forEach(function (c) { clientsById[c.id] = c; });

    // Filtros globais: prefixo do número da fatura (ex.: R-, F-) e etiqueta da fatura
    var prefixes = opts.prefixes && opts.prefixes.length ? opts.prefixes : null;
    var prefixSet = {};
    if (prefixes) prefixes.forEach(function (p) { prefixSet[p] = true; });
    var tags = opts.tags && opts.tags.length ? opts.tags : null;
    var tagSet = {};
    if (tags) tags.forEach(function (t) { tagSet[t] = true; });
    function prefixOk(inv) { return !prefixes || prefixSet[prefixOf(inv.number)]; }
    function tagOk(inv) {
      if (!tags) return true;
      var t = tagsOf(inv);
      for (var i = 0; i < t.length; i++) if (tagSet[t[i]]) return true;
      return false;
    }
    function invOk(inv) { return prefixOk(inv) && tagOk(inv); }

    var invoices = (data.invoices || []).filter(function (i) {
      return isValidInvoice(i) && invOk(i) && (!clientId || i.client_id === clientId);
    });
    var allowedInv = null;
    if (prefixes || tags) {
      allowedInv = {};
      (data.invoices || []).forEach(function (i) { if (invOk(i)) allowedInv[i.id] = true; });
    }
    var allPayments = (data.payments || []).filter(isValidPayment);
    var paidOn = paidDates(allPayments);
    // Valor do pagamento considerado: sem filtro, o líquido inteiro; com filtro de
    // prefixo, só a parte aplicada às faturas dos prefixos escolhidos.
    var payValue = {};
    var payments = allPayments.filter(function (p) {
      if (clientId && p.client_id !== clientId) return false;
      var v;
      if (!allowedInv) v = netPayment(p);
      else {
        v = 0;
        (p.paymentables || []).forEach(function (pa) {
          if (pa.invoice_id && allowedInv[pa.invoice_id]) v += (pa.amount || 0) - (pa.refunded || 0);
        });
      }
      payValue[p.id] = v;
      return Math.abs(v) > 0.004;
    });

    // ---------- Recebimentos ----------
    // Regime de caixa: o recebimento conta na data do pagamento.
    // Regime de competência: conta no mês de emissão da fatura que ele quitou
    // (pagamento sem fatura vinculada fica na data do pagamento).
    var regime = opts.regime === 'competencia' ? 'competencia' : 'caixa';
    var invById = {};
    (data.invoices || []).forEach(function (i) { invById[i.id] = i; });

    var entradas = [];
    payments.forEach(function (p) {
      var c = clientsById[p.client_id];
      var base = {
        pagamento: (p.date || '').slice(0, 10), numero: p.number || '', client_id: p.client_id,
        cliente: c ? (c.display_name || c.name) : '—',
        forma: PAYMENT_TYPES[String(p.type_id)] || (p.type_id ? 'Tipo ' + p.type_id : 'Não informado'),
        pid: p.id
      };
      function push(ref, v, inv) {
        if (Math.abs(v) <= 0.004) return;
        entradas.push({
          data: ref, pagamento: base.pagamento, numero: base.numero, client_id: base.client_id,
          cliente: base.cliente, forma: base.forma, pid: base.pid,
          fatura: inv ? inv.number : '', invoice_id: inv ? inv.id : '', valor: v
        });
      }
      if (regime === 'caixa') { push(base.pagamento, payValue[p.id], null); return; }
      var aplicado = 0;
      (p.paymentables || []).forEach(function (pa) {
        var inv = invById[pa.invoice_id];
        if (!inv || (allowedInv && !allowedInv[inv.id])) return;
        var v = (pa.amount || 0) - (pa.refunded || 0);
        aplicado += v;
        push((inv.date || base.pagamento).slice(0, 10), v, inv);
      });
      if (!allowedInv) push(base.pagamento, netPayment(p) - aplicado, null);
    });

    var months = monthsBetween(start, end);
    var byMonth = {};
    months.forEach(function (m) { byMonth[m] = { mes: m, recebido: 0, previsto: 0, faturado: 0, emAberto: 0 }; });
    var byType = {};
    var recebido = 0, pagIds = {};
    var recebimentos = [];

    entradas.forEach(function (e) {
      if (!inRange(e.data, start, end)) return;
      recebido += e.valor; pagIds[e.pid] = true;
      var mk = monthKey(e.data);
      if (byMonth[mk]) byMonth[mk].recebido += e.valor;
      byType[e.forma] = (byType[e.forma] || 0) + e.valor;
      recebimentos.push({
        competencia: e.data, data: e.pagamento, numero: e.numero, fatura: e.fatura, invoice_id: e.invoice_id,
        cliente: e.cliente, client_id: e.client_id, forma: e.forma, valor: round2(e.valor)
      });
    });
    var qtdPagamentos = Object.keys(pagIds).length;
    recebimentos.sort(function (a, b) { return a.data < b.data ? 1 : -1; });

    var faturado = 0, qtdFaturas = 0;
    invoices.forEach(function (i) {
      if (inRange(i.date, start, end)) {
        faturado += i.amount; qtdFaturas++;
        var fm = byMonth[monthKey(i.date)];
        if (fm) {
          fm.faturado += i.amount; if (isOpen(i)) fm.emAberto += i.balance;
          (fm.cli || (fm.cli = {}))[i.client_id] = true;
        }
      }
      var due = dueOf(i);
      if (inRange(due, start, end) && byMonth[monthKey(due)]) {
        byMonth[monthKey(due)].previsto += i.amount;
      }
    });

    // Projeção de caixa: saldo em aberto a receber, pelo mês de vencimento (a partir de hoje).
    var projecao = {};
    invoices.forEach(function (i) {
      if (!isOpen(i)) return;
      var due = dueOf(i);
      var mk = monthKey(due && due >= today ? due : today);
      projecao[mk] = (projecao[mk] || 0) + i.balance;
    });

    // ---------- Inadimplência ----------
    var emAberto = 0, vencido = 0;
    var aging = [
      { faixa: '1–30 dias', min: 1, max: 30, valor: 0, qtd: 0 },
      { faixa: '31–60 dias', min: 31, max: 60, valor: 0, qtd: 0 },
      { faixa: '61–90 dias', min: 61, max: 90, valor: 0, qtd: 0 },
      { faixa: 'Mais de 90 dias', min: 91, max: Infinity, valor: 0, qtd: 0 }
    ];
    var aVencer = 0;
    var vencidas = [];
    // Títulos a receber: em aberto e ainda não vencidos (inclui sem vencimento)
    var aReceber = [];
    var receberFaixas = [
      { faixa: 'Até 7 dias', valor: 0, qtd: 0 }, { faixa: '8–15 dias', valor: 0, qtd: 0 },
      { faixa: '16–30 dias', valor: 0, qtd: 0 }, { faixa: '31–60 dias', valor: 0, qtd: 0 },
      { faixa: 'Mais de 60 dias', valor: 0, qtd: 0 }, { faixa: 'Sem vencimento', valor: 0, qtd: 0 }
    ];
    var clientesInad = {};

    invoices.forEach(function (i) {
      if (!isOpen(i)) return;
      emAberto += i.balance;
      var dueN = effDueN(i);
      var atraso = dueN === null ? 0 : todayN - dueN;
      if (atraso > 0) {
        vencido += i.balance;
        clientesInad[i.client_id] = true;
        for (var k = 0; k < aging.length; k++) {
          if (atraso >= aging[k].min && atraso <= aging[k].max) {
            aging[k].valor += i.balance; aging[k].qtd++; break;
          }
        }
        var c = clientsById[i.client_id];
        vencidas.push({
          cliente: c ? (c.display_name || c.name) : '—', client_id: i.client_id,
          numero: i.number, emissao: (i.date || '').slice(0, 10), vencimento: dueStrict(i),
          dias: atraso, valor: round2(i.amount), saldo: round2(i.balance), id: i.id
        });
      } else {
        aVencer += i.balance;
        var c2 = clientsById[i.client_id];
        var due2 = dueStrict(i);
        var em = due2 ? dayNum(due2) - todayN : null;   // dias até o vencimento (pode ser negativo dentro da tolerância)
        var fx = em === null ? 5 : em <= 7 ? 0 : em <= 15 ? 1 : em <= 30 ? 2 : em <= 60 ? 3 : 4;
        receberFaixas[fx].valor += i.balance; receberFaixas[fx].qtd++;
        aReceber.push({
          cliente: c2 ? (c2.display_name || c2.name) : '—', client_id: i.client_id,
          numero: i.number, emissao: (i.date || '').slice(0, 10), vencimento: due2,
          venceEm: em, valor: round2(i.amount), saldo: round2(i.balance), id: i.id
        });
      }
    });
    vencidas.sort(function (a, b) { return b.dias - a.dias; });
    aReceber.sort(function (a, b) {
      if (a.venceEm === null) return b.venceEm === null ? 0 : 1;
      if (b.venceEm === null) return -1;
      return a.venceEm - b.venceEm || b.saldo - a.saldo;
    });

    // Taxa do período: das faturas que venceram dentro do período (até hoje),
    // quanto ainda está em aberto.
    var vencPeriodoTotal = 0, vencPeriodoAberto = 0;
    // Pontualidade: faturas pagas com vencimento no período.
    var pagasPeriodo = 0, pagasEmDia = 0, atrasoPond = 0, pesoAtraso = 0;
    var distAtraso = [
      { faixa: 'Em dia', min: 0, max: 0, qtd: 0, valor: 0 },
      { faixa: '1–3 dias', min: 1, max: 3, qtd: 0, valor: 0 },
      { faixa: '4–10 dias', min: 4, max: 10, qtd: 0, valor: 0 },
      { faixa: '11–30 dias', min: 11, max: 30, qtd: 0, valor: 0 },
      { faixa: 'Mais de 30 dias', min: 31, max: Infinity, qtd: 0, valor: 0 }
    ];

    invoices.forEach(function (i) {
      var due = dueStrict(i);
      // Caixa: faturas que venceram no período. Competência: faturas emitidas no período.
      if (!due || !inRange(regime === 'competencia' ? i.date : due, start, end)) return;
      var dueN = effDueN(i);
      if (dueN < todayN) {
        vencPeriodoTotal += i.amount;
        if (isOpen(i)) vencPeriodoAberto += i.balance;
      }
      if (i.status_id === INV_PAID && paidOn[i.id]) {
        var d = Math.max(0, dayNum(paidOn[i.id]) - dueN);
        pagasPeriodo++;
        if (d === 0) pagasEmDia++;
        atrasoPond += d * i.amount; pesoAtraso += i.amount;
        for (var q = 0; q < distAtraso.length; q++) {
          if (d >= distAtraso[q].min && d <= distAtraso[q].max) { distAtraso[q].qtd++; distAtraso[q].valor += i.amount; break; }
        }
      }
    });

    // Prazo médio de recebimento (PMR): dias da emissão da fatura até o pagamento, ponderado pelo valor.
    var pmrSoma = 0, pmrPeso = 0;
    payments.forEach(function (p) {
      (p.paymentables || []).forEach(function (pa) {
        var inv = invById[pa.invoice_id];
        if (!inv || !inv.date || (allowedInv && !allowedInv[inv.id])) return;
        if (!inRange(regime === 'competencia' ? inv.date : p.date, start, end)) return;
        var v = (pa.amount || 0) - (pa.refunded || 0);
        if (v <= 0) return;
        pmrSoma += Math.max(0, dayNum(p.date) - dayNum(inv.date)) * v; pmrPeso += v;
      });
    });

    // ---------- Ranking de clientes ----------
    var porCliente = {};
    function cli(id) {
      if (!porCliente[id]) {
        var c = clientsById[id];
        porCliente[id] = {
          client_id: id, cliente: c ? (c.display_name || c.name) : '—',
          faturado: 0, recebido: 0, emAberto: 0, vencido: 0, maiorAtraso: 0,
          faturasPagas: 0, pagasEmDia: 0, somaAtraso: 0, pesoAtraso: 0, faturasVencidas: 0
        };
      }
      return porCliente[id];
    }
    invoices.forEach(function (i) {
      var r;
      if (inRange(i.date, start, end)) { r = cli(i.client_id); r.faturado += i.amount; }
      if (isOpen(i)) {
        r = cli(i.client_id);
        r.emAberto += i.balance;
        var dueN = effDueN(i);
        var at = dueN === null ? 0 : todayN - dueN;
        if (at > 0) { r.vencido += i.balance; r.faturasVencidas++; r.maiorAtraso = Math.max(r.maiorAtraso, at); }
      }
      var due = dueStrict(i);
      if (due && inRange(regime === 'competencia' ? i.date : due, start, end) && i.status_id === INV_PAID && paidOn[i.id]) {
        r = cli(i.client_id);
        var d = Math.max(0, dayNum(paidOn[i.id]) - effDueN(i));
        r.faturasPagas++; if (d === 0) r.pagasEmDia++;
        r.somaAtraso += d * i.amount; r.pesoAtraso += i.amount;
      }
    });
    entradas.forEach(function (e) {
      if (inRange(e.data, start, end)) cli(e.client_id).recebido += e.valor;
    });

    var lista = Object.keys(porCliente).map(function (k) { return porCliente[k]; })
      .filter(function (r) { return r.faturado > 0 || r.recebido > 0 || r.emAberto > 0; });
    var maxRec = lista.reduce(function (m, r) { return Math.max(m, r.recebido); }, 0);

    lista.forEach(function (r) {
      r.atrasoMedio = r.pesoAtraso > 0 ? r.somaAtraso / r.pesoAtraso : 0;
      r.pontualidade = r.faturasPagas > 0 ? r.pagasEmDia / r.faturasPagas : null;
      var base = Math.max(r.faturado, r.emAberto, 0.01);
      var pont = r.pontualidade === null ? (r.vencido > 0 ? 0 : 0.5) : r.pontualidade;
      var semVencido = 1 - Math.min(r.vencido / base, 1);
      var receita = maxRec > 0 ? r.recebido / maxRec : 0;
      var atrasoScore = 1 - Math.min(Math.max(r.atrasoMedio, r.maiorAtraso > 0 ? r.maiorAtraso : 0), 60) / 60;
      r.score = Math.round(100 * (0.35 * pont + 0.25 * semVencido + 0.25 * receita + 0.15 * atrasoScore));
      ['faturado', 'recebido', 'emAberto', 'vencido'].forEach(function (f) { r[f] = round2(r[f]); });
      r.atrasoMedio = Math.round(r.atrasoMedio * 10) / 10;
      delete r.somaAtraso; delete r.pesoAtraso;
    });

    var ranking = lista.slice().sort(function (a, b) {
      return b.score - a.score || b.recebido - a.recebido;
    });
    var melhores = ranking.filter(function (r) { return (r.recebido > 0 || r.faturado > 0) && r.score >= 50; }).slice(0, 10);
    var piores = lista.slice().sort(function (a, b) {
      return a.score - b.score || b.vencido - a.vencido;
    }).filter(function (r) { return r.vencido > 0 || r.score < 60; }).slice(0, 10);

    var tipos = Object.keys(byType).map(function (k) { return { forma: k, valor: round2(byType[k]) }; })
      .sort(function (a, b) { return b.valor - a.valor; });

    var numClientesAtivos = lista.length;

    // Curva ABC / concentração de receita (pelo faturado no período)
    var fat = lista.filter(function (r) { return r.faturado > 0; }).sort(function (a, b) { return b.faturado - a.faturado; });
    var totFat = fat.reduce(function (s2, r) { return s2 + r.faturado; }, 0);
    var acum = 0, abcCount = { A: 0, B: 0, C: 0 }, abcValor = { A: 0, B: 0, C: 0 };
    var abc = fat.map(function (r, idx) {
      var antes = acum;
      acum += r.faturado;
      var classe = totFat > 0 && antes / totFat < 0.8 ? 'A' : (totFat > 0 && antes / totFat < 0.95 ? 'B' : 'C');
      abcCount[classe]++; abcValor[classe] += r.faturado;
      return { posicao: idx + 1, cliente: r.cliente, client_id: r.client_id, faturado: r.faturado,
        participacao: totFat > 0 ? r.faturado / totFat : 0, acumulado: totFat > 0 ? acum / totFat : 0, classe: classe,
        pontualidade: r.pontualidade, vencido: r.vencido };
    });
    var top = function (n) { return fat.slice(0, n).reduce(function (s2, r) { return s2 + r.faturado; }, 0) / (totFat || 1); };

    // Atrasadores recorrentes: 3+ faturas pagas e menos da metade em dia
    var recorrentes = lista.filter(function (r) { return r.faturasPagas >= 3 && r.pontualidade !== null && r.pontualidade < 0.5; });

    return {
      kpis: {
        recebido: round2(recebido),
        qtdPagamentos: qtdPagamentos,
        ticketMedio: qtdPagamentos ? round2(recebido / qtdPagamentos) : 0,
        faturado: round2(faturado),
        qtdFaturas: qtdFaturas,
        emAberto: round2(emAberto),
        aVencer: round2(aVencer),
        vencido: round2(vencido),
        taxaInadimplencia: vencPeriodoTotal > 0 ? vencPeriodoAberto / vencPeriodoTotal : 0,
        vencPeriodoTotal: round2(vencPeriodoTotal),
        vencPeriodoAberto: round2(vencPeriodoAberto),
        taxaCarteira: emAberto > 0 ? vencido / emAberto : 0,
        atrasoMedio: pesoAtraso > 0 ? Math.round(atrasoPond / pesoAtraso * 10) / 10 : 0,
        pctEmDia: pagasPeriodo > 0 ? pagasEmDia / pagasPeriodo : null,
        clientesInadimplentes: Object.keys(clientesInad).length,
        clientesAtivos: numClientesAtivos,
        clientesFaturados: fat.length,
        pmr: pmrPeso > 0 ? Math.round(pmrSoma / pmrPeso * 10) / 10 : null,
        pagasPeriodo: pagasPeriodo,
        top1: fat.length ? top(1) : 0, top5: top(5), top10: top(10),
        atrasadoresRecorrentes: recorrentes.length,
        ticketCliente: fat.length ? round2(totFat / fat.length) : 0
      },
      clientesFaturadosIds: fat.map(function (r) { return r.client_id; }),
      faturadoPorCliente: fat.reduce(function (o, r) { o[r.client_id] = r.faturado; return o; }, {}),
      nomes: lista.reduce(function (o, r) { o[r.client_id] = r.cliente; return o; }, {}),
      abc: abc,
      abcResumo: ['A', 'B', 'C'].map(function (c) { return { classe: c, clientes: abcCount[c], valor: round2(abcValor[c]),
        participacao: totFat > 0 ? abcValor[c] / totFat : 0 }; }),
      distAtraso: distAtraso.map(function (d) { return { faixa: d.faixa, qtd: d.qtd, valor: round2(d.valor) }; }),
      recorrentes: recorrentes.sort(function (a, b) { return a.pontualidade - b.pontualidade; }),
      regime: regime,
      porMes: months.map(function (m) {
        var b = byMonth[m];
        return { mes: m, recebido: round2(b.recebido), previsto: round2(b.previsto),
          faturado: round2(b.faturado), emAberto: round2(b.emAberto), aReceber: round2(projecao[m] || 0),
          clientes: b.cli ? Object.keys(b.cli).length : 0 };
      }),
      porForma: tipos,
      aging: aging.map(function (a) { return { faixa: a.faixa, valor: round2(a.valor), qtd: a.qtd }; }),
      vencidas: vencidas,
      aReceber: aReceber,
      receberFaixas: receberFaixas.map(function (f) { return { faixa: f.faixa, valor: round2(f.valor), qtd: f.qtd }; }),
      recebimentos: recebimentos,
      ranking: ranking,
      melhores: melhores,
      piores: piores
    };
  }

  var api = { compute: compute, tagsOf: tagsOf, SEM_ETIQUETA: SEM_ETIQUETA, isBusinessDay: isBusinessDay, prefixOf: prefixOf, dayNum: dayNum, monthsBetween: monthsBetween, PAYMENT_TYPES: PAYMENT_TYPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Metrics = api;
})(this);
