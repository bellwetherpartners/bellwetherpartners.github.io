import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AS_OF,
  NOTICE,
  RULES_VERSION,
  WASH_SALE_DISCLAIMER,
  feeDrag,
  rebalanceCheck,
  washSaleWindow,
  fee_drag,
  rebalance_check,
  wash_sale_window,
  runTool
} from './rules-engine.mjs';

/* Fee drag base case: 100000, 30 years, 0.07, 0.01
   Rebalance base case: stocks 72, bonds 40, target 60/40
   Wash sale base case: sell 100 on 2026-12-10 at a $10 loss per share, repurchase price $41. */

test('F1 fee_drag base case: 761,225.50 / 574,349.12 / gap 186,876.39 / display 186,876 / 24.55%', () => {
  const res = feeDrag({ principal: 100000, years: 30, gross_return: 0.07, annual_fee: 0.01 });
  assert.equal(res.error, undefined);
  assert.equal(res.tool, 'fee_drag');
  assert.equal(res.rules_version, RULES_VERSION);
  assert.equal(res.rules_version, '1.0');
  assert.equal(res.as_of, AS_OF);
  assert.equal(res.notice, NOTICE);
  assert.equal(res.result.without_fee, 761225.5);
  assert.equal(res.result.with_fee, 574349.12);
  assert.equal(res.result.gap, 186876.39);
  assert.equal(res.result.gap_display, 186876);
  assert.equal(res.result.gap_pct_of_without_fee, 24.55);
  assert.equal(typeof res.formula, 'string');
  assert.ok(res.formula.length > 0);
  assert.ok(Array.isArray(res.assumptions) && res.assumptions.length > 0);
  assert.ok(Array.isArray(res.citations) && res.citations.length > 0);
  assert.match(JSON.stringify(res.assumptions), /186,876\.39/);
  assert.match(JSON.stringify(res.assumptions), /198,146\.71/);
  assert.equal(fee_drag, feeDrag);
  assert.equal(rebalance_check, rebalanceCheck);
  assert.equal(wash_sale_window, washSaleWindow);
  assert.equal(runTool('fee_drag', { principal: 100000, years: 30, gross_return: 0.07, annual_fee: 0.01 }).result.gap, 186876.39);
  assert.equal(runTool('unknown', {}).error.code, 'unknown_tool');
  assert.match(WASH_SALE_DISCLAIMER, /Wash sale results depend on facts this tool cannot see\. Check with a tax professional\.$/);
});

test('F2 fee 0 gives gap 0', () => {
  const res = feeDrag({ principal: 100000, years: 30, gross_return: 0.07, annual_fee: 0 });
  assert.equal(res.error, undefined);
  assert.equal(res.result.gap, 0);
  assert.equal(res.result.gap_display, 0);
  assert.equal(res.result.without_fee, res.result.with_fee);
});

test('F3 1 year, return 0, fee 0.01 gives 100,000 / 99,000 / gap 1,000', () => {
  const res = feeDrag({ principal: 100000, years: 1, gross_return: 0, annual_fee: 0.01 });
  assert.equal(res.error, undefined);
  assert.equal(res.result.without_fee, 100000);
  assert.equal(res.result.with_fee, 99000);
  assert.equal(res.result.gap, 1000);
  assert.equal(res.result.gap_display, 1000);
});

test('F4 gross_return = 7 returns error gross_return', () => {
  const res = feeDrag({ principal: 100000, years: 30, gross_return: 7, annual_fee: 0.01 });
  assert.equal(res.result, undefined);
  assert.ok(res.error);
  assert.equal(res.error.field, 'gross_return');
  assert.equal(typeof res.error.code, 'string');

  const feeRes = feeDrag({ principal: 100000, years: 30, gross_return: 0.07, annual_fee: 1.07 });
  assert.ok(feeRes.error);
  assert.equal(feeRes.error.field, 'annual_fee');
});

test('R1 band 5: stocks 64.29%, drift 4.29, no breach, amount to target 0', () => {
  const res = rebalanceCheck({
    holdings: { stocks: 72, bonds: 40 },
    targets: { stocks: 0.6, bonds: 0.4 },
    band_points: 5
  });
  assert.equal(res.error, undefined);
  assert.equal(res.tool, 'rebalance_check');
  assert.equal(res.result.total, 112);
  assert.equal(res.result.band_breached, false);
  assert.equal(res.result.output_label, 'amount to target');
  const stocks = res.result.allocations.find((row) => row.asset === 'stocks');
  const bonds = res.result.allocations.find((row) => row.asset === 'bonds');
  assert.equal(stocks.actual_pct, 64.29);
  assert.equal(stocks.target_pct, 60);
  assert.equal(stocks.drift_points, 4.29);
  assert.equal(stocks.band_breached, false);
  assert.equal(stocks.amount_to_target, 0);
  assert.equal(bonds.amount_to_target, 0);
  assert.ok(res.result.allocations.every((row) => row.amount_to_target === 0));
  // The output label is always "amount to target", never "buy" or "sell".
  assert.doesNotMatch(JSON.stringify(res.result), /\b(buy|sell)\b/i);
});

