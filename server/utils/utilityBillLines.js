const UtilityStoreItem = require('../models/hr/UtilityStoreItem');
const Account = require('../models/finance/Account');
const Supplier = require('../models/hr/Supplier');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Optional tax of one line: a percent of the value after discount, or a fixed PKR amount.
 * A percent wins when both are sent, so the amount is always worked out here.
 */
const lineTax = (raw, taxableValue) => {
  const base = Math.max(0, round2(taxableValue));
  const includedTaxPercent = base > 0 ? Math.min(100, Math.max(0, Number(raw.includedTaxPercent) || 0)) : 0;
  const includedTaxAmount = includedTaxPercent > 0
    ? round2((base * includedTaxPercent) / 100)
    : (base > 0 ? Math.max(0, round2(raw.includedTaxAmount)) : 0);
  return { includedTaxPercent, includedTaxAmount };
};

/**
 * Deductions at payment. Withholding tax: percent of the rows' value before tax (rows marked noWithholding left
 * out), or a fixed amount. SST withheld: percent of the bill's tax, or a fixed amount. A percent wins over an amount.
 */
const billDeductions = (raw = {}, lines = []) => {
  const net = (l) => round2((Number(l.amount) || 0) - (Number(l.includedTaxAmount) || 0));
  const whtBase = round2(lines.filter((l) => !l.noWithholding).reduce((s, l) => s + net(l), 0));
  const taxTotal = round2(lines.reduce((s, l) => s + (Number(l.includedTaxAmount) || 0), 0));
  const one = (percentIn, amountIn, base) => {
    const percent = Math.min(100, Math.max(0, Number(percentIn) || 0));
    return { percent, amount: percent > 0 ? round2((base * percent) / 100) : Math.max(0, round2(amountIn)) };
  };
  const wht = one(raw.withholdingTaxPercent, raw.withholdingTaxAmount, whtBase);
  const sst = one(raw.sstWithheldPercent, raw.sstWithheldAmount, taxTotal);
  return {
    whtBase,
    taxTotal,
    withholdingTaxPercent: wht.percent,
    withholdingTaxAmount: wht.amount,
    sstWithheldPercent: sst.percent,
    sstWithheldAmount: sst.amount
  };
};

/** Why the deductions on a bill payload cannot be saved, or null */
const billDeductionsProblem = (billData = {}) => {
  const lines = Array.isArray(billData.billLines) ? billData.billLines : [];
  if (!lines.length) return null;
  const d = billDeductions(billData, lines);
  if (d.sstWithheldAmount > d.taxTotal + 0.009) return 'SST withheld cannot be more than the tax on the bill';
  if (d.withholdingTaxAmount > d.whtBase + 0.009) return 'Withholding tax cannot be more than the items it is worked out on';
  const total = round2(d.withholdingTaxAmount + d.sstWithheldAmount);
  if (total > 0 && total >= round2(billData.amount)) return 'Deductions must be less than the bill total';
  return null;
};

/**
 * Normalize billLines from request + compute header amount/provider.
 */
