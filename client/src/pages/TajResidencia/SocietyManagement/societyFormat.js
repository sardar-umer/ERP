// Order dates are calendar days, stored as UTC midnight
export const fmtDay = (d) => (d
  ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—');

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
  return order.paymentPlan ? `${order.paymentPlan} (plan ${order.planCode})` : `Plan ${order.planCode}, no longer in the Taj ERP's list`;
};

export const fmtMoney = (n) => (Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });

/** Whole rupees, as the Taj ERP shows what is payable */
export const fmtRupees = (n) => (Math.round(Number(n)) || 0).toLocaleString('en-PK');
