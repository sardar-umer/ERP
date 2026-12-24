import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { Alert, Box, Button, Chip, Grid, LinearProgress, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import api from '../../services/api';
import { FormWindow } from '../TajResidencia/SocietyManagement/SocietyCharges';
import { ChangeLog } from '../TajResidencia/SocietyManagement/SocietyWorkParts';
import { fmtDateTime, fmtDay } from '../TajResidencia/SocietyManagement/societyFormat';
import { messageOf } from '../TajResidencia/SocietyManagement/societyWork';
import { AUDIT_MODULES, AUDIT_STATUS, AUDIT_TYPES, RISKS, RISK_COLOR, labelOf } from './auditOptions';

// From each status, what can be done: [next status, button, colour, needs a reason]
const STEPS = {
  planned: [['cancelled', 'Cancel audit', 'error', true], ['in_progress', 'Start audit', 'primary']],
  in_progress: [['cancelled', 'Cancel audit', 'error', true], ['under_review', 'Send for review', 'primary']],
  under_review: [['in_progress', 'Send back', 'warning', true], ['completed', 'Complete', 'success']]
};
const nameOf = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email : '—');

function StepWindow({ audit, step: [status, button, color, needsReason], onSaved, onClose }) {
  const [comments, setComments] = useState('');
  const save = async () => { await api.put(`/audit/${audit._id}/status`, { status, comments }); onSaved(`The audit is now ${AUDIT_STATUS[status].label.toLowerCase()}`); };
  return (
    <FormWindow title={`${button}: ${audit.title}`} button={button} color={color} onSave={save} onClose={onClose}>
      <TextField fullWidth multiline minRows={2} size="small" required={needsReason} label={needsReason ? 'Reason' : 'Comment (optional)'} value={comments} onChange={(e) => setComments(e.target.value)} inputProps={{ maxLength: 1000 }} sx={{ mt: 1 }} />
    </FormWindow>
  );
}

/** One audit: what was planned, where it stands, and its findings */
export default function AuditDetails() {
  const { auditId } = useParams();
  const [data, setData] = useState(null);
  const [message, setMessage] = useState(null);
  const [step, setStep] = useState(null);
  const load = useCallback(() => api.get(`/audit/${auditId}`).then((res) => setData(res.data.data)).catch((err) => setMessage({ severity: 'error', text: messageOf(err, 'Could not open this audit') })), [auditId]);
  useEffect(() => { load(); }, [load]);
  const a = data?.audit;
  const facts = a ? [
    ['Type', labelOf(AUDIT_TYPES, a.auditType)], ['Area', labelOf(AUDIT_MODULES, a.module)], ['Department', a.department?.name || '—'], ['Lead auditor', nameOf(a.leadAuditor)],
    ['Planned', `${fmtDay(a.plannedStartDate)} to ${fmtDay(a.plannedEndDate)}`], ['Started', a.actualStartDate ? fmtDateTime(a.actualStartDate) : 'Not yet'], ['Completed', a.actualEndDate ? fmtDateTime(a.actualEndDate) : 'Not yet'], ['Made by', nameOf(a.createdBy)]
  ] : [];
  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {!a && !message ? <LinearProgress /> : null}
      {a ? (
        <>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
            <Typography variant="h5" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{a.title}</Typography>
            <Chip size="small" color={AUDIT_STATUS[a.status].color} label={AUDIT_STATUS[a.status].label} />
            <Chip size="small" variant="outlined" color={RISK_COLOR[a.riskLevel]} label={`${labelOf(RISKS, a.riskLevel)} risk`} />
            <Box sx={{ flexGrow: 1 }} />
            {(STEPS[a.status] || []).map((s) => <Button key={s[0]} color={s[2]} variant={s[3] ? 'text' : 'contained'} onClick={() => setStep(s)}>{s[1]}</Button>)}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{a.auditNumber}{a.plan ? <> · <Link component={RouterLink} to={`/audit/annual-plan?year=${a.plan.year}`}>Annual plan {a.plan.year}-{String(a.plan.year + 1).slice(-2)}</Link></> : null}</Typography>
          <Paper variant="outlined" sx={{ p: 2, mb: 3 }}>
            <Grid container spacing={2}>
              {facts.map(([label, value]) => <Grid item xs={6} md={3} key={label}><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2">{value}</Typography></Grid>)}
              {a.description ? <Grid item xs={12}><Typography variant="caption" color="text.secondary">What will be checked</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.description}</Typography></Grid> : null}
            </Grid>
          </Paper>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Findings</Typography>
          {data.findings.length ? data.findings.map((f) => (
            <Paper key={f._id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
              <Typography variant="body2"><b>{f.findingNumber}</b> · {f.title}</Typography>
              <Typography variant="caption" color="text.secondary">{labelOf(RISKS, f.severity)} · {f.status.replace(/_/g, ' ')}{f.assignedTo ? ` · ${nameOf(f.assignedTo)}` : ''}</Typography>
            </Paper>
          )) : <Typography variant="body2" color="text.secondary">None yet.</Typography>}
          <Box sx={{ mt: 3 }}><ChangeLog log={(a.statusLog || []).map((l) => ({ at: l.at, byName: l.byName, note: `${AUDIT_STATUS[l.from]?.label} → ${AUDIT_STATUS[l.to]?.label}${l.comment ? `: ${l.comment}` : ''}` }))} /></Box>
        </>
      ) : null}
      {step ? <StepWindow audit={a} step={step} onClose={() => setStep(null)} onSaved={(text) => { setStep(null); setMessage({ severity: 'success', text }); load(); }} /> : null}
    </Box>
  );
}
