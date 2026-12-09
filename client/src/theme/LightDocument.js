import React, { useMemo } from 'react';
import { ThemeProvider, useTheme } from '@mui/material/styles';
import { useAppTheme } from './AppThemeContext';
import { buildAppTheme } from './themes';

/**
 * Keeps a printable document preview (voucher, bill, invoice, PO on A4) as white paper in dark mode,
 * so it looks like the printed copy. Everything inside uses the light version of the user's theme.
 */
const LightDocument = ({ children }) => {
  const outer = useTheme();
  const { themeKey } = useAppTheme() || {};
  const light = useMemo(
    () => (outer.palette.mode === 'dark' ? buildAppTheme(themeKey, 'light') : null),
    [outer.palette.mode, themeKey]
  );
  if (!light) return children;
  return <ThemeProvider theme={light}>{children}</ThemeProvider>;
};

export default LightDocument;
