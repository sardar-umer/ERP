import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress,
  Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { ArrowBack as BackIcon, DeleteOutline as DelIcon, OpenInNew as OpenIcon } from '@mui/icons-material';
import workshopApi, { errMsg } from './workshopApi';
import { DEPARTMENTS, PageHead, Pill, Plate, Section, StatusPill, fd, inputDate, nf, pkr, todayInput } from './workshopUi';
import { RowsEditor, StagePill, WoStepper } from './workOrderUi';
import CostCenterSelect from '../../../components/CostCenter/CostCenterSelect';

const CAUSES = ['Normal wear', 'Accident', 'Driver negligence', 'Scheduled maintenance', 'Age and wear', 'Oil starvation', 'Overheating', 'Electrical fault'];
const personName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email || '' : '');
const employeeLabel = (e) => (e ? `${[e.firstName, e.lastName].filter(Boolean).join(' ')}${e.employeeId ? ` (${e.employeeId})` : ''}` : '');

function KV({ items }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: `repeat(${Math.min(items.length, 4)}, 1fr)` }, gap: 1.5 }}>
      {items.map(([k, v]) => (
        <Box key={k}><Typography variant="caption" color="text.secondary" fontWeight={700}>{k}</Typography><Typography variant="body2" fontWeight={600} component="div">{v ?? '—'}</Typography></Box>
      ))}
    </Box>
  );
}