test('R2 band 4: breach, stocks -4.80 and bonds +4.80', () => {
  const res = rebalanceCheck({
    holdings: { stocks: 72, bonds: 40 },
    targets: { stocks: 0.6, bonds: 0.4 },
    band_points: 4
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.band_breached, true);
  const stocks = res.result.allocations.find((row) => row.asset === 'stocks');
  const bonds = res.result.allocations.find((row) => row.asset === 'bonds');
  assert.equal(stocks.drift_points, 4.29);
  assert.equal(stocks.band_breached, true);
  assert.equal(stocks.amount_to_target, -4.8);
  assert.equal(bonds.amount_to_target, 4.8);
  const net = res.result.allocations.reduce((sum, row) => sum + row.amount_to_target, 0);
  assert.equal(Math.round(net * 100) / 100, 0);
});

test('R3 65/35 against 60/40, band 5: drift exactly 5, breach', () => {
  const res = rebalanceCheck({
    holdings: { stocks: 65, bonds: 35 },
    targets: { stocks: 0.6, bonds: 0.4 },
    band_points: 5
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.band_breached, true);
  const stocks = res.result.allocations.find((row) => row.asset === 'stocks');
  const bonds = res.result.allocations.find((row) => row.asset === 'bonds');
  assert.equal(stocks.drift_points, 5);
  assert.equal(stocks.band_breached, true);
  assert.equal(bonds.drift_points, -5);
  assert.equal(stocks.amount_to_target, -5);
  assert.equal(bonds.amount_to_target, 5);
});

test('R4 targets sum to 0.9 returns error targets, must_sum_to_1', () => {
  const res = rebalanceCheck({
    holdings: { stocks: 72, bonds: 40 },
    targets: { stocks: 0.54, bonds: 0.36 },
    band_points: 5
  });
  assert.equal(res.result, undefined);
  assert.ok(res.error);
  assert.equal(res.error.field, 'targets');
  assert.equal(res.error.code, 'must_sum_to_1');
});

test('R5 gold held with no target returns error targets.gold, missing_target', () => {
  const res = rebalanceCheck({
    holdings: { stocks: 60, bonds: 30, gold: 10 },
    targets: { stocks: 0.6, bonds: 0.4 },
    band_points: 5
  });
  assert.equal(res.result, undefined);
  assert.ok(res.error);
  assert.equal(res.error.field, 'targets.gold');
  assert.equal(res.error.code, 'missing_target');
});

test('W1 buy 60 on 2026-12-28: window 2026-11-10 to 2027-01-09, $600 disallowed, $400 allowed, basis $51.00; Treas. Reg. 1.1091-2 examples $110 / $90', () => {
  const res = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: true,
    replacement_buys: [{ date: '2026-12-28', shares: 60, price: 41, account: 'taxable' }]
  });
  assert.equal(res.error, undefined);
  assert.equal(res.tool, 'wash_sale_window');
  assert.equal(res.notice, NOTICE);
  assert.equal(res.result.status, 'wash_sale');
  assert.equal(res.result.window_start, '2026-11-10');
  assert.equal(res.result.window_end, '2027-01-09');
  assert.equal(res.result.window_days, 61);
  assert.equal(res.result.shares_matched, 60);
  assert.equal(res.result.shares_unmatched, 40);
  assert.equal(res.result.disallowed_loss, 600);
  assert.equal(res.result.allowed_loss, 400);
  assert.equal(res.result.taxable_basis_increase, 600);
  assert.equal(res.result.matches.length, 1);
  assert.equal(res.result.matches[0].basis_per_share, 51);

  // Exact match to Treas. Reg. 1.1091-2(a) basis examples:
  // old basis $100, sold at $80 ($20 loss per share), repurchased at $90 -> $110; at $70 -> $90.
  const reg1 = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 1,
    loss_per_share: 20,
    same_security: true,
    replacement_buys: [{ date: '2026-12-15', shares: 1, price: 90, account: 'taxable' }]
  });
  assert.equal(reg1.result.matches[0].basis_per_share, 110);
  const reg2 = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 1,
    loss_per_share: 20,
    same_security: true,
    replacement_buys: [{ date: '2026-12-15', shares: 1, price: 70, account: 'taxable' }]
  });
  assert.equal(reg2.result.matches[0].basis_per_share, 90);
});

