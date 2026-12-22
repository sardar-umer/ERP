import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Breadcrumbs, Card, CardActionArea, CardContent, Chip, Grid, Link, Paper, Stack, Typography
} from '@mui/material';
import { Apartment as SocietyIcon, ChevronRight as OpenIcon } from '@mui/icons-material';
import {
  SOCIETY_BASE_PATH,
  SOCIETY_MENU,
  findSocietyPage,
  flattenSocietyMenu
} from '../../../config/societyManagementMenu';
import SocietyDashboard from './SocietyDashboard';
import SocietyCustomers from './SocietyCustomers';
import SocietySalesOrders from './SocietySalesOrders';
import SocietySalesOps from './SocietySalesOps';
import SocietyOrderMaster from './SocietyOrderMaster';
import SocietyLiens from './SocietyLiens';
import SocietyRestrictions from './SocietyRestrictions';
import SocietyCreditNotes from './SocietyCreditNotes';
import SocietyForms from './SocietyForms';
import SocietySurcharge from './SocietySurcharge';
import SocietyTransferFees from './SocietyTransferFees';
import SocietyCheckList from './SocietyCheckList';
import SocietyInventory from './SocietyInventory';
import SocietyDues from './SocietyDues';
import SocietyPaymentPlans from './SocietyPaymentPlans';
import SocietyRecords from './SocietyRecords';
import SocietyFinance from './SocietyFinance';
import SocietyLetters from './SocietyLetters';
import SocietyDocuments from './SocietyDocuments';
import SocietyReports from './SocietyReports';
import SocietyReceipts from './SocietyReceipts';
import { MergerApprovePage, MergerCreatePage } from './SocietyMergers';
import { ApprovalAuthoritiesPage, ApprovalStagesPage, ApprovalTypesPage } from './SocietyApprovalSetup';
import { ApprovalDocumentsPage, MyApprovalsPage } from './SocietyApprovalDocuments';
import SocietySpecialTransferCreate from './SocietySpecialTransferCreate';
import {
  BuybackApprovalPage, BuybackCreatePage, BuybackFinancePage, BuybackFinanceSupervisorPage, BuybackHistoryPage,
  CancellationCreatePage, CancellationFinancePage, CancellationFinanceSupervisorPage, CancellationHistoryPage, CancellationSupervisorPage,
  UpgradeCreatePage, UpgradeFinancePage, UpgradeSupervisorPage
} from './SocietyOrderRequests';
import {
  SpecialFinancePage, SpecialFinanceSupervisorPage, SpecialLetterPage, SpecialSupervisorPage,
  TransferAuditPage, TransferCreatePage, TransferTaxPage, TransferFinancePage, TransferFinanceSupervisorPage, TransferLegalPage, TransferSupervisorPage
} from './SocietyTransfers';