export default function WorkshopWorkOrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [w, setW] = useState(null);
  const [meta, setMeta] = useState(null);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState(null);
  const [dlg, setDlg] = useState(null);

  const load = useCallback(() => {
    workshopApi.workOrder(id).then((r) => setW(r.data)).catch((e) => setError(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, [load]);
  useEffect(() => {
    if (dlg === 'inspection' || dlg === 'repair') workshopApi.storeItems().then((r) => setItems(r.data)).catch(() => {});
  }, [dlg]);

  const run = async (fn, after) => {
    try {
      const r = await fn();
      setMsg({ type: r.over ? 'warning' : 'success', text: r.message });
      setDlg(null); load(); if (after) after(r);
      return true;
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); return false; }
  };

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>;
  if (!w) return <Box sx={{ p: 3 }}><LinearProgress /></Box>;

  const v = w.vehicleFull || w.vehicle || {};
  const mechanics = (meta?.staff || []).filter((s) => s.isMechanic || /mechanic|supervisor/i.test(s.role || ''));
  const ins = w.inspection;
  const rp = w.repair;
  const cp = w.completion;
  const ca = w.cashApproval;
  const canEdit = meta?.canUpdate;
  const marketSpent = (rp?.parts || []).filter((p) => p.source === 'Market').reduce((s, p) => s + (p.cost || 0), 0) + (rp?.labour || 0);

  const actions = {
    requested: <Button variant="contained" onClick={() => setDlg('assign')}>Assign mechanic → start fault finding</Button>,
    inspection: <Button variant="contained" onClick={() => setDlg('inspection')}>Enter fault report & cost estimate</Button>,
    approval: !ca ? (w.cashEstimate > 0
      ? <Button variant="contained" onClick={() => setDlg('ca')}>Raise Cash Approval ({pkr(w.cashEstimate)})</Button>
      : <Button variant="contained" color="success" onClick={() => setDlg('storeOnly')}>Approve — store parts only</Button>) : null,
    approved: <Button variant="contained" onClick={() => run(() => workshopApi.startRepair(w._id))}>Start repair</Button>,
    repair: <><Button variant="outlined" onClick={() => setDlg('repair')}>Record parts & work</Button><Button variant="contained" color="success" onClick={() => setDlg('complete')}>Complete job</Button></>,
    rejected: <Button variant="contained" onClick={() => run(() => workshopApi.reopenWorkOrder(w._id))}>Reopen for revised estimate</Button>
  }[w.stage];

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title={`${w.woNumber} · ${v.plate || ''} ${v.name || ''}`}
        sub={`${w.department}${w.requestedBy ? ` · ${w.requestedBy}` : ''} · raised ${fd(w.date)} (${w.ageDays} day${w.ageDays === 1 ? '' : 's'} ago)`}
        actions={<>
          <Button startIcon={<BackIcon />} onClick={() => navigate('/admin/workshop/work-orders')}>Work orders</Button>
          {meta?.canDelete && w.stage !== 'completed' && <Button color="error" startIcon={<DelIcon />} onClick={() => setDlg('delete')}>Delete</Button>}
        </>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}

      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <StagePill stage={w.stage} />
        {w.priority === 'High' && <Pill state="over">High priority</Pill>}
        <Box sx={{ flex: 1 }} />
        {canEdit && actions && <Stack direction="row" gap={1}>{actions}</Stack>}
      </Stack>
      <WoStepper stage={w.stage} />

      <Section title="1 · Work order request" actions={canEdit && w.stage !== 'completed' && <Button size="small" onClick={() => setDlg('request')}>Update</Button>}>
        <Box sx={{ p: 2 }}>
          <KV items={[
            ['Vehicle', <><Plate>{v.plate}</Plate> <Link component={RouterLink} to={`/admin/workshop/vehicles/${v._id}`}>{v.name}</Link></>],
            ['Department', w.department], ['Requested by', w.requestedBy || '—'], ['Request date', fd(w.date)],
            ['Priority', w.priority], ['Reading at request', w.readingAtRequest != null ? `${nf(w.readingAtRequest)} ${v.unit || ''}` : '—'],
            ['Vehicle status now', <StatusPill status={v.status} />], ['Mechanic', w.mechanic?.name || 'Not assigned']
          ]} />
          <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mt: 2, display: 'block' }}>COMPLAINT</Typography>
          <Typography>{w.complaint}</Typography>
        </Box>
      </Section>

      {(ins?.findings || w.stage === 'inspection') && (
        <Section title="2 · Fault finding & cost estimate" actions={canEdit && ins?.findings && w.stage !== 'completed' && <Button size="small" onClick={() => setDlg('inspection')}>Update</Button>}>
          {!ins?.findings ? <Typography color="text.secondary" sx={{ p: 2 }}>Assigned to {w.mechanic?.name || '—'}. Waiting for the fault report and cost estimate.</Typography> : (
            <Box sx={{ p: 2 }}>
              <KV items={[['Mechanic', w.mechanic?.name], ['Inspection date', fd(ins.date)], ['Cause', ins.cause || '—'], ['Estimated total', pkr(w.estimate)]]} />
              <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mt: 2, display: 'block' }}>FAULT FOUND</Typography>
              <Typography sx={{ mb: 1 }}>{ins.findings}</Typography>
              <Table size="small">
                <TableHead><TableRow><TableCell>Part / work</TableCell><TableCell>Source</TableCell><TableCell align="right">Qty</TableCell><TableCell align="right">Unit cost</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                <TableBody>
                  {(ins.parts || []).map((p, i) => (
                    <TableRow key={i}><TableCell>{p.name}</TableCell><TableCell>{p.source === 'Store' ? <Pill state="info">Workshop Store</Pill> : 'Market'}</TableCell><TableCell align="right">{nf(p.qty)} {p.unit}</TableCell><TableCell align="right">{nf(p.unitCost)}</TableCell><TableCell align="right">{nf(p.qty * p.unitCost)}</TableCell></TableRow>
                  ))}
                  <TableRow><TableCell colSpan={4}>Labour / outside work</TableCell><TableCell align="right">{nf(ins.labour)}</TableCell></TableRow>
                  <TableRow><TableCell colSpan={4}><b>Estimated total</b></TableCell><TableCell align="right"><b>{nf(w.estimate)}</b></TableCell></TableRow>
                  {w.cashEstimate !== w.estimate && <TableRow><TableCell colSpan={4}>Cash needed (market parts + labour; store parts come from stock)</TableCell><TableCell align="right"><b>{nf(w.cashEstimate)}</b></TableCell></TableRow>}
                </TableBody>
              </Table>
            </Box>
          )}
        </Section>
      )}

      {ins?.findings && ['approval', 'approved', 'repair', 'completed', 'rejected'].includes(w.stage) && (
        <Section title="3 · Cash approval" sub="ERP Cash Approval · General flow: Manager → HOD → Audit → CEO → Finance">
          <Box sx={{ p: 2 }}>
            {w.noCashNeeded ? <Alert severity="success">Approved in the workshop — all parts from the Workshop Store, no cash needed.{w.approval?.remarks ? ` ${w.approval.remarks}` : ''}</Alert>
              : !ca ? <Alert severity="info">No Cash Approval raised yet. {w.cashEstimate > 0 ? `Cash needed: ${pkr(w.cashEstimate)}.` : ''}</Alert>
                : (
                  <>
                    <KV items={[
                      ['Cash Approval', <Link component={RouterLink} to={`/general/cash-approvals/${ca._id}`} target="_blank">{ca.caNumber} <OpenIcon sx={{ fontSize: 13 }} /></Link>],
                      ['Amount requested', pkr(ca.totalAmount)], ['Where it is', w.caStage || ca.status],
                      ['Approved amount', w.approval?.amount ? pkr(w.approval.amount) : '—']
                    ]} />
                    {w.stage === 'approval' && <Alert severity="info" sx={{ mt: 2 }}>The job moves to <b>Approved</b> by itself when the CEO approves this Cash Approval. If it is rejected the job shows Rejected and you can revise the estimate.</Alert>}
                    {w.stage === 'rejected' && <Alert severity="error" sx={{ mt: 2 }}>Cash Approval {ca.caNumber} was {ca.status === 'Cancelled' ? 'cancelled' : 'rejected'}{w.approval?.remarks ? `: ${w.approval.remarks}` : ''}. Reopen the job, revise the estimate and raise a new Cash Approval.</Alert>}
                  </>
                )}
            {(w.previousCashApprovals || []).length > 0 && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                Earlier: {w.previousCashApprovals.map((p) => `${p.caNumber} (${p.status}, ${pkr(p.totalAmount)})`).join(' · ')}
              </Typography>
            )}
          </Box>
        </Section>
      )}

      {rp?.start && (
        <Section title="4 · Repair — parts and work" actions={canEdit && <Button size="small" onClick={() => setDlg('repair')}>Update parts & work</Button>}>
          <Box sx={{ p: 2 }}>
            <KV items={[
              ['Repair started', fd(rp.start)], ['Approved amount', w.noCashNeeded ? 'Store parts only' : pkr(w.approval?.amount)],
              ['Market + labour spent', <Typography component="span" fontWeight={700} color={w.approval?.amount > 0 && marketSpent > w.approval.amount ? 'error.main' : 'inherit'}>{pkr(marketSpent)}</Typography>],
              ['Total cost (incl. store)', pkr(w.actual)]
            ]} />
            <Table size="small" sx={{ mt: 1.5 }}>
              <TableHead><TableRow><TableCell>Part</TableCell><TableCell>Source</TableCell><TableCell align="right">Qty</TableCell><TableCell>Shop / receipt</TableCell><TableCell>Old part</TableCell><TableCell align="right">Cost</TableCell></TableRow></TableHead>
              <TableBody>
                {(rp.parts || []).map((p, i) => (
                  <TableRow key={i}><TableCell>{p.name}</TableCell><TableCell>{p.source === 'Store' ? <Pill state="info">Store · issued</Pill> : 'Market'}</TableCell><TableCell align="right">{nf(p.qty)} {p.unit}</TableCell><TableCell>{p.shop || '—'}</TableCell><TableCell>{p.scrap ? <Pill>To scrap dump</Pill> : '—'}</TableCell><TableCell align="right">{nf(p.cost)}</TableCell></TableRow>
                ))}
                {!(rp.parts || []).length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary">No parts recorded yet.</Typography></TableCell></TableRow>}
                <TableRow><TableCell colSpan={5}>Labour / outside work</TableCell><TableCell align="right">{nf(rp.labour)}</TableCell></TableRow>
              </TableBody>
            </Table>
            {rp.notes && <><Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mt: 1.5, display: 'block' }}>WORK NOTES</Typography><Typography>{rp.notes}</Typography></>}
          </Box>
        </Section>
      )}

      {cp?.date && (
        <Section title="5 · Job completion" actions={canEdit && <Button size="small" onClick={() => setDlg('complete')}>Update</Button>}>
          <Box sx={{ p: 2 }}>
            <KV items={[['Completed on', fd(cp.date)], ['Reading at completion', cp.reading != null ? `${nf(cp.reading)} ${v.unit || ''}` : '—'], ['Handed back to', cp.handedTo || '—'], ['Final cost', pkr(w.actual)]]} />
            {(cp.serviceDone || []).length > 0 && (
              <Typography variant="body2" sx={{ mt: 1.5 }}><b>Service items reset:</b> {(cp.serviceDone || []).map((sid) => (v.serviceItems || []).find((s) => s._id === sid)?.name || '—').join(', ')}</Typography>
            )}
            {cp.notes && <Typography variant="body2" sx={{ mt: 1 }}>{cp.notes}</Typography>}
          </Box>
        </Section>
      )}

      <Section title="History">
        <Table size="small">
          <TableBody>
            {[...(w.history || [])].reverse().map((h, i) => (
              <TableRow key={i}><TableCell sx={{ width: 120, whiteSpace: 'nowrap' }}>{fd(h.date)}</TableCell><TableCell>{h.note}</TableCell><TableCell sx={{ color: 'text.secondary' }}>{h.by || personName(h.user)}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {dlg === 'request' && <RequestDialog w={w} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.updateRequest(w._id, b))} />}
      {dlg === 'assign' && <AssignDialog w={w} mechanics={mechanics} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.assignMechanic(w._id, b))} />}
      {dlg === 'inspection' && <InspectionDialog w={w} mechanics={mechanics} items={items} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.saveInspection(w._id, b))} />}
      {dlg === 'ca' && <CashApprovalDialog w={w} vehicle={v} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.raiseCashApproval(w._id, b))} />}
      {dlg === 'storeOnly' && <ConfirmDialog title="Approve — store parts only" text="Every part comes from the Workshop Store and there is no labour cost, so no cash is needed. The job is approved here and can go to repair." remarks onClose={() => setDlg(null)} onOk={(remarks) => run(() => workshopApi.approveStoreOnly(w._id, { remarks }))} okLabel="Approve" />}
      {dlg === 'repair' && <RepairDialog w={w} items={items} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.saveRepair(w._id, b))} />}
      {dlg === 'complete' && <CompleteDialog w={w} vehicle={v} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.completeWorkOrder(w._id, b))} />}
      {dlg === 'delete' && <ConfirmDialog title={`Delete ${w.woNumber}?`} text="Its store issues are returned to stock. A job with a Cash Approval in progress cannot be deleted." onClose={() => setDlg(null)} okLabel="Delete" danger onOk={() => run(() => workshopApi.removeWorkOrder(w._id), () => navigate('/admin/workshop/work-orders'))} />}
    </Box>
  );
}

