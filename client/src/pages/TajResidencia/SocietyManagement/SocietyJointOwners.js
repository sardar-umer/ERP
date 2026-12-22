import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Button, CircularProgress, IconButton, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow, Reason, useChargeSetup } from './SocietyCharges';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { BOOKINGS_URL } from './SocietyPriceList';
import { fmtDateTime } from './societyFormat';

/** Joint owners of one order, as on the Taj ERP's Sales Ops page */
export default function SocietyJointOwners({ order }) {
  const rights = useChargeSetup();
  const [data, setData] = useState(null);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState(null);
  const url = `${BOOKINGS_URL}/${order.orderNumber}/owners`;

  const run = useCallback(async (work, done) => {
    setMessage(null);
    try {
      setData((await work()).data.data);
      if (done) setMessage({ severity: 'success', text: done });
    } catch (err) {
      setMessage({ severity: 'error', text: err.response?.data?.message || 'Could not load the joint owners' });
    }
  }, []);
  useEffect(() => { setData(null); run(() => api.get(url)); }, [run, url]);

  const canAdd = rights.on && rights.canAdd && data?.isOpen;
  const canRemove = rights.on && rights.canChange && data?.isOpen;
  const add = (c) => { setPicking(false); run(() => api.post(url, { customerTajId: c.tajId }), `${c.name} was added as joint owner`); };
  const remove = async () => {
    setData((await api.post(`${url}/remove`, { code: removing.code, cnic: removing.cnic, reason })).data.data);
    setMessage({ severity: 'success', text: `${removing.name} was taken off` });
    setRemoving(null);
  };

  return (
    <>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
        <Typography variant="h5">Joint Owners</Typography>
        {canAdd ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setPicking(true)}>Add Joint Owner</Button> : null}
      </Stack>
      {message ? <Alert severity={message.severity} sx={{ mb: 1 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Customer Code</TableCell><TableCell>Customer Name</TableCell><TableCell>Mobile Number</TableCell><TableCell>Owner CNIC</TableCell>
              {canRemove ? <TableCell>Action</TableCell> : null}
            </TableRow>
          </TableHead>
          <TableBody>
            {(data?.owners || []).map((o) => (
              <TableRow key={`${o.code}|${o.cnic}`}>
                <TableCell>{o.code || '—'}</TableCell>
                <TableCell>{o.tajId ? <Link component={RouterLink} color="inherit" to={`${SOCIETY_BASE_PATH}/customers?view=${o.tajId}`}>{o.name || 'No name'}</Link> : o.name || '—'}</TableCell>
                <TableCell>{o.mobile || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{o.cnic || '—'}</TableCell>
                {canRemove ? (
                  <TableCell>
                    <Tooltip title="Take off"><IconButton size="small" aria-label={`Take ${o.name} off`} onClick={() => { setReason(''); setRemoving(o); }}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
            {data?.owners.length ? null : (
              <TableRow><TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>{data || message ? 'No joint owners' : <CircularProgress size={20} />}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {(data?.log || []).slice(-5).reverse().map((l) => (
        <Typography key={`${l.at}${l.note}`} variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{fmtDateTime(l.at)} · {l.byName} · {l.note}</Typography>
      ))}
      {picking ? <SocietyCustomerPicker title="Add joint owner" onPick={add} onClose={() => setPicking(false)} /> : null}
      {removing ? (
        <FormWindow title={`Take ${removing.name} off order ${order.orderCode}?`} button="Take off" color="error" onSave={remove} onClose={() => setRemoving(null)}>
          <Stack sx={{ pt: 1 }}><Reason value={reason} onChange={setReason} /></Stack>
        </FormWindow>
      ) : null}
    </>
  );
}
