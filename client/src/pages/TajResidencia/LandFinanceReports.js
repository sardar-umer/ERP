import React, { useState } from 'react';
import { Box, Button, Paper, Typography } from '@mui/material';
import LandPurchaseDetailReport from './LandPurchaseDetailReport';

/**
 * Land Acquisition → Reports → Finance Reports.
 * Money side of land acquisition; more finance reports can be added as buttons here.
 */
const FINANCE_REPORTS = [
  { key: 'purchase-detail', label: 'Land Purchase Detail Report', Component: LandPurchaseDetailReport }
];

const LandFinanceReports = () => {
  const [reportKey, setReportKey] = useState(FINANCE_REPORTS[0].key);
  const current = FINANCE_REPORTS.find((r) => r.key === reportKey) || FINANCE_REPORTS[0];
  const { Component } = current;

  return (
    <Box>
      <Box sx={{ mb: 3 }}>
        <Typography variant="h5" fontWeight={700} gutterBottom>
          Finance Reports
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Land purchase payments and amounts for Taj Residencia land acquisition.
        </Typography>
      </Box>

      <Paper
        elevation={0}
        sx={{ p: 0.5, mb: 3, bgcolor: 'grey.100', borderRadius: 2, display: 'inline-flex', flexWrap: 'wrap', gap: 1 }}
      >
        {FINANCE_REPORTS.map((r) => (
          <Button
            key={r.key}
            variant={reportKey === r.key ? 'contained' : 'text'}
            color="primary"
            onClick={() => setReportKey(r.key)}
            sx={{ borderRadius: 1.5, px: 2.5, fontWeight: 700 }}
          >
            {r.label}
          </Button>
        ))}
      </Paper>

      <Component />
    </Box>
  );
};

export default LandFinanceReports;
