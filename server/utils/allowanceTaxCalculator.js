const {
  calculateMonthlyTaxFYAwareWithOneTimeArrears,
  calculateMonthlyTaxPaidMonths
} = require('./taxCalculator');
const { activeAmount, additionalAllowancesTotal, getMonthlyAllowanceOverride } = require('./allowanceHelpers');
const PayrollTaxSettings = require('../models/hr/PayrollTaxSettings');
const {
  ALLOWANCE_TAX_KEYS,
  defaultAllowancePolicies
} = require('../models/hr/PayrollTaxSettings');

const DEFAULT_SALARY_MEDICAL_EXEMPT_PERCENT = 10;

const defaultSettings = () => ({
  salaryMedicalExemptPercent: DEFAULT_SALARY_MEDICAL_EXEMPT_PERCENT,
  applyScope: 'all',
  selectedEmployeeIds: [],
  allowancePolicies: defaultAllowancePolicies()
});

const normalizeSettings = (raw) => {
  const base = defaultSettings();
  if (!raw) return base;

  const policies = { ...base.allowancePolicies };
  ALLOWANCE_TAX_KEYS.forEach((key) => {
    const p = raw.allowancePolicies?.[key] || {};
    const mode = ['taxable', 'fully_exempt', 'partial_exempt'].includes(p.mode)
      ? p.mode
      : 'taxable';
    let exemptPercent = Number(p.exemptPercent) || 0;
    if (mode === 'fully_exempt') exemptPercent = 100;
    if (mode === 'taxable') exemptPercent = 0;
    exemptPercent = Math.min(100, Math.max(0, exemptPercent));
    policies[key] = { mode, exemptPercent };
  });

  return {
    salaryMedicalExemptPercent:
      raw.salaryMedicalExemptPercent != null
        ? Math.min(100, Math.max(0, Number(raw.salaryMedicalExemptPercent)))
        : DEFAULT_SALARY_MEDICAL_EXEMPT_PERCENT,
    applyScope: raw.applyScope === 'selected' ? 'selected' : 'all',
    selectedEmployeeIds: (raw.selectedEmployeeIds || []).map((id) => String(id)),
    allowancePolicies: policies
  };
};

const employeeUsesAllowanceTaxPolicy = (employeeId, settings) => {
  if (settings.applyScope === 'all') return true;
  if (!employeeId) return false;
  return settings.selectedEmployeeIds.includes(String(employeeId));
};

const taxableAndExemptPartsForAllowance = (amount, policy) => {
  const amt = Math.max(0, Number(amount) || 0);
  if (!amt) return { taxable: 0, exempt: 0 };

  const mode = policy?.mode || 'taxable';
  const exemptPercent =
    mode === 'fully_exempt'
      ? 100
      : mode === 'partial_exempt'
        ? Math.min(100, Math.max(0, Number(policy.exemptPercent) || 0))
        : 0;

  // A fully exempt allowance is never taxable. Rounding its exempt amount (e.g. fuel 23,436.60 → 23,437)
  // used to leave a negative taxable part (−0.40) that lowered salary taxable and tipped the tax ±1 off Sidat
  if (exemptPercent >= 100) return { taxable: 0, exempt: amt };
  const exempt = Math.min(amt, Math.round((amt * exemptPercent) / 100));
  return { taxable: amt - exempt, exempt };
};

