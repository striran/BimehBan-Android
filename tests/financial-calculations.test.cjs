'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');

function sourceFunction(name) {
  const match = new RegExp('\\bfunction\\s+' + name + '\\s*\\(').exec(html);
  assert.ok(match, 'source function not found: ' + name);
  const start = match.index;
  const open = html.indexOf('{', match.index);
  assert.ok(open > start, 'function body not found: ' + name);

  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let template = false;

  for (let i = open; i < html.length; i++) {
    const ch = html[i];
    const next = html[i + 1];

    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (template) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === String.fromCharCode(96)) template = false;
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i++; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === String.fromCharCode(96)) { template = true; continue; }
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  assert.fail('unterminated function body: ' + name);
}

function fixture() {
  const data = {
    customers: [
      { id: 'c-a', name: 'Synthetic Customer A', city: 'City A', platform: 'azki' },
      { id: 'c-b', name: 'Synthetic Customer B', city: 'City B', platform: 'bazaar' },
      { id: 'c-c', name: 'Synthetic Customer C', city: '', platform: 'azki' }
    ],
    types: [
      { id: 't-1', name: 'Synthetic Type One', color: '#38bdf8' },
      { id: 't-2', name: 'Synthetic Type Two', color: '#2dd4bf' }
    ],
    policies: [
      {
        id: 'p-1', customerId: 'c-a', typeId: 't-1', insurer: 'Insurer A',
        start: '1405/10/01', end: '1406/10/01', premium: 1000, commission: 100,
        payType: 'inst',
        installments: [
          { id: 'i-1', no: 1, due: '1405/10/10', amount: 100, paid: false },
          { id: 'i-2', no: 2, due: '1405/10/15', amount: 50, paid: true },
          { id: 'i-3', no: 3, due: '1405/10/20', amount: 200, paid: false }
        ]
      },
      {
        id: 'p-2', customerId: 'c-b', typeId: 't-2', insurer: 'Insurer B',
        start: '1405/10/05', end: '1406/10/05', premium: 2000, commission: 300,
        payType: 'inst',
        installments: [
          { id: 'i-4', no: 1, due: '1405/10/01', amount: 40, paid: false }
        ]
      },
      {
        id: 'p-3', customerId: 'c-a', typeId: 't-1', insurer: 'Insurer B',
        start: '1405/09/20', end: '1406/09/20', premium: 500, commission: 75,
        payType: 'cash', installments: []
      },
      {
        id: 'p-4', customerId: 'missing-customer', typeId: 't-2', insurer: 'Insurer C',
        start: '1405/10/08', end: '1406/10/08', premium: 900, commission: 90,
        payType: 'cash', installments: []
      }
    ],
    campaigns: []
  };

  let uid = 0;
  const daySerial = (value) => {
    const parts = String(value).split('/').map(Number);
    return parts[0] * 372 + (parts[1] - 1) * 31 + parts[2];
  };
  const ctx = {
    D: () => data,
    today: () => '1405/10/15',
    isoJ: () => ({ jy: 1405, jm: 10 }),
    mKey: (value) => {
      const parts = String(value).split('/').map(Number);
      return parts[0] * 100 + parts[1];
    },
    diff: (from, to) => daySerial(to) - daySerial(from),
    polsOf: (customerId) => data.policies.filter((p) => p.customerId === customerId),
    cust: (customerId) => data.customers.find((c) => c.id === customerId) || null,
    typ: (typeId) => data.types.find((item) => item.id === typeId) || null,
    rems: () => [],
    ui: {},
    ST: { settings: { finance: { fixedMonthly: 50, variablePct: 10 } } },
    bbStatsCache: null,
    bbAnalyticsCache: null,
    JM: ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'],
    BRANDS: [{ id: 'azki', name: 'Synthetic Brand A' }, { id: 'bazaar', name: 'Synthetic Brand B' }],
    tintOf: (id) => id === 'azki' ? '#38bdf8' : '#2dd4bf',
    uid: () => 'synthetic-' + (++uid),
    addM: (date, offset) => String(date) + '+' + offset,
    clamp: (n, min, max) => Math.min(max, Math.max(min, n)),
    okIso: (value) => /^\d{4}\/\d{2}\/\d{2}$/.test(String(value)),
    fa: (value) => String(value),
    esc: (value) => String(value == null ? '' : value),
    norm: (value) => String(value == null ? '' : value).toLowerCase(),
    fj: (value) => String(value),
    ic: () => '',
    money: (value) => 'M[' + value + ']',
    amountWords: (value) => 'W[' + value + ']',
    displayAmount: (value) => Number(value) || 0,
    currencyUnit: () => 'تومان',
    shortM: (value) => String(value),
    num: (value) => Number(value) || 0,
    parseMoney: (value) => Number(String(value == null ? '' : value).replace(/[^\d]/g, '')) || 0,
    en: (value) => String(value),
    $: () => null
  };
  return { data, ctx };
}

