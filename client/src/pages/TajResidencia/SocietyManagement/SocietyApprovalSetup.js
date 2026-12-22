import React, { useState } from 'react';
import {
  Alert, Button, Chip, FormControlLabel, IconButton, List, ListItem, ListItemText, MenuItem, Stack, Switch, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { DeleteOutline as DeleteIcon, EditOutlined as EditIcon, GroupOutlined as UsersIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { APPROVALS_URL, ApprovalPage, RECORDS, SaveWindow, TABLE_LINES, useApprovalSetup } from './SocietyApprovalParts';

const fits = (text, search) => search.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.toLowerCase().includes(w));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const DeleteWindow = ({ what, url, note, onClose, onSaved }) => (
  <SaveWindow title={`Delete "${what}"?`} saveLabel="Delete" color="error" maxWidth="xs" onClose={onClose} onSave={() => api.delete(`${APPROVALS_URL}/${url}`)} onSaved={() => onSaved(`"${what}" deleted`)}>
    <Typography>{note}</Typography>
  </SaveWindow>
);

/** Add or edit a document type or an authority */
function NameWindow({ row, label, url, nameLabel, onClose, onSaved }) {
  const [name, setName] = useState(row?.name || '');
  const [status, setStatus] = useState(row?.status || 'active');
  const save = () => (row ? api.put(`${APPROVALS_URL}/${url}/${row._id}`, { name, status }) : api.post(`${APPROVALS_URL}/${url}`, { name, status }));
  return (
    <SaveWindow title={`${row ? 'Edit' : 'Add'} ${label}`} disabled={!name.trim()} onClose={onClose} onSave={save} onSaved={() => onSaved(`"${name.trim()}" saved`)}>
      <TextField autoFocus required fullWidth label={nameLabel} value={name} inputProps={{ maxLength: 150 }} onChange={(e) => setName(e.target.value)} />
      <TextField select fullWidth label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <MenuItem value="active">Active</MenuItem>
        <MenuItem value="inactive">Inactive</MenuItem>
      </TextField>
    </SaveWindow>
  );
}

/** The users who can approve for an authority */
function UsersWindow({ authority, isAdmin, onClose, onSaved }) {
  const [users, setUsers] = useState(authority.users);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState(null);
  const [error, setError] = useState('');
  const find = async () => {
    if (!search.trim()) return;
    setError('');
    try {
      setFound((await api.get(`${APPROVALS_URL}/users`, { params: { search: search.trim() } })).data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not search the users');
    }
  };
  const isIn = (u) => users.some((x) => x._id === u._id);
  const line = (u) => [u.email, u.job].filter(Boolean).join(' · ');
  return (
    <SaveWindow title={`Users of ${authority.name}`} disabled={!isAdmin} onClose={onClose}
      onSave={() => api.put(`${APPROVALS_URL}/authorities/${authority._id}/users`, { users: users.map((u) => u._id) })} onSaved={() => onSaved(`Users of "${authority.name}" saved`)}>
      <Typography variant="body2" color="text.secondary">Any one of these users can approve the stages of this authority.</Typography>
      {users.length ? (
        <List dense disablePadding sx={{ border: 1, borderColor: 'divider' }}>
          {users.map((u) => (
            <ListItem key={u._id} secondaryAction={isAdmin ? <IconButton size="small" aria-label={`Remove ${u.name}`} onClick={() => setUsers((l) => l.filter((x) => x._id !== u._id))}><DeleteIcon fontSize="small" /></IconButton> : null}>
              <ListItemText primary={u.name} secondary={line(u)} />
            </ListItem>
          ))}
        </List>
      ) : <Alert severity="warning">Nobody is in this authority yet, so its stages cannot be approved.</Alert>}
      {isAdmin ? (
        <>
          <Stack direction="row" spacing={1}>
            {/* Enter searches here; it must not save the window */}
            <TextField size="small" fullWidth label="Find a user by name or email" value={search} onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
            <Button variant="outlined" onClick={find}>Search</Button>
          </Stack>
          {error ? <Alert severity="error">{error}</Alert> : null}
          {found && !found.length ? <Typography variant="body2" color="text.secondary">No active user found.</Typography> : null}
          {found?.length ? (
            <List dense disablePadding sx={{ maxHeight: 260, overflow: 'auto' }}>
              {found.map((u) => (
                <ListItem key={u._id} secondaryAction={<Button size="small" disabled={isIn(u)} aria-label={`Add ${u.name}`} onClick={() => setUsers((l) => [...l, u])}>{isIn(u) ? 'Added' : 'Add'}</Button>}>
                  <ListItemText primary={u.name} secondary={line(u)} />
                </ListItem>
              ))}
            </List>
          ) : null}
        </>
      ) : null}
    </SaveWindow>
  );
}

function StageWindow({ row, setup, startType, onClose, onSaved }) {
  const countOf = (type) => setup.stages.filter((s) => s.documentType === type).length;
  const [form, setForm] = useState(() => {
    if (row) return { name: row.name, documentType: row.documentType, authority: row.authority, order: String(row.order), canUpload: row.canUpload };
    return { name: '', documentType: startType, authority: '', order: startType ? String(countOf(startType) + 1) : '', canUpload: false };
  });
  const set = (change) => setForm((f) => ({ ...f, ...change }));
  const body = { ...form, order: Number(form.order) };
  const authorities = setup.authorities.filter((a) => a.status === 'active' || a._id === form.authority);
  return (
    <SaveWindow title={row ? 'Edit Stage' : 'Add Stage'} disabled={!form.name.trim() || !form.documentType || !form.authority || !form.order} onClose={onClose}
      onSave={() => (row ? api.put(`${APPROVALS_URL}/stages/${row._id}`, body) : api.post(`${APPROVALS_URL}/stages`, body))} onSaved={() => onSaved(`Stage "${form.name.trim()}" saved`)}>
      <TextField autoFocus required fullWidth label="Stage Name" value={form.name} inputProps={{ maxLength: 150 }} onChange={(e) => set({ name: e.target.value })} />
      <TextField select required fullWidth label="Document Type" value={form.documentType} onChange={(e) => set({ documentType: e.target.value, ...(row ? {} : { order: String(countOf(e.target.value) + 1) }) })}>
        {setup.types.map((t) => <MenuItem key={t._id} value={t._id}>{t.name}</MenuItem>)}
      </TextField>
      <TextField required fullWidth type="number" label="Order Number" value={form.order} inputProps={{ min: 1, max: 100, step: 1 }} helperText="The stages after it move by themselves" onChange={(e) => set({ order: e.target.value })} />
      <TextField select required fullWidth label="Authority" value={form.authority} onChange={(e) => set({ authority: e.target.value })}>
        {authorities.map((a) => <MenuItem key={a._id} value={a._id}>{a.name}</MenuItem>)}
      </TextField>
      <FormControlLabel control={<Switch checked={form.canUpload} onChange={(e) => set({ canUpload: e.target.checked })} />} label="Can upload a file when approving" />
      <Typography variant="body2" color="text.secondary">Documents already going through approval keep the stages they started with.</Typography>
    </SaveWindow>
  );
}

const RecordsSelect = ({ value, onChange }) => (
  <TextField select size="small" label="Records" value={value} sx={{ minWidth: 100 }} onChange={(e) => onChange(Number(e.target.value))}>
    {RECORDS.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
  </TextField>
);
const RowButtons = ({ name, onEdit, onDelete }) => (
  <>
    <Tooltip title="Edit"><IconButton size="small" color="primary" aria-label={`Edit ${name}`} onClick={onEdit}><EditIcon fontSize="small" /></IconButton></Tooltip>
    <Tooltip title="Delete"><IconButton size="small" color="error" aria-label={`Delete ${name}`} onClick={onDelete}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
  </>
);
const StatusChip = ({ status }) => <Chip size="small" color={status === 'active' ? 'success' : 'default'} label={status === 'active' ? 'Active' : 'Inactive'} />;

const useSetupPage = () => {
  const { setup, error, load } = useApprovalSetup();
  const [open, setOpen] = useState(null); // { window, row }
  const [message, setMessage] = useState('');
  const show = (window, row) => { setMessage(''); setOpen({ window, row }); };
  const windowProps = { onClose: () => setOpen(null), onSaved: (text) => { setOpen(null); setMessage(text); load(); } };
  return { setup, open, show, windowProps, frame: { loading: !setup && !error, error, message } };
};

/** Document types or authorities: a searchable list of names */
function NamedList({ kind }) {
  const isType = kind === 'types';
  const { setup, open, show, windowProps, frame } = useSetupPage();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(RECORDS[0]);
  const label = isType ? 'Approval Type' : 'Role';
  const rows = (setup?.[kind] || []).filter((r) => fits(r.name, search) && (!status || r.status === status));
  const at = Math.min(page, Math.max(0, Math.ceil(rows.length / limit) - 1));
  const stagesOf = (r) => setup.stages.filter((s) => (isType ? s.documentType : s.authority) === r._id).length;
  // A booking (type 1) needs no approval, and Audit approves in Pre Audit
  const booking = setup?.types.find((t) => t.number === 1)?._id;
  const empty = !isType && setup ? setup.authorities.filter((a) => !a.users.length && !a.inPreAudit && setup.stages.some((s) => s.authority === a._id && s.documentType !== booking)) : [];

  return (
    <ApprovalPage {...frame} title={isType ? 'Approval Type Management' : 'Approval Authorities Management'} addLabel={isType ? 'Add New Type' : 'Add New Role'} onAdd={setup?.isAdmin ? () => show('edit') : null}>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mb: 2 }}>
        <TextField size="small" label={isType ? 'Search by Name' : 'Search by Description'} value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} sx={{ width: { xs: '100%', sm: 320 } }} />
        <TextField select size="small" label="Status" value={status} sx={{ minWidth: 140 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} onChange={(e) => { setStatus(e.target.value); setPage(0); }}>
          <MenuItem value="">All Status</MenuItem>
          <MenuItem value="active">Active</MenuItem>
          <MenuItem value="inactive">Inactive</MenuItem>
        </TextField>
        <RecordsSelect value={limit} onChange={(n) => { setLimit(n); setPage(0); }} />
        <Button onClick={() => { setSearch(''); setStatus(''); setPage(0); }}>Reset</Button>
      </Stack>
      {empty.length ? <Alert severity="warning" sx={{ mb: 2 }}>No users yet: {empty.map((a) => a.name).join(', ')}. Documents stop at their stages until you add users.</Alert> : null}
      {setup ? (
        <>
          <TableContainer>
            <Table size="small" sx={TABLE_LINES}>
              <TableHead><TableRow>{['ID', isType ? 'Name' : 'Description', 'Status', isType ? 'Stages' : 'User Count', ...(isType ? ['Pending Documents'] : []), 'Actions'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
              <TableBody>
                {rows.slice(at * limit, (at + 1) * limit).map((r) => (
                  <TableRow key={r._id} hover>
                    <TableCell>{r.number}</TableCell>
                    <TableCell>{r.name}</TableCell>
                    <TableCell><StatusChip status={r.status} /></TableCell>
                    <TableCell>{isType ? stagesOf(r) : r.inPreAudit ? <Typography variant="caption">Approved in Audit, Pre Audit</Typography> : <Chip size="small" color={r.users.length ? 'primary' : 'default'} label={r.users.length} />}</TableCell>
                    {isType ? <TableCell>{r.pending}</TableCell> : null}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {setup.isAdmin ? <RowButtons name={r.name} onEdit={() => show('edit', r)} onDelete={() => show('delete', r)} /> : null}
                      {!isType ? <Tooltip title="Users"><IconButton size="small" color="warning" aria-label={`Users of ${r.name}`} onClick={() => show('users', r)}><UsersIcon fontSize="small" /></IconButton></Tooltip> : null}
                    </TableCell>
                  </TableRow>
                ))}
                {!rows.length ? <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4, color: 'text.secondary' }}>Nothing found.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={rows.length} page={at} rowsPerPage={limit} rowsPerPageOptions={[]} onPageChange={(_, p) => setPage(p)} />
        </>
      ) : null}
      {open?.window === 'edit' ? <NameWindow row={open.row} label={label} url={kind} nameLabel={isType ? 'Name' : 'Description'} {...windowProps} /> : null}
      {open?.window === 'users' ? <UsersWindow authority={open.row} isAdmin={setup.isAdmin} {...windowProps} /> : null}
      {open?.window === 'delete' ? (
        <DeleteWindow what={open.row.name} url={`${kind}/${open.row._id}`} note={isType ? `Its ${plural(stagesOf(open.row), 'stage')} will be deleted too.` : 'Its users can then no longer approve for it.'} {...windowProps} />
      ) : null}
    </ApprovalPage>
  );
}

export const ApprovalTypesPage = () => <NamedList kind="types" />;
export const ApprovalAuthoritiesPage = () => <NamedList kind="authorities" />;

/** The stages of each document type, in the order they approve */
export function ApprovalStagesPage() {
  const { setup, open, show, windowProps, frame } = useSetupPage();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const authorityOf = (id) => setup.authorities.find((a) => a._id === id);
  const groups = (setup?.types || []).filter((t) => !type || t._id === type)
    .map((t) => ({ ...t, stages: setup.stages.filter((s) => s.documentType === t._id && fits(s.name, search)) }))
    .filter((t) => !search || t.stages.length);

  return (
    <ApprovalPage {...frame} title="Approval Stages Management" addLabel="Add Stage" onAdd={setup?.isAdmin ? () => show('edit') : null}>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mb: 2 }}>
        <TextField size="small" label="Search Stage Name" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: { xs: '100%', sm: 300 } }} />
        <TextField select size="small" label="Document Type" value={type} sx={{ minWidth: 200 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} onChange={(e) => setType(e.target.value)}>
          <MenuItem value="">All Document Types</MenuItem>
          {(setup?.types || []).map((t) => <MenuItem key={t._id} value={t._id}>{t.name}</MenuItem>)}
        </TextField>
        <Button onClick={() => { setSearch(''); setType(''); }}>Reset</Button>
      </Stack>
      {setup ? (
        <TableContainer>
          <Table size="small" sx={TABLE_LINES}>
            <TableHead><TableRow>{['ID', 'Stage Name', 'Order Number', 'Document Type', 'Authority', 'Can Upload', 'Actions'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {groups.map((t) => (
                <React.Fragment key={t._id}>
                  <TableRow sx={{ bgcolor: 'action.hover' }}><TableCell colSpan={7} align="center" sx={{ fontWeight: 700, borderTop: 2, borderTopColor: 'primary.main' }}>{t.name} ({plural(t.stages.length, 'stage')})</TableCell></TableRow>
                  {t.stages.map((s) => {
                    const authority = authorityOf(s.authority);
                    return (
                      <TableRow key={s._id} hover>
                        <TableCell>{s.number}</TableCell>
                        <TableCell>{s.name}</TableCell>
                        <TableCell>{s.order}</TableCell>
                        <TableCell>{t.name}</TableCell>
                        <TableCell>{authority?.name}{authority && !authority.users.length && !authority.inPreAudit ? <Typography variant="caption" color="warning.main" display="block">No users yet</Typography> : null}</TableCell>
                        <TableCell><Chip size="small" color={s.canUpload ? 'success' : 'default'} label={s.canUpload ? 'Yes' : 'No'} /></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{setup.isAdmin ? <RowButtons name={`${s.name}, stage ${s.order} of ${t.name}`} onEdit={() => show('edit', s)} onDelete={() => show('delete', s)} /> : null}</TableCell>
                      </TableRow>
                    );
                  })}
                </React.Fragment>
              ))}
              {!groups.length ? <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>No stage found.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
      {open?.window === 'edit' ? <StageWindow row={open.row} setup={setup} startType={type} {...windowProps} /> : null}
      {open?.window === 'delete' ? <DeleteWindow what={open.row.name} url={`stages/${open.row._id}`} note="The stages after it move up. Documents already going through approval keep the stages they started with." {...windowProps} /> : null}
    </ApprovalPage>
  );
}