const buildTaxResult = ({
  mainSalary,
  arrearsAmt,
  priorFyArrears = 0,
  priorPaidMonths = null,
  priorMonths = null,
  normalSalaryBase = null,
  salaryBase,
  salaryExempt,
  salaryAfterMedical,
  allowanceTaxable,
  allowanceExempt,
  allowanceBreakdown,
  usesAllowanceTaxPolicy,
  hireDate,
  payrollMonth,
  payrollYear,
  arrearsExemptPercent = 10,
  cancelledMonths = null,
  normalSalaryExempt = null,
  normalSalaryGross = null
}) => {
  // Arrears are taxed in full (Sidat), except when they pay for a salary month that was never paid —
  // a month of this FY with no payroll after joining this FY (joining month counts when joined by the
  // 15th) or after an earlier paid month this FY;
  // that is a salary month, so the medical % is exempt on it
  const fyIndex = (m) => (Number(m) + 5) % 12; // Jul = 0 … Jun = 11
  const fyMonthOf = (i) => ((i + 6) % 12) + 1; // 0 → Jul (7) … 11 → Jun (6)
  // Joining month never paid (its days paid later as arrears): exempt only up to that month's salary as its
  // own payroll recorded it (now Cancelled) — Sidat: Chohan 6630 / Ibrahim 6629 exempt, Arslan 6626 exempt on
  // the old July salary 138,387 and the raise top-up 16,774 taxed in full, Ahmed Khan 6635 (no July payroll) in full
  let joiningCap = null;
  // Months with no pay inside the year (left and reinstated) and no later arrears paying them: Sidat still
  // gives that month's medical exemption (Muhammad Naveed 5691 August, Ibrahim 6629 September)
  const gapExemptions = [];
  const paysMissedMonth = (() => {
    if (!hireDate || !payrollMonth || !payrollYear) return false;
    const pkt = new Date(new Date(hireDate).getTime() + 5 * 60 * 60 * 1000);
    if (Number.isNaN(pkt.getTime())) return false;
    const fyStartYear = Number(payrollMonth) >= 7 ? Number(payrollYear) : Number(payrollYear) - 1;
    const joinedThisFy = pkt >= new Date(Date.UTC(fyStartYear, 6, 1));
    const paid = new Set((Array.isArray(priorMonths) ? priorMonths : []).map((m) => fyIndex(m.month)));
    const firstCounted = joinedThisFy
      ? fyIndex(pkt.getUTCMonth() + 1) + (pkt.getUTCDate() > 15 ? 1 : 0)
      : (paid.size ? Math.min(...paid) : 12);
    // Arrears topping up an earlier month paid at a lower salary are that month's salary (Sidat) —
    // e.g. July paid 50,000, August 100,000 + 50,000 arrears for July → medical % exempt. Only a full
    // month at the lower salary whose very next payroll paid arrears counts: arrears paying back unpaid or
    // withheld days (a partial month, e.g. Iqra 5841 July; Rasheed 5963 October) are taxed in full, and
    // a month at an old salary with no top-up (Rasheed 5963 July, raise from August) does not exempt later arrears
    const normalTaxable = normalSalaryBase == null ? salaryBase : normalSalaryBase;
    const pm = Array.isArray(priorMonths) ? priorMonths : [];
    const nextMonthOf = (m) => (Number(m) % 12) + 1;
    const toppedUp = pm.some((m, i) => !m.partial && Number(m.taxable) < normalTaxable - 1 && (
      Number(pm[i + 1]?.arrears) > 0
      || (i === pm.length - 1 && Number(arrearsAmt) > 0 && nextMonthOf(m.month) === Number(payrollMonth))
    ));
    const missed = [];
    for (let i = firstCounted; i < fyIndex(payrollMonth); i += 1) {
      if (!paid.has(i)) missed.push(i);
    }
    // a missed month is paid by arrears in a later month (or this month); otherwise it is a no-pay month
    const coveredByArrears = (i) => Number(arrearsAmt) > 0
      || pm.some((m) => fyIndex(m.month) > i && Number(m.arrears) > 0);
    const joinIndex = joinedThisFy ? fyIndex(pkt.getUTCMonth() + 1) : null;
    // Joined after the 15th, but already entered when the joining month's payroll was run: Sidat had that month's
    // salary, so its arrears are exempt like any joining month (Jahnzaib 06685, joined 16 November = Sidat 11)
    if (joinIndex != null && joinIndex < fyIndex(payrollMonth) && !paid.has(joinIndex) && !missed.includes(joinIndex)
      && (cancelledMonths || []).some((c) => c.entered && fyIndex(c.month) === joinIndex)) {
      missed.unshift(joinIndex);
    }
    if (Array.isArray(priorMonths) && normalSalaryExempt != null) {
      const exempt = Number(normalSalaryExempt) || 0;
      const gaps = missed.filter((i) => i !== joinIndex && !coveredByArrears(i));
      // Away for 2 or more months in a row and back: no exemption for those months, and the months before leaving
      // count without the medical % too (Zeeshan 2880, away September–November = Sidat 304). One month away keeps
      // the exemption as above (Naveed 5691)
      const longGap = joinedThisFy ? [] : gaps.filter((i) => gaps.includes(i - 1) || gaps.includes(i + 1));
      gaps.filter((i) => !longGap.includes(i))
        .forEach((i) => gapExemptions.push({ month: fyMonthOf(i), amount: exempt }));
      if (longGap.length) {
        const lastAway = Math.max(...longGap);
        pm.filter((m) => fyIndex(m.month) < lastAway)
          .forEach(() => gapExemptions.push({ month: fyMonthOf(longGap[0]), amount: -exempt }));
      }
    }
    if (toppedUp) return true;
    const missedFull = missed.filter((i) => i !== joinIndex);
    if (missedFull.length) {
      // Joined this FY and the joining month was never paid either: the arrears hold both. The full months are
      // exempt; the joining days only up to that month's recorded payroll, as below (Waqar 06688: 6 October days
      // taxed in full, November exempt = Sidat 727)
      if (joinIndex != null && !paid.has(joinIndex) && Array.isArray(cancelledMonths) && normalSalaryGross != null) {
        const rec = cancelledMonths.find((c) => fyIndex(c.month) === joinIndex);
        joiningCap = missedFull.length * normalSalaryGross + Math.max(0, Number(rec?.gross) || 0);
      }
      return true;
    }
    if (missed.includes(joinIndex)) {
      if (Array.isArray(cancelledMonths)) {
        const rec = cancelledMonths.find((c) => fyIndex(c.month) === joinIndex);
        joiningCap = Math.max(0, Number(rec?.gross) || 0);
      }
      return true;
    }
    return false;
  })();
  const arrearsTaxable = (amt) => {
    const a = Math.max(0, Number(amt) || 0);
    return paysMissedMonth ? a - Math.round((a * arrearsExemptPercent) / 100) : a;
  };
  let taxPriorMonths = Array.isArray(priorMonths)
    ? priorMonths.map((p) => ({ ...p, arrears: arrearsTaxable(p.arrears) }))
    : priorMonths;
  let taxArrears = arrearsTaxable(arrearsAmt) + arrearsTaxable(priorFyArrears);
  let currentArrearsTaxable = arrearsTaxable(arrearsAmt);
  if (paysMissedMonth && joiningCap != null) {
    // exempt share shared out in pay order, never above the joining month's recorded salary
    let capLeft = joiningCap;
    const capped = (amt) => {
      const a = Math.max(0, Number(amt) || 0);
      const base = Math.min(a, capLeft);
      capLeft -= base;
      return a - Math.round((base * arrearsExemptPercent) / 100);
    };
    taxPriorMonths = Array.isArray(priorMonths) ? priorMonths.map((p) => ({ ...p, arrears: capped(p.arrears) })) : priorMonths;
    const priorTaxable = Array.isArray(taxPriorMonths)
      ? taxPriorMonths.reduce((sum, p) => sum + (Number(p.arrears) || 0), 0)
      : capped(priorFyArrears);
    currentArrearsTaxable = capped(arrearsAmt);
    taxArrears = currentArrearsTaxable + priorTaxable;
  }
  const {
    monthlyTax,
    fyMonths,
    annualTaxableIncome,
    annualTax
  } = priorPaidMonths != null && payrollMonth
    // Tax-year context known: the year is the months actually paid + months to come (Sidat method)
    ? calculateMonthlyTaxPaidMonths(salaryBase, normalSalaryBase, taxArrears, priorPaidMonths, payrollMonth, taxPriorMonths,
      gapExemptions.length ? gapExemptions : null)
    : calculateMonthlyTaxFYAwareWithOneTimeArrears(
      salaryBase,
      taxArrears,
      hireDate,
      payrollMonth,
      payrollYear,
      normalSalaryBase
    );

  const totalIncome = mainSalary + arrearsAmt;

  return {
    mainSalary,
    arrears: arrearsAmt,
    // Recurring monthly taxable (gross−medical + taxable allowances) — NOT including arrears
    mainTaxableIncome: Math.round(salaryBase),
    // One-time arrears added to annual only (not × FY months)
    arrearsTaxableIncome: currentArrearsTaxable,
    // Arrears paid in earlier months of this FY — stay in the annual figure until June
    priorFyArrears: Math.round(priorFyArrears),
    // Full-month taxable used for the rest of the FY when this month's pay is reduced
    normalMonthlyTaxable: Math.round(normalSalaryBase == null ? salaryBase : normalSalaryBase),
    annualTaxableIncome,
    annualTax,
    fyMonths,
    mainTax: monthlyTax,
    arrearsTax: 0,
    totalTax: monthlyTax,
    mainNetSalary: Math.round(mainSalary - monthlyTax),
    arrearsNetAmount: Math.round(arrearsAmt),
    totalNetSalary: Math.round(totalIncome - monthlyTax),
    salaryMedicalExempt: salaryExempt,
    salaryAfterMedical: Math.round(salaryAfterMedical),
    salaryBase: Math.round(salaryBase),
    allowanceTaxable: Math.round(allowanceTaxable),
    allowanceExempt: Math.round(allowanceExempt),
    allowanceBreakdown: allowanceBreakdown || undefined,
    usesAllowanceTaxPolicy
  };
};

