import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, Divider, Drawer, IconButton, InputAdornment, LinearProgress, List, ListItemButton, ListItemIcon, ListItemText, Pagination, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography, useMediaQuery
} from '@mui/material';
import { AttachFile as FileIcon, ContactMail as FormsIcon, Groups as CustomersIcon, Lock as LockIcon, Menu as MenuIcon, Person as TagIcon, PersonAdd as NewIcon, Search as SearchIcon } from '@mui/icons-material';
import { messageOf } from '../TajResidencia/SocietyManagement/societyWork';
import { FilesWindow, NewCustomerWindow, TagCustomerWindow } from './AgentPortalWindows';
import portalApi, { getToken, setToken, whenSignedOut } from './portalApi';

export const PORTAL_PATH = '/agent-portal';
const DARK = '#343a40';
const WIDTH = 230;
const PAGE = 50;
const REFRESH_MS = 15000;
const STICK = { position: 'sticky', right: 0, bgcolor: 'inherit', zIndex: 1 }; // the buttons stay in sight on a narrow screen
const LOGO = `${process.env.PUBLIC_URL || ''}/images/taj-logo.png`;
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function SignIn({ onIn }) {
  const [f, setF] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await portalApi.post('/login', f);
      setToken(data.data.token);
      onIn(data.data.agent);
    } catch (err) {
      setError(messageOf(err, 'Could not sign in. Check your connection and try again.'));
      setBusy(false);
    }
  };
  const field = (key, label, props) => <TextField fullWidth required label={label} value={f[key]} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))} {...props} />;
  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', bgcolor: DARK, p: 2 }}>
      <Paper component="form" onSubmit={submit} sx={{ p: 4, width: '100%', maxWidth: 400 }}>
        <Stack spacing={2.5} alignItems="center">
          <Box component="img" src={LOGO} alt="Taj Residencia" sx={{ height: 80, maxWidth: '100%', objectFit: 'contain' }} />
          <Typography variant="h5" component="h1">Agent Portal</Typography>
          {error ? <Alert severity="error" sx={{ width: '100%' }}>{error}</Alert> : null}
          {field('email', 'Email', { type: 'email', autoComplete: 'username', autoFocus: true })}
          {field('password', 'Password', { type: 'password', autoComplete: 'current-password' })}
          <Button type="submit" fullWidth size="large" variant="contained" disabled={busy}>{busy ? <CircularProgress size={24} /> : 'Sign in'}</Button>
        </Stack>
      </Paper>
    </Box>
  );
}

/** A list of the agent, read at once; searching and pages are done here */
const useMine = (path) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setData((await portalApi.get(path)).data.data);
      setError('');
    } catch (err) {
      setError(messageOf(err, 'Could not load this list'));
    }
  }, [path]);
  useEffect(() => {
    load();
    // What the office does (assigned, received, order created) shows without loading the page again
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    const t = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);
  return { data, error, load };
};