function DialogShell({ title, onClose, onSave, saveLabel = 'Save', disabled, children, maxWidth = 'sm' }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} maxWidth={maxWidth} fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent><Stack gap={2} sx={{ mt: 1 }}>{children}</Stack></DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || disabled} onClick={async () => { setBusy(true); await onSave(); setBusy(false); }}>{saveLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

function ConfirmDialog({ title, text, onClose, onOk, okLabel, danger, remarks }) {
  const [r, setR] = useState('');
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent><Typography sx={{ mb: remarks ? 2 : 0 }}>{text}</Typography>{remarks && <TextField fullWidth label="Remarks" value={r} onChange={(e) => setR(e.target.value)} />}</DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" color={danger ? 'error' : 'primary'} onClick={() => onOk(r)}>{okLabel}</Button></DialogActions>
    </Dialog>
  );
}

function RequestDialog({ w, onClose, onSave }) {
  const [f, setF] = useState({ department: w.department, requestedBy: w.requestedBy, date: inputDate(w.date), priority: w.priority, complaint: w.complaint });
  return (
    <DialogShell title={`Update request — ${w.woNumber}`} onClose={onClose} onSave={() => onSave(f)} disabled={!f.department || !f.complaint}>
      <Stack direction="row" gap={2}>
        <Autocomplete freeSolo options={DEPARTMENTS} value={f.department} onInputChange={(e, v) => setF((x) => ({ ...x, department: v }))} sx={{ flex: 1 }} renderInput={(p) => <TextField {...p} label="Department" />} />
        <TextField label="Requested by" value={f.requestedBy} onChange={(e) => setF({ ...f, requestedBy: e.target.value })} sx={{ flex: 1 }} />
      </Stack>
      <Stack direction="row" gap={2}>
        <TextField type="date" label="Request date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ flex: 1 }} />
        <TextField select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} sx={{ flex: 1 }}><MenuItem value="Normal">Normal</MenuItem><MenuItem value="High">High</MenuItem></TextField>
      </Stack>
      <TextField label="Complaint" multiline minRows={3} value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} />
    </DialogShell>
  );
}