/**
 * Legacy: medical exemption on gross+allowances bundle.
 * annual = (main−10%) × FY months + arrears (once) → FBR ÷ FY months
 */
const calculateTaxLegacy = (
  mainSalary,
  arrears = 0,
  hireDate = null,
  payrollMonth = null,
  payrollYear = null,
  { priorFyArrears = 0, priorPaidMonths = null, priorMonths = null, normalMainSalary = null } = {}
) => {
  const salaryMedicalExempt = Math.round(mainSalary * 0.1);
  const salaryAfterMedical = mainSalary - salaryMedicalExempt;
  const arrearsAmt = Math.max(0, Number(arrears) || 0);
  const normalSalaryBase = normalMainSalary == null
    ? null
    : normalMainSalary - Math.round(normalMainSalary * 0.1);

  return buildTaxResult({
    mainSalary,
    arrearsAmt,
    priorFyArrears: Math.max(0, Number(priorFyArrears) || 0),
    priorPaidMonths,
    priorMonths,
    normalSalaryBase,
    salaryBase: salaryAfterMedical,
    salaryExempt: salaryMedicalExempt,
    salaryAfterMedical,
    allowanceTaxable: salaryAfterMedical,
    allowanceExempt: 0,
    allowanceBreakdown: undefined,
    usesAllowanceTaxPolicy: false,
    hireDate,
    payrollMonth,
    payrollYear
  });
};

