import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Chip, Grid, Link, Stack, Typography } from '@mui/material';
import { Add as AddIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { FileButton, Filters, OrderField, ReasonWindow, WorkTable, makeField, useWorkList } from './SocietyWorkParts';
import { fmtDateTime } from './societyFormat';
import { WORK_URL, messageOf, openFile, uploadForm } from './societyWork';

const PATH = '/documents';

function AddWindow({ setup, order, onSaved, onClose }) {
  const [f, setF] = useState({ orderNumber: order ? String(order) : '', nature: setup.natures[0], type: '', title: '', notes: '' });
  const [file, setFile] = useState(null);
  const field = makeField(f, setF);
  const save = async () => {
    if (!file) throw Object.assign(new Error(), { response: { data: { message: 'Choose the file' } } });
    await api.post(`${WORK_URL}${PATH}`, uploadForm(f, file));
    onSaved(`Added to order ${f.orderNumber.trim()}`);
  };
  return (
    <FormWindow title="Add a document" button="Add" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid item xs={12}><OrderField value={f.orderNumber} disabled={Boolean(order)} onChange={(orderNumber) => setF((v) => ({ ...v, orderNumber }))} /></Grid>
        {field('nature', 'Kind', { choices: setup.natures, required: true })}
        {field('type', 'Document type', { choices: [{ value: '', label: 'Not given' }, ...setup.types] })}
        {field('title', 'Title (the file name if empty)', { sm: 12 })}
        {field('notes', 'Notes', { sm: 12, multiline: true })}
        <Grid item xs={12}><FileButton file={file} onPick={setFile} label="Choose the file" /><Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 0.5 }}>PDF, picture, Word or Excel, up to 10 MB</Typography></Grid>
      </Grid>
    </FormWindow>
  );
}

/** The papers of all orders, or of one (`order`) */
export function DocumentList({ order }) {
  const [filters, setFilters] = useState({ search: '', nature: '', type: '', file: '', ...(order ? { order: String(order) } : {}) });
  const list = useWorkList(PATH, filters);
  const [open, setOpen] = useState(null); // 'add', or the paper to delete
  const [message, setMessage] = useState(null);
  const { data } = list;
  const may = data?.may || {};
  const failed = (err, text) => setMessage({ severity: 'error', text: messageOf(err, text) });
  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); list.load(); };
  const attach = async (r, file) => {
    try {
      await api.post(`${WORK_URL}${PATH}/${r._id}/file`, uploadForm({}, file));
      saved(`The file of "${r.title}" was added`);
    } catch (err) { failed(err, 'Could not add the file'); }
  };
  const columns = [
    ...(order ? [] : [{ key: 'orderNumber', label: 'Order', render: (r) => (r.orderNumber ? <Link component={RouterLink} fontWeight={700} to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${r.orderNumber}`}>{r.orderNumber}</Link> : '—') }, { key: 'customerName', label: 'Customer' }]),
    { key: 'title', label: 'Document', minWidth: 220, render: (r) => <Box sx={{ overflowWrap: 'anywhere' }}>{r.title}{r.notes ? <Typography variant="caption" display="block" color="text.secondary">{r.notes}</Typography> : null}</Box> },
    { key: 'nature', label: 'Kind' }, { key: 'type', label: 'Type' }, { key: 'date', label: 'Added', oneLine: true, render: (r) => <>{fmtDateTime(r.date)}<Typography variant="caption" display="block" color="text.secondary">{r.byName}</Typography></> },
    {
      key: 'actions', label: '', align: 'right', oneLine: true,
      render: (r) => (
        <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
          {r.file?.id ? <Button size="small" onClick={() => openFile(`${PATH}/${r._id}/file`, r.file.name).catch((err) => failed(err, 'Could not open the file'))}>Open</Button>
            : data?.on && may.save ? <FileButton onPick={(f) => attach(r, f)} label="Add file" variant="text" /> : <Chip size="small" variant="outlined" label="File in Taj" />}
          {data?.on && may.change ? <Button size="small" color="error" onClick={() => { setMessage(null); setOpen(r); }}>Delete</Button> : null}
        </Stack>
      )
    }
  ];
  return (
    <Box>
      {data?.on && may.save ? <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}><Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => { setMessage(null); setOpen('add'); }}>Add a document</Button></Stack> : null}
      {data && !data.on ? <Alert severity="info" sx={{ mb: 2 }}>View only: documents are added in the Taj ERP until the switch-over.</Alert> : null}
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      {order ? null : (
        <Filters value={filters} onChange={setFilters} size={3} fields={[
          { key: 'search', label: 'Order, name, CNIC or title' }, { key: 'nature', label: 'Kind', choices: data?.natures || [] }, { key: 'type', label: 'Document type', choices: data?.types || [] },
          { key: 'file', label: 'File', choices: [{ value: 'here', label: 'Only with the file in Tovus' }] }
        ]} />
      )}
      <WorkTable list={list} columns={columns} rowKey={(r) => r._id} empty={order ? 'No documents for this order yet.' : 'No document matches this search.'} />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>Documents scanned in the Taj ERP are listed here; their files are still on its server.</Typography>
      {open === 'add' ? <AddWindow setup={data} order={order} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?._id ? (
        <ReasonWindow title={`Delete "${open.title}"?`} button="Delete" color="error" onClose={() => setOpen(null)}
          onSave={async (reason) => { await api.post(`${WORK_URL}${PATH}/${open._id}/delete`, { reason }); saved('The document was deleted'); }} />
      ) : null}
    </Box>
  );
}

/** Society Management → Documents */
export default function SocietyDocuments() {
  return <DocumentList />;
}
