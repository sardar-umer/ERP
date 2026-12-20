import { fmtMoney } from './societyFormat';

const rs = (n) => `${n < 0 ? '− ' : ''}Rs ${fmtMoney(Math.abs(n))}`;
export const plotText = (p) => [p.sector, p.size, p.plotNumber && `plot ${p.plotNumber}`].filter(Boolean).join(', ') || '—';
export const directionText = (c) => (c.direction === 'upgrade' ? 'Upgrade' : 'Downgrade');

/** An upgrade or downgrade as [label, value] lines, for the windows and the print */
export const changeLines = (c) => (c ? [
  ['Request', directionText(c)],
  ['Present plot', `${plotText(c.from)} (${rs(c.from.price)})`],
  ['New plot', `${plotText(c.to)} (${rs(c.to.price)})`],
  ['Price difference', rs(c.difference)],
  ['Charges', rs(c.charges)],
  ['Paid towards the plot', rs(c.paid)],
  c.balance < 0 ? ['To give back to the customer', rs(-c.balance)] : ['Balance on the new plot', rs(c.balance)]
] : []);
