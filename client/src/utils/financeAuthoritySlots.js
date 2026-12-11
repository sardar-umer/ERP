/**
 * "Finance Document Approval Authority" rows on vouchers (Voucher view, Vouchers → PO audit view).
 *
 * AVP is hidden for now (Dec 2026): there is no AVP in this chain at the moment. The server never assigns or waits
 * for an AVP on vouchers, so this is display only. Set SHOW_AVP_AUTHORITY to true to show the row again.
 */
export const SHOW_AVP_AUTHORITY = false;

const ALL_FINANCE_AUTHORITY_SLOTS = [
  { key: 'accountsOfficerUser', label: 'Accounts Officer / AM' },
  { key: 'accountsManagerUser', label: 'Sr Manager Accounts' },
  { key: 'financeControllerUser', label: 'GM Finance' },
  { key: 'avpUser', label: 'AVP', hardcodedName: 'Fahad Farid' },
  { key: 'ceoUser', label: 'CEO', hardcodedName: 'Sardar Umer Tanveer' },
  { key: 'presidentUser', label: 'President', hardcodedName: 'Sardar Tanveer Ilyas' }
];

export const FINANCE_AUTHORITY_SLOTS = ALL_FINANCE_AUTHORITY_SLOTS
  .filter((s) => SHOW_AVP_AUTHORITY || s.key !== 'avpUser');
