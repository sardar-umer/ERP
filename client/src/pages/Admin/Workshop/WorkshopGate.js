import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Paper, Stack, TextField, Typography
} from '@mui/material';
import { ArrowBack as BackIcon, Key as KeyIcon, Lock as LockIcon, LockOpen as LockOpenIcon, Shield as ShieldIcon } from '@mui/icons-material';
import { clearPass, locksApi, setPass, squadScopeFor } from './workshopLocks';
import { errMsg } from './workshopApi';
import { WorkshopThemeProvider } from './workshopThemes';

const LABEL = { tracking: 'Tracking', squad: 'Personal Squad' };
const TRACKING_RX = /^\/admin\/workshop\/(tracking|live-location)\/?$/;

/** Personal Squad's own menu: every page opened from here shows squad records only */
const SQUAD_LINKS = [
  ['Vehicles', '/admin/workshop/personal-squad'],
  ['Warnings', '/admin/workshop?squad=1&tab=warnings'],
  ['Work Orders', '/admin/workshop/work-orders?squad=1'],
  ['Service Due', '/admin/workshop/service-due?squad=1'],
  ['Mileage Log', '/admin/workshop/mileage?squad=1'],
  ['Drivers', '/admin/workshop/drivers?squad=1'],
  ['Fuel', '/admin/workshop/fuel?squad=1'],
  ['Tracking', '/admin/workshop/tracking?squad=1'],
  ['Reports', '/admin/workshop/reports?squad=1']
];

/**
 * Wraps every Workshop page:
 *  - Tracking / Live Location ask for the Tracking password, Personal Squad pages for the squad password (when set)
 *  - any page that meets a locked section later (a squad vehicle, the tracker tab) asks for it there
 *  - inside Personal Squad a dark bar shows the squad's own menu, so the squad is never mixed with the fleet
 */
export default function WorkshopGate({ children }) {
  return <WorkshopThemeProvider><GateInner>{children}</GateInner></WorkshopThemeProvider>;
}