function AssignDialog({ w, mechanics, onClose, onSave }) {
  const cat = w.vehicleFull?.category;
  const suggested = mechanics.find((m) => (m.mechanicFor || []).includes(cat));
  const [f, setF] = useState({ mechanic: w.mechanic?._id || suggested?._id || '', markWorkshop: true });
  return (
    <DialogShell title={`Assign mechanic — ${w.woNumber}`} onClose={onClose} onSave={() => onSave(f)} saveLabel="Start fault finding" disabled={!f.mechanic}>
      <TextField select label="Mechanic" value={f.mechanic} onChange={(e) => setF({ ...f, mechanic: e.target.value })}>
        {mechanics.map((m) => <MenuItem key={m._id} value={m._id}>{m.name} — {m.role}{(m.mechanicFor || []).includes(cat) ? ' (this category)' : ''}</MenuItem>)}
      </TextField>
      <FormControlLabel control={<Checkbox checked={f.markWorkshop} onChange={(e) => setF({ ...f, markWorkshop: e.target.checked })} />} label="Move the vehicle to the workshop (status: In Workshop)" />
    </DialogShell>
  );
}

function InspectionDialog({ w, mechanics, items, onClose, onSave }) {
  const i = w.inspection || {};
  const [f, setF] = useState({
    mechanic: w.mechanic?._id || '', date: inputDate(i.date) || todayInput(), findings: i.findings || '', cause: i.cause || '', labour: i.labour || '',
    parts: (i.parts || []).length ? i.parts.map((p) => ({ ...p, item: p.item || '' })) : [{ name: '', qty: 1, unit: 'pcs', unitCost: '', source: 'Market', item: '' }]
  });
  const est = f.parts.reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(f.labour) || 0);
  const cash = f.parts.filter((p) => p.source !== 'Store').reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(f.labour) || 0);
  const first = ['requested', 'inspection', 'rejected'].includes(w.stage);
  return (
    <DialogShell maxWidth="lg" title={`Fault report & cost estimate — ${w.woNumber}`} onClose={onClose} onSave={() => onSave(f)} saveLabel={first ? 'Save → ready for cash approval' : 'Save changes'} disabled={!f.findings.trim()}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField select label="Mechanic" value={f.mechanic} onChange={(e) => setF({ ...f, mechanic: e.target.value })} sx={{ flex: 1 }}>
          {mechanics.map((m) => <MenuItem key={m._id} value={m._id}>{m.name}</MenuItem>)}
        </TextField>
        <TextField type="date" label="Inspection date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ flex: 1 }} />
        <Autocomplete freeSolo options={CAUSES} value={f.cause} onInputChange={(e, v) => setF((x) => ({ ...x, cause: v }))} sx={{ flex: 1 }} renderInput={(p) => <TextField {...p} label="Cause" />} />
      </Stack>
      <TextField label="Fault found" multiline minRows={2} required value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} />
      <Typography variant="subtitle2">Parts and work required — Market lines go on the Cash Approval; Store lines are issued from the Workshop Store</Typography>
      <RowsEditor rows={f.parts} onChange={(parts) => setF({ ...f, parts })} items={items} addLabel="Add part"
        cols={[{ key: 'name', label: 'Part / work', width: 200 }, { key: 'source', label: 'Source', type: 'select', options: ['Market', 'Store'], def: 'Market', width: 110 },
          { key: 'item', label: 'Store item', type: 'item', width: 220 }, { key: 'qty', label: 'Qty', type: 'number', def: 1, width: 80 }, { key: 'unit', label: 'Unit', def: 'pcs', width: 80 },
          { key: 'unitCost', label: 'Unit cost PKR', type: 'number', width: 110 }]} />
      <Stack direction="row" gap={2} alignItems="center">
        <TextField type="number" label="Labour / outside work (PKR)" value={f.labour} onChange={(e) => setF({ ...f, labour: e.target.value })} sx={{ width: 240 }} />
        <Typography>Estimate <b>{pkr(est)}</b>{cash !== est ? <> · cash needed <b>{pkr(cash)}</b></> : null}</Typography>
      </Stack>
    </DialogShell>
  );
}

