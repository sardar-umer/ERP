import React, { createContext, useContext, useMemo, useState } from 'react';
import { Box, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip, Typography } from '@mui/material';
import { Check as CheckIcon, Palette as PaletteIcon } from '@mui/icons-material';
import { ThemeProvider, alpha, createTheme, darken, lighten } from '@mui/material/styles';
// The Transport Department design's own fonts, bundled with the app (no internet needed); loaded with Workshop only
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-700.css';
import '@fontsource/share-tech-mono/latin-400.css';
import '@fontsource/saira-stencil-one/latin-400.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import { buildAppTheme } from '../../../theme/themes';
import { useAuth } from '../../../contexts/AuthContext';

/**
 * Workshop's own look, taken from the Transport Department design (Workshop.html): Tactical command (default),
 * Official white, Black & silver and Armed forces. Admin → Workshop only; the rest of the ERP keeps its theme.
 * Chosen with the palette button at the top right of every Workshop page, remembered per user on this computer.
 *
 * Each theme is the design's colour set (`ws` below, also on theme.palette.ws for the Workshop components) and
 * its shape rules: square corners with HUD corner brackets and clipped buttons, or the rounded office look.
 */
const DISPLAY = "'Rajdhani', 'Arial Narrow', sans-serif";
const BODY = "'Inter', system-ui, sans-serif";
const MONO = "'Share Tech Mono', ui-monospace, monospace";
const STENCIL = "'Saira Stencil One', 'Rajdhani', 'Arial Narrow', sans-serif";

export const WORKSHOP_THEMES = [
  {
    key: 'tactical',
    label: 'Tactical command',
    sub: 'Black & green, command-line look',
    swatch: ['#090c0a', '#39ff88', '#ffb800'],
    mode: 'dark',
    ws: {
      bg: '#090c0a', surface: '#111613', surface2: '#0e1310', surface3: '#17201a', ink: '#e2ece5', text: '#b8c4bc', muted: '#687a6e',
      line: '#1f2b22', line2: '#324737', accent: '#39ff88', accentInk: '#04140a', ok: '#39ff88', warn: '#ffb800', bad: '#ff3b3b', cyan: '#38bdf8',
      display: DISPLAY, mono: MONO, body: BODY, radius: 0, brackets: true, clip: true, upper: true, glow: true,
      shadow: 'inset 0 0 28px rgba(0,0,0,.72)', thHead: '#0e1310',
      plate: { color: '#39ff88', bg: 'rgba(57,255,136,.08)', border: 'rgba(57,255,136,.4)' },
      q: { bg: '#0e1310', ink: '#b8c4bc', head: '#e2ece5' },
      surface0: {
        backgroundImage: 'radial-gradient(circle at 50% 20%, rgba(57,255,136,.04) 0%, transparent 70%), linear-gradient(to right, rgba(31,43,34,.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(31,43,34,.22) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 32px 32px, 32px 32px'
      },
      scanlines: true
    }
  },
  {
    key: 'official',
    label: 'Official white',
    sub: 'Clean office look',
    swatch: ['#ffffff', '#1d5f9e', '#eef1f5'],
    mode: 'light',
    ws: {
      bg: '#eef1f5', surface: '#ffffff', surface2: '#f6f8fa', surface3: '#eceff4', ink: '#16202c', text: '#3b4554', muted: '#6b7686',
      line: '#dde2e9', line2: '#c4cbd5', accent: '#1d5f9e', accentInk: '#ffffff', ok: '#1e7d46', warn: '#a86400', bad: '#c0392b', cyan: '#0d7499',
      display: BODY, mono: BODY, body: BODY, radius: 8, brackets: false, clip: false, upper: false, glow: false,
      shadow: '0 1px 2px rgba(20,30,45,.05), 0 4px 14px rgba(20,30,45,.05)', thHead: '#f6f8fa',
      plate: { color: '#1d5f9e', bg: 'rgba(29,95,158,.08)', border: 'rgba(29,95,158,.35)' },
      q: { bg: '#18263a', ink: '#c9d3df', head: '#ffffff' },
      surface0: {}
    }
  },
  {
    key: 'silver',
    label: 'Black & silver',
    sub: 'Black with shining silver text',
    swatch: ['#050506', '#d4d7dd', '#9fa3aa'],
    mode: 'dark',
    ws: {
      bg: '#050506', surface: '#0e0e10', surface2: '#09090a', surface3: '#17171a', ink: '#f1f2f4', text: '#c3c6cc', muted: '#7d8189',
      line: '#232428', line2: '#3a3c42', accent: '#d4d7dd', accentInk: '#0a0a0b', ok: '#9fd8b0', warn: '#e3c57e', bad: '#ff7a7a', cyan: '#b5c9df',
      display: DISPLAY, mono: MONO, body: BODY, radius: 0, brackets: true, clip: true, upper: true, glow: false, chrome: true,
      shadow: 'inset 0 0 28px rgba(0,0,0,.72)', thHead: '#09090a',
      plate: { color: '#e5e7eb', bg: 'rgba(212,215,221,.08)', border: 'rgba(212,215,221,.4)' },
      q: { bg: '#09090a', ink: '#c3c6cc', head: '#f1f2f4' },
      surface0: {
        backgroundImage: 'radial-gradient(circle at 50% 0%, rgba(255,255,255,.06), transparent 60%), linear-gradient(to right, rgba(255,255,255,.025) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,.025) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 32px 32px, 32px 32px'
      }
    }
  },
  {
    key: 'army',
    label: 'Armed forces',
    sub: 'Light desert shade, stencil',
    swatch: ['#e9dcbd', '#6f6331', '#4a4430'],
    mode: 'light',
    ws: {
      bg: '#e9dcbd', surface: '#f5eddb', surface2: '#efe4cb', surface3: '#e5d6b4', ink: '#33301f', text: '#4a4430', muted: '#7f7556',
      line: '#d3c39c', line2: '#bba878', accent: '#6f6331', accentInk: '#fbf6e8', ok: '#4d7426', warn: '#a8650c', bad: '#a5301f', cyan: '#4f6b52',
      display: STENCIL, mono: MONO, body: BODY, radius: 0, brackets: true, clip: true, upper: true, glow: false,
      shadow: '0 1px 2px rgba(70,55,25,.10), 0 3px 10px rgba(70,55,25,.08)', thHead: '#e8dbbb',
      plate: { color: '#33301f', bg: '#dcc791', border: '#b79c5e' },
      band: { bg: '#4a4430', ink: '#fff8e6', edge: '#b79c5e', accent: '#e0c47a' }, // the dark olive command bar
      q: { bg: '#4a4430', ink: '#e9dfc4', head: '#fff8e6' },
      surface0: {
        backgroundColor: '#e4d6b3',
        backgroundImage: 'repeating-linear-gradient(0deg, rgba(90,72,36,.045) 0 1px, transparent 1px 3px), repeating-linear-gradient(90deg, rgba(90,72,36,.035) 0 1px, transparent 1px 3px), repeating-linear-gradient(0deg, rgba(255,250,235,.10) 0 1px, transparent 1px 6px), linear-gradient(180deg, #e9dcbd 0%, #e2d3ae 100%)'
      }
    }
  }
];
export const DEFAULT_WORKSHOP_THEME = 'tactical';
const byKey = (k) => WORKSHOP_THEMES.find((t) => t.key === k) || WORKSHOP_THEMES[0];

