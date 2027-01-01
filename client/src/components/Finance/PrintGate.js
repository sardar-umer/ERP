import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Step, StepLabel, Stepper, TextField, Typography
} from '@mui/material';
import {
  Lock as LockIcon,
  NotificationsActive as RemindIcon,
  OpenInNew as OpenIcon,
  Refresh as RefreshIcon
} from '@mui/icons-material';
import api from '../../services/api';

/**
 * Print gate for Finance documents: a voucher prints only after its digital signatures
 * (Sr Manager Accounts → GM Finance). Vendor bills are not gated. Otherwise a popup shows where the
 * document is, what to do next, and lets the officer remind the person who has to sign.
 * A payroll payment that is still a draft prints with a DRAFT watermark.
 * Developer / super admin may print before the signatures with a reason (logged) and an UNSIGNED watermark.
 *
 *   const { guardPrint, printGateDialog } = usePrintGate();
 *   guardPrint({ kind: 'voucher', id }, ({ watermark }) => print(watermark));
 *   ...
 *   {printGateDialog}
 */

export const UNSIGNED_WATERMARK = 'UNSIGNED\nPENDING DIGITAL SIGNATURE\nNOT VALID FOR PAYMENT';

const stepIcon = (status) => {
  if (status === 'done') return '✓';
  if (status === 'current') return '⏳';
  if (status === 'rejected') return '✕';
  return '○';
};

const formatWhen = (at) => (at
  ? new Date(at).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })
  : '');

/**
 * Readiness of a document, loaded with the page (null while loading or when it could not be checked).
 * Used to stop the browser's own print (Ctrl+P) of an unsigned document.
 */
export function usePrintReadiness(kind, id, reloadKey) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    if (!kind || !id) return undefined;
    api.get(`/finance/print-gate/${kind}/${id}`)
      .then((res) => { if (!cancelled) setInfo(res?.data?.data || null); })
      .catch(() => { if (!cancelled) setInfo(null); });
    return () => { cancelled = true; };
  }, [kind, id, reloadKey]);
  return info;
}

/**
 * While active, the browser's own print (Ctrl+P) shows a notice instead of the document.
 * `selector`: the printable part of the page to hide; or `wholePage` to print nothing of the page.
 * Prints started from the ERP's Print buttons use the Tovus copy (.tovus-print-root), which still prints.
 */
