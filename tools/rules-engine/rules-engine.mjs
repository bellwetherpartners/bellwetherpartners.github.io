/**
 * Bellwether Rules Engine v1.0
 *
 * Pure, deterministic, browser-runnable ES module. No network calls, no
 * storage, no market data. Money is rounded half away from zero to 2 decimals
 * only at the end.
 *
 * Tools:
 *   fee_drag          - fee drag on a compounded portfolio
 *   rebalance_check   - drift against target weights and a rebalance band
 *   wash_sale_window  - 61-day wash sale window and replacement matching
 *
 * Education only. Not investment or tax advice.
 */

export const RULES_VERSION = '1.0';
export const AS_OF = '2026-12-24';
export const NOTICE = 'Education only. Not investment or tax advice.';
export const WASH_SALE_DISCLAIMER =
  'Education only. Not investment or tax advice. Wash sale results depend on facts this tool cannot see. Check with a tax professional.';

const EPSILON = 1e-9;
const DAY_MS = 86400000;

/* ------------------------------------------------------------------ */
/* Rounding                                                            */
/* ------------------------------------------------------------------ */

/**
 * Round a number half away from zero to a fixed number of decimals.
 * Uses decimal string shifting so binary floating-point halves round the
 * way a person expects (1.005 -> 1.01, -1.005 -> -1.01).
 *
 * @param {number} value
 * @param {number} [decimals=2]
 * @returns {number}
 */
export function roundHalfAway(value, decimals = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const factor = 10 ** decimals;
  let out;
  if (abs >= 1e15) {
    out = Math.floor(abs / factor + 0.5) * factor;
  } else {
    const places = Math.min(100, Math.max(0, decimals) + 8);
    const shifted = Number(`${abs.toFixed(places)}e${decimals}`);
    out = Math.floor(shifted + 0.5) / factor;
  }
  const result = sign * out;
  return Object.is(result, -0) ? 0 : result;
}

/** Money: 2 decimals, half away from zero, applied only at the end. */
export function roundMoney(value) {
  return roundHalfAway(value, 2);
}

/** Whole-dollar display: 0 decimals, half away from zero. */
export function roundWhole(value) {
  return roundHalfAway(value, 0);
}

