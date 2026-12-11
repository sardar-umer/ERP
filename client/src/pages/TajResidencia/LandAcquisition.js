import React, { lazy, Suspense } from 'react';
import { Box, Typography, Tabs, Tab, Paper, CircularProgress } from '@mui/material';
import {
  Map as MapIcon,
  TableChart as TableChartIcon,
  Description as DescriptionIcon,
  Key as KeyIcon,
  Dashboard as DashboardIcon,
  Assessment as AssessmentIcon,
  SwapHoriz as SwapHorizIcon
} from '@mui/icons-material';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { isRouteAccessible } from '../../utils/permissions';

const LathaMapViewer = lazy(() => import('./LathaMapViewer'));
const MozaViewer = lazy(() => import('./MozaViewer'));
const RegistryViewer = lazy(() => import('./RegistryViewer'));
const PossessionViewer = lazy(() => import('./PossessionViewer'));
const LandAcquisitionDashboard = lazy(() => import('./LandAcquisitionDashboard'));
const LandAcquisitionReports = lazy(() => import('./LandAcquisitionReports'));
const LandExchangeViewer = lazy(() => import('./LandExchangeViewer'));
const LandFinanceReports = lazy(() => import('./LandFinanceReports'));

const BASE_PATH = '/taj-residencia/land-acquisition';
const DASHBOARD_PATH = `${BASE_PATH}/dashboard`;
const MAPS_PATH = `${BASE_PATH}/maps`;
const MOZA_PATH = `${BASE_PATH}/moza`;
const REGISTRY_PATH = `${BASE_PATH}/registry`;
const POSSESSION_PATH = `${BASE_PATH}/possession`;
const EXCHANGE_PATH = `${BASE_PATH}/exchange`;
const REPORTS_PATH = `${BASE_PATH}/reports`;
const FINANCE_REPORTS_PATH = `${REPORTS_PATH}/finance`;

const LandAcquisition = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const isDashboardTab = location.pathname.startsWith(DASHBOARD_PATH);
  const isMapsTab = location.pathname.startsWith(MAPS_PATH);
  const isMozaTab = location.pathname.startsWith(MOZA_PATH);
  const isRegistryTab = location.pathname.startsWith(REGISTRY_PATH);
  const isPossessionTab = location.pathname.startsWith(POSSESSION_PATH);
  const isExchangeTab = location.pathname.startsWith(EXCHANGE_PATH);
  const isReportsTab = location.pathname.startsWith(REPORTS_PATH);
  const isFinanceReports = location.pathname.startsWith(FINANCE_REPORTS_PATH);
  const { user } = useAuth();
  // Finance users / Directors without Taj Residencia access see only Finance Reports (no Land Acquisition tabs)
  const financeReportsOnly = isFinanceReports && !isRouteAccessible(user?.role, DASHBOARD_PATH, user?.subRoles, user?.roleRef, user?.roles);

  if (location.pathname === BASE_PATH) {
    return <Navigate to={DASHBOARD_PATH} replace />;
  }

  if (financeReportsOnly) {
    return (
      <Box sx={{ p: { xs: 2, md: 3 }, width: '100%', maxWidth: '100%', overflowX: 'hidden', boxSizing: 'border-box' }}>
        <Typography variant="h4" component="h1" fontWeight={700} gutterBottom>Land Acquisition</Typography>
        <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', minHeight: 200, alignItems: 'center' }}><CircularProgress /></Box>}>
          <LandFinanceReports />
        </Suspense>
      </Box>
    );
  }

  const tabValue = isReportsTab ? 6 : isExchangeTab ? 5 : isPossessionTab ? 4 : isRegistryTab ? 3 : isMozaTab ? 2 : isMapsTab ? 1 : isDashboardTab ? 0 : false;

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, width: '100%', maxWidth: '100%', overflowX: 'hidden', boxSizing: 'border-box' }}>
      <Box sx={{ mb: 3, minWidth: 0 }}>
        <Typography variant="h4" component="h1" fontWeight={700} gutterBottom>
          Land Acquisition
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Survey maps, moza records, registries, possession, and land registers for Taj Residencia.
        </Typography>
      </Box>

      <Paper
        elevation={0}
        sx={{
          mb: 3,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2
        }}
      >
        <Tabs
          value={tabValue}
          onChange={(_, value) => {
            if (value === 0) navigate(DASHBOARD_PATH);
            if (value === 1) navigate(MAPS_PATH);
            if (value === 2) navigate(MOZA_PATH);
            if (value === 3) navigate(REGISTRY_PATH);
            if (value === 4) navigate(POSSESSION_PATH);
            if (value === 5) navigate(EXCHANGE_PATH);
            if (value === 6) navigate(REPORTS_PATH);
          }}
          sx={{
            px: 1,
            borderBottom: 1,
            borderColor: 'divider',
            minHeight: 48
          }}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab icon={<DashboardIcon fontSize="small" />} iconPosition="start" label="Dashboard" />
          <Tab icon={<MapIcon fontSize="small" />} iconPosition="start" label="Maps" />
          <Tab icon={<TableChartIcon fontSize="small" />} iconPosition="start" label="Moza" />
          <Tab icon={<DescriptionIcon fontSize="small" />} iconPosition="start" label="Registry" />
          <Tab icon={<KeyIcon fontSize="small" />} iconPosition="start" label="Possession" />
          <Tab icon={<SwapHorizIcon fontSize="small" />} iconPosition="start" label="Land Exchange" />
          <Tab icon={<AssessmentIcon fontSize="small" />} iconPosition="start" label="Reports" />
        </Tabs>
      </Paper>

      <Suspense fallback={
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 200 }}>
          <CircularProgress />
        </Box>
      }>
        {isDashboardTab && <LandAcquisitionDashboard />}
        {isMapsTab && <LathaMapViewer />}
        {isMozaTab && <MozaViewer />}
        {isRegistryTab && <RegistryViewer />}
        {isPossessionTab && <PossessionViewer />}
        {isExchangeTab && <LandExchangeViewer />}
        {isReportsTab && (isFinanceReports ? <LandFinanceReports /> : <LandAcquisitionReports />)}
      </Suspense>
    </Box>
  );
};

export default LandAcquisition;