test('W2 buys on 11-09, 11-10, 01-09, 01-10 (separately): $0, $1,000, $1,000, $0 disallowed', () => {
  const cases = [
    ['2026-11-09', 0],
    ['2026-11-10', 1000],
    ['2027-01-09', 1000],
    ['2027-01-10', 0]
  ];
  for (const [date, expected] of cases) {
    const res = washSaleWindow({
      sale_date: '2026-12-10',
      shares_sold: 100,
      loss_per_share: 10,
      same_security: true,
      replacement_buys: [{ date, shares: 100, price: 41, account: 'taxable' }]
    });
    assert.equal(res.error, undefined, date);
    assert.equal(res.result.disallowed_loss, expected, date);
    assert.equal(res.result.allowed_loss, 1000 - expected, date);
  }
});

test('W3 buy 100 in an IRA: $1,000 disallowed, no basis added; spouse basis is not determined', () => {
  const res = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: true,
    replacement_buys: [{ date: '2026-12-28', shares: 100, price: 40, account: 'ira' }]
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.disallowed_loss, 1000);
  assert.equal(res.result.allowed_loss, 0);
  assert.equal(res.result.ira_disallowed_loss, 1000);
  assert.equal(res.result.ira_basis_increase, 0);
  assert.equal(res.result.taxable_basis_increase, 0);
  assert.equal(res.result.matches[0].basis_per_share, null);
  assert.equal(res.result.matches[0].basis_treatment, 'not increased (IRA)');

  const spouse = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: true,
    replacement_buys: [{ date: '2026-12-28', shares: 100, price: 40, account: 'spouse' }]
  });
  assert.equal(spouse.error, undefined);
  assert.equal(spouse.result.disallowed_loss, 1000);
  assert.equal(spouse.result.spouse_disallowed_loss, 1000);
  assert.equal(spouse.result.matches[0].basis_per_share, 'not determined');
});

test('W4 70 in an IRA on 12-15 and 80 taxable on 01-05: match 70 then 30; $1,000 disallowed, $700 with no IRA basis increase', () => {
  const res = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: true,
    replacement_buys: [
      { date: '2026-12-15', shares: 70, price: 40, account: 'ira' },
      { date: '2027-01-05', shares: 80, price: 41, account: 'taxable' }
    ]
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.matches.length, 2);
  assert.equal(res.result.matches[0].account, 'ira');
  assert.equal(res.result.matches[0].shares_matched, 70);
  assert.equal(res.result.matches[1].account, 'taxable');
  assert.equal(res.result.matches[1].shares_matched, 30);
  assert.equal(res.result.shares_matched, 100);
  assert.equal(res.result.shares_unmatched, 0);
  assert.equal(res.result.disallowed_loss, 1000);
  assert.equal(res.result.allowed_loss, 0);
  assert.equal(res.result.ira_disallowed_loss, 700);
  assert.equal(res.result.ira_basis_increase, 0);
  assert.equal(res.result.taxable_basis_increase, 300);
  assert.equal(res.result.matches[1].basis_per_share, 51);
});

test('W5 same_security missing: status not_determined, no dollar figure', () => {
  const res = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    replacement_buys: [{ date: '2026-12-28', shares: 60, price: 41, account: 'taxable' }]
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.status, 'not_determined');
  assert.equal(res.result.window_start, '2026-11-10');
  assert.equal(res.result.window_end, '2027-01-09');
  assert.equal(res.result.window_days, 61);
  for (const key of [
    'total_loss',
    'disallowed_loss',
    'allowed_loss',
    'taxable_basis_increase',
    'ira_disallowed_loss',
    'spouse_disallowed_loss',
    'matches'
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(res.result, key), false, `not_determined must not include ${key}`);
  }
  assert.doesNotMatch(JSON.stringify(res.result), /\$/);

  // same_security stated as false produces a no-wash-sale result.
  const noWash = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: false,
    replacement_buys: [{ date: '2026-12-28', shares: 60, price: 41, account: 'taxable' }]
  });
  assert.equal(noWash.result.status, 'no_wash_sale');
  assert.equal(noWash.result.disallowed_loss, 0);
  assert.equal(noWash.result.allowed_loss, 1000);
});

test('W6 80 taxable and 80 IRA bought the same day: error same_day_order_ambiguous', () => {
  const res = washSaleWindow({
    sale_date: '2026-12-10',
    shares_sold: 100,
    loss_per_share: 10,
    same_security: true,
    replacement_buys: [
      { date: '2026-12-15', shares: 80, price: 41, account: 'taxable' },
      { date: '2026-12-15', shares: 80, price: 41, account: 'ira' }
    ]
  });
  assert.equal(res.result, undefined);
  assert.ok(res.error);
  assert.equal(res.error.code, 'same_day_order_ambiguous');
});

