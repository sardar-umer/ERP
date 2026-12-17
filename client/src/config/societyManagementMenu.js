/**
 * Taj Residencia → Society Management menu, mirrored from the Taj ERP (legacy) Society Management module.
 * One list drives the sidebar, the routes and the page: add a menu here and it appears everywhere.
 *
 * pageId / legacyUrl / legacyOrder: the legacy page it replaces.
 * apiStatus: 'ready' = data available from the Taj ERP API now; 'needs_sp' = Taj ERP still has to expose it.
 * procedure: the Taj ERP stored procedure that returns its data (when ready).
 *
 * NOTE: partial list — the rest follows when the Taj ERP developer sends the full menu document.
 */

export const SOCIETY_BASE_PATH = '/taj-residencia/society-management';
export const SOCIETY_PERMISSION = 'society_management';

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
    procedure: 'SP_CRM_GetCustomerListing'
  },
  {
    key: 'sales-orders',
    name: 'Sales Order',
    pageId: 52,
    legacyUrl: '/SocietyManagement/SalesOrder/Index',
    apiStatus: 'ready'
  }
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
export const societySidebarItems = (items = SOCIETY_MENU, base = SOCIETY_BASE_PATH) => items.map((item) => {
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