const CLIP = (n) => `polygon(${n}px 0, 100% 0, 100% calc(100% - ${n}px), calc(100% - ${n}px) 100%, 0 100%, 0 ${n}px)`;
const CHROME = 'linear-gradient(180deg, #fafbfc 0%, #c7cad0 50%, #9fa3aa 51%, #e3e5e9 100%)';

/** HUD corner brackets (top-left and bottom-right), as on the design's cards, tiles and modals */
export const brackets = (color, size = 10) => ({
  position: 'relative',
  '&::before, &::after': { content: '""', position: 'absolute', width: size, height: size, pointerEvents: 'none', zIndex: 5 },
  '&::before': { top: -1, left: -1, borderTop: `2px solid ${color}`, borderLeft: `2px solid ${color}` },
  '&::after': { bottom: -1, right: -1, borderBottom: `2px solid ${color}`, borderRight: `2px solid ${color}` }
});

function buildWorkshopTheme(def) {
  const w = def.ws;
  const base = buildAppTheme('classic', def.mode);
  const dark = def.mode === 'dark';
  const col = (c) => ({ main: c, light: lighten(c, 0.2), dark: darken(c, 0.2), contrastText: dark ? '#0a0a0a' : '#ffffff' });
  const heading = { fontFamily: w.display, fontWeight: 700, letterSpacing: w.upper ? '0.07em' : '0.01em', textTransform: w.upper ? 'uppercase' : 'none', color: w.ink, ...(w.chrome ? { backgroundImage: 'linear-gradient(180deg, #ffffff 0%, #c9ccd2 60%, #8f939a 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' } : {}) };
  return createTheme(base, {
    palette: {
      primary: { main: w.accent, light: lighten(w.accent, 0.2), dark: darken(w.accent, 0.2), contrastText: w.accentInk },
      secondary: col(w.cyan),
      error: col(w.bad),
      warning: col(w.warn),
      success: col(w.ok),
      info: col(w.cyan),
      background: { default: w.bg, paper: w.surface },
      text: { primary: w.ink, secondary: w.muted },
      divider: w.line,
      // pages use grey.50 / grey.100 for panel and table-header backgrounds: the design's surfaces instead
      grey: { ...base.palette.grey, 50: w.surface2, 100: w.surface2, 200: w.line },
      action: { hover: alpha(w.accent, 0.06), selected: alpha(w.accent, 0.12) },
      ws: w
    },
    shape: { borderRadius: w.radius },
    typography: {
      fontFamily: w.body,
      h4: heading, h5: heading, h6: { ...heading, fontSize: '1.05rem' },
      overline: { fontFamily: w.mono, letterSpacing: '0.06em' },
      button: { fontFamily: w.display, fontWeight: 700, letterSpacing: w.upper ? '0.07em' : 0, textTransform: w.upper ? 'uppercase' : 'none' }
    },
    components: {
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            borderRadius: w.radius,
            '&.MuiPaper-outlined': { borderColor: w.line, boxShadow: w.shadow, ...(w.brackets ? brackets(w.accent) : {}) }
          }
        }
      },
      MuiDialog: {
        styleOverrides: {
          paper: { background: w.surface, border: `1px solid ${w.line2}`, boxShadow: `${w.shadow}, 0 20px 60px rgba(0,0,0,.6)`, ...(w.brackets ? brackets(w.accent) : {}) }
        }
      },
      MuiDialogTitle: { styleOverrides: { root: { fontFamily: w.display, fontWeight: 700, fontSize: 19, letterSpacing: w.upper ? '0.07em' : 0, textTransform: w.upper ? 'uppercase' : 'none', color: w.accent, borderBottom: `1px solid ${w.line}` } } },
      MuiDialogActions: { styleOverrides: { root: { background: w.surface2, borderTop: `1px solid ${w.line}`, padding: '12px 18px' } } },
      MuiMenu: { styleOverrides: { paper: { background: w.surface, border: `1px solid ${w.line2}` } } },
      MuiTableCell: {
        styleOverrides: {
          root: { borderBottom: `1px solid ${alpha(w.line, 0.75)}`, padding: '9px 12px' },
          head: { fontFamily: w.mono, fontWeight: 400, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: w.muted, background: w.thHead, borderBottom: `1px solid ${w.line}`, whiteSpace: 'nowrap' },
          body: { fontFamily: w.mono, fontSize: 12.5, color: w.text, verticalAlign: 'top', '& .MuiTypography-root': { fontFamily: 'inherit' } },
          footer: { fontFamily: w.mono, color: w.ink }
        }
      },
      MuiTableRow: {
        styleOverrides: {
          root: { '&:last-child td': { borderBottom: 0 }, '&.MuiTableRow-hover:hover td': { background: alpha(w.accent, 0.06) } }
        }
      },
      MuiTablePagination: { styleOverrides: { root: { fontFamily: w.mono, color: w.muted }, selectLabel: { fontFamily: w.mono }, displayedRows: { fontFamily: w.mono } } },
      MuiButton: {
        styleOverrides: {
          root: {
            borderRadius: w.clip ? 0 : 6,
            ...(w.clip ? { clipPath: CLIP(7) } : {}),
            fontSize: 13.5,
            transition: 'all .15s ease',
            '&:active': { transform: 'scale(.98)' }
          },
          sizeSmall: { fontSize: 12, ...(w.clip ? { clipPath: CLIP(5) } : {}) },
          containedPrimary: {
            background: w.chrome ? CHROME : w.accent,
            color: w.accentInk,
            boxShadow: 'none',
            '&:hover': { background: w.chrome ? CHROME : w.accent, filter: 'brightness(1.1)', boxShadow: 'none' }
          },
          outlined: { borderColor: w.line2, background: w.surface3, color: w.ink, '&:hover': { borderColor: w.accent, color: w.accent, background: w.surface3 } },
          outlinedError: { color: w.bad, borderColor: alpha(w.bad, 0.45), background: 'transparent', '&:hover': { background: w.bad, color: '#fff', borderColor: w.bad } }
        }
      },
      MuiIconButton: { styleOverrides: { root: { borderRadius: w.radius } } },
      MuiChip: {
        styleOverrides: {
          root: { borderRadius: w.radius ? 12 : 0, fontFamily: w.mono, textTransform: w.upper ? 'uppercase' : 'none', letterSpacing: '.02em' },
          filledPrimary: w.chrome ? { background: CHROME, color: w.accentInk } : {},
          outlined: { borderColor: w.line }
        }
      },
      MuiTabs: { styleOverrides: { root: { borderBottom: `1px solid ${w.line}` }, indicator: { backgroundColor: w.accent, height: 2 } } },
      MuiTab: {
        styleOverrides: {
          root: {
            fontFamily: w.upper ? w.mono : w.body, fontSize: w.upper ? 12 : 14, textTransform: w.upper ? 'uppercase' : 'none', color: w.muted, fontWeight: w.upper ? 400 : 600,
            '&:hover': { color: w.ink },
            '&.Mui-selected': { color: w.accent, background: alpha(w.accent, 0.12) }
          }
        }
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: w.radius, background: w.bg, fontFamily: w.mono, fontSize: 12.5, color: w.ink,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: w.line },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: w.line2 },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: w.accent, borderWidth: 1, boxShadow: `0 0 0 1px ${alpha(w.accent, 0.25)}` }
          }
        }
      },
      MuiInputLabel: { styleOverrides: { root: { fontFamily: w.mono, fontSize: 12, textTransform: w.upper ? 'uppercase' : 'none', letterSpacing: '.05em', color: w.muted } } },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: w.radius ? 4 : 0, background: w.bg, border: `1px solid ${w.line}` },
          bar: { borderRadius: w.radius ? 4 : 0, ...(w.glow ? { boxShadow: `0 0 8px ${alpha(w.accent, 0.55)}` } : {}), ...(w.chrome ? { background: 'linear-gradient(90deg, #8c9097, #f1f2f4)' } : {}) }
        }
      },
      MuiAlert: {
        styleOverrides: {
          root: { borderRadius: w.radius, fontFamily: w.upper ? w.mono : w.body, fontSize: 12.5, borderLeft: '3px solid currentColor' }
        }
      },
      MuiTooltip: { styleOverrides: { tooltip: { fontFamily: w.mono, borderRadius: w.radius, background: w.surface3, color: w.ink, border: `1px solid ${w.line2}` } } }
    }
  });
}

