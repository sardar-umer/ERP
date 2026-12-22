/**
 * Taj Residencia → Society Management menu, mirrored from the Taj ERP (legacy) Society Management module.
 * One list drives the sidebar, the routes and the page: add a menu here and it appears everywhere.
 *
 * pageId / legacyUrl / legacyOrder: the legacy page it replaces.
 * apiStatus: 'ready' = data available from the Taj ERP API now; 'needs_sp' = Taj ERP still has to expose it.
 * procedure: the Taj ERP stored procedure that returns its data (when ready).
 *
 * Source: Taj ERP developer's menu manifest (17 Dec 2026). That file was cut off inside Transfer → Audit Supervisor:
 * menus after Transfer follow when the complete file arrives.
 * parameters: the procedure's default parameters (as sent). Never send a 'db' field: the Taj API routes it itself.
 */

export const SOCIETY_BASE_PATH = '/taj-residencia/society-management';
export const SOCIETY_PERMISSION = 'society_management';

// SP_CRM_GetTransferListingGlobal answers only with both dates given (tested 19 Dec 2026). Each Transfer step lists the requests that reached it (earlier approvals done)
const TRANSFER_FILTER = {
  OrderCode: '',
  CustomerName: '',
  TransferTypeID: 0,
  FromCreatedDate: null,
  ToCreatedDate: null,
  RecordsToShow: 100,
  IsActive: true
};

