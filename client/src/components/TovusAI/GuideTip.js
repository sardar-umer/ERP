import React from 'react';
import { Box, Button, Paper, Typography } from '@mui/material';

/**
 * First-time guide bubble. `arrow` is where its pointer goes:
 * 'right' (points at the Tovus AI round button) or 'top' (points up at the Grok button).
 */
const GuideTip = ({ arrow, arrowRight = 24, title, children, action, onAction, sx }) => (
  <Paper
    elevation={10}
    role="note"
    className="app-print-hide"
    sx={{
      position: 'absolute',
      p: 2,
      borderRadius: 3,
      overflow: 'visible',
      border: 'none',
      bgcolor: 'primary.main',
      color: 'primary.contrastText',
      '@media print': { display: 'none !important' },
      ...sx
    }}
  >
    <Box
      sx={{
        position: 'absolute',
        width: 14,
        height: 14,
        bgcolor: 'primary.main',
        transform: 'rotate(45deg)',
        ...(arrow === 'top' ? { top: -6, right: arrowRight } : { right: -6, bottom: 22 })
      }}
    />
    <Typography sx={{ fontWeight: 600, fontSize: 16, mb: 0.5 }}>{title}</Typography>
    <Typography variant="body2">{children}</Typography>
    <Box sx={{ textAlign: 'right', mt: 1 }}>
      <Button size="small" onClick={onAction} sx={{ color: 'inherit', fontWeight: 600, bgcolor: 'rgba(255,255,255,0.18)', '&:hover': { bgcolor: 'rgba(255,255,255,0.3)' } }}>
        {action}
      </Button>
    </Box>
  </Paper>
);

export default GuideTip;
