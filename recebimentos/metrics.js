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

    var clientsById = {};
    (data.clients || []).forEach(function (c) { clientsById[c.id] = c; });

    // Filtro global por prefixo do número da fatura (ex.: R-, F-)
    var prefixes = opts.prefixes && opts.prefixes.length ? opts.prefixes : null;
    var prefixSet = {};
    if (prefixes) prefixes.forEach(function (p) { prefixSet[p] = true; });
    function prefixOk(inv) { return !prefixes || prefixSet[prefixOf(inv.number)]; }

    var invoices = (data.invoices || []).filter(function (i) {
      return isValidInvoice(i) && prefixOk(i) && (!clientId || i.client_id === clientId);
    });
    var allowedInv = null;
    if (prefixes) {
      allowedInv = {};
      (data.invoices || []).forEach(function (i) { if (prefixOk(i)) allowedInv[i.id] = true; });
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
    var months = monthsBetween(start, end);
    var byMonth = {};
    months.forEach(function (m) { byMonth[m] = { mes: m, recebido: 0, previsto: 0 }; });
    var byType = {};
    var recebido = 0, qtdPagamentos = 0;
    var recebimentos = [];

    payments.forEach(function (p) {
      if (!inRange(p.date, start, end)) return;
      var v = payValue[p.id];
      recebido += v; qtdPagamentos++;
      var mk = monthKey(p.date);
      if (byMonth[mk]) byMonth[mk].recebido += v;
      var t = PAYMENT_TYPES[String(p.type_id)] || (p.type_id ? 'Tipo ' + p.type_id : 'Não informado');
      byType[t] = (byType[t] || 0) + v;
      var c = clientsById[p.client_id];
      recebimentos.push({
        data: p.date.slice(0, 10), numero: p.number || '',
        cliente: c ? (c.display_name || c.name) : '—',
        forma: t, valor: round2(v)
      });
    });
    recebimentos.sort(function (a, b) { return a.data < b.data ? 1 : -1; });

    var faturado = 0, qtdFaturas = 0;
    invoices.forEach(function (i) {
      if (inRange(i.date, start, end)) { faturado += i.amount; qtdFaturas++; }
      var due = dueOf(i);
      if (inRange(due, start, end) && byMonth[monthKey(due)]) {
        byMonth[monthKey(due)].previsto += i.amount;
      }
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
    var clientesInad = {};

    invoices.forEach(function (i) {
      if (!isOpen(i)) return;
      emAberto += i.balance;
      var dueN = dayNum(dueStrict(i));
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
      }
    });
    vencidas.sort(function (a, b) { return b.dias - a.dias; });

    // Taxa do período: das faturas que venceram dentro do período (até hoje),
    // quanto ainda está em aberto.
    var vencPeriodoTotal = 0, vencPeriodoAberto = 0;
    // Pontualidade: faturas pagas com vencimento no período.
    var pagasPeriodo = 0, pagasEmDia = 0, atrasoPond = 0, pesoAtraso = 0;

    invoices.forEach(function (i) {
      var due = dueStrict(i);
      if (!inRange(due, start, end)) return;
      var dueN = dayNum(due);
      if (dueN < todayN) {
        vencPeriodoTotal += i.amount;
        if (isOpen(i)) vencPeriodoAberto += i.balance;
      }
      if (i.status_id === INV_PAID && paidOn[i.id]) {
        var d = Math.max(0, dayNum(paidOn[i.id]) - dueN);
        pagasPeriodo++;
        if (d === 0) pagasEmDia++;
        atrasoPond += d * i.amount; pesoAtraso += i.amount;
      }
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
        var dueN = dayNum(dueStrict(i));
        var at = dueN === null ? 0 : todayN - dueN;
        if (at > 0) { r.vencido += i.balance; r.faturasVencidas++; r.maiorAtraso = Math.max(r.maiorAtraso, at); }
      }
      var due = dueStrict(i);
      if (inRange(due, start, end) && i.status_id === INV_PAID && paidOn[i.id]) {
        r = cli(i.client_id);
        var d = Math.max(0, dayNum(paidOn[i.id]) - dayNum(due));
        r.faturasPagas++; if (d === 0) r.pagasEmDia++;
        r.somaAtraso += d * i.amount; r.pesoAtraso += i.amount;
      }
    });
    payments.forEach(function (p) {
      if (inRange(p.date, start, end)) cli(p.client_id).recebido += payValue[p.id];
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
        clientesAtivos: numClientesAtivos
      },
      porMes: months.map(function (m) {
        return { mes: m, recebido: round2(byMonth[m].recebido), previsto: round2(byMonth[m].previsto) };
      }),
      porForma: tipos,
      aging: aging.map(function (a) { return { faixa: a.faixa, valor: round2(a.valor), qtd: a.qtd }; }),
      vencidas: vencidas,
      recebimentos: recebimentos,
      ranking: ranking,
      melhores: melhores,
      piores: piores
    };
  }

  var api = { compute: compute, prefixOf: prefixOf, dayNum: dayNum, monthsBetween: monthsBetween, PAYMENT_TYPES: PAYMENT_TYPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Metrics = api;
})(this);