export const SOCIETY_MENU = [
  {
    key: 'dashboard',
    name: 'Dashboard',
    pageId: 51,
    legacyUrl: '/SocietyManagement/Dashboard/Index',
    apiStatus: 'ready',
    procedure: 'SP_InventoryDashBoardStats',
    extraProcedures: ['SP_TotalPlot']
  },
  {
    key: 'app',
    name: 'App Management',
    hidden: true, // not in the sidebar or on the overview page for now: remove this line to show it again
    pageId: 341,
    legacyUrl: '#',
    children: [
      { key: 'dashboard', name: 'Dashboard', pageId: 345, legacyUrl: '/SocietyManagement/APP/Dashboard', apiStatus: 'needs_sp' },
      { key: 'signup-requests', name: 'Signup Requests', pageId: 342, legacyUrl: '/SocietyManagement/App/SignupRequest', apiStatus: 'needs_sp' },
      {
        key: 'category-requests',
        name: 'Category Requests',
        pageId: 343,
        legacyUrl: '/SocietyManagement/App/CategoryRequests',
        apiStatus: 'ready',
        procedure: 'SP_APP_GetCategoryRequests'
      },
      { key: 'story-board', name: 'Story Board', pageId: 344, legacyUrl: '/SocietyManagement/App/StoryBoard', apiStatus: 'needs_sp' }
    ]
  },
  {
    key: 'customers',
    name: 'Customer',
    pageId: 146,
    legacyUrl: '/SocietyManagement/Customer/Index',
    apiStatus: 'ready',
    procedure: 'SP_CRM_GetCustomerListing',
    parameters: {
      CustomerCode: '',
      CustomerName: '',
      CustomerCNIC: '',
      CustomerMobileNumber: '',
      RowsToFetch: 100,
      CustomerEmail: '',
      LoginFilter: '0', // '0' = everyone; an empty value returns nothing
      TagToFetch: '1'
    }
  },
  {
    key: 'sales-orders',
    name: 'Sales Order',
    pageId: 52,
    legacyUrl: '/SocietyManagement/SalesOrder/Index',
    apiStatus: 'ready',
    procedure: 'SP_CRM_GetOrdersList',
    parameters: { OrderCode: '', CustomerName: '', CNIC: '', CustomerID: 0, PlotCode: '', StatusID: 0, AgentID: 0, NoOfReccords: 100, MyUserID: 1 },
    extraProcedures: ['SP_CRM_GetOrderDetails', 'SP_CRM_GetOrderInstallment', 'SP_CRM_GetInstallmentPayments', 'SP_CRM_GetOrderStatusListing']
  },
  {
    key: 'audit',
    name: 'Audit Master',
    pageId: 155,
    legacyUrl: '#',
    children: [
      { key: 'sales-orders', name: 'Sales Order', pageId: 156, legacyUrl: '/SocietyManagement/Audit/SalesOrder', apiStatus: 'needs_sp' }
    ]
  },
  {
    key: 'recovery',
    name: 'Recovery Management',
    hidden: true, // not in the sidebar or on the overview page for now: remove this line to show it again
    pageId: 53,
    legacyUrl: '#',
    children: [
      {
        key: 'assignments',
        name: 'Recovery Assignments',
        pageId: 198,
        legacyUrl: '/SocietyManagement/RecoveryManagement/Assignments',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetOrdersListForRecovery',
        extraProcedures: ['SP_CRM_RecoveryAgentList']
      },
      { key: 'listings', name: 'Listings', pageId: 199, legacyUrl: '/SocietyManagement/RecoveryManagement/Listings', apiStatus: 'ready', procedure: 'SP_GET_REOVEY_LISTING' },
      { key: 'completed', name: 'Completed Tasks', pageId: 200, legacyUrl: '/SocietyManagement/RecoveryManagement/Completed', apiStatus: 'ready', procedure: 'SP_CRM_GetRecoveryActivity' },
      {
        key: 'dashboard',
        name: 'Dashboard',
        pageId: 54,
        legacyUrl: '/SocietyManagement/RecoveryManagement/Dashboard',
        apiStatus: 'ready',
        procedure: 'SP_CRM_RecoveryDashboardGetActivity',
        extraProcedures: ['SP_CRM_RecoveryGetBarChartStats', 'sp_CRM_RecoveryAgentActivityCount']
      },
      {
        key: 'logs-upload',
        name: 'Recovery Logs Upload',
        pageId: 55,
        legacyUrl: '/SocietyManagement/RecoveryManagement/Index',
        apiStatus: 'ready',
        // File upload, not a procedure
        upload: '/api/v1/files/default.aspx?action=upload'
      },
      {
        key: 'letters',
        name: 'Recovery Letters',
        pageId: 204,
        legacyUrl: '/SocietyManagement/RecoveryManagement/Latters',
        apiStatus: 'ready',
        procedure: 'SP_RPT_CustomerAccountStatement_For_Recovery',
        parameters: { OrderCode: 0 }
      }
    ]
  },
  { key: 'surcharge', name: 'Surcharge', pageId: 201, legacyUrl: '/SocietyManagement/Surcharge/Index', apiStatus: 'ready', procedure: 'SP_CRM_GetOrderInstallment' }, // calculated in Tovus; no API for saving
  {
    key: 'ops',
    name: 'Ops',
    pageId: 157,
    legacyUrl: '#',
    children: [
      { key: 'order-master', name: 'Order Master', pageId: 386, legacyUrl: '/SocietyManagement/OrderEdit/Index', apiStatus: 'ready', procedure: 'SP_CRM_GetOrderDetails' }, // changed in Tovus from the switch-over on
      { key: 'sales-ops', name: 'Sales Ops', pageId: 387, legacyUrl: '/SocietyManagement/SalesOps/Index', apiStatus: 'ready', procedure: 'SP_CRM_GetOrderDetails' } // joint owners: no API yet
    ]
  },
  { key: 'lien', name: 'Lien Marking', pageId: 202, legacyUrl: '/SocietyManagement/Lien/Index', apiStatus: 'ready', procedure: 'SP_CRM_GetLienOrdersList' },
  // In the Taj ERP: a page of its own, not on its menu
  { key: 'plot-restriction', name: 'Plot Restriction' },
  { key: 'credit-notes', name: 'Credit Notes' },
  { key: 'form-series', name: 'Form Series' },
  {
    key: 'transfer',
    name: 'Transfer',
    pageId: 56,
    legacyUrl: '#',
    children: [
      {
        key: 'create',
        name: 'Create',
        pageId: 57,
        legacyUrl: '/SocietyManagement/Transfer/Index',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { ...TRANSFER_FILTER, IsApprovedByRequestCreator: false, IsApprovedByTransferSupervisor: false, IsApprovedByAccount: false, IsApprovedByAccountSupervisor: false },
        extraProcedures: ['SP_CRM_SearchOrderForTransferRequest', 'SP_GetTransferRequestDetails', 'SP_CRM_GetTransferTypeDetails']
      },
      {
        key: 'supervisor',
        name: 'Transfer Supervisor',
        pageId: 58,
        legacyUrl: '/SocietyManagement/Transfer/TranferRequestApproval',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { ...TRANSFER_FILTER, IsApprovedByRequestCreator: true, IsApprovedByTransferSupervisor: false, IsApprovedByAccount: false, IsApprovedByAccountSupervisor: false }
      },
      { key: 'check-list', name: 'Check List', pageId: 113, legacyUrl: '/SocietyManagement/Transfer/TransferCheckList' },
      {
        key: 'finance',
        name: 'Finance',
        pageId: 59,
        legacyUrl: '/SocietyManagement/Transfer/TransferListing',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { ...TRANSFER_FILTER, IsApprovedByRequestCreator: true, IsApprovedByTransferSupervisor: true, IsApprovedByAccount: false, IsApprovedByAccountSupervisor: false }
      },
      {
        key: 'finance-supervisor',
        name: 'Finance Supervisor',
        pageId: 60,
        legacyUrl: '/SocietyManagement/Transfer/TransferAccountApproval',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { ...TRANSFER_FILTER, IsApprovedByRequestCreator: true, IsApprovedByTransferSupervisor: true, IsApprovedByAccount: true, IsApprovedByAccountSupervisor: false }
      },
      {
        key: 'fee',
        name: 'Transfer Fee',
        pageId: 114,
        legacyUrl: '/SocietyManagement/Transfer/TransferFee',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferFeeListing',
        parameters: { ProductName: '20x40', ItemTypeID: 1 } // one exact size and plot type (1 residential, 2 commercial) at a time
      },
      {
        key: 'legal-supervisor',
        name: 'Legal Supervisor',
        pageId: 337,
        legacyUrl: '/SocietyManagement/Transfer/TransferLegalApproval',
        apiStatus: 'ready',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { ...TRANSFER_FILTER, IsApprovedByRequestCreator: true, IsApprovedByTransferSupervisor: true, IsApprovedByAccount: true, IsApprovedByAccountSupervisor: true }
      },
      {
        key: 'tax-supervisor',
        name: 'Tax Supervisor',
        pageId: 338,
        legacyUrl: '/SocietyManagement/Transfer/TransferTaxApproval',
        apiStatus: 'needs_sp',
        procedure: 'SP_CRM_GetTransferListingGlobal',
        parameters: { RecordsToShow: 100, IsActive: true }
      },
      {
        key: 'audit-supervisor',
        name: 'Audit Supervisor',
        pageId: 339,
        legacyUrl: '/SocietyManagement/Transfer/TransferAuditApproval',
        apiStatus: 'needs_sp',
        procedure: 'SP_CRM_GetTransferListingGlobal'
        // Its filters were cut off in the file the Taj ERP developer sent
      }
    ]
  },
  {
    // Not in the developer's file: built from screenshots. Same transfers as above, only those marked special.
    key: 'special-transfer',
    name: 'Special Transfer',
    children: [
      { key: 'create', name: 'Create', apiStatus: 'ready' },
      { key: 'supervisor', name: 'Transfer Supervisor', apiStatus: 'ready' },
      { key: 'finance', name: 'Finance', apiStatus: 'ready' },
      { key: 'finance-supervisor', name: 'Finance Supervisor', apiStatus: 'ready' },
      { key: 'intimation-letter', name: 'Intimation Letter', apiStatus: 'ready' }
    ]
  },
  {
    // Requests and approvals are kept in Tovus: the Taj ERP's API only says which orders are in buyback
    key: 'buyback',
    name: 'Buyback',
    children: [
      { key: 'create', name: 'Create' },
      { key: 'approval-authority-1', name: 'Approval Authority 1' },
      { key: 'finance', name: 'Pending From Finance' },
      { key: 'finance-supervisor', name: 'Pending From Finance Supervisor' },
      { key: 'history', name: 'History' }
    ]
  },
  {
    // Works like Buyback
    key: 'cancellation',
    name: 'Cancellation',
    children: [
      { key: 'create', name: 'Cancellation' },
      { key: 'supervisor', name: 'Pending From Transfer Supervisor' },
      { key: 'finance', name: 'Pending From Finance' },
      { key: 'finance-supervisor', name: 'Pending From Finance Supervisor' },
      { key: 'history', name: 'Cancellation History' }
    ]
  },
  {
    // Until the switch-over view only, worked out from the copied sales orders; kept in Tovus after it
    key: 'inventory',
    name: 'Inventory',
    children: [
      { key: 'sectors', name: 'Sectors' },
      { key: 'streets', name: 'Streets' },
      { key: 'categories', name: 'Category' },
      { key: 'plot-types', name: 'Plot Types' },
      { key: 'pricing', name: 'Pricing' },
      { key: 'map-plots', name: 'On Map Plots' },
      { key: 'allotment', name: 'Plot Allotment' },
      { key: 'plot-status', name: 'Plot Status' }
    ]
  },
  {
    // Requests and approvals are kept in Tovus, with the merged orders of the Taj ERP
    key: 'order-merger',
    name: 'Order Merger',
    children: [
      { key: 'create', name: 'Create' },
      { key: 'approve', name: 'Approve Request' }
    ]
  },
  // Kept in Tovus; it starts with all plans of the Taj ERP
  { key: 'payment-plans', name: 'Payment Plan' },
  {
    // Own design: the Taj ERP's pages were empty and its API has nothing for it
    key: 'up-downgrade',
    name: 'UP/Downgrade',
    children: [
      { key: 'create', name: 'Create' },
      { key: 'supervisor', name: 'Transfer Supervisor' },
      { key: 'finance', name: 'Finance Listing' }
    ]
  },
  {
    // Kept in Tovus; it starts with the authorities and stages the Taj ERP had in December 2026
    key: 'approval-master',
    name: 'Approval Master',
    children: [
      { key: 'documents', name: 'Documents' },
      { key: 'stages', name: 'Approval Stages' },
      { key: 'types', name: 'Approval Type' },
      { key: 'authorities', name: 'Approval Authorities' },
      { key: 'my-approvals', name: 'My Approvals' }
    ]
  },
  // In the Taj ERP: Finance Management → Bank Deposits
  { key: 'bank-deposits', name: 'Bank Deposits' },
  // ... and Finance Management → Bank Reconcilation
  { key: 'bank-reconciliation', name: 'Bank Reconciliation' },
  { key: 'finance-link', name: 'Finance Link' }, // not in the Taj ERP: the society's money in Tovus Finance
  // Last in the Taj ERP's menu too. Worked out in Tovus from the copied installments
  { key: 'statement-of-dues', name: 'Statement of Dues' },
  // In the Taj ERP: buttons on the sales order, its document manager and its report page
  { key: 'letters', name: 'Letters' },
  { key: 'documents', name: 'Documents' },
  { key: 'reports', name: 'Reports' },
  // Not a Taj ERP menu: everything its databases held on the day of the backup, view only
  { key: 'taj-records', name: 'Taj Records' }
  // The file ends here (cut off inside Transfer → Audit Supervisor): menus after Transfer follow in the full file
];

