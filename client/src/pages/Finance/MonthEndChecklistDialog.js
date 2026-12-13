import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Button, Chip, CircularProgress, Alert, Stack, TextField, Dialog, DialogTitle, DialogContent,
  DialogActions, Checkbox, Divider, Link, List, ListItem, IconButton, Tooltip
} from '@mui/material';
import {
  CheckCircle as PassIcon, Cancel as FailIcon, RemoveCircleOutline as NaIcon, Refresh as RefreshIcon, Lock as CloseIcon
} from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import api from '../../services/api';

const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const nameOf = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');
const when = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

const StatusIcon = ({ status }) => {
  if (status === 'pass') return <PassIcon color="success" fontSize="small" />;
  if (status === 'fail') return <FailIcon color="error" fontSize="small" />;
  return <NaIcon color="disabled" fontSize="small" />;
};

/** Month-end close checklist of one fiscal period; closing the month goes through it. */
export default function MonthEndChecklistDialog({ periodId, onClose, onClosed }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    if (!periodId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.get(`/finance/month-end/${periodId}`, { params: { _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setError(errMsg(e, 'Could not load the checklist'));
    } finally {
      setLoading(false);
    }
  }, [periodId]);

  useEffect(() => { setData(null); setReason(''); load(); }, [load]);

  const tick = async (item) => {
    setBusy(item.key);
    setError('');
    try {
      const res = await api.put(`/finance/month-end/${periodId}/manual/${item.key}`, { done: !item.done });
      setData(res.data?.data || null);
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
    } finally {
      setBusy('');
    }
  };

  const closeMonth = async () => {
    setBusy('close');
    setError('');
    try {
      const res = await api.post(`/finance/month-end/${periodId}/close`, { overrideReason: reason });
      setData(res.data?.data || null);
      if (onClosed) onClosed(res.data?.message);
    } catch (e) {
      setError(errMsg(e, 'Could not close the month'));
    } finally {
      setBusy('');
    }
  };

  const isOpen = data?.period?.status === 'open';

  return (
    <Dialog open={!!periodId} onClose={() => !busy && onClose()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        Month-end close — {data?.period?.name || '…'}
        {data?.period?.fiscalYearLabel && <Chip size="small" label={data.period.fiscalYearLabel} />}
        {data && <Chip size="small" color={isOpen ? 'success' : 'warning'} label={data.period.status.toUpperCase()} />}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Check again">
          <span><IconButton onClick={load} disabled={loading || !!busy}>{loading ? <CircularProgress size={18} /> : <RefreshIcon />}</IconButton></span>
        </Tooltip>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
        {!data && loading && <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box>}
        {data && (
          <>
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Checked automatically</Typography>
            <List dense disablePadding>
              {data.checks.map((c) => (
                <ListItem key={c.key} disableGutters alignItems="flex-start" sx={{ display: 'block', py: 0.75 }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <StatusIcon status={c.status} />
                    <Typography variant="body2" fontWeight={600} sx={{ flex: 1 }}>{c.label}</Typography>
                    {c.link && <Link component={RouterLink} to={c.link} variant="caption" onClick={onClose}>Open</Link>}
                  </Stack>
                  <Typography variant="caption" color={c.status === 'fail' ? 'error.main' : 'text.secondary'} sx={{ pl: 3.5 }} component="div">{c.detail}</Typography>
                  {(c.items || []).length > 0 && (
                    <Box sx={{ pl: 3.5 }}>
                      {c.items.map((it, i) => <Typography key={i} variant="caption" component="div" color="text.secondary">• {it}</Typography>)}
                    </Box>
                  )}
                </ListItem>
              ))}
            </List>

            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Confirm by hand</Typography>
            {data.manual.map((m) => (
              <Stack key={m.key} direction="row" alignItems="center" spacing={1}>
                <Checkbox size="small" checked={m.done} disabled={!isOpen || !!busy} onChange={() => tick(m)} />
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2">{m.label}</Typography>
                  {m.done && <Typography variant="caption" color="text.secondary">Ticked by {nameOf(m.by) || 'user'} · {when(m.at)}</Typography>}
                </Box>
                {busy === m.key && <CircularProgress size={16} />}
              </Stack>
            ))}

            {!isOpen && data.closedWithOpenItems?.length > 0 && (
              <Alert severity="warning" sx={{ mt: 2 }}>
                Closed with {data.closedWithOpenItems.length} open item(s). Reason: {data.overrideReason}
                {data.closedWithOpenItems.map((o) => <div key={o.key}>• {o.label} — {o.detail}</div>)}
              </Alert>
            )}

            {isOpen && (
              <Box sx={{ mt: 2 }}>
                {data.readyToClose ? (
                  <Alert severity="success">Everything is done. Closing blocks any further posting into {data.period.name}.</Alert>
                ) : (
                  <>
                    <Alert severity="warning" sx={{ mb: 1 }}>
                      {data.openItems.length} item(s) still open. Finish them, or write why the month is being closed anyway — the reason and the open items are kept with the period.
                    </Alert>
                    <TextField fullWidth size="small" multiline minRows={2} label="Reason for closing with open items (at least 15 characters)"
                      value={reason} onChange={(e) => setReason(e.target.value)} />
                  </>
                )}
              </Box>
            )}

            {(data.history || []).length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="subtitle2" fontWeight={700}>History</Typography>
                {data.history.slice().reverse().map((h, i) => (
                  <Typography key={i} variant="caption" component="div" color="text.secondary">
                    {when(h.at)} — {nameOf(h.by) || 'user'} {h.action}{h.note ? `: ${h.note}` : ''}
                  </Typography>
                ))}
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={!!busy}>Close window</Button>
        {isOpen && (
          <Button variant="contained" color="warning" onClick={closeMonth}
            disabled={!!busy || (!data.readyToClose && reason.trim().length < 15)}
            startIcon={busy === 'close' ? <CircularProgress size={16} color="inherit" /> : <CloseIcon />}>
            Close {data.period.name}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
