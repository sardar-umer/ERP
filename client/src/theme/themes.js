import { createTheme, lighten } from '@mui/material/styles';
import { ACCENT_HEXES } from './accentColors';

/**
 * Colour themes users can choose (Header → user menu → Theme).
 * Keys must match server/utils/uiThemes.js (UI_THEME_KEYS).
 * Each theme works in light and dark mode (darkPrimary / darkSecondary are the dark-mode shades).
 */
export const THEMES = [
  {
    key: 'classic',
    label: 'Classic Blue',
    description: 'The original SGC ERP look',
    primary: { main: '#1976d2', light: '#42a5f5', dark: '#1565c0' },
    secondary: { main: '#dc004e', light: '#ff5983', dark: '#9a0036' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#64b5f6', light: '#42a5f5', dark: '#1e88e5' },
    darkSecondary: { main: '#f06292', light: '#ec407a', dark: '#d81b60' },
    background: { default: '#f5f5f5', paper: '#ffffff' }
  },
  {
    key: 'emerald',
    label: 'Emerald',
    description: 'Fresh green with warm amber',
    primary: { main: '#059669', light: '#34d399', dark: '#047857' },
    secondary: { main: '#d97706', light: '#fbbf24', dark: '#b45309' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#34d399', light: '#10b981', dark: '#059669' },
    darkSecondary: { main: '#fbbf24', light: '#f59e0b', dark: '#d97706' },
    background: { default: '#f2f7f5', paper: '#ffffff' }
  },
  {
    key: 'royal',
    label: 'Royal Purple',
    description: 'Rich purple with a pink accent',
    primary: { main: '#6d28d9', light: '#8b5cf6', dark: '#5b21b6' },
    secondary: { main: '#db2777', light: '#f472b6', dark: '#be185d' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#a78bfa', light: '#8b5cf6', dark: '#7c3aed' },
    darkSecondary: { main: '#f472b6', light: '#ec4899', dark: '#db2777' },
    background: { default: '#f6f4fb', paper: '#ffffff' }
  },
  {
    key: 'indigo',
    label: 'Midnight Indigo',
    description: 'Deep indigo with orange',
    primary: { main: '#3730a3', light: '#6366f1', dark: '#312e81' },
    secondary: { main: '#ea580c', light: '#fb923c', dark: '#c2410c' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#818cf8', light: '#6366f1', dark: '#4f46e5' },
    darkSecondary: { main: '#fb923c', light: '#f97316', dark: '#ea580c' },
    background: { default: '#f4f5fb', paper: '#ffffff' }
  },
  {
    key: 'teal',
    label: 'Ocean Teal',
    description: 'Calm teal with a rose accent',
    primary: { main: '#0f766e', light: '#2dd4bf', dark: '#115e59' },
    secondary: { main: '#e11d48', light: '#fb7185', dark: '#be123c' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#2dd4bf', light: '#14b8a6', dark: '#0d9488' },
    darkSecondary: { main: '#fb7185', light: '#f43f5e', dark: '#e11d48' },
    background: { default: '#f1f7f6', paper: '#ffffff' }
  },
  {
    key: 'sunset',
    label: 'Sunset',
    description: 'Warm orange with deep teal',
    primary: { main: '#c2410c', light: '#fb923c', dark: '#9a3412' },
    secondary: { main: '#0e7490', light: '#22d3ee', dark: '#155e75' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#fb923c', light: '#f97316', dark: '#ea580c' },
    darkSecondary: { main: '#22d3ee', light: '#06b6d4', dark: '#0891b2' },
    background: { default: '#faf6f2', paper: '#ffffff' }
  },
  {
    key: 'crimson',
    label: 'Crimson',
    description: 'Bold red with royal blue',
    primary: { main: '#b91c1c', light: '#ef4444', dark: '#991b1b' },
    secondary: { main: '#1d4ed8', light: '#60a5fa', dark: '#1e40af' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#f87171', light: '#ef4444', dark: '#dc2626' },
    darkSecondary: { main: '#60a5fa', light: '#3b82f6', dark: '#2563eb' },
    background: { default: '#faf5f5', paper: '#ffffff' }
  },
  {
    key: 'graphite',
    label: 'Graphite',
    description: 'Quiet slate grey with sky blue',
    primary: { main: '#334155', light: '#64748b', dark: '#1e293b' },
    secondary: { main: '#0284c7', light: '#38bdf8', dark: '#0369a1' },
    // Dark mode: brighter main shade for text/buttons on dark; mid-tone light shade so white text on it stays readable
    darkPrimary: { main: '#94a3b8', light: '#64748b', dark: '#64748b' },
    darkSecondary: { main: '#38bdf8', light: '#0ea5e9', dark: '#0284c7' },
    background: { default: '#f3f4f6', paper: '#ffffff' }
  }
];

export const DEFAULT_THEME_KEY = 'classic';
export const THEME_STORAGE_KEY = 'sgc_ui_theme';

/** Light / Dark / follow the computer's setting. Keys must match server/utils/uiThemes.js (UI_MODES). */
export const MODES = [
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
  { key: 'system', label: 'Follow system' }
];
export const DEFAULT_MODE = 'light';
export const MODE_STORAGE_KEY = 'sgc_ui_mode';
export const isModeKey = (key) => MODES.some((m) => m.key === key);

// Shared dark surfaces (same for every theme; the theme colours sit on top)
const DARK_BACKGROUND = { default: '#0f1318', paper: '#171c23' };

/**
 * Soft tinted panel colours used across pages (light blue info boxes, green/orange/red status panels…).
 * Use as sx colour tokens, e.g. bgcolor: 'tint.blue'. Light values are the classic Material "50" shades,
 * so light mode looks exactly as before; dark mode gets a deep tint of the same hue.
 */
const TINT_LIGHT = {
  blue: '#e3f2fd',
  lightBlue: '#e1f5fe',
  cyan: '#e0f7fa',
  teal: '#e0f2f1',
  green: '#e8f5e9',
  lightGreen: '#f1f8e9',
  yellow: '#fffde7',
  amber: '#fff8e1',
  orange: '#fff3e0',
  red: '#ffebee',
  pink: '#fce4ec',
  purple: '#f3e5f5',
  deepPurple: '#ede7f6',
  indigo: '#e8eaf6'
};
const TINT_DARK = {
  blue: '#14263a',
  lightBlue: '#12283a',
  cyan: '#112a2e',
  teal: '#11292a',
  green: '#15291b',
  lightGreen: '#1c2a15',
  yellow: '#2b2a14',
  amber: '#2d2714',
  orange: '#2f2215',
  red: '#301a1d',
  pink: '#2f1a24',
  purple: '#271a30',
  deepPurple: '#221b34',
  indigo: '#1b1e36'
};

// accent.<hex>: a page's fixed dark text colour, unchanged in light mode and lightened in dark mode
const buildAccents = (dark) => Object.fromEntries(
  ACCENT_HEXES.map((hex) => [hex, dark ? lighten(`#${hex}`, 0.45) : `#${hex}`])
);

// Dark mode turns the grey scale around: pages use grey.50 / grey.100 as light panel backgrounds and
// grey.600–900 for text; flipped, those become dark panels and light text without touching each page.
const DARK_GREY = {
  50: '#1a2028',
  100: '#1e252e',
  200: '#28303a',
  300: '#363f4b',
  400: '#56606d',
  500: '#7f8995',
  600: '#a3abb5',
  700: '#c0c6ce',
  800: '#dce0e5',
  900: '#eef0f3',
  A100: '#28303a',
  A200: '#363f4b',
  A400: '#7f8995',
  A700: '#c0c6ce'
};

export const isThemeKey = (key) => THEMES.some((t) => t.key === key);

export const getThemeDef = (key) => THEMES.find((t) => t.key === key) || THEMES[0];

/** Full MUI theme for a colour theme in light or dark mode: same typography and shapes for every theme. */
export const buildAppTheme = (key, mode = 'light') => {
  const def = getThemeDef(key);
  const dark = mode === 'dark';
  return createTheme({
    palette: dark
      ? {
        mode: 'dark',
        primary: def.darkPrimary,
        secondary: def.darkSecondary,
        background: DARK_BACKGROUND,
        grey: DARK_GREY,
        tint: TINT_DARK,
        accent: buildAccents(true),
        divider: 'rgba(255,255,255,0.1)'
      }
      : {
        mode: 'light',
        primary: def.primary,
        secondary: def.secondary,
        background: def.background,
        tint: TINT_LIGHT,
        accent: buildAccents(false)
      },
    typography: {
      fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
      h1: { fontSize: '2.5rem', fontWeight: 500 },
      h2: { fontSize: '2rem', fontWeight: 500 },
      h3: { fontSize: '1.75rem', fontWeight: 500 },
      h4: { fontSize: '1.5rem', fontWeight: 500 },
      h5: { fontSize: '1.25rem', fontWeight: 500 },
      h6: { fontSize: '1rem', fontWeight: 500 }
    },
    components: {
      MuiButton: {
        styleOverrides: {
          root: { textTransform: 'none', borderRadius: 8 }
        }
      },
      MuiCard: {
        styleOverrides: {
          root: dark
            ? { borderRadius: 12, boxShadow: 'none', border: '1px solid rgba(255,255,255,0.08)' }
            : { borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }
        }
      },
      MuiPaper: {
        styleOverrides: {
          // Dark mode: flat surfaces (no MUI grey overlay) so cards and dialogs look the same
          root: dark ? { borderRadius: 12, backgroundImage: 'none' } : { borderRadius: 12 }
        }
      },
      MuiTableCell: {
        styleOverrides: {
          root: dark ? { borderBottomColor: 'rgba(255,255,255,0.08)' } : {}
        }
      },
      // MUI's own parts that read the grey scale keep their normal dark-mode colours
      ...(dark ? {
        MuiTooltip: {
          styleOverrides: { tooltip: { backgroundColor: 'rgba(55, 63, 74, 0.96)', color: '#fff' } }
        },
        MuiSwitch: {
          styleOverrides: { switchBase: { '&:not(.Mui-checked)': { color: '#cfd4da' } } }
        },
        MuiAppBar: {
          styleOverrides: { colorDefault: { backgroundColor: DARK_BACKGROUND.paper, color: '#fff' } }
        },
        MuiAvatar: {
          styleOverrides: { colorDefault: { backgroundColor: '#56606d', color: '#fff' } }
        }
      } : {})
    }
  });
};