const applyBillLinesToPayload = async (billData) => {
  let lines = billData.billLines;
  if (typeof lines === 'string') {
    try {
      lines = JSON.parse(lines);
    } catch {
      lines = [];
    }
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    delete billData.billLines;
    billData.useCentralizedStore = false;
    return billData;
  }

  const normalized = [];
  const formRows = []; // the row on the form each kept line came from
  for (const [formRow, raw] of lines.entries()) {
    const quantity = raw.quantity !== undefined && raw.quantity !== null && raw.quantity !== ''
      ? Math.max(Number(raw.quantity), 0)
      : 1;
    const unitPrice = raw.unitPrice !== undefined && raw.unitPrice !== null && raw.unitPrice !== ''
      ? round2(raw.unitPrice)
      : null;
    const discount = Math.max(0, round2(raw.discount));
    const { includedTaxPercent, includedTaxAmount } = lineTax(
      raw,
      unitPrice != null ? quantity * unitPrice - discount : round2(raw.amount) - round2(raw.includedTaxAmount)
    );
    let amt = round2(raw.amount);
    if (unitPrice != null) {
      amt = round2(Math.max(0, round2(quantity * unitPrice - discount)) + includedTaxAmount);
    }
    if (amt <= 0) continue;

    let lineDue = null;
    if (raw.dueDate) {
      const d = new Date(raw.dueDate);
      if (!Number.isNaN(d.getTime())) lineDue = d;
    }

    let storeItem = null;
    if (raw.storeItem) {
      storeItem = await UtilityStoreItem.findById(raw.storeItem)
        .populate('expenseAccount', 'accountNumber name');
    }

    let expenseAccount = raw.expenseAccount || storeItem?.expenseAccount?._id || storeItem?.expenseAccount;
    let expenseAccountNumber = raw.expenseAccountNumber || storeItem?.expenseAccount?.accountNumber || '';
    if (expenseAccount && !expenseAccountNumber) {
      const acc = await Account.findById(expenseAccount).select('accountNumber').lean();
      expenseAccountNumber = acc?.accountNumber || '';
    }

    const attachmentUrl = typeof raw.attachmentUrl === 'string' ? raw.attachmentUrl.trim() : '';
    let attachmentUrls = Array.isArray(raw.attachmentUrls)
      ? raw.attachmentUrls.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean)
      : [];
    if (!attachmentUrls.length && attachmentUrl) attachmentUrls = [attachmentUrl];
    const primaryAttachmentUrl = attachmentUrls[0] || attachmentUrl;
    const itemCode = String(storeItem?.code || raw.itemCode || '').trim();
    const duePaymentAmount = round2(raw.duePaymentAmount);
    const resolvedUnitPrice = unitPrice != null
      ? unitPrice
      : (quantity ? round2((amt - includedTaxAmount + discount) / quantity) : amt);

    formRows.push(formRow);
    normalized.push({
      storeItem: storeItem?._id || raw.storeItem || null,
      itemCode,
      itemName: (raw.itemName || storeItem?.name || 'Item').trim(),
      description: (raw.description || storeItem?.description || '').trim(),
      utilityType: raw.utilityType || storeItem?.utilityType || billData.utilityType || 'Other',
      meterNumber: String(raw.meterNumber ?? storeItem?.meterNumber ?? '').trim(),
      location: raw.location || storeItem?.location || '',
      site: raw.site || storeItem?.site || billData.site || '',
      amount: amt,
      quantity,
      unitPrice: resolvedUnitPrice,
      discount,
      includedTaxPercent,
      includedTaxAmount,
      noWithholding: raw.noWithholding === true,
      expenseAccount: expenseAccount || null,
      expenseAccountNumber,
      // Store cost center of this row (centralized store bills)
      costCenter: require('./storeBillLineCostCenters').cleanId(raw.costCenter),
      duePaymentAmount: duePaymentAmount > 0 ? duePaymentAmount : 0,
      ...(lineDue ? { dueDate: lineDue } : {}),
      ...(primaryAttachmentUrl || attachmentUrls.length
        ? {
          attachmentUrl: primaryAttachmentUrl,
          attachmentUrls
        }
        : {})
    });
  }

  if (!normalized.length) {
    delete billData.billLines;
    billData.useCentralizedStore = false;
    return billData;
  }

  Object.defineProperty(normalized, 'formRows', { value: formRows }); // for the attachments, never saved
  billData.billLines = normalized;
  billData.useCentralizedStore = true;
  billData.amount = round2(normalized.reduce((s, l) => s + l.amount, 0));
  billData.grandTotal = billData.amount;
  const { whtBase, taxTotal, ...deductions } = billDeductions(billData, normalized);
  Object.assign(billData, deductions);
  billData.balanceAmount = Math.max(billData.amount - (Number(billData.lastMonthAmount) || 0), 0);
  // Scheduled payment total — independent of bill.amount
  billData.duePaymentAmount = round2(normalized.reduce((s, l) => s + (Number(l.duePaymentAmount) || 0), 0));

  // Ensure header due date exists (required on UtilityBill)
  const hasHeaderDue = billData.dueDate && !Number.isNaN(new Date(billData.dueDate).getTime());
  if (!hasHeaderDue) {
    const lineDues = normalized
      .map((l) => (l.dueDate ? new Date(l.dueDate) : null))
      .filter((d) => d && !Number.isNaN(d.getTime()));
    if (lineDues.length) {
      billData.dueDate = new Date(Math.max(...lineDues.map((d) => d.getTime())));
    } else {
      const due = new Date();
      due.setDate(due.getDate() + 30);
      billData.dueDate = due;
    }
  }
  if (!billData.billDate || Number.isNaN(new Date(billData.billDate).getTime())) {
    billData.billDate = new Date();
  }

  const explicitProvider = String(billData.provider || '').trim();

  if (billData.payeeEmployee) {
    const Employee = require('../models/hr/Employee');
    const emp = await Employee.findById(billData.payeeEmployee)
      .select('firstName lastName employeeId')
      .lean();
    if (emp && !explicitProvider) {
      const name = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim() || emp.employeeId || '';
      if (name) billData.provider = name;
    }
    billData.vendorId = null;
  } else if (billData.vendorId) {
    const vendor = await Supplier.findById(billData.vendorId).select('name').lean();
    if (vendor?.name && !explicitProvider) billData.provider = vendor.name;
    billData.payeeEmployee = null;
  }

  if (!billData.utilityType && normalized[0]) {
    billData.utilityType = normalized[0].utilityType;
  }

  return billData;
};

module.exports = { applyBillLinesToPayload, billDeductions, billDeductionsProblem, lineTax, round2 };