/**
 * Dynamic tax calculation driven by PayrollTaxes page settings.
 *
 * Recurring monthly taxable =
 *   (gross − medical% of gross) + taxable allowances
 *
 * DOJ / FY annualization (July–June):
 *   annual taxable = recurring monthly × FY months  +  arrears (ONCE, not × months)
 *   monthly tax    = FBR(annual) ÷ FY months
 *
 * Example — Javed Karim, DOJ 24/08/2026 (late join → Sep–Jun = 10), 59,354 arrears paid in Sep:
 *   230,000 − 23,000 = 207,000 × 10 = 2,070,000 + 59,354 = 2,129,354
 *   → slab ≈ 108,228 ÷ 10 ≈ 10,823 monthly tax — in Sep AND every later month (priorFyArrears)
 *
 * Optional tax-year context (see loadTaxYearContextByEmployee):
 *   priorFyArrears              — arrears paid in earlier months of this FY, kept in the annual figure
 *   priorPaidMonths             — payrolls already paid earlier in this FY; when given, the tax year is
 *                                  the months actually paid + months to come (instead of DOJ → June)
 *   priorMonths                 — those months in order; the year rolls month by month with partial-pay
 *                                  months at their actual pay (see calculateMonthlyTaxPaidMonths)
 *   normalGrossSalary/Allowances — full-month pay for the rest of the FY when this month is reduced
 *                                  (partial-pay days, joining proration); omitted = this month's pay
 */
