import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, MenuItem, Stack, Step, StepContent, StepLabel, Stepper,
  Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import { AttachFile as FileIcon, Check as ApproveIcon, Close as RejectIcon, DeleteOutline as DeleteIcon, EditOutlined as EditIcon, ListAlt as DetailsIcon } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { APPROVALS_URL, ApprovalPage, RECORDS, SaveWindow, TABLE_LINES, useApprovalSetup } from './SocietyApprovalParts';
import { ClosingFacts } from './SocietyClosingParts';
import { fmtDateTime, fmtMoney } from './societyFormat';

export const APPROVAL_STATES = { pending: ['Pending', 'warning'], approved: ['Approved', 'success'], rejected: ['Rejected', 'error'], deleted: ['Deleted', 'default'] };
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx';
const MAX_MB = 10;

const formOf = (values, file) => {
  const form = new FormData();
  Object.entries(values).forEach(([k, v]) => form.append(k, v));
  if (file) form.append('file', file);
  return form;
};
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

function FilePick({ label, file, onChange }) {
  const tooBig = file && file.size > MAX_MB * 1024 * 1024;
  return (
    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
      <Button component="label" variant="outlined" startIcon={<FileIcon />}>{label}<input hidden type="file" accept={ACCEPT} onChange={(e) => { onChange(e.target.files[0] || null); e.target.value = ''; }} /></Button>
      <Typography variant="body2" color={tooBig ? 'error' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>
        {tooBig ? `${file.name} is larger than ${MAX_MB} MB` : file?.name || `PDF, picture, Word or Excel, up to ${MAX_MB} MB`}
      </Typography>
      {file ? <Button size="small" onClick={() => onChange(null)}>Remove</Button> : null}
    </Stack>
  );
}

function FileLink({ file }) {
  const [error, setError] = useState('');
  if (!file?.id) return null;
  const open = async (e) => {
    e.stopPropagation();
    setError('');
    try {
      const res = await api.get(`${APPROVALS_URL}/files/${file.id}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError(' (could not be downloaded)');
    }
  };
  return <><Link component="button" type="button" variant="body2" onClick={open} sx={{ overflowWrap: 'anywhere', textAlign: 'left' }}>{file.name}</Link>{error}</>;
}

function DocumentWindow({ row, types, onClose, onSaved }) {
  const [name, setName] = useState(row?.name || '');
  const [documentType, setType] = useState(row?.documentType || '');
  const [file, setFile] = useState(null);
  const save = () => {
    const form = formOf({ name, documentType }, file);
    return row ? api.put(`${APPROVALS_URL}/documents/${row._id}`, form, MULTIPART) : api.post(`${APPROVALS_URL}/documents`, form, MULTIPART);
  };
  return (
    <SaveWindow title={row ? 'Edit Document' : 'Add Document'} disabled={!name.trim() || !documentType || file?.size > MAX_MB * 1024 * 1024} onClose={onClose} onSave={save} onSaved={() => onSaved(`"${name.trim()}" saved`)}>
      <TextField autoFocus required fullWidth label="Document Name" value={name} inputProps={{ maxLength: 200 }} onChange={(e) => setName(e.target.value)} />
      <TextField select required fullWidth label="Document Type" value={documentType} onChange={(e) => setType(e.target.value)}>
        {types.filter((t) => t.status === 'active' || t._id === documentType).map((t) => <MenuItem key={t._id} value={t._id}>{t.name}</MenuItem>)}
      </TextField>
      <TextField fullWidth disabled label="Status" value="Pending" helperText="Changes by itself as the stages are approved" />
      <FilePick label={row?.file?.id ? 'Replace File' : 'Attach File'} file={file} onChange={setFile} />
      {row?.file?.id && !file ? <Typography variant="body2">Now: {row.file.name}</Typography> : null}
    </SaveWindow>
  );
}

const TAJ_STEPS = ['T&R', 'T&R Supervisor', 'Finance', 'Finance Supervisor', 'Legal, Tax or Audit'];

/** What an approver needs to know about a transfer, as it is now */
export function TransferFacts({ transfer: t }) {
  const { now } = t;
  const person = (p) => `${p.name || 'No name'} (code ${p.code || '—'}, ${p.cnic || 'no CNIC'})`;
  const lines = [
    ['Seller', person(t.seller)],
    ['Purchaser', person(t.purchaser)],
    ...(now ? [
      ['Type and size', [now.typeName, now.plotSize].filter(Boolean).join(', ') || '—'],
      ['Transfer fee', `Rs ${fmtMoney(now.fee)}, paid ${fmtMoney(now.feePaid)}, discount ${fmtMoney(now.feeDiscount)}`],
      ['Tax', now.taxNote || 'not recorded'],
      ...(now.jointPurchasers?.length ? [['Joint purchasers', now.jointPurchasers.map(person).join('; ')]] : []),
      ...(now.through ? [['Through', now.through]] : []),
      ...(now.inTovus ? [] : [['In the Taj ERP', now.isActive ? `waiting at ${TAJ_STEPS[now.stage]}` : 'no longer in progress: finished or cancelled there']])
    ] : [])
  ];
  return (
    <>
      {t.isChanged ? <Alert severity="error">The order, seller or purchaser was changed in the Taj ERP after this was sent. Reject it and send it again.</Alert> : null}
      {lines.map(([label, value]) => <Typography key={label} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{label}: <b>{value}</b></Typography>)}
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={2}>
        <Link component={RouterLink} variant="body2" target="_blank" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${t.orderNumber}`}>Order {t.orderCode}</Link>
        <Link component={RouterLink} variant="body2" target="_blank" to={`${SOCIETY_BASE_PATH}/statement-of-dues?order=${t.orderNumber}`}>Statement of Dues</Link>
      </Stack>
    </>
  );
}

/** The document's way through its stages */
export const Stages = ({ doc: d }) => (
  <Stepper orientation="vertical" activeStep={d.stage}>
    {d.stages.map((s, i) => {
      const done = d.history.find((h) => h.stage === i);
      const waiting = d.state === 'pending' && i === d.stage;
      return (
        // eslint-disable-next-line react/no-array-index-key
        <Step key={i} expanded={Boolean(done)} completed={done?.action === 'approved'}>
          <StepLabel error={done?.action === 'rejected'} optional={<Typography variant="caption" color={waiting ? 'warning.main' : 'text.secondary'}>{s.authorityName}{waiting ? ' – waiting for approval' : ''}</Typography>}>{s.name}</StepLabel>
          {done ? (
            <StepContent>
              <Typography variant="body2">{done.action === 'approved' ? 'Approved' : 'Rejected'} by <b>{done.byName}</b>, {fmtDateTime(done.at)}</Typography>
              {done.note ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{done.note}</Typography> : null}
              <FileLink file={done.file} />
            </StepContent>
          ) : null}
        </Step>
      );
    })}
  </Stepper>
);

const Summary = ({ doc: d }) => (
  <>
    <Typography variant="body2">Type: <b>{d.typeName}</b></Typography>
    <Typography variant="body2">Added by <b>{d.createdByName}</b>, {fmtDateTime(d.createdAt)}</Typography>
    {d.transfer ? <TransferFacts transfer={d.transfer} /> : null}
    {d.request ? <ClosingFacts request={d.request} /> : null}
    {d.state === 'deleted' ? <Typography variant="body2">Deleted by <b>{d.deletedByName}</b>, {fmtDateTime(d.closedAt)}</Typography> : null}
    {d.file?.id ? <Typography component="div" variant="body2">File: <FileLink file={d.file} /></Typography> : <Typography variant="body2" color="text.secondary">No file attached</Typography>}
  </>
);

export const DetailsWindow = ({ doc, onClose }) => (
  <Dialog open onClose={onClose} fullWidth maxWidth="sm">
    <DialogTitle sx={{ overflowWrap: 'anywhere' }}>{doc.name}</DialogTitle>
    <DialogContent dividers><Stack spacing={1.5}><Summary doc={doc} /><Stages doc={doc} /></Stack></DialogContent>
    <DialogActions><Button variant="outlined" onClick={onClose}>Close</Button></DialogActions>
  </Dialog>
);

/** Starts the approval of a transfer */
export function SendTransferWindow({ transfer: t, inTovus, onClose, onSaved }) {
  const { setup, error } = useApprovalSetup();
  const [file, setFile] = useState(null);
  const type = setup?.types.find((x) => x.number === 2);
  const stages = type ? setup.stages.filter((s) => s.documentType === type._id) : [];
  const authorityOf = (s) => setup.authorities.find((a) => a._id === s.authority);
  const without = stages.filter((s) => !authorityOf(s)?.users.length && !authorityOf(s)?.inPreAudit);
  return (
    <SaveWindow title={`Send transfer ${t.tajId} for approval?`} saveLabel="Send for Approval" disabled={!stages.length || file?.size > MAX_MB * 1024 * 1024} onClose={onClose}
      onSave={() => api.post(`${APPROVALS_URL}/transfers/${t.tajId}`, formOf({}, file), MULTIPART)} onSaved={() => onSaved(`Transfer ${t.tajId} sent for approval`)}>
      <Typography>Order {t.orderCode}: {t.seller.name || 'No name'} to <b>{t.purchaser.name || 'no purchaser yet'}</b></Typography>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {setup && !stages.length ? <Alert severity="error">The document type &quot;Transfer&quot; has no approval stages. Add them in Approval Stages first.</Alert> : null}
      {stages.length ? <Typography variant="body2">It goes through {stages.length} stages, first to <b>{authorityOf(stages[0])?.name}</b>.</Typography> : null}
      {without.length ? <Alert severity="warning">Nobody can approve yet for: {without.map((s) => authorityOf(s)?.name).join(', ')}. Add users in Approval Authorities, or the transfer stops there.</Alert> : null}
      {inTovus ? null : <Alert severity="info">This approval is kept in Tovus. The transfer still has to be approved in the Taj ERP too.</Alert>}
      <FilePick label="Attach File" file={file} onChange={setFile} />
    </SaveWindow>
  );
}

export function DecideWindow({ doc, action, onClose, onSaved }) {
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const approve = action === 'approve';
  const stage = doc.stages[doc.stage];
  const next = doc.stages[doc.stage + 1];
  let effect = doc.transfer?.now?.inTovus ? 'The transfer goes back to the transfer desk, which corrects it and sends it again, or cancels it.' : 'The document is then rejected and goes no further.';
  if (approve) effect = next ? `It then goes to ${next.authorityName} (${next.name}).` : doc.transfer?.now?.inTovus ? `This is the last stage: ${doc.transfer.purchaser.name} is then the owner of order ${doc.transfer.orderCode}.` : 'This is the last stage: the document is then approved.';
  if (doc.request && !approve) effect = 'The request is then closed and its order gets its old status back.';
  if (doc.request && approve && !next) effect = `This is the last stage: ${doc.request.label} is then carried out, and that cannot be undone here.`;
  return (
    <SaveWindow title={`${approve ? 'Approve' : 'Reject'} "${doc.name}"?`} saveLabel={approve ? 'Approve' : 'Reject'} color={approve ? 'primary' : 'error'} disabled={(!approve && !note.trim()) || file?.size > MAX_MB * 1024 * 1024}
      onClose={onClose} onSave={() => api.post(`${APPROVALS_URL}/documents/${doc._id}/${action}`, formOf({ stage: doc.stage, note, ...(doc.request?.now ? { revision: doc.request.now.revision } : {}) }, file), MULTIPART)} onSaved={() => onSaved(`"${doc.name}" ${approve ? 'approved' : 'rejected'}`)}>
      <Summary doc={doc} />
      <Alert severity="info">You decide as {stage.authorityName} (stage {doc.stage + 1} of {doc.stages.length}, {stage.name}). {effect}</Alert>
      <TextField fullWidth multiline minRows={2} required={!approve} label={approve ? 'Note (optional)' : 'Reason'} value={note} inputProps={{ maxLength: 1000 }} onChange={(e) => setNote(e.target.value)} />
      {stage.canUpload ? <FilePick label="Upload File" file={file} onChange={setFile} /> : null}
    </SaveWindow>
  );
}

/** Documents page, or My Approvals (mine) */
function DocumentList({ mine }) {
  const { setup, error: setupError } = useApprovalSetup();
  const [form, setForm] = useState({ name: '', type: '', state: '' });
  const [query, setQuery] = useState({ name: '', type: '', state: '', view: 'waiting', page: 0, limit: RECORDS[0] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mineNow = latest.current;
    setLoading(true);
    try {
      const { page, limit, name, type, state, view } = query;
      const params = { page: page + 1, limit, ...(mine ? { view } : { name, type, state }) };
      const res = (await api.get(`${APPROVALS_URL}/${mine ? 'my-approvals' : 'documents'}`, { params })).data.data;
      if (mineNow !== latest.current) return;
      setData(res);
      setError('');
      const last = Math.max(0, Math.ceil(res.total / limit) - 1);
      if (page > last) setQuery((q) => ({ ...q, page: last }));
    } catch (err) {
      if (mineNow === latest.current) setError(err.response?.data?.message || 'Could not load the documents');
    } finally {
      if (mineNow === latest.current) setLoading(false);
    }
  }, [query, mine]);
  useEffect(() => { load(); }, [load]);

  const show = (window, row) => { setMessage(''); setOpen({ window, row }); };
  const windowProps = { onClose: () => setOpen(null), onSaved: (text) => { setOpen(null); setMessage(text); load(); } };
  const search = (e) => { e.preventDefault(); setQuery((q) => ({ ...q, ...form, page: 0 })); };
  const rows = data?.documents || [];
  const canChange = (d) => setup?.canEdit && !d.request && d.state === 'pending' && (d.isMine || setup.isAdmin);
  const inNone = mine && setup && query.view === 'waiting' && !rows.length;

  return (
    <ApprovalPage title={mine ? 'My Approvals' : 'Documents Management'} addLabel="Add New Document" onAdd={!mine && setup?.canEdit ? () => show('edit') : null} loading={loading} error={error || setupError} message={message}>
      {mine ? (
        <Tabs value={query.view} onChange={(_, view) => { setData(null); setQuery((q) => ({ ...q, view, page: 0 })); }} sx={{ mb: 2, '& .MuiTab-root': { textTransform: 'none' } }}>
          <Tab value="waiting" label="Waiting for me" />
          <Tab value="done" label="Decided by me" />
        </Tabs>
      ) : (
        <Stack component="form" onSubmit={search} direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mb: 2 }}>
          <TextField size="small" label="Search by Name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} sx={{ width: { xs: '100%', sm: 300 } }} />
          <TextField select size="small" label="Document Type" value={form.type} sx={{ minWidth: 170 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
            <MenuItem value="">All Types</MenuItem>
            {(setup?.types || []).map((t) => <MenuItem key={t._id} value={t._id}>{t.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={form.state} sx={{ minWidth: 140 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}>
            <MenuItem value="">All Status</MenuItem>
            {Object.entries(APPROVAL_STATES).map(([k, [label]]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained">Search</Button>
          <Button onClick={() => { const none = { name: '', type: '', state: '' }; setForm(none); setQuery((q) => ({ ...q, ...none, page: 0 })); }}>Reset</Button>
        </Stack>
      )}
      {data ? (
        <>
          <TableContainer>
            <Table size="small" sx={TABLE_LINES}>
              <TableHead><TableRow>{['ID', 'Document Name', 'Document Type', 'Status', 'Created Date', 'Created By', 'Actions'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
              <TableBody>
                {rows.map((d) => {
                  const [label, color] = APPROVAL_STATES[d.state];
                  return (
                    <TableRow key={d._id} hover>
                      <TableCell>{d.number}</TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>{d.name}</TableCell>
                      <TableCell>{d.typeName}</TableCell>
                      <TableCell>
                        <Chip size="small" color={color} label={label} />
                        {d.state === 'pending' ? <Typography variant="caption" color="text.secondary" display="block">Stage {d.stage + 1} of {d.stages.length}: {d.stages[d.stage].authorityName}</Typography> : null}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(d.createdAt)}</TableCell>
                      <TableCell>{d.createdByName}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {d.canDecide ? (
                          <>
                            <Tooltip title="Approve"><IconButton size="small" color="success" aria-label={`Approve ${d.name}`} onClick={() => show('approve', d)}><ApproveIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Reject"><IconButton size="small" color="error" aria-label={`Reject ${d.name}`} onClick={() => show('reject', d)}><RejectIcon fontSize="small" /></IconButton></Tooltip>
                          </>
                        ) : null}
                        <Tooltip title="Details"><IconButton size="small" color="primary" aria-label={`Details of ${d.name}`} onClick={() => show('details', d)}><DetailsIcon fontSize="small" /></IconButton></Tooltip>
                        {!mine && canChange(d) ? (
                          <>
                            {d.stage === 0 && !d.transfer ? <Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${d.name}`} onClick={() => show('edit', d)}><EditIcon fontSize="small" /></IconButton></Tooltip> : null}
                            <Tooltip title="Delete"><IconButton size="small" aria-label={`Delete ${d.name}`} onClick={() => show('delete', d)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                          </>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!rows.length ? <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>{inNone ? 'Nothing is waiting for you.' : 'No documents.'}</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={data.total} page={Math.min(query.page, Math.max(0, Math.ceil(data.total / query.limit) - 1))} rowsPerPage={query.limit} rowsPerPageOptions={RECORDS} labelRowsPerPage="Records"
            onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))} onRowsPerPageChange={(e) => { const limit = Number(e.target.value); setQuery((q) => ({ ...q, limit, page: 0 })); }} />
        </>
      ) : null}
      {open?.window === 'edit' ? <DocumentWindow row={open.row} types={setup.types} {...windowProps} /> : null}
      {open?.window === 'details' ? <DetailsWindow doc={open.row} onClose={windowProps.onClose} /> : null}
      {open?.window === 'approve' || open?.window === 'reject' ? <DecideWindow doc={open.row} action={open.window} {...windowProps} /> : null}
      {open?.window === 'delete' ? (
        <SaveWindow title={`Delete "${open.row.name}"?`} saveLabel="Delete" color="error" maxWidth="xs" onClose={windowProps.onClose} onSave={() => api.delete(`${APPROVALS_URL}/documents/${open.row._id}`)} onSaved={() => windowProps.onSaved(`"${open.row.name}" deleted`)}>
          <Typography>Its approval stops. It can still be found with the status Deleted.</Typography>
        </SaveWindow>
      ) : null}
    </ApprovalPage>
  );
}

export const ApprovalDocumentsPage = () => <DocumentList mine={false} />;
export const MyApprovalsPage = () => <DocumentList mine />;