const Ctx = createContext({ key: DEFAULT_WORKSHOP_THEME, setKey: () => {} });
export const useWorkshopTheme = () => useContext(Ctx);

const storageKey = (user) => `workshop.theme.${user?._id || user?.id || 'me'}`;

/** Paints the Workshop page area in the chosen theme (covers the layout's padding so the whole area changes) */
export function WorkshopThemeProvider({ children }) {
  const { user } = useAuth() || {};
  const sk = storageKey(user);
  const [chosen, setChosen] = useState(null);
  const def = byKey(chosen || localStorage.getItem(sk) || DEFAULT_WORKSHOP_THEME);
  const theme = useMemo(() => buildWorkshopTheme(def), [def]);
  const setKey = (k) => { localStorage.setItem(sk, k); setChosen(k); };
  const w = def.ws;
  return (
    <Ctx.Provider value={{ key: def.key, setKey }}>
      <ThemeProvider theme={theme}>
        <Box sx={{
          m: 'calc(-1 * var(--page-gutter))', minHeight: 'calc(100vh - 64px)', position: 'relative', bgcolor: w.bg, color: w.text, fontFamily: w.body, fontSize: 14,
          ...w.surface0,
          '& ::selection': { background: w.accent, color: w.accentInk },
          ...(w.scanlines ? {
            // the design's CRT scanlines, over the Workshop area only
            '&::after': { content: '""', position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 3, background: 'repeating-linear-gradient(0deg, rgba(0,0,0,.12), rgba(0,0,0,.12) 1px, transparent 1px, transparent 3px)' }
          } : {}),
          '@media print': { m: 0, background: 'none', bgcolor: '#fff', color: '#000', '&::after': { display: 'none' } }
        }}
        >
          {children}
        </Box>
      </ThemeProvider>
    </Ctx.Provider>
  );
}

/** The Theme button at the top right of Workshop pages */
export function WorkshopThemeButton() {
  const { key, setKey } = useWorkshopTheme();
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Tooltip title="Theme">
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} sx={{ border: 1, borderColor: 'divider', bgcolor: (t) => t.palette.ws?.surface3 }} aria-label="Workshop theme">
          <PaletteIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <Typography variant="overline" color="text.secondary" sx={{ px: 2 }}>Theme</Typography>
        <Divider />
        {WORKSHOP_THEMES.map((t) => (
          <MenuItem key={t.key} selected={t.key === key} onClick={() => { setKey(t.key); setAnchor(null); }} sx={{ minWidth: 270, py: 1 }}>
            <ListItemIcon sx={{ mr: 1 }}>
              <Box sx={{ width: 34, height: 22, border: '1px solid', borderColor: 'divider', background: `linear-gradient(135deg, ${t.swatch[0]} 0 55%, ${t.swatch[1]} 55% 80%, ${t.swatch[2]} 80%)` }} />
            </ListItemIcon>
            <ListItemText primary={t.label} secondary={t.sub} primaryTypographyProps={{ fontWeight: 700 }} />
            {t.key === key && <CheckIcon fontSize="small" color="primary" sx={{ ml: 1 }} />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