const calculatePayrollTaxWithSettings = ({
  grossSalary = 0,
  allowances = {},
  arrears = 0,
  employeeId = null,
  settings = null,
  hireDate = null,
  payrollMonth = null,
  payrollYear = null,
  priorFyArrears = 0,
  priorPaidMonths = null,
  priorMonths = null,
  normalGrossSalary = null,
  normalAllowances = null,
  cancelledMonths = null
}) => {
  const config = normalizeSettings(settings);
  const gross = Math.max(0, Number(grossSalary) || 0);
  const arrearsAmt = Math.max(0, Number(arrears) || 0);
  const priorArrears = Math.max(0, Number(priorFyArrears) || 0);
  const totalAllowances = additionalAllowancesTotal(allowances);
  const hasNormal = normalGrossSalary != null;
  const normalGross = hasNormal ? Math.max(0, Number(normalGrossSalary) || 0) : gross;
  const normalAllow = hasNormal ? (normalAllowances || allowances) : allowances;

  if (!employeeUsesAllowanceTaxPolicy(employeeId, config)) {
    return calculateTaxLegacy(gross + totalAllowances, arrearsAmt, hireDate, payrollMonth, payrollYear, {
      priorFyArrears: priorArrears,
      priorPaidMonths,
      priorMonths,
      normalMainSalary: hasNormal ? normalGross + additionalAllowancesTotal(normalAllow) : null
    });
  }

  const taxableAllowances = (allow, breakdown = null) => {
    let taxable = 0;
    let exempt = 0;
    ALLOWANCE_TAX_KEYS.forEach((key) => {
      const amount = activeAmount(allow?.[key]);
      const parts = taxableAndExemptPartsForAllowance(amount, config.allowancePolicies[key]);
      taxable += parts.taxable;
      exempt += parts.exempt;
      if (breakdown) {
        breakdown[key] = {
          amount,
          ...parts,
          mode: config.allowancePolicies[key]?.mode || 'taxable'
        };
      }
    });
    return { taxable, exempt };
  };

  const allowanceBreakdown = {};
  const { taxable: allowanceTaxable, exempt: allowanceExempt } = taxableAllowances(allowances, allowanceBreakdown);

  const salaryExemptPercent = config.salaryMedicalExemptPercent;
  // Medical exemption is not rounded (Sidat): 224,925 × 90% = 202,432.5 taxable, not 202,432
  const salaryExempt = (gross * salaryExemptPercent) / 100;
  const salaryAfterMedical = gross - salaryExempt;
  const salaryBase = salaryAfterMedical + allowanceTaxable;

  let normalSalaryBase = null;
  if (hasNormal) {
    const normalAfterMedical = normalGross - (normalGross * salaryExemptPercent) / 100;
    normalSalaryBase = normalAfterMedical + taxableAllowances(normalAllow).taxable;
  }

  return buildTaxResult({
    mainSalary: gross + totalAllowances,
    arrearsAmt,
    priorFyArrears: priorArrears,
    priorPaidMonths,
    priorMonths,
    normalSalaryBase,
    salaryBase,
    salaryExempt,
    salaryAfterMedical,
    allowanceTaxable,
    allowanceExempt,
    allowanceBreakdown,
    usesAllowanceTaxPolicy: true,
    arrearsExemptPercent: salaryExemptPercent,
    cancelledMonths,
    normalSalaryExempt: (normalGross * salaryExemptPercent) / 100,
    normalSalaryGross: normalGross,
    hireDate,
    payrollMonth,
    payrollYear
  });
};

/** Payroll months of the same FY (July–June) before this one, as a Mongo filter on month/year */
const priorFyMonthsFilter = (payrollMonth, payrollYear) => {
  const pm = Number(payrollMonth);
  const py = Number(payrollYear);
  if (!pm || !py || pm === 7) return null;
  const fyStartYear = pm >= 7 ? py : py - 1;
  const or = [{ year: fyStartYear, month: { $gte: 7, $lt: pm >= 7 ? pm : 13 } }];
  if (pm < 7) or.push({ year: py, month: { $lt: pm } });
  return { $or: or };
};

/**
 * Pay of a payroll before a one-month salary cut (a cut reduces pay, not tax): gross, allowances, arrears
 */
const payBeforeSalaryCut = (payroll) => {
  const cutFactor = Number(payroll.salaryPercentageCut?.factor) || 1;
  const uncut = (v) => (cutFactor > 0 && cutFactor < 1 ? Math.round((Number(v) || 0) / cutFactor) : (Number(v) || 0));
  const rawAllowances = payroll.allowances?.toObject?.() || payroll.allowances || {};
  const allowances = cutFactor < 1
    ? Object.fromEntries(Object.entries(rawAllowances).map(([k, slot]) => [
      k, slot && typeof slot === 'object' && slot.amount != null ? { ...slot, amount: uncut(slot.amount) } : slot
    ]))
    : rawAllowances;
  const grossSalary = uncut(
    payroll.grossSalary ||
    (payroll.basicSalary || 0) + (payroll.houseRentAllowance || 0) + (payroll.medicalAllowance || 0)
  );
  return { grossSalary, allowances, arrears: uncut(payroll.arrears), uncut };
};

