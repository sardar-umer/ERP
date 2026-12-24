import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Grid, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as RemoveIcon, EditOutlined as EditIcon, EventNote as PlanIcon } from '@mui/icons-material';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { isRouteAccessible } from '../../utils/permissions';
import { FormWindow } from '../TajResidencia/SocietyManagement/SocietyCharges';
import { ChangeLog, ReasonWindow, makeField } from '../TajResidencia/SocietyManagement/SocietyWorkParts';
import { fmtDay } from '../TajResidencia/SocietyManagement/societyFormat';
import { messageOf } from '../TajResidencia/SocietyManagement/societyWork';
import AuditPersonPicker from './AuditPersonPicker';
import { AUDIT_MODULES, AUDIT_STATUS, AUDIT_TYPES, RISKS, RISK_COLOR, labelOf } from './auditOptions';

const URL = '/audit/annual-plan';
const QUARTERS = ['July to September', 'October to December', 'January to March', 'April to June'];
const PLAN_STATUS = { draft: ['Draft', 'default'], submitted: ['Waiting for approval', 'warning'], approved: ['Approved', 'success'] };
// Every year should have these; "internal" and "departmental" are the older, general kinds
const EXPECTED = AUDIT_TYPES.filter((t) => !['internal', 'departmental'].includes(t.value));
const day = (d) => (d ? String(d).slice(0, 10) : '');

function AuditWindow({ data, audit, onSaved, onClose }) {
  const [f, setF] = useState({
    title: audit?.title || '', description: audit?.description || '', auditType: audit?.auditType || 'financial', module: audit?.module || 'finance', riskLevel: audit?.riskLevel || 'medium',
    department: audit?.department?._id || '', plannedStartDate: day(audit?.plannedStartDate), plannedEndDate: day(audit?.plannedEndDate)
  });
  const [lead, setLead] = useState(audit?.leadAuditor || null);
  const [departments, setDepartments] = useState(audit?.department ? [audit.department] : []);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/audit/options/departments').then((res) => setDepartments(res.data.data)).catch((err) => setError(messageOf(err, 'Could not load the departments'))); }, []);
  const field = makeField(f, setF);
  const days = { type: 'date', required: true, inputProps: { min: data.from, max: data.to } };
  const save = async () => {
    const body = { ...f, leadAuditor: lead?._id };
    if (audit) await api.put(`${URL}/${data.plan.id}/audits/${audit.id}`, body);
    else await api.post(`${URL}/${data.plan.id}/audits`, body);
    onSaved(audit ? 'The audit was changed' : 'The audit was added');
  };
  return (
    <FormWindow title={audit ? `Change ${audit.auditNumber}` : `New audit in ${data.label}`} button={audit ? 'Save' : 'Add audit'} onSave={save} onClose={onClose}>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('title', 'Title', { sm: 12, required: true, inputProps: { maxLength: 200 }, placeholder: 'For example: Vendor payments and bank reconciliation' })}
        {field('auditType', 'Type', { choices: AUDIT_TYPES })}
        {field('riskLevel', 'Risk', { choices: RISKS })}
        {field('module', 'Area', { choices: AUDIT_MODULES })}
        {field('department', 'Department', { required: true, choices: departments.map((d) => ({ value: d._id, label: d.name })) })}
        <Grid item xs={12}><AuditPersonPicker label="Lead auditor" value={lead} onChange={setLead} /></Grid>
        {field('plannedStartDate', 'Start', days)}
        {field('plannedEndDate', 'End', days)}
        {field('description', 'What will be checked', { sm: 12, multiline: true, minRows: 2, inputProps: { maxLength: 1000 } })}
      </Grid>
    </FormWindow>
  );
}

function PurposeWindow({ data, onSaved, onClose }) {
  const [objective, setObjective] = useState(data.plan?.objective || '');
  const save = async () => {
    if (data.plan) await api.put(`${URL}/${data.plan.id}`, { objective, rev: data.plan.rev });
    else await api.post(URL, { year: data.year, objective });
    onSaved(data.plan ? 'Saved' : `The plan for ${data.label} was made. Add its audits.`);
  };
  return (
    <FormWindow title={data.plan ? 'Purpose of the plan' : `Make the plan for ${data.label}`} button={data.plan ? 'Save' : 'Make plan'} onSave={save} onClose={onClose}>
      <TextField fullWidth multiline minRows={3} size="small" label="Purpose (optional)" value={objective} onChange={(e) => setObjective(e.target.value)} inputProps={{ maxLength: 2000 }} sx={{ mt: 1 }} />
    </FormWindow>
  );
}