/** Share counts: up to 6 decimals, half away from zero. */
export function roundShares(value) {
  return roundHalfAway(value, 6);
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function errorResponse(tool, field, code, message) {
  return {
    tool,
    rules_version: RULES_VERSION,
    as_of: AS_OF,
    error: { field, code, message }
  };
}

function okResponse(tool, result, formula, assumptions, citations) {
  return {
    tool,
    rules_version: RULES_VERSION,
    result,
    formula,
    assumptions,
    citations,
    as_of: AS_OF,
    notice: NOTICE
  };
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateMs(isoDate) {
  if (typeof isoDate !== 'string') return null;
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function formatUTCDate(ms) {
  const dt = new Date(ms);
  const year = String(dt.getUTCFullYear()).padStart(4, '0');
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Add (or subtract) whole days to/from a YYYY-MM-DD date in UTC.
 * Returns null if the input date is not a real calendar date.
 *
 * @param {string} isoDate
 * @param {number} days
 * @returns {string|null}
 */
export function addDaysISO(isoDate, days) {
  const ms = parseDateMs(isoDate);
  if (ms === null) return null;
  return formatUTCDate(ms + days * DAY_MS);
}

/* ------------------------------------------------------------------ */
/* Citations and assumptions (v1.0)                                    */
/* ------------------------------------------------------------------ */

export const FEE_DRAG_FORMULA =
  'without_fee = P(1 + r)^n; with_fee = P(1 + r - f)^n; gap = without_fee - with_fee (subtract first, round last)';

export const FEE_DRAG_ASSUMPTIONS = Object.freeze([
  'Fee is modeled as points subtracted from the annual return: (1 + r - f) each year.',
  'Annual compounding; no additions or withdrawals; no taxes.',
  "About '$186,876 exact': for the base case ($100,000, 30 years, 7% vs 6%, yearly compounding, no additions, no taxes) the unrounded gap is $186,876.39; $186,876 is the whole-dollar display. If the fee is charged on the balance instead (1.07 x 0.99), the gap is $198,146.71.",
  'Money rounds half away from zero to 2 decimals only at the end.'
]);

export const FEE_DRAG_CITATIONS = Object.freeze([
  {
    title: 'SEC — How Fees and Expenses Affect Your Investment Portfolio',
    text: 'Small ongoing fees can have a large effect on a portfolio over time.',
    url: 'https://www.sec.gov/investor/alerts/ib_fees_expenses.pdf'
  },
  {
    title: 'Bellwether Partners — Rules Engine: fee drag',
    text: 'This calculator: fee drag formula, assumptions and worked example.',
    url: 'https://bellwetherpartners.github.io/tools/rules-engine/#fee-drag'
  }
]);

export const REBALANCE_FORMULA =
  'drift_points = (value / total - target) x 100; band_breached = any |drift_points| >= band_points; amount_to_target = target x total - value if breached, else 0 (amounts net to zero before rounding)';

export const REBALANCE_ASSUMPTIONS = Object.freeze([
  'Inputs: holdings {asset: value >= 0}; targets {asset: decimal, sum = 1}; band_points greater than 0 and less than 100.',
  'Every holding needs a target; a holding with no target returns error targets.<asset>, code missing_target.',
  'Targets must sum to 1; otherwise the tool returns error targets, code must_sum_to_1.',
  'amount_to_target = target x total - value if any band is breached, else 0. Amounts net to zero before rounding.',
  "Output is labelled 'amount to target'. It is a gap to the target, not an order.",
  'Money and percentages round half away from zero to 2 decimals only at the end.'
]);

export const REBALANCE_CITATIONS = Object.freeze([
  {
    title: 'SEC Investor.gov — Rebalancing',
    text: 'Rebalancing returns a portfolio to its original asset allocation mix.',
    url: 'https://www.investor.gov/introduction-investing/investing-basics/glossary/rebalancing'
  },
  {
    title: 'Bellwether Partners — How often should you rebalance? Calendar vs threshold rules',
    text: 'Calendar against threshold rules, a worked 60/40 drift example, and how to keep trading costs and taxes down.',
    url: 'https://bellwetherpartners.github.io/guides/portfolio-rebalancing-calendar-vs-threshold/'
  },
  {
    title: 'Bellwether Partners — Rules Engine: rebalance check',
    text: 'This calculator: drift, band breach and amount-to-target formula.',
    url: 'https://bellwetherpartners.github.io/tools/rules-engine/#rebalance-check'
  }
]);

export const WASH_SALE_FORMULA =
  'window = sale_date - 30 days to sale_date + 30 days (both ends included, 61 days); disallowed_loss = matched shares x loss_per_share; allowed_loss = total loss - disallowed_loss; taxable replacement basis per matched share = purchase price + loss_per_share';

export const WASH_SALE_ASSUMPTIONS = Object.freeze([
  "same_security is stated by the caller; the tool never judges whether securities are substantially identical. If same_security is missing, status is 'not_determined' and no dollar figure is returned.",
  'Window is sale_date - 30 days to sale_date + 30 days, both ends included (61 days).',
  'Replacement purchases in the window are matched earliest first until shares_sold is used up.',
  'Taxable replacement: basis per matched share = purchase price + loss_per_share; the disallowed loss is added to basis.',
  'IRA or Roth IRA replacement: the loss is disallowed, the amount is reported separately, and the IRA basis is not increased.',
  "Spouse replacement: the loss is disallowed and the basis is returned as 'not determined'.",
  'Leave out the original purchase of the shares that were sold.',
  'Not covered in v1: several loss sales, options, short sales, dividends reinvested without being listed as purchases, state tax.',
  'Money rounds half away from zero to 2 decimals only at the end.'
]);

export const WASH_SALE_CITATIONS = Object.freeze([
  {
    title: '26 U.S.C. 1091(a) — Wash sale, core rule',
    text: "A loss is not deductible if substantially identical stock or securities are acquired within 30 days before or after the sale. 26 U.S.C. 1091(a). https://www.law.cornell.edu/uscode/text/26/1091",
    url: 'https://www.law.cornell.edu/uscode/text/26/1091'
  },
  {
    title: 'Treas. Reg. 1.1091-1(c), (d) — Matching order',
    text: 'Replacement shares are matched in the order they were acquired, earliest first. Treas. Reg. 1.1091-1(c), (d). https://www.law.cornell.edu/cfr/text/26/1.1091-1',
    url: 'https://www.law.cornell.edu/cfr/text/26/1.1091-1'
  },
  {
    title: '26 U.S.C. 1091(d); Treas. Reg. 1.1091-2(a) — Basis',
    text: 'The basis of the replacement shares carries over the old basis, adjusted for the difference between the repurchase price and the sale price. 26 U.S.C. 1091(d); Treas. Reg. 1.1091-2(a). https://www.ecfr.gov/current/title-26/chapter-I/subchapter-A/part-1/subject-group-ECFR9830aa50671aa9c/section-1.1091-2',
    url: 'https://www.ecfr.gov/current/title-26/chapter-I/subchapter-A/part-1/subject-group-ECFR9830aa50671aa9c/section-1.1091-2'
  },
  {
    title: 'Rev. Rul. 2008-5 — IRA replacement',
    text: 'Buying the replacement in an IRA or Roth IRA still disallows the loss, and the IRA basis is not increased. Rev. Rul. 2008-5.',
    url: 'https://www.irs.gov/pub/irs-drop/rr-08-05.pdf'
  },
  {
    title: 'IRS Publication 550 (2025) — Wash Sales',
    text: "Spouse, controlled corporation, holding period: IRS Publication 550, 'Wash Sales'. https://www.irs.gov/publications/p550",
    url: 'https://www.irs.gov/publications/p550'
  },
  {
    title: 'SEC Investor.gov — Wash Sales',
    text: 'SEC, wash sale. https://www.investor.gov/introduction-investing/investing-basics/glossary/wash-sales',
    url: 'https://www.investor.gov/introduction-investing/investing-basics/glossary/wash-sales'
  },
  {
    title: 'Bellwether Partners — The wash sale rule explained',
    text: 'The 61-day window, spouse and IRA purchases, how the disallowed loss moves into basis, and how to harvest losses cleanly.',
    url: 'https://bellwetherpartners.github.io/guides/wash-sale-rule/'
  }
]);

/* ------------------------------------------------------------------ */
/* Tool 1: fee_drag                                                    */
/* ------------------------------------------------------------------ */

/**
 * fee_drag
 *
 * Input:  { principal > 0, years 1..100 integer, gross_return > -1 and <= 1,
 *           annual_fee >= 0 and < 1 + gross_return }
 * Output: without_fee, with_fee, gap, gap_display (whole dollars), gap_pct_of_without_fee
 *
 * @param {object} input
 * @returns {object} response envelope
 */
export function feeDrag(input) {
  const tool = 'fee_drag';
  if (!isPlainObject(input)) {
    return errorResponse(tool, 'input', 'invalid_input', 'Provide an object with principal, years, gross_return and annual_fee.');
  }

  const { principal, years, gross_return, annual_fee } = input;

  if (!isFiniteNumber(principal) || principal <= 0) {
    return errorResponse(tool, 'principal', 'must_be_positive', 'principal must be a number greater than 0.');
  }
  if (!Number.isInteger(years) || years < 1 || years > 100) {
    return errorResponse(tool, 'years', 'out_of_range', 'years must be a whole number from 1 to 100.');
  }
  if (!isFiniteNumber(gross_return) || gross_return <= -1 || gross_return > 1) {
    return errorResponse(tool, 'gross_return', 'out_of_range', 'gross_return must be a decimal above -1 and up to 1.');
  }
  if (!isFiniteNumber(annual_fee) || annual_fee < 0 || annual_fee >= 1 + gross_return) {
    return errorResponse(tool, 'annual_fee', 'out_of_range', 'annual_fee must be a decimal from 0 to below 1 + gross_return.');
  }

  const withoutRaw = principal * Math.pow(1 + gross_return, years);
  const withRaw = principal * Math.pow(1 + gross_return - annual_fee, years);
  const gapRaw = withoutRaw - withRaw;
  const pctRaw = withoutRaw > 0 ? (gapRaw / withoutRaw) * 100 : 0;

  const result = {
    principal: roundMoney(principal),
    years,
    gross_return,
    annual_fee,
    without_fee: roundMoney(withoutRaw),
    with_fee: roundMoney(withRaw),
    gap: roundMoney(gapRaw),
    gap_display: roundWhole(gapRaw),
    gap_pct_of_without_fee: roundMoney(pctRaw)
  };

  return okResponse(tool, result, FEE_DRAG_FORMULA, FEE_DRAG_ASSUMPTIONS, FEE_DRAG_CITATIONS);
}

/* ------------------------------------------------------------------ */
/* Tool 2: rebalance_check                                              */
/* ------------------------------------------------------------------ */

/**
 * rebalance_check
 *
 * Input:  holdings {asset: value >= 0}, targets {asset: decimal 0..1, sum = 1},
 *         band_points (> 0 and < 100)
 * Output: total, band_breached, allocations labelled 'amount to target'
 *
 * @param {object} input
 * @returns {object} response envelope
 */
export function rebalanceCheck(input) {
  const tool = 'rebalance_check';
  if (!isPlainObject(input)) {
    return errorResponse(tool, 'input', 'invalid_input', 'Provide an object with holdings, targets and band_points.');
  }

  const { holdings, targets, band_points } = input;

  if (!isPlainObject(holdings)) {
    return errorResponse(tool, 'holdings', 'must_be_object', 'holdings must be an object of {asset: value}.');
  }
  if (!isPlainObject(targets)) {
    return errorResponse(tool, 'targets', 'must_be_object', 'targets must be an object of {asset: target weight}.');
  }
  if (!isFiniteNumber(band_points) || band_points <= 0 || band_points >= 100) {
    return errorResponse(tool, 'band_points', 'out_of_range', 'band_points must be greater than 0 and less than 100.');
  }

  const holdingKeys = Object.keys(holdings);
  const targetKeys = Object.keys(targets);

  for (const asset of holdingKeys) {
    const value = holdings[asset];
    if (!isFiniteNumber(value) || value < 0) {
      return errorResponse(tool, `holdings.${asset}`, 'invalid_value', `Holding "${asset}" must be a number greater than or equal to 0.`);
    }
  }

  for (const asset of targetKeys) {
    const target = targets[asset];
    if (!isFiniteNumber(target) || target < 0 || target > 1) {
      return errorResponse(tool, `targets.${asset}`, 'invalid_target', `Target "${asset}" must be a decimal from 0 to 1.`);
    }
  }

  for (const asset of holdingKeys) {
    if (!hasOwn(targets, asset)) {
      return errorResponse(tool, `targets.${asset}`, 'missing_target', `Holding "${asset}" has no target. Every holding needs a target.`);
    }
  }

  const targetSum = targetKeys.reduce((sum, key) => sum + targets[key], 0);
  if (Math.abs(targetSum - 1) > EPSILON) {
    return errorResponse(tool, 'targets', 'must_sum_to_1', `Targets must sum to 1; they sum to ${roundHalfAway(targetSum, 6)}.`);
  }

  const total = holdingKeys.reduce((sum, key) => sum + holdings[key], 0);
  if (!(total > 0)) {
    return errorResponse(tool, 'holdings', 'must_have_positive_total', 'Total holdings must be greater than 0.');
  }

  const assets = holdingKeys.concat(targetKeys.filter((key) => !hasOwn(holdings, key)));

  const raw = assets.map((asset) => {
    const value = hasOwn(holdings, asset) ? holdings[asset] : 0;
    const target = targets[asset];
    const actualFraction = value / total;
    const driftRaw = (actualFraction - target) * 100;
    return { asset, value, target, actualFraction, driftRaw };
  });

  const bandBreached = raw.some((row) => Math.abs(row.driftRaw) + EPSILON >= band_points);

  const allocations = raw.map((row) => {
    const rowBreached = Math.abs(row.driftRaw) + EPSILON >= band_points;
    const amountRaw = bandBreached ? row.target * total - row.value : 0;
    return {
      asset: row.asset,
      value: roundMoney(row.value),
      actual_pct: roundMoney(row.actualFraction * 100),
      target_pct: roundMoney(row.target * 100),
      target_weight: row.target,
      drift_points: roundMoney(row.driftRaw),
      band_breached: rowBreached,
      amount_to_target: bandBreached ? roundMoney(amountRaw) : 0
    };
  });

  const result = {
    total: roundMoney(total),
    band_points,
    band_breached: bandBreached,
    output_label: 'amount to target',
    allocations
  };

  return okResponse(tool, result, REBALANCE_FORMULA, REBALANCE_ASSUMPTIONS, REBALANCE_CITATIONS);
}

/* ------------------------------------------------------------------ */
/* Tool 3: wash_sale_window                                             */
/* ------------------------------------------------------------------ */

/**
 * wash_sale_window
 *
 * Input:  sale_date YYYY-MM-DD, shares_sold > 0, loss_per_share > 0,
 *         same_security (boolean, optional), replacement_buys [
 *           { date, shares, price, account: 'taxable' | 'ira' | 'spouse' }
 *         ]
 * Output: 61-day window, earliest-first matching, disallowed / allowed loss,
 *         basis treatment by account.
 *
 * @param {object} input
 * @returns {object} response envelope
 */
export function washSaleWindow(input) {
  const tool = 'wash_sale_window';
  if (!isPlainObject(input)) {
    return errorResponse(tool, 'input', 'invalid_input', 'Provide an object with sale_date, shares_sold and loss_per_share.');
  }

  const { sale_date, shares_sold, loss_per_share } = input;

  const saleMs = parseDateMs(sale_date);
  if (saleMs === null) {
    return errorResponse(tool, 'sale_date', 'invalid_date', 'sale_date must be a valid date in YYYY-MM-DD format.');
  }
  if (!isFiniteNumber(shares_sold) || shares_sold <= 0) {
    return errorResponse(tool, 'shares_sold', 'must_be_positive', 'shares_sold must be a number greater than 0.');
  }
  if (!isFiniteNumber(loss_per_share) || loss_per_share <= 0) {
    return errorResponse(tool, 'loss_per_share', 'must_be_positive', 'loss_per_share must be a number greater than 0.');
  }

  const sameSecurityProvided =
    hasOwn(input, 'same_security') && input.same_security !== undefined && input.same_security !== null;
  if (sameSecurityProvided && typeof input.same_security !== 'boolean') {
    return errorResponse(tool, 'same_security', 'must_be_boolean', 'same_security must be true or false.');
  }
  const sameSecurity = sameSecurityProvided ? input.same_security : undefined;

  const rawBuys = input.replacement_buys === undefined ? [] : input.replacement_buys;
  if (!Array.isArray(rawBuys)) {
    return errorResponse(tool, 'replacement_buys', 'must_be_array', 'replacement_buys must be an array.');
  }

  const windowStartMs = saleMs - 30 * DAY_MS;
  const windowEndMs = saleMs + 30 * DAY_MS;
  const window_start = formatUTCDate(windowStartMs);
  const window_end = formatUTCDate(windowEndMs);
  const window_days = Math.round((windowEndMs - windowStartMs) / DAY_MS) + 1;

  // same_security missing: return window dates only, no dollar figure.
  if (!sameSecurityProvided) {
    const result = {
      status: 'not_determined',
      sale_date,
      window_start,
      window_end,
      window_days,
      reason: 'same_security was not stated. The tool does not judge whether securities are substantially identical, so no dollar figure is returned.'
    };
    return okResponse(tool, result, WASH_SALE_FORMULA, WASH_SALE_ASSUMPTIONS, WASH_SALE_CITATIONS);
  }

  const buys = [];
  for (let i = 0; i < rawBuys.length; i += 1) {
    const buy = rawBuys[i];
    const prefix = `replacement_buys[${i}]`;
    if (!isPlainObject(buy)) {
      return errorResponse(tool, prefix, 'must_be_object', 'Each replacement buy must be an object with date, shares, price and account.');
    }
    const buyMs = parseDateMs(buy.date);
    if (buyMs === null) {
      return errorResponse(tool, `${prefix}.date`, 'invalid_date', 'Replacement buy date must be a valid date in YYYY-MM-DD format.');
    }
    if (!isFiniteNumber(buy.shares) || buy.shares <= 0) {
      return errorResponse(tool, `${prefix}.shares`, 'must_be_positive', 'Replacement buy shares must be a number greater than 0.');
    }
    if (!isFiniteNumber(buy.price) || buy.price < 0) {
      return errorResponse(tool, `${prefix}.price`, 'invalid_price', 'Replacement buy price must be a number greater than or equal to 0.');
    }
    if (buy.account !== 'taxable' && buy.account !== 'ira' && buy.account !== 'spouse') {
      return errorResponse(tool, `${prefix}.account`, 'invalid_account', 'Replacement buy account must be taxable, ira or spouse.');
    }
    buys.push({
      index: i,
      date: buy.date,
      ms: buyMs,
      shares: buy.shares,
      price: buy.price,
      account: buy.account
    });
  }

  // same_security = false: caller states the replacement is not the same security.
  if (sameSecurity === false) {
    const totalLossRaw = shares_sold * loss_per_share;
    const result = {
      status: 'no_wash_sale',
      sale_date,
      window_start,
      window_end,
      window_days,
      shares_sold: roundShares(shares_sold),
      shares_matched: 0,
      shares_unmatched: roundShares(shares_sold),
      loss_per_share: roundMoney(loss_per_share),
      total_loss: roundMoney(totalLossRaw),
      disallowed_loss: 0,
      allowed_loss: roundMoney(totalLossRaw),
      shares_matched_taxable: 0,
      shares_matched_ira: 0,
      shares_matched_spouse: 0,
      taxable_basis_increase: 0,
      ira_disallowed_loss: 0,
      ira_basis_increase: 0,
      spouse_disallowed_loss: 0,
      matches: [],
      reason: 'same_security was stated as false; no replacement purchase of the same security was matched.'
    };
    return okResponse(tool, result, WASH_SALE_FORMULA, WASH_SALE_ASSUMPTIONS, WASH_SALE_CITATIONS);
  }

  // Keep replacement buys whose date falls inside the 61-day window, earliest first.
  const inWindow = buys
    .filter((buy) => buy.ms >= windowStartMs && buy.ms <= windowEndMs)
    .sort((a, b) => a.ms - b.ms || a.index - b.index);

  // Purchases on the same day with different account types are ambiguous for
  // earliest-first matching, because basis treatment differs by account.
  const accountsByDate = new Map();
  for (const buy of inWindow) {
    if (!accountsByDate.has(buy.date)) accountsByDate.set(buy.date, new Set());
    accountsByDate.get(buy.date).add(buy.account);
  }
  for (const [date, accounts] of accountsByDate) {
    if (accounts.size > 1) {
      const list = Array.from(accounts).join(', ');
      return errorResponse(
        tool,
        'replacement_buys',
        'same_day_order_ambiguous',
        `Replacement purchases on ${date} use different account types (${list}). Earliest-first matching is ambiguous; separate the dates or use one account type per date.`
      );
    }
  }

  let remaining = shares_sold;
  let matchedTotal = 0;
  let taxableShares = 0;
  let iraShares = 0;
  let spouseShares = 0;
  let taxableBasisIncreaseRaw = 0;
  let iraDisallowedRaw = 0;
  let spouseDisallowedRaw = 0;
  const matches = [];

  for (const buy of inWindow) {
    if (remaining <= EPSILON) break;
    const matched = Math.min(remaining, buy.shares);
    if (matched <= EPSILON) continue;
    remaining -= matched;
    matchedTotal += matched;

    const lossRaw = matched * loss_per_share;
    let basisPerShare = null;
    let basisTreatment;

    if (buy.account === 'taxable') {
      taxableShares += matched;
      taxableBasisIncreaseRaw += lossRaw;
      basisPerShare = roundMoney(buy.price + loss_per_share);
      basisTreatment = 'added to basis';
    } else if (buy.account === 'ira') {
      iraShares += matched;
      iraDisallowedRaw += lossRaw;
      basisPerShare = null;
      basisTreatment = 'not increased (IRA)';
    } else {
      spouseShares += matched;
      spouseDisallowedRaw += lossRaw;
      basisPerShare = 'not determined';
      basisTreatment = 'not determined (spouse)';
    }

    matches.push({
      date: buy.date,
      account: buy.account,
      shares_available: roundShares(buy.shares),
      shares_matched: roundShares(matched),
      purchase_price: roundMoney(buy.price),
      loss_disallowed: roundMoney(lossRaw),
      basis_per_share: basisPerShare,
      basis_treatment: basisTreatment
    });
  }

  const totalLossRaw = shares_sold * loss_per_share;
  const disallowedRaw = matchedTotal * loss_per_share;
  const allowedRaw = totalLossRaw - disallowedRaw;
  const sharesUnmatched = Math.max(0, shares_sold - matchedTotal);

  const result = {
    status: matchedTotal > EPSILON ? 'wash_sale' : 'no_wash_sale',
    sale_date,
    window_start,
    window_end,
    window_days,
    shares_sold: roundShares(shares_sold),
    shares_matched: roundShares(matchedTotal),
    shares_unmatched: roundShares(sharesUnmatched),
    loss_per_share: roundMoney(loss_per_share),
    total_loss: roundMoney(totalLossRaw),
    disallowed_loss: roundMoney(disallowedRaw),
    allowed_loss: roundMoney(allowedRaw),
    shares_matched_taxable: roundShares(taxableShares),
    shares_matched_ira: roundShares(iraShares),
    shares_matched_spouse: roundShares(spouseShares),
    taxable_basis_increase: roundMoney(taxableBasisIncreaseRaw),
    ira_disallowed_loss: roundMoney(iraDisallowedRaw),
    ira_basis_increase: 0,
    spouse_disallowed_loss: roundMoney(spouseDisallowedRaw),
    matches
  };

  return okResponse(tool, result, WASH_SALE_FORMULA, WASH_SALE_ASSUMPTIONS, WASH_SALE_CITATIONS);
}

/* ------------------------------------------------------------------ */
/* Aliases and dispatcher                                              */
/* ------------------------------------------------------------------ */

export const fee_drag = feeDrag;
export const rebalance_check = rebalanceCheck;
export const wash_sale_window = washSaleWindow;

export const TOOLS = Object.freeze({
  fee_drag: feeDrag,
  rebalance_check: rebalanceCheck,
  wash_sale_window: washSaleWindow
});

/**
 * Run a tool by its spec name.
 *
 * @param {'fee_drag'|'rebalance_check'|'wash_sale_window'} toolName
 * @param {object} input
 * @returns {object} response envelope
 */
export function runTool(toolName, input) {
  if (toolName === 'fee_drag') return feeDrag(input);
  if (toolName === 'rebalance_check') return rebalanceCheck(input);
  if (toolName === 'wash_sale_window') return washSaleWindow(input);
  return {
    tool: toolName ?? null,
    rules_version: RULES_VERSION,
    as_of: AS_OF,
    error: {
      field: 'tool',
      code: 'unknown_tool',
      message: 'tool must be fee_drag, rebalance_check or wash_sale_window.'
    }
  };
}

export default {
  RULES_VERSION,
  AS_OF,
  NOTICE,
  WASH_SALE_DISCLAIMER,
  feeDrag,
  rebalanceCheck,
  washSaleWindow,
  fee_drag,
  rebalance_check,
  wash_sale_window,
  runTool,
  roundMoney,
  roundHalfAway
};