// Pages already built in Tovus (the rest show where they come from until they are moved over)
const BUILT_PAGES = {
  [`${SOCIETY_BASE_PATH}/dashboard`]: SocietyDashboard,
  [`${SOCIETY_BASE_PATH}/customers`]: SocietyCustomers,
  [`${SOCIETY_BASE_PATH}/sales-orders`]: SocietySalesOrders,
  [`${SOCIETY_BASE_PATH}/ops/sales-ops`]: SocietySalesOps,
  [`${SOCIETY_BASE_PATH}/ops/order-master`]: SocietyOrderMaster,
  [`${SOCIETY_BASE_PATH}/lien`]: SocietyLiens,
  [`${SOCIETY_BASE_PATH}/plot-restriction`]: SocietyRestrictions,
  [`${SOCIETY_BASE_PATH}/credit-notes`]: SocietyCreditNotes,
  [`${SOCIETY_BASE_PATH}/form-series`]: SocietyForms,
  [`${SOCIETY_BASE_PATH}/surcharge`]: SocietySurcharge,
  [`${SOCIETY_BASE_PATH}/statement-of-dues`]: SocietyDues,
  [`${SOCIETY_BASE_PATH}/payment-plans`]: SocietyPaymentPlans,
  [`${SOCIETY_BASE_PATH}/bank-deposits`]: SocietyReceipts,
  [`${SOCIETY_BASE_PATH}/bank-reconciliation`]: SocietyReceipts,
  [`${SOCIETY_BASE_PATH}/finance-link`]: SocietyFinance,
  [`${SOCIETY_BASE_PATH}/letters`]: SocietyLetters,
  [`${SOCIETY_BASE_PATH}/documents`]: SocietyDocuments,
  [`${SOCIETY_BASE_PATH}/reports`]: SocietyReports,
  [`${SOCIETY_BASE_PATH}/taj-records`]: SocietyRecords,
  [`${SOCIETY_BASE_PATH}/up-downgrade/create`]: UpgradeCreatePage,
  [`${SOCIETY_BASE_PATH}/up-downgrade/supervisor`]: UpgradeSupervisorPage,
  [`${SOCIETY_BASE_PATH}/up-downgrade/finance`]: UpgradeFinancePage,
  [`${SOCIETY_BASE_PATH}/order-merger/create`]: MergerCreatePage,
  [`${SOCIETY_BASE_PATH}/order-merger/approve`]: MergerApprovePage,
  [`${SOCIETY_BASE_PATH}/approval-master/documents`]: ApprovalDocumentsPage,
  [`${SOCIETY_BASE_PATH}/approval-master/stages`]: ApprovalStagesPage,
  [`${SOCIETY_BASE_PATH}/approval-master/types`]: ApprovalTypesPage,
  [`${SOCIETY_BASE_PATH}/approval-master/authorities`]: ApprovalAuthoritiesPage,
  [`${SOCIETY_BASE_PATH}/approval-master/my-approvals`]: MyApprovalsPage,
  [`${SOCIETY_BASE_PATH}/transfer/create`]: TransferCreatePage,
  [`${SOCIETY_BASE_PATH}/transfer/check-list`]: SocietyCheckList,
  [`${SOCIETY_BASE_PATH}/transfer/fee`]: SocietyTransferFees,
  [`${SOCIETY_BASE_PATH}/transfer/supervisor`]: TransferSupervisorPage,
  [`${SOCIETY_BASE_PATH}/transfer/finance`]: TransferFinancePage,
  [`${SOCIETY_BASE_PATH}/transfer/finance-supervisor`]: TransferFinanceSupervisorPage,
  [`${SOCIETY_BASE_PATH}/transfer/legal-supervisor`]: TransferLegalPage,
  [`${SOCIETY_BASE_PATH}/transfer/tax-supervisor`]: TransferTaxPage,
  [`${SOCIETY_BASE_PATH}/transfer/audit-supervisor`]: TransferAuditPage,
  [`${SOCIETY_BASE_PATH}/special-transfer/create`]: SocietySpecialTransferCreate,
  [`${SOCIETY_BASE_PATH}/special-transfer/supervisor`]: SpecialSupervisorPage,
  [`${SOCIETY_BASE_PATH}/special-transfer/finance`]: SpecialFinancePage,
  [`${SOCIETY_BASE_PATH}/special-transfer/finance-supervisor`]: SpecialFinanceSupervisorPage,
  [`${SOCIETY_BASE_PATH}/special-transfer/intimation-letter`]: SpecialLetterPage,
  [`${SOCIETY_BASE_PATH}/buyback/create`]: BuybackCreatePage,
  [`${SOCIETY_BASE_PATH}/buyback/approval-authority-1`]: BuybackApprovalPage,
  [`${SOCIETY_BASE_PATH}/buyback/finance`]: BuybackFinancePage,
  [`${SOCIETY_BASE_PATH}/buyback/finance-supervisor`]: BuybackFinanceSupervisorPage,
  [`${SOCIETY_BASE_PATH}/buyback/history`]: BuybackHistoryPage,
  [`${SOCIETY_BASE_PATH}/cancellation/create`]: CancellationCreatePage,
  [`${SOCIETY_BASE_PATH}/cancellation/supervisor`]: CancellationSupervisorPage,
  [`${SOCIETY_BASE_PATH}/cancellation/finance`]: CancellationFinancePage,
  [`${SOCIETY_BASE_PATH}/cancellation/finance-supervisor`]: CancellationFinanceSupervisorPage,
  [`${SOCIETY_BASE_PATH}/cancellation/history`]: CancellationHistoryPage,
  // One page for all of them: it shows the list its address names
  ...Object.fromEntries(flattenSocietyMenu().filter((p) => p.path.startsWith(`${SOCIETY_BASE_PATH}/inventory/`)).map((p) => [p.path, SocietyInventory]))
};

