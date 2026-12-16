/** Paid amounts, statuses and balance of a land purchase (shared by the land routes and the Finance land payments). */

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

const startOfDay = (value) => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
};

const resolveInstallmentStatus = (installment) => {
  const amount = roundMoney(installment.amount);
  const paid = roundMoney(installment.paidAmount);
  if (paid >= amount && amount > 0) return 'Paid';
  if (paid > 0) return 'Partial';
  if (installment.dueDate && startOfDay(installment.dueDate) < startOfDay(new Date())) return 'Overdue';
  return 'Pending';
};

const syncInstallment = (installment) => {
  installment.paidAmount = roundMoney(installment.paidAmount);
  installment.amount = roundMoney(installment.amount);
  installment.status = resolveInstallmentStatus(installment);
  if (installment.status === 'Paid' && !installment.paymentDate) {
    installment.paymentDate = new Date();
  }
  return installment;
};

const sumInstallmentPaid = (installments = []) =>
  installments.reduce((sum, inst) => sum + roundMoney(inst.paidAmount), 0);

const syncPurchasePaymentBalances = (purchase) => {
  (purchase.installments || []).forEach(syncInstallment);
  const tokenAmount = roundMoney(purchase.tokenAmount);
  const installmentPaid = sumInstallmentPaid(purchase.installments);
  purchase.balanceAmount = Math.max(
    0,
    roundMoney((purchase.agreedAmount || 0) - tokenAmount - installmentPaid)
  );
};

const syncTransferPaymentStatus = (transfer) => {
  const rows = transfer.transferPayments || [];
  const paid = rows.filter((r) => r.status === 'Paid').length;
  if (rows.length && paid === rows.length) transfer.paymentStatus = 'Paid';
  else transfer.paymentStatus = paid ? 'Partial Paid' : 'Pending';
};

module.exports = { roundMoney, syncInstallment, syncPurchasePaymentBalances, syncTransferPaymentStatus };
