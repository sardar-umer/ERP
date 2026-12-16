import React from 'react';
import { Box, Typography } from '@mui/material';
import { CheckCircleRounded as OkIcon, ErrorRounded as ProblemIcon } from '@mui/icons-material';

/** Result of the connection test: a short message, no technical details */
const StatusNote = ({ ok, title, text }) => (
  <Box
    role="status"
    sx={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 1.5,
      maxWidth: '100%',
      px: 2,
      py: 1.25,
      borderRadius: 4,
      border: 1,
      borderColor: ok ? 'success.main' : 'warning.main',
      bgcolor: 'background.paper'
    }}
  >
    {ok ? <OkIcon color="success" /> : <ProblemIcon color="warning" />}
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontWeight: 600, fontSize: 16, lineHeight: 1.4 }}>{title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{text}</Typography>
    </Box>
  </Box>
);

export default StatusNote;