function GateInner({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const squad = squadScopeFor(location); // decided before the page below makes its first request
  const trackingPage = TRACKING_RX.test(location.pathname);
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(null);
  const [gen, setGen] = useState(0);
  const [pw, setPw] = useState(null);

  const load = useCallback(() => locksApi.status().then((r) => { setInfo(r.data); setFailed(false); return r.data; }).catch(() => { setFailed(true); return null; }), []);
  useEffect(() => { load(); }, [load, location.pathname, location.search]);
  useEffect(() => {
    const h = (e) => { if (e.detail?.section) setLocked(e.detail.section); };
    window.addEventListener('workshop-locked', h);
    return () => window.removeEventListener('workshop-locked', h);
  }, []);

  const need = [squad && 'squad', trackingPage && 'tracking'].filter(Boolean);
  if (need.length && !info && !failed) return <Box sx={{ p: 3 }}><LinearProgress /></Box>;
  const sec = (k) => info?.sections?.[k] || {};
  if (squad && info && info.squadPermission === false) {
    return <Box sx={{ p: 3 }}><Alert severity="warning">You do not have access to Personal Squad. Ask an administrator to tick “Workshop Personal Squad” on your role.</Alert></Box>;
  }
  const blocked = locked || need.find((k) => sec(k).hasPassword && !sec(k).unlocked);

  const afterUnlock = async () => { setLocked(null); await load(); setGen((g) => g + 1); };
  const lockNow = (k) => { clearPass(k); setLocked(k); load(); };

  if (blocked) {
    return <UnlockScreen section={blocked} onUnlocked={afterUnlock} onBack={() => { setLocked(null); navigate('/admin/workshop'); }} />;
  }

  return (
    <>
      {squad && (
        <Box sx={{ px: { xs: 2, md: 3 }, pt: { xs: 2, md: 3 } }}>
          <Paper sx={{ px: 2, py: 1.25, bgcolor: '#1c2418', color: '#e8eadf', borderRadius: 1.5, border: '1px solid #3b4a2f' }}>
            <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" gap={1}>
              <Stack direction="row" alignItems="center" gap={1}>
                <ShieldIcon sx={{ color: '#a3b86c' }} />
                <Box>
                  <Typography fontWeight={800} sx={{ lineHeight: 1.2 }}>Personal Squad</Typography>
                  <Typography variant="caption" sx={{ color: '#b8bea9' }}>Separate from the fleet · only squad vehicles, drivers and jobs are shown here</Typography>
                </Box>
              </Stack>
              <Stack direction="row" gap={0.75} flexWrap="wrap" alignItems="center">
                {sec('squad').hasPassword && <Button size="small" startIcon={<LockIcon />} onClick={() => lockNow('squad')} sx={{ color: '#e8eadf' }}>Lock</Button>}
                {info?.canManage && <Button size="small" startIcon={<KeyIcon />} onClick={() => setPw('squad')} sx={{ color: '#e8eadf' }}>Password</Button>}
                <Button size="small" variant="outlined" startIcon={<BackIcon />} onClick={() => navigate('/admin/workshop')} sx={{ color: '#e8eadf', borderColor: '#6b7a55' }}>Back to fleet</Button>
              </Stack>
            </Stack>
            <Stack direction="row" gap={0.75} flexWrap="wrap" sx={{ mt: 1 }}>
              {SQUAD_LINKS.map(([label, to]) => {
                const [p, q] = to.split('?');
                const tab = new URLSearchParams(q || '').get('tab');
                const active = location.pathname === p && (!tab || new URLSearchParams(location.search).get('tab') === tab)
                  && !(p === '/admin/workshop' && !tab && new URLSearchParams(location.search).get('tab') === 'warnings');
                return (
                  <Chip key={to} label={label} size="small" clickable onClick={() => navigate(to)}
                    sx={{ fontWeight: 700, bgcolor: active ? '#a3b86c' : 'rgba(255,255,255,0.08)', color: active ? '#1c2418' : '#e8eadf', '&:hover': { bgcolor: active ? '#b4c87d' : 'rgba(255,255,255,0.16)' } }} />
                );
              })}
            </Stack>
          </Paper>
        </Box>
      )}
      {trackingPage && !squad && (sec('tracking').hasPassword || info?.canManage) && (
        <Box sx={{ px: { xs: 2, md: 3 }, pt: { xs: 2, md: 3 } }}>
          <Alert
            severity={sec('tracking').hasPassword ? 'success' : 'info'}
            icon={sec('tracking').hasPassword ? <LockOpenIcon /> : <KeyIcon />}
            action={(
              <Stack direction="row" gap={0.5}>
                {sec('tracking').hasPassword && <Button size="small" color="inherit" startIcon={<LockIcon />} onClick={() => lockNow('tracking')}>Lock now</Button>}
                {info?.canManage && <Button size="small" color="inherit" onClick={() => setPw('tracking')}>{sec('tracking').hasPassword ? 'Change password' : 'Set a password'}</Button>}
              </Stack>
            )}
          >
            {sec('tracking').hasPassword
              ? `Tracking is password-protected and unlocked in this tab. It locks again after ${info?.minutes || 30} idle minutes.`
              : 'Tracking has no password yet — anyone with Workshop access can open it.'}
          </Alert>
        </Box>
      )}
      <React.Fragment key={gen}>{children}</React.Fragment>
      {pw && <PasswordDialog section={pw} info={info} onClose={() => setPw(null)} onDone={() => { setPw(null); load(); }} />}
    </>
  );
}

function UnlockScreen({ section, onUnlocked, onBack }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (e) => {
    e?.preventDefault();
    if (!password) return;
    setBusy(true); setError('');
    locksApi.unlock(section, password)
      .then((r) => { setPass(section, r.data?.token); onUnlocked(); })
      .catch((err) => setError(errMsg(err, 'Could not unlock')))
      .finally(() => setBusy(false));
  };
  return (
    <Box sx={{ p: 3, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', minHeight: '60vh' }}>
      <Paper variant="outlined" component="form" onSubmit={submit} sx={{ p: 4, mt: 6, width: '100%', maxWidth: 420, textAlign: 'center' }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '50%', bgcolor: section === 'squad' ? '#1c2418' : 'primary.main', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 2 }}>
          {section === 'squad' ? <ShieldIcon fontSize="large" /> : <LockIcon fontSize="large" />}
        </Box>
        <Typography variant="h6" fontWeight={800}>{LABEL[section]} is locked</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>Enter the {LABEL[section]} password to continue. This is separate from your ERP login.</Typography>
        <TextField type="password" fullWidth autoFocus label={`${LABEL[section]} password`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" sx={{ mb: 2 }} />
        {error && <Alert severity="error" sx={{ mb: 2, textAlign: 'left' }}>{error}</Alert>}
        <Button type="submit" variant="contained" fullWidth size="large" startIcon={<LockOpenIcon />} disabled={busy || !password}>Unlock</Button>
        <Button fullWidth sx={{ mt: 1 }} startIcon={<BackIcon />} onClick={onBack}>Back to Workshop</Button>
      </Paper>
    </Box>
  );
}

function PasswordDialog({ section, info, onClose, onDone }) {
  const s = info?.sections?.[section] || {};
  const askCurrent = s.hasPassword && !info?.canReset;
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    if (f.newPassword.length < 6) return setError('Use at least 6 characters');
    if (f.newPassword !== f.confirm) return setError('The two new passwords do not match');
    setBusy(true); setError('');
    return locksApi.setPassword(section, { currentPassword: f.currentPassword, newPassword: f.newPassword })
      .then((r) => { setPass(section, r.data?.token); onDone(); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setBusy(false));
  };
  const remove = () => {
    if (!window.confirm(`Remove the ${LABEL[section]} password? Anyone with the Workshop permission${section === 'squad' ? ' and the Personal Squad permission' : ''} can then open it.`)) return;
    setBusy(true); setError('');
    locksApi.removePassword(section, { currentPassword: f.currentPassword })
      .then(() => { clearPass(section); onDone(); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{s.hasPassword ? 'Change' : 'Set'} the {LABEL[section]} password</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          A separate password for {LABEL[section]}, on top of the ERP login{section === 'squad' ? ' and the Personal Squad permission' : ''}. Tracking and Personal Squad each have their own. After a change everyone must enter the new one.
        </Typography>
        <Stack gap={2}>
          {askCurrent && <TextField type="password" label="Current password" value={f.currentPassword} onChange={set('currentPassword')} autoComplete="off" />}
          {s.hasPassword && info?.canReset && <Alert severity="info">As an administrator you can reset it without the current password.</Alert>}
          <TextField type="password" label="New password" value={f.newPassword} onChange={set('newPassword')} autoComplete="new-password" helperText="at least 6 characters" />
          <TextField type="password" label="New password again" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between' }}>
        <Box>{s.hasPassword && <Button color="error" onClick={remove} disabled={busy}>Remove password</Button>}</Box>
        <Box>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={busy || !f.newPassword}>Save</Button>
        </Box>
      </DialogActions>
    </Dialog>
  );
}