/** Raise the ERP Cash Approval: same fields as General → Cash Approvals; lines come from the estimate. */
function CashApprovalDialog({ w, vehicle, onClose, onSave }) {
  const [f, setF] = useState({ requestingDepartment: '', advanceToEmployee: null, manager: null, hod: null, costCenter: '', priority: w.priority === 'High' ? 'Urgent' : 'Medium', notes: '' });
  const [opts, setOpts] = useState({ departments: [], employees: [], approvers: [] });
  const searchEmp = useMemo(() => {
    let t; return (q) => { clearTimeout(t); t = setTimeout(() => workshopApi.caOptions('employees', q).then((r) => setOpts((o) => ({ ...o, employees: r.data }))).catch(() => {}), 300); };
  }, []);
  const searchApp = useMemo(() => {
    let t; return (q) => { clearTimeout(t); t = setTimeout(() => workshopApi.caOptions('approvers', q).then((r) => setOpts((o) => ({ ...o, approvers: r.data }))).catch(() => {}), 300); };
  }, []);
  useEffect(() => {
    Promise.all([workshopApi.caOptions('departments'), workshopApi.caOptions('employees'), workshopApi.caOptions('approvers')])
      .then(([d, e, a]) => {
        setOpts({ departments: d.data, employees: e.data, approvers: a.data });
        const transport = d.data.find((x) => /transport|workshop/i.test(x.name)) || d.data.find((x) => /^machinery$/i.test(x.name));
        if (transport) setF((x) => ({ ...x, requestingDepartment: transport.name }));
      }).catch(() => {});
  }, []);
  const lines = [...(w.inspection?.parts || []).filter((p) => p.source !== 'Store').map((p) => ({ name: p.name, qty: p.qty, unit: p.unit, rate: p.unitCost })),
    ...(w.inspection?.labour > 0 ? [{ name: 'Labour / outside work', qty: 1, unit: 'job', rate: w.inspection.labour }] : [])];
  const dept = opts.departments.find((d) => d.name === f.requestingDepartment);
  return (
    <DialogShell maxWidth="md" title={`Raise Cash Approval — ${w.woNumber}`} onClose={onClose} saveLabel="Submit for approval"
      disabled={!f.requestingDepartment || !f.advanceToEmployee || !f.manager || !f.hod}
      onSave={() => onSave({ requestingDepartment: f.requestingDepartment, advanceToEmployee: f.advanceToEmployee?._id, approverIds: [f.manager?._id, f.hod?._id], costCenter: f.costCenter || null, priority: f.priority, notes: f.notes })}>
      <Alert severity="info">Goes into the ERP Cash Approval as a General request: <b>Manager → HOD → Audit → CEO → Finance</b>. When the CEO approves, this job moves to <b>Approved</b> by itself.</Alert>
      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
        <Typography variant="body2" sx={{ px: 1.5, pt: 1 }}><b>Purpose:</b> Workshop {w.woNumber} — {vehicle.plate} {vehicle.name}: {w.complaint}</Typography>
        <Table size="small">
          <TableHead><TableRow><TableCell>Line</TableCell><TableCell align="right">Qty</TableCell><TableCell align="right">Rate</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
          <TableBody>
            {lines.map((l, i) => <TableRow key={i}><TableCell>{l.name}</TableCell><TableCell align="right">{nf(l.qty)} {l.unit}</TableCell><TableCell align="right">{nf(l.rate)}</TableCell><TableCell align="right">{nf(l.qty * l.rate)}</TableCell></TableRow>)}
            <TableRow><TableCell colSpan={3}><b>Total</b></TableCell><TableCell align="right"><b>{nf(w.cashEstimate)}</b></TableCell></TableRow>
          </TableBody>
        </Table>
      </Box>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <TextField select label="Requesting department" required value={f.requestingDepartment} onChange={(e) => setF({ ...f, requestingDepartment: e.target.value })} sx={{ flex: 1 }}>
          {opts.departments.map((d) => <MenuItem key={d._id} value={d.name}>{d.name}</MenuItem>)}
        </TextField>
        <TextField select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} sx={{ width: 160 }}>
          {['Low', 'Medium', 'High', 'Urgent'].map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
        </TextField>
      </Stack>
      <Autocomplete options={opts.employees} value={f.advanceToEmployee} onChange={(e, v) => setF({ ...f, advanceToEmployee: v })} onInputChange={(e, q, r) => r === 'input' && searchEmp(q)}
        getOptionLabel={employeeLabel} isOptionEqualToValue={(a, b) => a._id === b._id} filterOptions={(x) => x}
        renderInput={(p) => <TextField {...p} label="Advance to (employee who buys the parts)" required />} />
      <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
        <Autocomplete sx={{ flex: 1 }} options={opts.approvers} value={f.manager} onChange={(e, v) => setF({ ...f, manager: v })} onInputChange={(e, q, r) => r === 'input' && searchApp(q)}
          getOptionLabel={personName} isOptionEqualToValue={(a, b) => a._id === b._id} filterOptions={(x) => x} renderInput={(p) => <TextField {...p} label="Manager approver" required />} />
        <Autocomplete sx={{ flex: 1 }} options={opts.approvers} value={f.hod} onChange={(e, v) => setF({ ...f, hod: v })} onInputChange={(e, q, r) => r === 'input' && searchApp(q)}
          getOptionLabel={personName} isOptionEqualToValue={(a, b) => a._id === b._id} filterOptions={(x) => x} renderInput={(p) => <TextField {...p} label="Head of Department approver" required />} />
      </Stack>
      <CostCenterSelect value={f.costCenter} departmentId={dept?._id} departments={opts.departments} onChange={(cc) => setF((x) => ({ ...x, costCenter: cc }))} />
      <TextField label="Notes (optional)" multiline minRows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} helperText="The fault found and its cause are added to the notes for the approvers." />
    </DialogShell>
  );
}

