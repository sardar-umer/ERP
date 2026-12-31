// Order dates are calendar days, stored as UTC midnight
export const fmtDay = (d) => (d
  ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—');

/** "Dec 15, 2026" in Pakistan, as on the Taj ERP's Form Series page; '' without a date */
export const formDay = (d) => (d ? new Date(d).toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '');

export const fmtDateTime = (d) => (d
  ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—');

export const orderStatusColor = (status) => {
  const s = String(status || '').toLowerCase();
  if (s === 'posted') return 'success';
  if (/cancel|refund|restriction|not transferable/.test(s)) return 'error';
  if (/pending|progress/.test(s)) return 'warning';
  return 'default';
};

/** "4-Year (plan 29)" */
export const planText = (order) => {
  if (!order?.planCode) return order?.paymentPlan || '';
  return order.paymentPlan ? `${order.paymentPlan} (plan ${order.planCode})` : `Plan ${order.planCode}, not in the list of plans`;
};

export const fmtMoney = (n) => (Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });

/** Whole rupees, as the Taj ERP shows what is payable */
export const fmtRupees = (n) => (Math.round(Number(n)) || 0).toLocaleString('en-PK');