const STATUS = {
  ready: { label: 'Taj ERP API ready', color: 'success' },
  needs_sp: { label: 'Waiting for Taj ERP API', color: 'warning' }
};

/** One page for every Society Management menu: the section overview, or a page that is being moved over. */
export default function SocietyManagementPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const page = findSocietyPage(pathname);
  const isHome = !page && pathname.replace(/\/+$/, '') === SOCIETY_BASE_PATH;

  // Section pages (Society Management itself, or a menu with submenus): list what is under it
  const children = isHome
    ? flattenSocietyMenu(SOCIETY_MENU).filter((p) => p.trail.length === 1)
    : page?.children?.length
      ? flattenSocietyMenu().filter((p) => p.path.startsWith(`${page.path}/`) && p.trail.length === page.trail.length + 1)
      : [];

  const BuiltPage = page ? BUILT_PAGES[page.path] : null;
  // The dashboard starts straight with its figures, as in the Taj ERP
  const showHeader = BuiltPage !== SocietyDashboard;
  const title = isHome ? 'Society Management' : page?.name || 'Society Management';
  const trail = isHome ? [] : page?.trail || [];

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      {showHeader ? (
        <>
          <Breadcrumbs sx={{ mb: 1 }}>
            <Link underline="hover" color="inherit" sx={{ cursor: 'pointer' }} onClick={() => navigate('/taj-residencia')}>
              Taj Residencia
            </Link>
            <Link underline="hover" color="inherit" sx={{ cursor: 'pointer' }} onClick={() => navigate(SOCIETY_BASE_PATH)}>
              Society Management
            </Link>
            {trail.slice(0, -1).map((t) => <Typography key={t} color="text.secondary">{t}</Typography>)}
            {trail.length ? <Typography color="text.primary">{trail[trail.length - 1]}</Typography> : null}
          </Breadcrumbs>

          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
            <SocietyIcon color="primary" />
            <Typography variant="h5" fontWeight={700}>{title}</Typography>
            {page?.apiStatus && !BuiltPage ? (
              <Chip size="small" label={STATUS[page.apiStatus]?.label || page.apiStatus} color={STATUS[page.apiStatus]?.color || 'default'} />
            ) : null}
          </Stack>
        </>
      ) : null}

      {!page && !isHome ? (
        <Alert severity="warning">This Society Management page does not exist.</Alert>
      ) : null}

      {isHome ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          Society Management is being moved here from the Taj ERP. Data comes through the Taj ERP API first;
          after that, everything runs in Tovus.
        </Alert>
      ) : null}

      {children.length ? (
        <Grid container spacing={2}>
          {children.map((c) => (
            <Grid item xs={12} sm={6} md={4} key={c.path}>
              <Card variant="outlined">
                <CardActionArea onClick={() => navigate(c.path)}>
                  <CardContent>
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                      <Typography fontWeight={600}>{c.name}</Typography>
                      <OpenIcon color="action" />
                    </Stack>
                    {c.children?.length ? (
                      <Typography variant="caption" color="text.secondary">{c.children.length} pages</Typography>
                    ) : c.apiStatus ? (
                      <Chip size="small" sx={{ mt: 1 }} label={STATUS[c.apiStatus]?.label} color={STATUS[c.apiStatus]?.color} variant="outlined" />
                    ) : null}
                  </CardContent>
                </CardActionArea>
              </Card>
            </Grid>
          ))}
        </Grid>
      ) : null}

      {BuiltPage ? <BuiltPage key={page.path} name={page.key} /> : null}

      {page && !page.children?.length && !BuiltPage ? (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography fontWeight={600} gutterBottom>Being moved from the Taj ERP</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {page.apiStatus === 'ready'
              ? 'The Taj ERP already provides this data through its API. This page fills in once the data link and table plan are approved.'
              : 'The Taj ERP developer still has to provide an API for this page. It fills in once that is ready.'}
          </Typography>
          <Stack spacing={0.5}>
            <Typography variant="body2"><b>Taj ERP page:</b> {page.legacyUrl} (page {page.pageId})</Typography>
            {page.procedure ? (
              <Typography variant="body2">
                <b>Data source:</b> {page.procedure}{page.extraProcedures?.length ? `, ${page.extraProcedures.join(', ')}` : ''}
              </Typography>
            ) : null}
          </Stack>
        </Paper>
      ) : null}
    </Box>
  );
}