function RepairDialog({ w, items, onClose, onSave }) {
  const r = w.repair || {};
  const [f, setF] = useState({ start: inputDate(r.start) || todayInput(), labour: r.labour || '', notes: r.notes || '', parts: (r.parts || []).map((p) => ({ ...p, item: p.item || '' })) });
  const spent = f.parts.filter((p) => p.source !== 'Store').reduce((s, p) => s + (Number(p.cost) || 0), 0) + (Number(f.labour) || 0);
  const over = w.approval?.amount > 0 && spent > w.approval.amount;
  return (
    <DialogShell maxWidth="lg" title={`Parts & work — ${w.woNumber}`} onClose={onClose} onSave={() => onSave(f)}>
      <Alert severity={over ? 'warning' : 'info'}>
        {w.noCashNeeded ? 'Store parts only.' : <>Approved amount <b>{pkr(w.approval?.amount)}</b> · market parts + labour so far <b>{pkr(spent)}</b>{over ? ' — more than approved' : ''}.</>}
        {' '}Store parts are issued from the Workshop Store when you save. Tick "Old part to scrap" for removed parts going to the scrap dump.
      </Alert>
      <Stack direction="row" gap={2}>
        <TextField type="date" label="Repair start date" InputLabelProps={{ shrink: true }} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        <TextField type="number" label="Labour / outside work (PKR)" value={f.labour} onChange={(e) => setF({ ...f, labour: e.target.value })} />
      </Stack>
      <RowsEditor rows={f.parts} onChange={(parts) => setF({ ...f, parts })} items={items} addLabel="Add part"
        cols={[{ key: 'name', label: 'Part', width: 180 }, { key: 'source', label: 'Source', type: 'select', options: ['Market', 'Store'], def: 'Market', width: 110 },
          { key: 'item', label: 'Store item', type: 'item', width: 220 }, { key: 'qty', label: 'Qty', type: 'number', def: 1, width: 80 },
          { key: 'shop', label: 'Shop / receipt no.', width: 150 }, { key: 'cost', label: 'Cost PKR', type: 'number', width: 110 }, { key: 'scrap', label: 'Old part to scrap', type: 'check', width: 80 }]} />
      <TextField label="Work notes" multiline minRows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
    </DialogShell>
  );
}