/** Every page with its full path, e.g. { path: '/taj-residencia/society-management/app/signup-requests', ... } */
export const flattenSocietyMenu = (items = SOCIETY_MENU, base = SOCIETY_BASE_PATH, parents = []) => items.flatMap((item) => {
  const path = `${base}/${item.key}`;
  const node = { ...item, path, trail: [...parents, item.name] };
  return item.children?.length
    ? [node, ...flattenSocietyMenu(item.children, path, node.trail)]
    : [node];
});

/** Sidebar entries in the shape permissions.js uses ({ name, path, subItems }) */
export const societySidebarItems = (items = SOCIETY_MENU, base = SOCIETY_BASE_PATH) => items.filter((item) => !item.hidden).map((item) => {
  const path = `${base}/${item.key}`;
  return item.children?.length
    ? { name: item.name, path, subItems: societySidebarItems(item.children, path) }
    : { name: item.name, path };
});

/** path → permission key, for the permission path maps */
export const societyPermissionPaths = () => {
  const map = { [SOCIETY_BASE_PATH]: SOCIETY_PERMISSION };
  flattenSocietyMenu().forEach((p) => { map[p.path] = SOCIETY_PERMISSION; });
  return map;
};

export const findSocietyPage = (pathname) => {
  const clean = String(pathname || '').replace(/\/+$/, '');
  return flattenSocietyMenu().find((p) => p.path === clean) || null;
};