function loadFunctions(names, extra) {
  const env = fixture();
  Object.assign(env.ctx, extra || {});
  const context = vm.createContext(env.ctx);
  for (const name of names) {
    new vm.Script(sourceFunction(name), { filename: 'docs/index.html#' + name }).runInContext(context);
  }
  return { data: env.data, ctx: context };
}

test('installment generation allocates every unit and keeps the original total exact', () => {
  const { ctx } = loadFunctions(['mkInst', 'sumOf', 'instSum']);
  const rows = ctx.mkInst(101, 3, '1405/10/20', 1);
  assert.deepEqual(Array.from(rows, (item) => item.amount), [33, 33, 35]);
  assert.deepEqual(Array.from(rows, (item) => item.paid), [true, false, false]);
  assert.equal(ctx.sumOf(rows, 'amount'), 101);
  const totals = ctx.instSum({ installments: rows });
  assert.equal(totals.total, 101);
  assert.equal(totals.paid, 33);
  assert.equal(totals.left, 68);
});

test('dashboard analytics reconciles monthly premiums, commissions, collections and customer ranking', () => {
  const { ctx } = loadFunctions(['sumOf', 'analytics']);
  const result = ctx.analytics();
  assert.equal(result.months.length, 12);
  assert.equal(result.cur.n, 3);
  assert.equal(result.cur.prem, 3900);
  assert.equal(result.cur.comm, 490);
  assert.equal(result.months[10].prem, 500);
  assert.equal(result.grow, 680);
  assert.equal(result.over, 140);
  assert.equal(result.age[0], 140);
  assert.equal(result.rate, 26);
  assert.equal(result.next[0].v, 340);
  assert.equal(result.top[0].c.id, 'c-b');
  assert.equal(result.top[0].v, 2000);
  assert.equal(result.top[1].c.id, 'c-a');
  assert.equal(result.top[1].v, 1500);
  assert.equal(result.multi, 1);
  assert.equal(result.single, 1);
  assert.equal(result.none, 1);
});

test('finance statistics allocate variable and fixed costs and preserve a negative net result', () => {
  const { ctx } = loadFunctions(['financeStats']);
  const result = ctx.financeStats();
  assert.equal(result.commission, 490);
  assert.equal(result.variableCost, 49);
  assert.equal(result.net, 391);
  assert.equal(result.count, 3);
  const rowNet = Array.from(result.rows).reduce((sum, row) => sum + row.net, 0);
  assert.ok(Math.abs(rowNet - result.net) < 1e-8);

  ctx.ST.settings.finance.fixedMonthly = 600;
  const loss = ctx.financeStats();
  assert.equal(loss.net, -159);
});

test('main dashboard KPIs reconcile total premium, commission and installment balances', () => {
  const { ctx } = loadFunctions(['stats']);
  const result = ctx.stats();
  assert.equal(result.n, 3);
  assert.equal(result.pn, 4);
  assert.equal(result.prem, 4400);
  assert.equal(result.comm, 565);
  assert.equal(result.rate, 12.8);
  assert.equal(result.coll, 50);
  assert.equal(result.left, 340);
  assert.equal(result.instN, 2);
  assert.equal(result.instM, 3);
  assert.equal(result.instMA, 340);
  assert.equal(result.totalProfit, 565);
});

test('portfolio chart data excludes orphan policies and keeps category totals consistent', () => {
  const { ctx } = loadFunctions(['portData']);
  const types = ctx.portData('type');
  assert.equal(types.total, 3);
  assert.equal(types.orphans, 1);
  assert.equal(types.arr.reduce((sum, row) => sum + row.v, 0), 3);
  assert.equal(types.arr[0].id, 't-1');
  assert.equal(types.arr[0].v, 2);
  assert.equal(types.arr[1].id, 't-2');
  assert.equal(types.arr[1].v, 1);

  const cities = ctx.portData('city');
  assert.equal(cities.total, 3);
  assert.equal(cities.arr.reduce((sum, row) => sum + row.v, 0), 3);
});

