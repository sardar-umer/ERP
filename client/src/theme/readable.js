import { lighten, rgbToHex } from '@mui/material/styles';

/**
 * A fixed accent colour (e.g. '#9c27b0') made readable as text on the current background:
 * unchanged in light mode, lightened in dark mode. Use in sx: color: (t) => readableAccent(t, '#9c27b0').
 */
export const readableAccent = (theme, hex, amount = 0.4) => {
  if (theme?.palette?.mode !== 'dark' || !hex) return hex;
  try {
    // hex out, so callers can still use it in ids / string maths
    return rgbToHex(lighten(hex, amount));
  } catch {
    return hex;
  }
};