/**
 * An earlier month as the tax year counts it: taxable on the salary actually paid, and whether it was a
 * partial-pay month (prorated, or salary paid below gross — e.g. unpaid days in imported months)
 */
const paidMonthForTax = (payroll, settings) => {
  const { grossSalary, allowances, arrears, uncut } = payBeforeSalaryCut(payroll);
  const earnedSalary = uncut(
    (Number(payroll.totalEarnings) || 0) - additionalAllowancesTotal(payroll.allowances) - (Number(payroll.arrears) || 0)
    - (Number(payroll.oneTimeAllowance?.amount) || 0) // tax-free one-time allowance is not salary
  );
  const salaryPaid = earnedSalary > 0 && earnedSalary < grossSalary ? earnedSalary : grossSalary;
  const partial = Number(payroll.proration?.factor) < 1 || salaryPaid < grossSalary - 1;
  const { mainTaxableIncome } = calculatePayrollTaxWithSettings({
    grossSalary: salaryPaid,
    allowances,
    employeeId: payroll.employee,
    settings
  });
  return { month: payroll.month, taxable: Math.round(mainTaxableIncome), partial, arrears,
    earlierSalary: Boolean(payroll.earlierSalaryMonth), tax: Math.round(Number(payroll.incomeTax) || 0) };
};

/**
 * Joining month of employees who joined this FY and were entered before that month's payroll was run, with the
 * salary of the days worked in it. The run is the day most of the month's regular payrolls were made.
 * @returns {Promise<Map<string, { month: number, year: number, gross: number }>>} employeeId → joining month
 */
