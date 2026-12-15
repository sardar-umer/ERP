/**
 * Unit tests for utility bill → Finance posting helpers (no DB).
 */
const assert = require('assert');
const {
  buildUtilityBillLineItems,
  getUtilityBillPostAmount,
  isUtilityBillAuditFinalApproved,
  UTILITY_EXPENSE_ACCOUNT
} = require('../server/utils/utilityBillFinance');

const run = () => {
  assert.strictEqual(UTILITY_EXPENSE_ACCOUNT, '6200');

  assert.strictEqual(isUtilityBillAuditFinalApproved('Approved (from Forwarded to Audit Director)'), true);
  assert.strictEqual(isUtilityBillAuditFinalApproved('Send to Audit'), false);

  const single = {
    utilityType: 'Electricity',
    provider: 'K-Electric',
    site: 'SGCHQ',
    amount: 12500.5
  };
  const singleLines = buildUtilityBillLineItems(single);
  assert.strictEqual(singleLines.length, 1);
  assert.strictEqual(singleLines[0].unitPrice, 12500.5);
  assert.strictEqual(getUtilityBillPostAmount(single), 12500.5);

  const storeBill = {
    utilityType: 'Electricity',
    provider: 'K-Electric',
    amount: 12500.5,
    billLines: [
      {
        itemName: 'Item A',
        amount: 12500.5,
        site: 'Company A',
        location: 'Project A',
        itemCode: 'CodeA',
        meterNumber: 'MeterA'
      }
    ]
  };
  const storeLines = buildUtilityBillLineItems(storeBill);
  assert.strictEqual(storeLines.length, 1);
  assert.strictEqual(storeLines[0].company, 'Company A');
  assert.strictEqual(storeLines[0].project, 'Project A');

  const consolidated = {
    isConsolidated: true,
    utilityType: 'Electricity',
    provider: 'K-Electric',
    amount: 30000,
    consolidatedFrom: [
      { utilityType: 'Electricity', provider: 'K-Electric', site: 'Site A', amount: 10000 },
      { utilityType: 'Gas', provider: 'SSGC', site: 'Site B', amount: 20000 }
    ]
  };
  const consLines = buildUtilityBillLineItems(consolidated);
  assert.strictEqual(consLines.length, 2);
  assert.strictEqual(getUtilityBillPostAmount(consolidated), 30000);

  // Optional store line tax: percent of (qty x rate - discount), or a fixed amount; inside the line amount
  const { lineTax } = require('../server/utils/utilityBillLines');
  assert.deepStrictEqual(lineTax({ includedTaxPercent: 18, includedTaxAmount: 5 }, 950), { includedTaxPercent: 18, includedTaxAmount: 171 });
  assert.deepStrictEqual(lineTax({ includedTaxAmount: 75.5 }, 950), { includedTaxPercent: 0, includedTaxAmount: 75.5 });
  assert.deepStrictEqual(lineTax({}, 950), { includedTaxPercent: 0, includedTaxAmount: 0 });
  const taxed = { billLines: [{ itemName: 'Paper', quantity: 10, unitPrice: 100, discount: 50, includedTaxPercent: 18, includedTaxAmount: 171, amount: 1121 }] };
  assert.strictEqual(getUtilityBillPostAmount(taxed), 1121);
  assert.strictEqual(buildUtilityBillLineItems(taxed)[0].includedTaxAmount, 171);

  // Deductions at payment (Silver Arrows, Nov 2026): 7% WHT on service charges only, whole SST kept back
  const { billDeductions, billDeductionsProblem } = require('../server/utils/utilityBillLines');
  const guardLines = [
    { amount: 3890847, noWithholding: true },
    { amount: 676672.08, includedTaxPercent: 16, includedTaxAmount: 93334.08 }
  ];
  const ded = billDeductions({ withholdingTaxPercent: 7, sstWithheldPercent: 100 }, guardLines);
  assert.strictEqual(ded.withholdingTaxAmount, 40833.66);
  assert.strictEqual(ded.sstWithheldAmount, 93334.08);
  assert.strictEqual(billDeductionsProblem({ billLines: guardLines, amount: 4567519.08, ...ded }), null);
  assert.ok(billDeductionsProblem({ billLines: guardLines, amount: 4567519.08, sstWithheldAmount: 100000 }));

  console.log('utility-bill-finance.test.js: all passed');
};

run();