function QuarterTable({ audits, canChange, canOpen, onEdit, onRemove }) {
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" sx={{ '& td': { verticalAlign: 'top' }, '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
        <TableHead><TableRow><TableCell>Audit</TableCell><TableCell>Type</TableCell><TableCell>Department</TableCell><TableCell>Lead auditor</TableCell><TableCell>Planned</TableCell><TableCell>Risk</TableCell><TableCell>Status</TableCell>{canChange ? <TableCell /> : null}</TableRow></TableHead>
        <TableBody>
          {audits.map((a) => (
            <TableRow key={a.id} hover>
              <TableCell sx={{ minWidth: 220 }}>
                {canOpen ? <Link component={RouterLink} to={`/audit/list/${a.id}`} fontWeight={600}>{a.title}</Link> : <b>{a.title}</b>}
                {a.description ? <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.description}</Typography> : null}
                <Typography variant="caption" display="block" color="text.secondary">{a.auditNumber}{a.totalFindings ? ` · ${a.totalFindings} finding${a.totalFindings === 1 ? '' : 's'}` : ''}</Typography>
              </TableCell>
              <TableCell>{labelOf(AUDIT_TYPES, a.auditType)}</TableCell>
              <TableCell>{a.department?.name || '—'}<Typography variant="caption" display="block" color="text.secondary">{labelOf(AUDIT_MODULES, a.module)}</Typography></TableCell>
              <TableCell>{a.leadAuditor?.name || '—'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(a.plannedStartDate)}<br />{fmtDay(a.plannedEndDate)}</TableCell>
              <TableCell><Chip size="small" variant="outlined" color={RISK_COLOR[a.riskLevel]} label={labelOf(RISKS, a.riskLevel)} /></TableCell>
              <TableCell><Chip size="small" color={AUDIT_STATUS[a.status].color} label={AUDIT_STATUS[a.status].label} />{a.late ? <Typography variant="caption" display="block" color="error">Late</Typography> : null}</TableCell>
              {canChange ? (
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {a.status === 'planned' ? (
                    <>
                      <Tooltip title="Change"><IconButton size="small" aria-label={`Change ${a.title}`} onClick={() => onEdit(a)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Take out"><IconButton size="small" aria-label={`Take out ${a.title}`} onClick={() => onRemove(a)}><RemoveIcon fontSize="small" /></IconButton></Tooltip>
                    </>
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Audit → Annual Plan: the audits of one financial year, July to June, and the approval of the plan */
export default function AnnualAuditPlan() {
  const { user } = useAuth();
  const canOpen = isRouteAccessible(user?.role, '/audit/list', user?.subRoles, user?.roleRef, user?.roles);
  const [params, setParams] = useSearchParams();
  const year = params.get('year') || '';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(null);
  const [open, setOpen] = useState(null); // { what, audit }
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData((await api.get(URL, { params: year ? { year } : {} })).data.data);
    } catch (err) {
      setMessage({ severity: 'error', text: messageOf(err, 'Could not load the annual plan') });
    } finally {
      setLoading(false);
    }
  }, [year]);
  useEffect(() => { load(); }, [load]);

  const plan = data?.plan;
  const audits = data?.audits || [];
  const active = audits.filter((a) => a.status !== 'cancelled');
  const canChange = plan?.status === 'draft' && data.may.change;
  const missing = EXPECTED.filter((t) => !active.some((a) => a.auditType === t.value));
  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); load(); };
  const act = async (path, body, text) => { await api.post(`${URL}/${plan.id}/${path}`, { rev: plan.rev, ...body }); saved(text); };
  const close = () => setOpen(null);
  const count = `${active.length} audit${active.length === 1 ? '' : 's'}`;
  const missingText = missing.length ? `No audit of this kind yet: ${missing.map((t) => t.label).join(', ')}.` : 'Every kind of audit is in the plan.';
  const windows = {
    purpose: () => <PurposeWindow data={data} onSaved={saved} onClose={close} />,
    audit: () => <AuditWindow data={data} audit={open.audit} onSaved={saved} onClose={close} />,
    remove: () => <ReasonWindow noReason title={`Take out "${open.audit.title}"?`} button="Take out" color="error" text="It will not be in the plan any more." onSave={() => act(`audits/${open.audit.id}/remove`, {}, 'The audit was taken out')} onClose={close} />,
    submit: () => <ReasonWindow noReason title={`Send the plan for ${data.label} for approval?`} button="Send" text={`${count}. ${missingText} The plan is locked until the Audit Director or the CEO decides.`} onSave={() => act('submit', {}, 'The plan was sent for approval')} onClose={close} />,
    approve: () => <ReasonWindow noReason title={`Approve the plan for ${data.label}?`} button="Approve" color="success" text={`${count}. ${missingText}`} onSave={() => act('approve', {}, 'The plan is approved')} onClose={close} />,
    return: () => <ReasonWindow title="Return the plan?" button="Return" color="warning" text="It can be changed and sent again." onSave={(reason) => act('return', { reason }, 'The plan was returned')} onClose={close} />,
    reopen: () => <ReasonWindow title="Open the approved plan again?" button="Open again" color="warning" text="Audits that are not changed can go on. New and changed ones wait until the plan is approved again." onSave={(reason) => act('reopen', { reason }, 'The plan can be changed again')} onClose={close} />
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        <PlanIcon color="primary" /><Typography variant="h5" fontWeight={700}>Annual Audit Plan</Typography>
        <TextField select size="small" label="Year" value={data?.year || ''} onChange={(e) => setParams({ year: String(e.target.value) })} sx={{ minWidth: 150 }}>
          {(data?.years || []).map((y) => <MenuItem key={y.year} value={y.year}>{y.label}</MenuItem>)}
        </TextField>
        {plan ? <Chip color={PLAN_STATUS[plan.status][1]} label={PLAN_STATUS[plan.status][0]} /> : null}
        <Box sx={{ flexGrow: 1 }} />
        {canChange ? <Button startIcon={<AddIcon />} variant={active.length ? 'outlined' : 'contained'} onClick={() => setOpen({ what: 'audit' })}>Add audit</Button> : null}
        {canChange && active.length ? <Button variant="contained" onClick={() => setOpen({ what: 'submit' })}>Send for approval</Button> : null}
        {plan?.status === 'submitted' && data.may.decide ? <><Button color="warning" onClick={() => setOpen({ what: 'return' })}>Return</Button><Button variant="contained" color="success" onClick={() => setOpen({ what: 'approve' })}>Approve</Button></> : null}
        {plan?.status === 'approved' && data.may.approve ? <Button onClick={() => setOpen({ what: 'reopen' })}>Open again</Button> : null}
      </Stack>
      <Box sx={{ height: 4, mb: 1 }}>{loading ? <LinearProgress /> : null}</Box>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}

      {data && !plan ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}>
          <Typography variant="h6">No audit plan for {data.label} yet</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>1 July {data.year} to 30 June {data.year + 1}</Typography>
          {data.may.change ? <Button variant="contained" onClick={() => setOpen({ what: 'purpose' })}>Make the plan</Button> : null}
        </Paper>
      ) : null}

      {plan ? (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {plan.status === 'submitted' ? `Sent by ${plan.submittedByName}, ${fmtDay(plan.submittedAt)}. ${data.may.approve && !data.may.decide ? 'You sent it yourself, so somebody else has to approve it.' : 'Waiting for the Audit Director or the CEO.'}` : null}
            {plan.status === 'approved' ? `Approved by ${plan.approvedByName}, ${fmtDay(plan.approvedAt)}.` : null}
            {plan.status === 'draft' && plan.approvedAt ? `Opened again after the approval of ${fmtDay(plan.approvedAt)}. New and changed audits need approval before they start.` : null}
          </Typography>
          {plan.objective || canChange ? <Typography sx={{ mb: 2, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{plan.objective || ''} {canChange ? <Link component="button" type="button" variant="body2" onClick={() => setOpen({ what: 'purpose' })}>{plan.objective ? 'Change' : 'Write the purpose of the plan'}</Link> : null}</Typography> : null}
          <Grid container spacing={1.5} sx={{ mb: 3 }}>
            {EXPECTED.map((t) => {
              const mine = active.filter((a) => a.auditType === t.value);
              return (
                <Grid item xs={6} sm={4} md={2} key={t.value}>
                  <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
                    <Typography variant="body2" color="text.secondary">{t.label}</Typography>
                    <Typography variant="h5" fontWeight={700} color={mine.length ? 'text.primary' : 'text.disabled'}>{mine.length}</Typography>
                    <Typography variant="caption" color="text.secondary">{mine.length ? `${mine.filter((a) => a.status === 'completed').length} completed` : 'Not planned'}</Typography>
                  </Paper>
                </Grid>
              );
            })}
          </Grid>
          {QUARTERS.map((name, k) => {
            const mine = audits.filter((a) => a.quarter === k + 1);
            return (
              <Box key={name} sx={{ mb: 3 }}>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>{name} {data.year + (k > 1 ? 1 : 0)}</Typography>
                {mine.length ? <QuarterTable audits={mine} canChange={canChange} canOpen={canOpen} onEdit={(audit) => setOpen({ what: 'audit', audit })} onRemove={(audit) => setOpen({ what: 'remove', audit })} />
                  : <Typography variant="body2" color="text.secondary">No audits planned.</Typography>}
              </Box>
            );
          })}
          <ChangeLog log={plan.log} />
        </>
      ) : null}
      {open ? windows[open.what]() : null}
    </Box>
  );
}