function MyTable({ list, columns, search, textOf, empty }) {
  const [page, setPage] = useState(1);
  const rows = useMemo(() => {
    const typed = search.trim().toLowerCase();
    return (list.data?.rows || []).filter((r) => !typed || textOf(r).toLowerCase().includes(typed));
  }, [list.data, search, textOf]);
  useEffect(() => { setPage(1); }, [search]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const now = Math.min(page, pages);
  return (
    <Paper variant="outlined">
      {!list.data && !list.error ? <LinearProgress /> : null}
      <TableContainer sx={{ maxHeight: 'calc(100vh - 230px)' }}>
        <Table size="small" stickyHeader>
          <TableHead><TableRow>{columns.map((c) => <TableCell key={c.label} sx={{ px: 1.25, fontWeight: 700, whiteSpace: 'nowrap', ...(c.stick && { right: 0, zIndex: 3 }) }}>{c.label}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {rows.slice((now - 1) * PAGE, now * PAGE).map((r) => (
              <TableRow key={r.id} sx={{ bgcolor: (t) => (t.palette.mode === 'dark' ? 'background.paper' : '#f0fff0'), '&:nth-of-type(even)': { bgcolor: (t) => (t.palette.mode === 'dark' ? 'grey.900' : '#e2f0e2') } }}>
                {columns.map((c) => <TableCell key={c.label} sx={{ px: 1.25, whiteSpace: c.wrap ? undefined : 'nowrap', ...(c.stick && STICK) }}>{c.render(r)}</TableCell>)}
              </TableRow>
            ))}
            {list.data && !rows.length ? <TableRow><TableCell colSpan={columns.length} align="center" sx={{ py: 6, color: 'text.secondary' }}>{search.trim() ? 'Nothing found.' : empty}</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" sx={{ p: 1.5 }}>
        <Typography variant="body2" color="text.secondary">{rows.length} records</Typography>
        {pages > 1 ? <Pagination count={pages} page={now} onChange={(_, p) => setPage(p)} /> : null}
      </Stack>
    </Paper>
  );
}

const State = ({ yes, on, off }) => <Chip size="small" label={yes ? on : off} sx={{ borderRadius: 0.75, height: 22, color: '#fff', bgcolor: yes ? '#007bff' : '#dc3545' }} />;
const formText = (r) => [r.formNumber, r.reference, r.type, r.customerName, r.customerCode, r.sector, r.narration].join(' ');
const customerText = (r) => [r.name, r.code, r.cnic, r.mobile, ...r.forms].join(' ');

function MyForms({ search }) {
  const list = useMine('/forms');
  const [open, setOpen] = useState(null); // { what: 'tag' | 'files', id }
  const [message, setMessage] = useState('');
  const form = open && list.data?.rows.find((r) => r.id === open.id);
  const button = (r, what, label, Icon, color) => (
    <Tooltip title={label}><IconButton size="small" aria-label={`${label}, form ${r.formNumber}`} onClick={() => setOpen({ what, id: r.id })} sx={{ bgcolor: color, color: '#fff', borderRadius: 0.5, p: 0.4, mr: 0.5, '&:hover': { bgcolor: color, filter: 'brightness(0.9)' } }}><Icon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
  );
  const columns = [
    { label: 'Form Number', render: (r) => r.formNumber }, { label: 'Note Number', render: (r) => r.reference || '-' },
    { label: 'Received', render: (r) => <State yes={r.isReceived} on="Received" off="Not Received" /> },
    { label: 'Order Created', render: (r) => <State yes={r.isOrderCreated} on="Order Created" off="Not Order Created" /> },
    { label: 'Confirmation', render: (r) => <State yes={r.isConfirmed} on="Confirmation Sent" off="Not Confirmation Sent" /> },
    { label: 'Replaced By', render: (r) => `${r.replacedBy || '-'} / ${r.replacedByNote || '-'}` }, { label: 'Narrations', wrap: true, render: (r) => r.narration || '-' }, { label: 'Form Type', render: (r) => r.type || '-' },
    { label: 'Customer', wrap: true, render: (r) => r.customerName || r.customerCode || '-' },
    { label: 'Actions', stick: true, render: (r) => <>{button(r, 'files', r.files.length ? `Files (${r.files.length})` : 'Files', FileIcon, r.files.length ? '#17a2b8' : '#6c757d')}{r.mayTag ? button(r, 'tag', r.customerCode ? 'Change customer' : 'Tag customer', TagIcon, '#28a745') : null}</> }
  ];
  return (
    <>
      {message ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <MyTable list={list} columns={columns} search={search} textOf={formText} empty="No form has been given to you yet." />
      {form && open.what === 'tag' ? <TagCustomerWindow form={form} onClose={() => setOpen(null)} onDone={(text) => { setOpen(null); setMessage(text); list.load(); }} /> : null}
      {form && open.what === 'files' ? <FilesWindow form={form} canAdd={list.data.on} onAdded={list.load} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function MyCustomers({ search }) {
  const list = useMine('/customers');
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState('');
  const columns = [
    { label: 'Code', render: (r) => r.code }, { label: 'Name', render: (r) => r.name }, { label: 'S/O, D/O or W/O', render: (r) => r.relationName || '-' }, { label: 'CNIC', render: (r) => r.cnic || '-' },
    { label: 'Mobile', render: (r) => r.mobile || '-' }, { label: 'Forms', wrap: true, render: (r) => r.forms.join(', ') || '-' }
  ];
  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="h6" component="h1">My Customers</Typography>
        {list.data?.on ? <Button variant="contained" startIcon={<NewIcon />} onClick={() => setAdding(true)}>New customer</Button> : null}
      </Stack>
      {message ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <MyTable list={list} columns={columns} search={search} textOf={customerText} empty="No customer yet." />
      {adding ? <NewCustomerWindow setup={list.data} onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); setMessage(`${c.name} was added with code ${c.code}. Tag the customer on a form in My Forms.`); list.load(); }} /> : null}
    </>
  );
}

function ChangePassword() {
  const [f, setF] = useState({ current: '', password: '', again: '' });
  const [state, setState] = useState(null); // { severity, text }
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (f.password !== f.again) { setState({ severity: 'error', text: 'The new password is not the same in both boxes' }); return; }
    setBusy(true);
    try {
      const { data } = await portalApi.post('/password', { current: f.current, password: f.password });
      setToken(data.data.token);
      setF({ current: '', password: '', again: '' });
      setState({ severity: 'success', text: 'Your password was changed' });
    } catch (err) {
      setState({ severity: 'error', text: messageOf(err, 'Could not change the password') });
    }
    setBusy(false);
  };
  const field = (key, label, autoComplete) => <TextField fullWidth required size="small" type="password" label={label} autoComplete={autoComplete} value={f[key]} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))} />;
  return (
    <Paper variant="outlined" component="form" onSubmit={save} sx={{ p: 3, maxWidth: 420 }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h1">Change Password</Typography>
        {state ? <Alert severity={state.severity}>{state.text}</Alert> : null}
        {field('current', 'Current password', 'current-password')}{field('password', 'New password (8 characters or more)', 'new-password')}{field('again', 'New password again', 'new-password')}
        <Button type="submit" variant="contained" disabled={busy}>Change password</Button>
      </Stack>
    </Paper>
  );
}

const MENU = [['customers', 'My Customers', CustomersIcon], ['forms', 'My Forms', FormsIcon], ['password', 'Change Password', LockIcon]];

/** The page for sales agents, with a sign-in of its own: their forms, their customers. Laid out as the Taj ERP's portal */
export default function AgentPortal() {
  const [agent, setAgent] = useState(null);
  const [checking, setChecking] = useState(Boolean(getToken()));
  const [offline, setOffline] = useState(false);
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState('');
  const wide = useMediaQuery((t) => t.breakpoints.up('md'));
  const check = useCallback(async () => {
    setOffline(false);
    setChecking(true);
    try {
      setAgent((await portalApi.get('/me')).data.data);
    } catch (err) {
      setOffline(err.response?.status !== 401);
    }
    setChecking(false);
  }, []);
  useEffect(() => {
    document.title = 'Agent Portal';
    whenSignedOut(() => setAgent(null));
    if (getToken()) check();
    return () => whenSignedOut(() => {});
  }, [check]);

  if (checking) return <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>;
  if (offline) return <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}><Alert severity="warning" action={<Button color="inherit" onClick={check}>Try again</Button>}>The portal could not be reached.</Alert></Box>;
  if (!agent) return <SignIn onIn={setAgent} />;

  const face = <Avatar sx={{ bgcolor: '#512da8', width: 40, height: 40, fontSize: 15, fontWeight: 700 }}>{initials(agent.name)}</Avatar>;
  const side = (
    <Box sx={{ width: WIDTH, minHeight: '100%', bgcolor: DARK, color: '#c2c7d0' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5 }}><Box component="img" src={LOGO} alt="" sx={{ height: 34 }} /><Typography variant="h6" component="div" noWrap>Agent Portal</Typography></Stack>
      <Divider sx={{ borderColor: '#4b545c' }} />
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 1.5 }}>{face}<Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{agent.name}</Typography></Stack>
      <Divider sx={{ borderColor: '#4b545c' }} />
      <List component="nav">
        {MENU.map(([path, label, Icon]) => (
          <ListItemButton key={path} component={NavLink} to={`${PORTAL_PATH}/${path}`} onClick={() => { setMenu(false); setSearch(''); }} sx={{ color: 'inherit', '&:hover, &.active': { bgcolor: 'rgba(255,255,255,0.12)', color: '#fff' } }}>
            <ListItemIcon sx={{ color: 'inherit', minWidth: 36 }}><Icon fontSize="small" /></ListItemIcon><ListItemText primary={label} primaryTypographyProps={{ variant: 'body2' }} />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );
  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      {wide ? <Box sx={{ flexShrink: 0, bgcolor: DARK }}>{side}</Box> : <Drawer open={menu} onClose={() => setMenu(false)} PaperProps={{ sx: { bgcolor: DARK } }}>{side}</Drawer>}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: 2, py: 1, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
          {wide ? null : <IconButton aria-label="Menu" onClick={() => setMenu(true)}><MenuIcon /></IconButton>}
          <TextField size="small" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ 'aria-label': 'Search' }} sx={{ maxWidth: 300, flex: 1 }} InputProps={{ endAdornment: <InputAdornment position="end"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <Box sx={{ flex: 1 }} />
          {wide ? face : null}
          <Button color="inherit" sx={{ textTransform: 'none', whiteSpace: 'nowrap' }} onClick={() => { setToken(null); setAgent(null); setSearch(''); }}>Log Out</Button>
        </Stack>
        <Box component="main" sx={{ p: 2 }}>
          <Routes>
            <Route path={`${PORTAL_PATH}/forms`} element={<MyForms search={search} />} />
            <Route path={`${PORTAL_PATH}/customers`} element={<MyCustomers search={search} />} />
            <Route path={`${PORTAL_PATH}/password`} element={<ChangePassword />} />
            <Route path="*" element={<Navigate to={`${PORTAL_PATH}/forms`} replace />} />
          </Routes>
        </Box>
      </Box>
    </Box>
  );
}