test('campaign progress uses only linked policies inside the selected Jalali date range', () => {
  const { ctx } = loadFunctions(['cmpCalc']);
  const target = {
    brand: 'all', start: '1405/10/01', end: '1405/10/30',
    metric: 'premium', goal: 3000, manual: null, claimed: false
  };
  const result = ctx.cmpCalc(target);
  assert.equal(result.v, 3000);
  assert.equal(result.n, 2);
  assert.equal(result.pct, 100);
  assert.equal(result.st, 'won');

  target.metric = 'commission';
  target.goal = 500;
  const commission = ctx.cmpCalc(target);
  assert.equal(commission.v, 400);
  assert.equal(commission.pct, 80);
});

test('installment workspace calculates all, overdue, upcoming and paid totals from source records', () => {
  const { ctx } = loadFunctions(['pInstallments']);
  const output = ctx.pInstallments();
  assert.ok(output.includes('M[340]'), 'unpaid balance should total 340');
  assert.ok(output.includes('M[140]'), 'overdue balance should total 140');
  assert.ok(output.includes('M[200]'), 'next-seven-days balance should total 200');
  assert.ok(output.includes('M[50]'), 'paid installments should total 50');

  ctx.ui.xf = 'over';
  const filtered = ctx.pInstallments();
  assert.ok(filtered.includes('M[340]'));
  assert.ok(filtered.includes('M[140]'));
  assert.ok(filtered.includes('M[200]'));
  assert.ok(filtered.includes('M[50]'));
});

test('installment plan calculator handles remainder distribution and rejects invalid down payments', () => {
  const values = {
    '#cv-p': { value: '100000' },
    '#cv-d': { value: '5000' },
    '#cv-n': { value: '3' }
  };
  const { ctx } = loadFunctions(['calcOut'], { $: (selector) => values[selector] || null });
  const result = ctx.calcOut();
  assert.ok(result.includes('95000'));
  assert.ok(result.includes('31666'));
  assert.ok(result.includes('تا M[31667]'));
  assert.ok(result.includes('مجموع اقساط: <b class="num">M[95000]</b>'));

  values['#cv-d'].value = '100000';
  assert.ok(ctx.calcOut().includes('پیش‌پرداخت باید کمتر از مبلغ کل بیمه باشد'));
});

test('commission calculator applies percentage, expenses and zero-floor correctly', () => {
  const nodes = {
    '#bbt-comm-premium': { value: '1000000' },
    '#bbt-comm-rate': { value: '12.5' },
    '#bbt-comm-expense': { value: '25000' },
    '#bbt-comm-result': { innerHTML: '' }
  };
  const { ctx } = loadFunctions(['updateBbtCommissionCalculator'], {
    $: (selector) => nodes[selector] || null
  });
  ctx.updateBbtCommissionCalculator();
  assert.ok(nodes['#bbt-comm-result'].innerHTML.includes('125000'));
  assert.ok(nodes['#bbt-comm-result'].innerHTML.includes('100000'));

  nodes['#bbt-comm-expense'].value = '200000';
  ctx.updateBbtCommissionCalculator();
  assert.ok(nodes['#bbt-comm-result'].innerHTML.includes('M[0] تومان'));
  assert.ok(nodes['#bbt-comm-result'].innerHTML.includes('هزینه واردشده از کارمزد ناخالص بیشتر است'));
});

test('dashboard trend chart maps synthetic monthly values to the expected SVG coordinates', () => {
  const { ctx } = loadFunctions(['bbDashTrendChart'], {
    ui: { dashMetric: 'prem', dashRange: '6' }
  });
  const months = [
    { l: 'ماه اول', prem: 100, comm: 10, n: 1 },
    { l: 'ماه دوم', prem: 200, comm: 20, n: 2 },
    { l: 'ماه سوم', prem: 50, comm: 5, n: 1 }
  ];
  const output = ctx.bbDashTrendChart({ months, cur: months[2], grow: null }, false);
  assert.ok(output.includes('points="34.0,104.0 360.0,24.0 686.0,144.0"'));
  assert.ok(output.includes('بیشترین مقدار: <b class="num">M[200]</b>'));

  const zeros = [{ l: 'ماه صفر', prem: 0, comm: 0, n: 0 }, { l: 'ماه خالی', prem: 0, comm: 0, n: 0 }];
  const flat = ctx.bbDashTrendChart({ months: zeros, cur: zeros[1], grow: null }, false);
  assert.ok(flat.includes('points="34.0,184.0 686.0,184.0"'));
});
