import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, FormControlLabel, Grid, IconButton, LinearProgress, Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import { Add as AddIcon, Edit as EditIcon, OpenInNew as OpenIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyAgentField from './SocietyAgentField';
import { FormWindow } from './SocietyCharges';
import { ChangeLog } from './SocietyWorkParts';
import { fmtDateTime } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

const URL = `${WORK_URL}/agent-logins`;

function LoginWindow({ login, onSaved, onClose }) {
  const [f, setF] = useState({ agentId: '', email: login?.email || '', password: '', isActive: login ? login.isActive : true });
  const save = async () => {
    if (login) await api.put(`${URL}/${login.id}`, f);
    else await api.post(URL, f);
    onSaved(login ? `The login of ${login.agentName} was changed` : `The login was added. Give the agent the email, the password and the portal's address.`);
  };
  return (
    <FormWindow title={login ? `Login of ${login.agentName}` : 'New agent login'} button={login ? 'Save changes' : 'Add login'} onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {login ? null : <Grid item xs={12}><SocietyAgentField required value={f.agentId} onChange={(agentId) => setF((v) => ({ ...v, agentId }))} /></Grid>}
        <Grid item xs={12} sm={6}><TextField fullWidth required size="small" type="email" label="Email" autoComplete="off" value={f.email} onChange={(e) => setF((v) => ({ ...v, email: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={6}>
          <TextField fullWidth required={!login} size="small" type="password" label={login ? 'New password' : 'Password'} autoComplete="new-password" helperText={login ? 'Empty: the password stays' : '8 characters or more'} value={f.password} onChange={(e) => setF((v) => ({ ...v, password: e.target.value }))} />
        </Grid>
        {login ? <Grid item xs={12}><FormControlLabel label="May sign in" control={<Switch checked={f.isActive} onChange={(e) => setF((v) => ({ ...v, isActive: e.target.checked }))} />} /></Grid> : null}
        {login?.log?.length ? <Grid item xs={12}><ChangeLog log={login.log} /></Grid> : null}
      </Grid>
    </FormWindow>
  );
}

/** Society Management → Agent Portal: opens the agents' own page, and who may sign in there */
export default function SocietyAgentPortal() {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null); // { login }
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setData((await api.get(URL)).data.data);
      setError('');
    } catch (err) {
      setError(messageOf(err, 'Could not load the logins'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const may = data?.may?.change;
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">Agents sign in with these logins and see the forms given to them in Form Series.</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<OpenIcon />} href="/agent-portal" target="_blank" rel="noopener">Open Agent Portal</Button>
          {may ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen({})}>New agent login</Button> : null}
        </Stack>
      </Stack>
      {message ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      <Paper variant="outlined">
        {!data && !error ? <LinearProgress /> : null}
        <TableContainer>
          <Table size="small">
            <TableHead><TableRow>{['Agent', 'Email', 'Forms', 'Last sign-in', 'May sign in', ''].map((h) => <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {(data?.rows || []).map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>{r.agentName}</TableCell><TableCell>{r.email}</TableCell><TableCell>{r.forms}</TableCell><TableCell>{r.lastLoginAt ? fmtDateTime(r.lastLoginAt) : 'Never'}</TableCell>
                  <TableCell><Chip size="small" variant="outlined" color={r.isActive ? 'success' : 'default'} label={r.isActive ? 'Yes' : 'No'} /></TableCell>
                  <TableCell align="right">{may ? <Tooltip title="Change"><IconButton size="small" aria-label={`Change the login of ${r.agentName}`} onClick={() => setOpen({ login: r })}><EditIcon fontSize="small" /></IconButton></Tooltip> : null}</TableCell>
                </TableRow>
              ))}
              {data && !data.rows.length ? <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5, color: 'text.secondary' }}>No agent has a login yet.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
      {open ? <LoginWindow login={open.login} onClose={() => setOpen(null)} onSaved={(text) => { setOpen(null); setMessage(text); load(); }} /> : null}
    </Box>
  );
}
