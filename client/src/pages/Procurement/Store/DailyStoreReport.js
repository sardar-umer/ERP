import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { CheckCircle as ApproveIcon, Print as PrintIcon, Refresh as RefreshIcon, Send as SubmitIcon } from '@mui/icons-material';
import toast from 'react-hot-toast';
import api from '../../../services/api';
import storeService from '../../../services/storeService';
import { useAuth } from '../../../contexts/AuthContext';
import { pakistanDay } from '../../../utils/dateUtils';
import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { dailyStoreReportHtml } from './dailyStoreReportPrint';

const URL = '/procurement/store/daily-report';
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

/** Store → Daily Store Report: material received and issued on one day, signed by the store keeper and an approver */
export default function DailyStoreReport() {
  const { user } = useAuth();
  const [stores, setStores] = useState(null);
  const [store, setStore] = useState('');
  const [date, setDate] = useState(pakistanDay());
  const [report, setReport] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(''); // 'submit' or 'approve'
  const [error, setError] = useState('');
  const [height, setHeight] = useState(700);
  const latest = useRef(0);

  useEffect(() => {
    storeService.getStores({ activeOnly: 'true' }).then((r) => {
      const list = r?.data || [];
      setStore(list.find((s) => s.type === 'main')?._id || list[0]?._id || '');
      setStores(list);
    }).catch(() => setStores([]));
  }, []);

  const load = useCallback(async () => {
    if (!stores || !date) return;
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError('');
    setShowNew(false);
    try {
      const res = await api.get(URL, { params: { date, store: store || undefined } });
      if (mine === latest.current) setReport(res.data.data);
    } catch (err) {
      if (mine !== latest.current) return;
      setReport(null);
      setError(messageOf(err, 'Could not load the report'));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [stores, store, date]);
  useEffect(() => { load(); }, [load]);

  // After a change in the documents: the signed report, or the one that can be submitted now
  const shown = useMemo(() => (report?.now && showNew
    ? { ...report, ...report.now, revision: report.revision + 1, status: 'Not submitted', preparedBy: null, approvedBy: null } : report), [report, showNew]);
  const printedBy = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const html = useMemo(() => (shown ? dailyStoreReportHtml(shown, { printedBy }) : ''), [shown, printedBy]);

  const print = () => {
    const result = openPrintHtml(dailyStoreReportHtml(shown, { printedBy }));
    if (result?.ok === false) toast.error(result.message);
  };
  const sign = async () => {
    setBusy(true);
    try {
      const body = asking === 'submit' ? { rows: shown.rows } : { revision: report.revision };
      const res = await api.post(`${URL}/${asking}`, { date: report.day, store: report.store?._id || '', ...body });
      setReport(res.data.data);
      setShowNew(false);
      toast.success(asking === 'submit' ? 'Report submitted' : 'Report approved');
    } catch (err) {
      toast.error(messageOf(err, 'Could not save'));
      load();
    } finally {
      setBusy(false);
      setAsking('');
    }
  };

  const canSubmit = report?.canSubmit && (!report.changed || showNew);
  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={2} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Daily Store Report</Typography>
          <Typography variant="body2" color="text.secondary">Material received and issued on one day, from the GRNs, issue notes, returns and transfers.</Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button startIcon={<RefreshIcon />} onClick={load} disabled={loading || busy}>Refresh</Button>
          {canSubmit ? <Button variant="outlined" startIcon={<SubmitIcon />} disabled={loading || busy} onClick={() => setAsking('submit')}>Submit</Button> : null}
          {report?.canApprove ? <Button variant="contained" color="success" startIcon={<ApproveIcon />} disabled={loading || busy} onClick={() => setAsking('approve')}>Approve</Button> : null}
          <Button variant="contained" startIcon={<PrintIcon />} disabled={!shown || loading} onClick={print}>Print</Button>
        </Stack>
      </Stack>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
        <TextField size="small" type="date" label="Report date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: pakistanDay() }} />
        <TextField select size="small" label="Store" value={store} onChange={(e) => setStore(e.target.value)} sx={{ minWidth: 220 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
          <MenuItem value="">All stores</MenuItem>
          {(stores || []).map((s) => <MenuItem key={s._id} value={s._id}>{s.type === 'sub' ? `↳ ${s.name}` : s.name}</MenuItem>)}
        </TextField>
      </Stack>

      {loading || !stores ? <LinearProgress sx={{ mb: 1 }} /> : null}
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {report?.drafts ? <Alert severity="info" sx={{ mb: 2 }}>{report.drafts} GRN(s) of this day are still a draft or were sent back, so they are not in the report.</Alert> : null}
      {report?.changed ? (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => setShowNew((v) => !v)}>{showNew ? 'Show signed report' : 'Show new version'}</Button>}>
          {showNew ? 'This is the new version. Submit it to make the next revision; it then needs approval again.' : 'Store documents of this day changed after the report was signed. Below is the report as it was signed.'}
        </Alert>
      ) : null}

      {shown ? (
        <Paper variant="outlined" sx={{ overflowX: 'auto', bgcolor: '#fff', opacity: loading ? 0.5 : 1 }}>
          <Box component="iframe" title="Daily store report" srcDoc={html} sx={{ border: 0, display: 'block', width: '100%', minWidth: 980, height }}
            onLoad={(e) => setHeight((e.target.contentDocument?.body?.scrollHeight || 680) + 20)} />
        </Paper>
      ) : null}

      <Dialog open={Boolean(asking)} onClose={busy ? undefined : () => setAsking('')} maxWidth="xs" fullWidth>
        <DialogTitle>{asking === 'approve' ? 'Approve this report?' : 'Submit this report?'}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            {shown?.documentNo}, Rev {String(shown?.revision || 0).padStart(2, '0')}, {shown?.rows.length} entries. Your name, signature and today&apos;s date are put under
            {' '}<b>{asking === 'approve' ? 'Approved By' : 'Prepared By'}</b>.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAsking('')} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={sign} disabled={busy}>{asking === 'approve' ? 'Approve' : 'Submit'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