const joiningMonthsEnteredBeforeRun = async ({ payrollMonth, payrollYear, employeeIds = null }) => {
  const result = new Map();
  const pm = Number(payrollMonth);
  const fyStartYear = pm >= 7 ? Number(payrollYear) : Number(payrollYear) - 1;
  const PKT = 5 * 60 * 60 * 1000;
  const Employee = require('../models/hr/Employee');
  const Payroll = require('../models/hr/Payroll');
  const joiners = await Employee.find({
    hireDate: {
      $gte: new Date(Date.UTC(fyStartYear, 6, 1) - PKT),
      $lt: new Date(Date.UTC(Number(payrollYear), pm - 1, 1) - PKT)
    },
    ...(employeeIds ? { _id: { $in: employeeIds } } : {})
  }).select('hireDate createdAt salary.gross').lean();
  if (!joiners.length) return result;

  const days = await Payroll.aggregate([
    { $match: { ...priorFyMonthsFilter(payrollMonth, payrollYear), isAdvancePayroll: { $ne: true }, createdAt: { $type: 'date' } } },
    {
      $group: {
        _id: { year: '$year', month: '$month', day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+05:00' } } },
        count: { $sum: 1 },
        first: { $min: '$createdAt' }
      }
    },
    { $sort: { count: -1 } }
  ]);
  const runOf = new Map();
  days.forEach((d) => {
    const key = `${d._id.year}|${d._id.month}`;
    if (!runOf.has(key)) runOf.set(key, d.first);
  });

  joiners.forEach((e) => {
    const joined = new Date(new Date(e.hireDate).getTime() + PKT);
    const month = joined.getUTCMonth() + 1;
    const year = joined.getUTCFullYear();
    const run = runOf.get(`${year}|${month}`);
    if (!run || !e.createdAt || new Date(e.createdAt) >= run) return;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const daysWorked = daysInMonth - joined.getUTCDate() + 1;
    result.set(String(e._id), {
      month, year, gross: Math.round(((Number(e.salary?.gross) || 0) * daysWorked) / daysInMonth)
    });
  });
  return result;
};

/**
 * Tax-year context per employee from their payrolls earlier in this FY (not Cancelled):
 *   priorFyArrears  — arrears paid, kept in the annual taxable figure until June
 *   priorPaidMonths — months already paid, so a month with no pay (e.g. a joining month paid later as
 *                     arrears) is not projected
 *   priorMonths     — those months in order (taxable as paid, partial-pay flag, arrears), so the year
 *                     rolls month by month and a partial month counts at its actual pay
 * @returns {Promise<Map<string, { priorFyArrears: number, priorPaidMonths: number, priorMonths: Array }>>}
 *          employeeId → context (employees with no earlier payroll are absent → use taxYearContextFor)
 */
const loadTaxYearContextByEmployee = async ({ payrollMonth, payrollYear, employeeIds = null }) => {
  const monthsFilter = priorFyMonthsFilter(payrollMonth, payrollYear);
  if (!monthsFilter) return new Map();
  const Payroll = require('../models/hr/Payroll');
  const match = { ...monthsFilter, status: { $ne: 'Cancelled' } };
  if (employeeIds) match.employee = { $in: employeeIds };
  const payrolls = await Payroll.find(match)
    .select('employee month year grossSalary basicSalary houseRentAllowance medicalAllowance totalEarnings oneTimeAllowance allowances arrears incomeTax earlierSalaryMonth salaryPercentageCut proration updatedAt')
    .sort({ updatedAt: 1 })
    .lean();
  const settings = await loadPayrollTaxSettings();

  // one payroll per month counts once, even if a month was regenerated (latest kept)
  const byMonth = new Map();
  payrolls.forEach((p) => byMonth.set(`${p.employee}|${p.year}|${p.month}`, p));
  const byEmployee = new Map();
  byMonth.forEach((p) => {
    const id = String(p.employee);
    if (!byEmployee.has(id)) byEmployee.set(id, []);
    byEmployee.get(id).push(p);
  });

  // Cancelled payrolls of months never paid (e.g. a joining month paid later as arrears): the salary
  // that month's payroll recorded caps the arrears' medical exemption (see buildTaxResult)
  const cancelledMatch = { ...monthsFilter, status: 'Cancelled' };
  if (employeeIds) cancelledMatch.employee = { $in: employeeIds };
  const cancelled = await Payroll.find(cancelledMatch).select('employee month year grossSalary').lean();
  const cancelledByEmployee = new Map();
  cancelled.forEach((p) => {
    if (byMonth.has(`${p.employee}|${p.year}|${p.month}`)) return; // month paid by another payroll
    const id = String(p.employee);
    if (!cancelledByEmployee.has(id)) cancelledByEmployee.set(id, []);
    cancelledByEmployee.get(id).push({ month: p.month, gross: Math.round(Number(p.grossSalary) || 0) });
  });

  // Joiners of this FY entered in the system before their joining month's payroll was run, but not paid in it (paid
  // later as arrears): Sidat had that month's salary, so its arrears are exempt up to it. Entered after the run →
  // taxed in full. (Saad 06691 entered 20 November, run 25 November = Sidat 463; Ahsan 06696 entered 1 December in full)
  const entered = await joiningMonthsEnteredBeforeRun({ payrollMonth, payrollYear, employeeIds });
  entered.forEach((rec, id) => {
    if (byMonth.has(`${id}|${rec.year}|${rec.month}`)) return;
    const list = cancelledByEmployee.get(id) || [];
    const recorded = list.find((c) => Number(c.month) === rec.month);
    if (recorded) recorded.entered = true;
    else list.push({ month: rec.month, gross: rec.gross, entered: true });
    cancelledByEmployee.set(id, list);
  });

  const map = new Map();
  byEmployee.forEach((rows, id) => {
    rows.sort((a, b) => (a.year - b.year) || (a.month - b.month));
    const priorMonths = rows.map((p) => paidMonthForTax(p, settings));
    map.set(id, {
      priorFyArrears: Math.round(priorMonths.reduce((sum, m) => sum + m.arrears, 0)),
      priorPaidMonths: priorMonths.length,
      priorMonths,
      cancelledMonths: cancelledByEmployee.get(id) || []
    });
  });
  cancelledByEmployee.forEach((list, id) => {
    if (!map.has(id)) map.set(id, { priorFyArrears: 0, priorPaidMonths: 0, priorMonths: [], cancelledMonths: list });
  });
  return map;
};

/** Context for one employee from a loaded map; no earlier payroll this FY = nothing paid yet */
const taxYearContextFor = (contextByEmployee, employeeId) =>
  contextByEmployee.get(String(employeeId)) || { priorFyArrears: 0, priorPaidMonths: 0, priorMonths: [], cancelledMonths: [] };

/**
 * Normal full-month pay for the rest of the FY — only when this month is reduced (partial-pay days,
 * joining proration), so the reduced month is not annualized. Otherwise {} (this month = normal).
 */
const normalPayForTax = ({ proration, monthlyGross, employee }) => {
  // A one-month allowance change is not the normal pay either — the rest of the FY stays on the master
  if (!proration || !(Number(proration.factor) < 1 || proration.allowanceOverride)) return {};
  return {
    normalGrossSalary: Math.max(0, Number(monthlyGross) || 0),
    normalAllowances: employee?.allowances?.toObject?.() || employee?.allowances || {}
  };
};

/**
 * Tax for an already-generated payroll (edit / recalculation / dry run), with the same rules as generation:
 * a one-month salary cut reduces pay, not tax (worked out on the pay before the cut); a prorated month
 * (partial-pay days, joining) counts at its actual pay with the normal pay for the rest of the FY; and
 * arrears paid earlier this FY stay in the annual figure.
 * @param {object} args.payroll        - Payroll doc / lean object
 * @param {object} args.employee       - Employee (hireDate, appointmentDate, allowances)
 * @param {object} [args.taxYearContext] - { priorFyArrears, priorPaidMonths, priorMonths } preloaded (bulk); loaded when omitted
 */
const calculateTaxForExistingPayroll = async ({ payroll, employee, settings, taxYearContext = null }) => {
  const { grossSalary, allowances, arrears } = payBeforeSalaryCut(payroll);

  let context = taxYearContext;
  if (!context) {
    const empId = payroll.employee?._id || payroll.employee;
    const map = await loadTaxYearContextByEmployee({
      payrollMonth: payroll.month,
      payrollYear: payroll.year,
      employeeIds: [empId]
    });
    context = taxYearContextFor(map, empId);
  }

  // Prorated month: the stored gross is (normal × factor), so the normal gross is gross ÷ factor
  const factor = Number(payroll.proration?.factor);
  const prorated = factor > 0 && factor < 1;
  // One-month allowance change for this payroll month: annualize on the master allowances
  const allowanceOverride = getMonthlyAllowanceOverride(employee, payroll.month, payroll.year);
  const normalPay = prorated || allowanceOverride
    ? normalPayForTax({
      proration: { ...(payroll.proration?.toObject?.() || payroll.proration || { factor: 1 }), allowanceOverride },
      monthlyGross: prorated ? Math.round(grossSalary / factor) : grossSalary,
      employee
    })
    : {};

  return calculatePayrollTaxWithSettings({
    grossSalary,
    allowances,
    arrears,
    employeeId: employee?._id || payroll.employee,
    settings,
    hireDate: employee?.hireDate || employee?.appointmentDate,
    payrollMonth: payroll.month,
    payrollYear: payroll.year,
    ...context,
    ...normalPay
  });
};

/** taxCalculation sub-document as stored on a payroll */
const toStoredTaxCalculation = (taxCalculation) => ({
  mainTax: Math.round(taxCalculation.mainTax),
  arrearsTax: Math.round(taxCalculation.arrearsTax),
  totalTax: Math.round(taxCalculation.totalTax),
  mainTaxableIncome: Math.round(taxCalculation.mainTaxableIncome),
  arrearsTaxableIncome: Math.round(taxCalculation.arrearsTaxableIncome),
  annualTaxableIncome: Math.round(taxCalculation.annualTaxableIncome || 0),
  annualTax: Math.round(taxCalculation.annualTax || 0),
  fyMonths: taxCalculation.fyMonths || 12,
  priorFyArrears: taxCalculation.priorFyArrears || 0,
  normalMonthlyTaxable: taxCalculation.normalMonthlyTaxable || 0,
  usesAllowanceTaxPolicy: taxCalculation.usesAllowanceTaxPolicy
});

const loadPayrollTaxSettings = async () => {
  const doc = await PayrollTaxSettings.getOrCreate();
  return normalizeSettings(doc.toObject());
};

module.exports = {
  ALLOWANCE_TAX_KEYS,
  defaultAllowancePolicies,
  defaultSettings,
  normalizeSettings,
  employeeUsesAllowanceTaxPolicy,
  calculatePayrollTaxWithSettings,
  calculateTaxLegacy,
  loadPayrollTaxSettings,
  loadTaxYearContextByEmployee,
  taxYearContextFor,
  normalPayForTax,
  calculateTaxForExistingPayroll,
  toStoredTaxCalculation
};