function CompleteDialog({ w, vehicle, onClose, onSave }) {
  const cp = w.completion || {};
  const first = w.stage === 'repair';
  const [f, setF] = useState({ date: inputDate(cp.date) || todayInput(), reading: cp.reading ?? vehicle.reading ?? '', handedTo: cp.handedTo || vehicle.driver?.name || '', serviceDone: cp.serviceDone || [], notes: cp.notes || '' });
  const toggle = (sid) => setF((x) => ({ ...x, serviceDone: x.serviceDone.includes(sid) ? x.serviceDone.filter((s) => s !== sid) : [...x.serviceDone, sid] }));
  const scrap = (w.repair?.parts || []).filter((p) => p.scrap).length;
  return (
    <DialogShell title={`${first ? 'Complete job' : 'Update completion'} — ${w.woNumber}`} onClose={onClose} onSave={() => onSave(f)} saveLabel={first ? 'Complete job' : 'Save'}>
      <Stack direction="row" gap={2}>
        <TextField type="date" label="Completion date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ flex: 1 }} />
        <TextField type="number" label={`Reading at completion (${vehicle.unit || 'KM'})`} value={f.reading} onChange={(e) => setF({ ...f, reading: e.target.value })} sx={{ flex: 1 }} />
      </Stack>
      <TextField label="Vehicle handed back to" value={f.handedTo} onChange={(e) => setF({ ...f, handedTo: e.target.value })} />
      {(vehicle.serviceItems || []).length > 0 && (
        <Box>
          <Typography variant="subtitle2">Service items done in this job (their next due is reset)</Typography>
          {vehicle.serviceItems.map((s) => (
            <FormControlLabel key={s._id} sx={{ display: 'flex' }} control={<Checkbox size="small" checked={f.serviceDone.includes(s._id)} onChange={() => toggle(s._id)} />}
              label={<>{s.name} <Typography component="span" variant="caption" color="text.secondary">— {s.status?.text || ''}</Typography></>} />
          ))}
        </Box>
      )}
      {first && <Alert severity="info">The vehicle goes back to <b>Working</b> and this job is added to its maintenance history{scrap ? `; ${scrap} old part(s) are marked for the scrap dump` : ''}.</Alert>}
      <TextField label="Completion notes" multiline minRows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
    </DialogShell>
  );
}
