import React from 'react';
import { Grid, Typography } from '@mui/material';
import { formatPKR } from '../utils/currency';

/**
 * Display only: Basic + House Rent + Medical are shown as one Basic Salary (the full gross).
 * The 66.66% / 23.34% / 10% parts are still worked out and saved as before
 * (computeAutoSalaryBreakdown), so tax and payroll figures do not change.
 */
const AutoCalculatedSalaryBreakdown = ({ gross = 0 }) => (
  <Grid container spacing={2}>
    <Grid item xs={12}>
      <Typography variant="body2" color="text.secondary">
        Basic Salary: {formatPKR(Math.round(Number(gross) || 0))}
      </Typography>
    </Grid>
  </Grid>
);

export default AutoCalculatedSalaryBreakdown;
