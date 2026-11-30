import React from 'react';
import { Box, Paper, Typography } from '@mui/material';

/** Full job description of each candidate on a New-Hiring Approval (nothing cut off) */
const JobDescriptions = ({ employees = [], sx }) => {
  const list = (employees || [])
    .map((emp, index) => ({ emp, index }))
    .filter(({ emp }) => String(emp?.jobDescription || '').trim());
  if (!list.length) return null;
  return (
    <Box sx={sx}>
      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Job Description</Typography>
      {list.map(({ emp, index }) => {
        const name = emp.name || [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim();
        const designation = emp.designation || emp.role;
        return (
          <Paper key={index} variant="outlined" sx={{ p: 2, mb: 1.5, borderRadius: 2 }}>
            <Typography variant="body2" fontWeight={700} sx={{ mb: 0.75 }}>
              {index + 1}. {[name, designation].filter(Boolean).join(' — ') || `Candidate ${index + 1}`}
            </Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.7 }}>
              {emp.jobDescription}
            </Typography>
          </Paper>
        );
      })}
    </Box>
  );
};

export default JobDescriptions;