export function BlockBrowserPrint({ active, selector, wholePage = false, message }) {
  if (!active || typeof document === 'undefined') return null;
  const hideRule = wholePage
    ? 'body > *:not(.tovus-print-root):not(.print-gate-notice-host) { display: none !important; }'
    : `body > *:not(.tovus-print-root) ${selector} { display: none !important; }`;
  return createPortal(
    <div className="print-gate-notice-host">
      <style>{`
        .print-gate-notice-host { display: none; }
        @media print {
          ${hideRule}
          .print-gate-notice-host, .print-gate-notice-host * { visibility: visible !important; }
          .print-gate-notice-host { display: block !important; position: static !important; }
        }
      `}</style>
      <div style={{ padding: '40mm 20mm', textAlign: 'center', fontFamily: 'Arial, Helvetica, sans-serif', color: '#111' }}>
        <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
          {wholePage ? 'Use the Print button' : 'Not signed yet'}
        </div>
        <div style={{ fontSize: 14 }}>
          {message || (wholePage
            ? 'This page can\'t be printed with the browser. Open the voucher and use its Print button: it prints once the voucher is signed digitally.'
            : 'This document can be printed after its digital signatures. Use the Print button in the ERP to see what is pending.')}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function usePrintGate() {
  const navigate = useNavigate();
  const [state, setState] = useState({ open: false, info: null, target: null });
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState(null); // { severity, text }
  const [reminding, setReminding] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [overriding, setOverriding] = useState(false);
  const printRef = useRef(null);

  const fetchReadiness = async (target) => {
    const res = await api.get(`/finance/print-gate/${target.kind}/${target.id}`);
    return res?.data?.data || null;
  };

  const close = useCallback(() => {
    setState({ open: false, info: null, target: null });
    setNotice(null);
    setOverrideOpen(false);
    setReason('');
  }, []);

  /** Print now when the signatures are complete; otherwise open the guide. */
  const guardPrint = useCallback(async (target, doPrint) => {
    if (!target?.id) {
      doPrint({ watermark: '' });
      return;
    }
    printRef.current = doPrint;
    setChecking(true);
    try {
      const info = await fetchReadiness(target);
      // draftWatermark: a payroll draft, which may be printed before it is submitted
      if (info?.ready || info?.draftWatermark) {
        doPrint({ watermark: info.ready ? '' : info.draftWatermark });
        return;
      }
      setNotice(null);
      setOverrideOpen(false);
      setReason('');
      setState({ open: true, info, target });
    } catch (e) {
      setNotice({ severity: 'error', text: e?.response?.data?.message || 'Could not check the signatures. Check your connection and try again.' });
      setState({ open: true, info: null, target });
    } finally {
      setChecking(false);
    }
  }, []);

  const recheck = async () => {
    if (!state.target) return;
    setChecking(true);
    setNotice(null);
    try {
      const info = await fetchReadiness(state.target);
      if (info?.ready) {
        const doPrint = printRef.current;
        close();
        if (doPrint) setTimeout(() => doPrint({ watermark: '' }), 200);
        return;
      }
      setState((s) => ({ ...s, info }));
      setNotice({ severity: 'info', text: 'Still waiting. Nothing has been signed since you last checked.' });
    } catch (e) {
      setNotice({ severity: 'error', text: e?.response?.data?.message || 'Could not check the signatures.' });
    } finally {
      setChecking(false);
    }
  };

  const remind = async () => {
    if (!state.target) return;
    setReminding(true);
    setNotice(null);
    try {
      const res = await api.post('/finance/print-gate/remind', state.target);
      setNotice({ severity: 'success', text: res?.data?.message || 'Reminder sent.' });
    } catch (e) {
      setNotice({ severity: e?.response?.status === 429 ? 'info' : 'error', text: e?.response?.data?.message || 'Could not send the reminder.' });
    } finally {
      setReminding(false);
    }
  };

  const printAnyway = async () => {
    if (!state.target) return;
    setOverriding(true);
    setNotice(null);
    try {
      await api.post('/finance/print-gate/override', { ...state.target, reason });
      const doPrint = printRef.current;
      close();
      if (doPrint) setTimeout(() => doPrint({ watermark: UNSIGNED_WATERMARK }), 200);
    } catch (e) {
      setNotice({ severity: 'error', text: e?.response?.data?.message || 'Could not record the reason.' });
    } finally {
      setOverriding(false);
    }
  };

  const { info } = state;
  const steps = Array.isArray(info?.steps) ? info.steps : [];
  const flow = steps.length ? [...steps, { key: 'print', label: 'Ready to print', status: 'waiting' }] : [];
  const activeIndex = Math.max(0, flow.findIndex((s) => s.status === 'current' || s.status === 'rejected'));
  const severity = info?.stage === 'rejected' ? 'error' : (info?.stage === 'awaiting_signatures' || info?.stage === 'department_approval' ? 'warning' : 'info');

  const printGateDialog = (
    <Dialog open={state.open} onClose={close} maxWidth="sm" fullWidth className="app-print-hide">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
        <LockIcon color="warning" />
        <Box>
          <Typography variant="h6" component="div" sx={{ fontWeight: 700, lineHeight: 1.25 }}>
            Can&apos;t print yet
          </Typography>
          {info?.documentLabel ? (
            <Typography variant="caption" color="text.secondary">
              {info.documentLabel.charAt(0).toUpperCase() + info.documentLabel.slice(1)} needs its digital signatures first
            </Typography>
          ) : null}
        </Box>
      </DialogTitle>
      <DialogContent dividers>
        {info ? (
          <>
            {flow.length ? (
              <Stepper activeStep={activeIndex} alternativeLabel sx={{ mb: 2, '& .MuiStepLabel-label': { mt: 0.5, fontSize: '0.74rem' } }}>
                {flow.map((s) => (
                  <Step key={s.key} completed={s.status === 'done'}>
                    <StepLabel
                      error={s.status === 'rejected'}
                      optional={(
                        <Typography variant="caption" color="text.secondary" component="div" sx={{ textAlign: 'center', fontSize: '0.68rem' }}>
                          {s.name ? <div>{s.name}</div> : null}
                          {s.status === 'done' && s.at ? <div>{formatWhen(s.at)}</div> : null}
                        </Typography>
                      )}
                    >
                      {`${stepIcon(s.status)} ${s.label}`}
                    </StepLabel>
                  </Step>
                ))}
              </Stepper>
            ) : null}

            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
              {info.title}
            </Typography>
            <Alert severity={severity} icon={false} sx={{ mb: 1.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', textTransform: 'uppercase', letterSpacing: 0.4, mb: 0.25 }}>
                What to do next
              </Typography>
              <Typography variant="body2">{info.message}</Typography>
            </Alert>
            {info.note ? (
              <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                {info.note}
              </Typography>
            ) : null}
          </>
        ) : null}

        {notice ? <Alert severity={notice.severity} sx={{ mt: 1.5 }}>{notice.text}</Alert> : null}

        {info?.canOverride ? (
          <Box sx={{ mt: 2, pt: 1.5, borderTop: (t) => `1px dashed ${t.palette.divider}` }}>
            {!overrideOpen ? (
              <Button size="small" color="inherit" onClick={() => setOverrideOpen(true)} sx={{ textTransform: 'none', color: 'text.secondary' }}>
                Print before signatures (developer / super admin)…
              </Button>
            ) : (
              <>
                <Typography variant="body2" sx={{ mb: 1 }}>
                  It prints with an <strong>UNSIGNED, not valid for payment</strong> watermark, and your name and reason are recorded.
                </Typography>
                <TextField
                  size="small"
                  fullWidth
                  label="Reason for printing before the signatures"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1 }}>
                  <Button size="small" onClick={() => setOverrideOpen(false)}>Cancel</Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    disabled={reason.trim().length < 5 || overriding}
                    onClick={printAnyway}
                  >
                    {overriding ? 'Recording…' : 'Print with watermark'}
                  </Button>
                </Box>
              </>
            )}
          </Box>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={close}>Close</Button>
        <Box sx={{ flex: 1 }} />
        <Button startIcon={checking ? <CircularProgress size={14} /> : <RefreshIcon />} onClick={recheck} disabled={checking}>
          Check again
        </Button>
        {info?.action?.url ? (
          <Button
            variant="outlined"
            startIcon={<OpenIcon />}
            onClick={() => { const url = info.action.url; close(); navigate(url); }}
          >
            {info.action.label}
          </Button>
        ) : null}
        {info?.canRemind ? (
          <Button variant="contained" startIcon={reminding ? <CircularProgress size={14} color="inherit" /> : <RemindIcon />} onClick={remind} disabled={reminding}>
            Remind {info.remind?.name || info.remind?.label}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  );

  return { guardPrint, printGateDialog, checkingPrint: checking };
}

export default usePrintGate;
