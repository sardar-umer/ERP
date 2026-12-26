const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');

/** Download name: employee ID + _payslip, e.g. 00123_payslip.pdf (same as the client) */
const payslipFileName = (payslip = {}) => {
  const id = String(payslip.employeeId || payslip.employee?.employeeId || '').replace(/[^A-Za-z0-9_-]+/g, '');
  return `${id || 'employee'}_payslip.pdf`;
};

/** Tovus-branded single-page payslip PDF, streamed to res (used by payroll and saved payslips) */
async function generatePayslipPDF(payslip, res) {
  try {
    // Create PDF document - A4 size optimized for single page
    const doc = new PDFDocument({
      size: 'A4',
      // small bottom margin so the footer at the very bottom never starts a second page
      margins: { top: 20, bottom: 4, left: 20, right: 20 }
    });

    // Set response headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payslipFileName(payslip)}"`);

    // Pipe PDF to response
    doc.pipe(res);

    // Optimized helper functions
    const formatCurrency = (amount) => `Rs ${(amount || 0).toLocaleString()}`;
    const numberToWords = (num) => {
      if (num === 0) return 'Zero';
      const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
      const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
      if (num < 10) return ones[num];
      if (num < 20) return teens[num - 10];
      if (num < 100) return tens[Math.floor(num / 10)] + (num % 10 ? ' ' + ones[num % 10] : '');
      if (num < 1000) return ones[Math.floor(num / 100)] + ' Hundred' + (num % 100 ? ' and ' + numberToWords(num % 100) : '');
      if (num < 100000) return numberToWords(Math.floor(num / 1000)) + ' Thousand' + (num % 1000 ? ' ' + numberToWords(num % 1000) : '');
      if (num < 10000000) return numberToWords(Math.floor(num / 100000)) + ' Lakh' + (num % 100000 ? ' ' + numberToWords(num % 100000) : '');
      return numberToWords(Math.floor(num / 10000000)) + ' Crore' + (num % 10000000 ? ' ' + numberToWords(num % 10000000) : '');
    };

    // Tovus-branded single-page layout (same header/footer as other Tovus documents)
    const NAVY = '#10546c';
    const ORANGE = '#da6c20';
    const INK = '#1f2933';
    const MUTED = '#5f6b76';
    const LINE = '#d5dbe1';
    const SOFT = '#f4f7f9';
    const M = 36; // side margin
    const W = doc.page.width;
    const H = doc.page.height;
    const CW = W - M * 2; // content width
    const monthLabel = new Date(payslip.year, payslip.month - 1, 1)
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    // Dynamic earnings array - only include items with values > 0
    const earnings = [];

    // Add basic salary components
    // Display only: Basic + House Rent + Medical shown as one Basic Salary line (stored figures unchanged)
    const shownBasic = (Number(payslip.earnings.basicSalary) || 0) +
      (Number(payslip.earnings.houseRent) || 0) +
      (Number(payslip.earnings.medicalAllowance) || 0);
    if (shownBasic > 0) {
      earnings.push(['Basic Salary', shownBasic]);
    }
    if (payslip.earnings.conveyanceAllowance > 0) {
      earnings.push(['Conveyance Allowance', payslip.earnings.conveyanceAllowance]);
    }
    if (payslip.earnings.vehicleAllowance > 0) {
      earnings.push(['Vehicle Allowance', payslip.earnings.vehicleAllowance]);
    }
    if (payslip.earnings.fuelAllowance > 0) {
      earnings.push(['Fuel Allowance', payslip.earnings.fuelAllowance]);
    }
    if (!payslip.earnings.vehicleAllowance && !payslip.earnings.fuelAllowance && payslip.earnings.vehicleFuelAllowance > 0) {
      earnings.push(['Vehicle & Fuel Allowance', payslip.earnings.vehicleFuelAllowance]);
    }
    if (payslip.earnings.foodAllowance > 0) {
      earnings.push(['Food Allowance', payslip.earnings.foodAllowance]);
    }
    if (payslip.earnings.mobileAllowance > 0) {
      earnings.push(['Mobile Allowance', payslip.earnings.mobileAllowance]);
    }
    if (payslip.earnings.specialAllowance > 0) {
      earnings.push(['Special Allowance', payslip.earnings.specialAllowance]);
    }
    if (payslip.earnings.otherAllowances > 0) {
      earnings.push(['Other Allowances', payslip.earnings.otherAllowances]);
    }
    if (payslip.earnings.overtime > 0) {
      earnings.push(['Overtime', payslip.earnings.overtime]);
    }
    if (payslip.earnings.bonus > 0) {
      earnings.push(['Bonus', payslip.earnings.bonus]);
    }
    if (payslip.earnings.incentives > 0) {
      earnings.push(['Incentives', payslip.earnings.incentives]);
    }
    if (payslip.earnings.arrears > 0) {
      earnings.push(['Arrears', payslip.earnings.arrears]);
    }
    if (payslip.earnings.otherEarnings > 0) {
      earnings.push(['Other Earnings', payslip.earnings.otherEarnings]);
    }
    // One-time special allowance (tax free, this month only)
    if (payslip.earnings.oneTimeAllowance > 0) {
      const why = String(payslip.earnings.oneTimeAllowanceReason || '').trim();
      earnings.push([`Festival Allowance${why ? ` - ${why}` : ''}`.slice(0, 60), payslip.earnings.oneTimeAllowance]);
    }

    // Dynamic deductions array - only include items with values > 0
    const deductions = [];

    if (payslip.deductions.eobi > 0) {
      deductions.push(['EOBI', payslip.deductions.eobi]);
    }
    if (payslip.deductions.incomeTax > 0) {
      deductions.push(['Income Tax', payslip.deductions.incomeTax]);
    }
    if (payslip.deductions.absentDeduction > 0) {
      deductions.push(['Attendance Deduction', payslip.deductions.absentDeduction]);
    }
    if (payslip.deductions.loanDeduction > 0) {
      deductions.push(['Loan Deduction', payslip.deductions.loanDeduction]);
    }
    if (payslip.deductions.advanceDeduction > 0) {
      deductions.push(['Advance Deduction', payslip.deductions.advanceDeduction]);
    }
    if (payslip.deductions.lateDeduction > 0) {
      deductions.push(['Late Deduction', payslip.deductions.lateDeduction]);
    }
    if (payslip.deductions.otherDeductions > 0) {
      deductions.push(['Other Deductions', payslip.deductions.otherDeductions]);
    }


    // ---- Tovus header: logo left, title + number right, navy/orange rule
    const tovusLogo = path.join(__dirname, '../../client/public/images/tovus-erp-logo.png');
    try {
      if (fs.existsSync(tovusLogo)) doc.image(tovusLogo, M, 24, { height: 24 });
    } catch (e) {
      console.log('⚠️ Could not load Tovus logo:', e.message);
    }
    doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY)
      .text('PAY SLIP', M, 24, { width: CW, align: 'right', lineBreak: false });
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED)
      .text(String(payslip.payslipNumber || ''), M, 40, { width: CW, align: 'right', lineBreak: false });
    const ruleY = 54;
    const orangeW = CW * 0.18;
    doc.rect(M, ruleY, CW - orangeW, 1.5).fill(NAVY);
    doc.rect(M + CW - orangeW, ruleY, orangeW, 1.5).fill(ORANGE);

    // ---- Company name
    let y = 68;
    const sgcLogo = path.join(__dirname, '../../client/public/images/sgc-logo.png');
    try {
      if (fs.existsSync(sgcLogo)) doc.image(sgcLogo, M, y - 2, { width: 38, height: 38 });
    } catch (e) {
      console.log('⚠️ Could not load SGC logo:', e.message);
    }
    doc.font('Helvetica-Bold').fontSize(17).fillColor(INK)
      .text('SARDAR GROUP OF COMPANIES', M, y, { width: CW, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor(MUTED)
      .text(`Salary slip for the month of ${monthLabel}`, M, y + 22, { width: CW, align: 'center', lineBreak: false });

    // ---- Employee details (pay period and paid days instead of attendance)
    y = 120;
    const paidDays = Number(payslip.paidDays);
    const daysInMonth = Number(payslip.daysInMonth) || new Date(payslip.year, payslip.month, 0).getDate();
    const paidDaysText = Number.isFinite(paidDays) && payslip.paidDays !== undefined && payslip.paidDays !== null
      ? `${paidDays} of ${daysInMonth} days`
      : `${daysInMonth} of ${daysInMonth} days`;
    const info = [
      ['Employee Name', payslip.employeeName || '—', 'Employee ID', payslip.employeeId || '—'],
      ['Department', payslip.department || '—', 'Designation', payslip.designation || '—'],
      ['Pay Period', monthLabel, 'Paid Days', paidDaysText]
    ];
    const infoRowH = 18;
    const infoH = info.length * infoRowH + 12;
    doc.rect(M, y, CW, infoH).fillAndStroke(SOFT, LINE);
    info.forEach(([l1, v1, l2, v2], i) => {
      const ry = y + 9 + i * infoRowH;
      doc.font('Helvetica').fontSize(8.5).fillColor(MUTED)
        .text(l1, M + 10, ry, { width: 90, lineBreak: false })
        .text(l2, M + CW / 2 + 10, ry, { width: 90, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK)
        .text(String(v1), M + 100, ry - 1, { width: CW / 2 - 110, lineBreak: false, ellipsis: true })
        .text(String(v2), M + CW / 2 + 100, ry - 1, { width: CW / 2 - 110, lineBreak: false, ellipsis: true });
    });
    y += infoH + 16;

    // ---- Earnings | Deductions table
    const half = CW / 2;
    const headH = 20;
    doc.rect(M, y, CW, headH).fill(NAVY);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#ffffff')
      .text('Earnings', M + 10, y + 6, { lineBreak: false })
      .text('Amount', M, y + 6, { width: half - 10, align: 'right', lineBreak: false })
      .text('Deductions', M + half + 10, y + 6, { lineBreak: false })
      .text('Amount', M + half, y + 6, { width: half - 10, align: 'right', lineBreak: false });
    y += headH;
    const rowH = 17;
    const rowCount = Math.max(earnings.length, deductions.length, 1);
    for (let i = 0; i < rowCount; i += 1) {
      const ry = y + i * rowH;
      if (i % 2 === 1) doc.rect(M, ry, CW, rowH).fill(SOFT);
      doc.font('Helvetica').fontSize(9.5).fillColor(INK);
      if (earnings[i]) {
        doc.text(earnings[i][0], M + 10, ry + 5, { width: half - 110, lineBreak: false, ellipsis: true })
          .text(formatCurrency(earnings[i][1]), M, ry + 5, { width: half - 10, align: 'right', lineBreak: false });
      }
      if (deductions[i]) {
        doc.text(deductions[i][0], M + half + 10, ry + 5, { width: half - 110, lineBreak: false, ellipsis: true })
          .text(formatCurrency(deductions[i][1]), M + half, ry + 5, { width: half - 10, align: 'right', lineBreak: false });
      }
    }
    const bodyH = rowCount * rowH;
    // Totals row
    const totY = y + bodyH;
    doc.rect(M, totY, CW, 20).fill('#e8eef2');
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK)
      .text('Total Earnings', M + 10, totY + 6, { lineBreak: false })
      .text(formatCurrency(payslip.totalEarnings), M, totY + 6, { width: half - 10, align: 'right', lineBreak: false })
      .text('Total Deductions', M + half + 10, totY + 6, { lineBreak: false })
      .text(formatCurrency(payslip.totalDeductions), M + half, totY + 6, { width: half - 10, align: 'right', lineBreak: false });
    // Table borders
    doc.lineWidth(0.6).strokeColor(LINE)
      .rect(M, y - headH, CW, headH + bodyH + 20).stroke()
      .moveTo(M + half, y).lineTo(M + half, totY + 20).stroke();
    y = totY + 20 + 14;

    // ---- Net salary band
    doc.rect(M, y, CW, 30).fill(NAVY);
    doc.rect(M + CW - 4, y, 4, 30).fill(ORANGE);
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#ffffff')
      .text('NET SALARY', M + 12, y + 10, { lineBreak: false })
      .text(formatCurrency(payslip.netSalary), M, y + 9, { width: CW - 16, align: 'right', lineBreak: false });
    y += 30 + 8;
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(MUTED)
      .text(`Amount in words: ${numberToWords(Math.round(payslip.netSalary || 0))} Rupees Only`, M, y, { width: CW });
    y = doc.y + 12;

    // ---- Advance salary: how the net is paid (95% early, fuel + 5% with the monthly payroll)
    if (payslip.advanceSplit) {
      const sp = payslip.advanceSplit;
      const fest = Number(sp.oneTimeAllowance) || 0;
      const arr = Number(sp.arrears) || 0;
      const later = (sp.laterAllowances || []).map((a) => a.label.toLowerCase());
      const minus = [sp.fuelHeld > 0 ? 'fuel' : '', ...later, fest > 0 ? 'festival' : '', arr > 0 ? 'arrears' : ''].filter(Boolean);
      const inFull = [arr > 0 ? 'arrears' : '', fest > 0 ? 'festival' : ''].filter(Boolean);
      const rows = [
        [minus.length ? `Salary part (net - ${minus.join(' - ')})` : 'Base (net)', formatCurrency(sp.baseAmount), ''],
        ...(inFull.length ? [['95% of salary part', formatCurrency(Math.floor(((Number(sp.baseAmount) || 0) * 95) / 100)), '']] : []),
        ...(arr > 0 ? [['+ Arrears (in full)', formatCurrency(arr), '']] : []),
        ...(fest > 0 ? [['+ Festival allowance (in full)', formatCurrency(fest), '']] : []),
        [inFull.length ? `Advance (95% + ${inFull.join(' + ')})` : 'Advance (95%)', formatCurrency(sp.advanceAmount), sp.advanceStatus],
        [`Balance (${[sp.fuelHeld > 0 ? 'fuel' : '', ...later, '5%'].filter(Boolean).join(' + ')})`, formatCurrency(sp.heldAmount), sp.balanceStatus]
      ];
      const boldFrom = rows.length - 2;
      const boxH = 16 + rows.length * 14 + 6;
      doc.lineWidth(0.6).rect(M, y, CW, boxH).fillAndStroke(SOFT, LINE);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text('Advance salary — payment split', M + 10, y + 6, { lineBreak: false });
      rows.forEach(([label, amount, status], i) => {
        const ry = y + 20 + i * 14;
        doc.font(i >= boldFrom ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(INK)
          .text(label, M + 10, ry, { width: 200, lineBreak: false })
          .text(amount, M + 210, ry, { width: 100, align: 'right', lineBreak: false });
        const shortStatus = /^held/.test(status || '') ? 'pending' : status;
        if (shortStatus) doc.font('Helvetica').fillColor(MUTED).text(shortStatus, M + 330, ry, { width: CW - 340, lineBreak: false });
      });
      y += boxH + 12;
    }

    // ---- Notes
    if (payslip.remarks) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text('Notes', M, y);
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(String(payslip.remarks), M, y + 12, { width: CW });
      y = doc.y + 10;
    }

    // ---- Signatures (just above the footer)
    const footerTop = H - 46;
    const sigY = footerTop - 52;
    const sigW = (CW - 40) / 3;
    ['Prepared By', 'Approved By', 'Received By'].forEach((label, i) => {
      const sx = M + i * (sigW + 20);
      doc.lineWidth(0.8).strokeColor('#8a959f').moveTo(sx, sigY + 24).lineTo(sx + sigW, sigY + 24).stroke();
      doc.font('Helvetica').fontSize(9).fillColor(MUTED)
        .text(label, sx, sigY + 29, { width: sigW, align: 'center', lineBreak: false });
    });

    // ---- Tovus footer: rule, system line, company, website, page number
    doc.lineWidth(0.6).strokeColor(LINE).moveTo(M, footerTop).lineTo(W - M, footerTop).stroke();
    const printed = new Date().toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    doc.font('Helvetica-Bold').fontSize(8).fillColor(NAVY).text('TOVUS', M, footerTop + 7, { lineBreak: false, continued: true })
      .fillColor(ORANGE).text(' ERP', { lineBreak: false, continued: true })
      .font('Helvetica').fillColor(MUTED)
      .text(`  ·  System-generated document  ·  ${payslip.payslipNumber || ''}  ·  Printed ${printed}`, { lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor(MUTED)
      .text('Sardar Group of Companies', M, footerTop + 19, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(8).fillColor(NAVY)
      .text('www.tovus.net', M, footerTop + 7, { width: CW, align: 'right', lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
      .text('Page 1 of 1', M, footerTop + 19, { width: CW, align: 'right', lineBreak: false });

    // Finalize PDF
    doc.end();

  } catch (error) {
    console.error('❌ Error generating payslip PDF:', error);

    // Check if headers have already been sent
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: 'Failed to generate payslip PDF',
        error: error.message
      });
    } else {
      console.error('❌ Headers already sent, cannot send error response');
    }
  }
}

module.exports = { generatePayslipPDF, payslipFileName };
