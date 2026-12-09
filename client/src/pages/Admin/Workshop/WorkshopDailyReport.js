import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, LinearProgress, MenuItem, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, ChevronLeft, ChevronRight, DeleteOutline as DelIcon, Print as PrintIcon } from '@mui/icons-material';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, Section, Tiles, fd, nf, todayInput } from './workshopUi';
import { brandPrintHtml } from '../../../utils/tovusPrintBrand';

const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ITEM_STATUSES = ['Completed', 'In progress', 'Waiting for parts', 'Waiting for approval'];
const pad = (n) => String(n).padStart(2, '0');
const shiftMonth = (m, d) => { const [y, mo] = m.split('-').map(Number); const dt = new Date(Date.UTC(y, mo - 1 + d, 1)); return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`; };

/** Daily Operational Report: the workshop supervisor writes every job done each day. */
export default function WorkshopDailyReport() {
  const navigate = useNavigate();
  const T = todayInput();
  const [month, setMonth] = useState(T.slice(0, 7));
  const [day, setDay] = useState(T);
  const [data, setData] = useState(null);
  const [dayData, setDayData] = useState(null);
  const [meta, setMeta] = useState(null);
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState(null);

  const loadMonth = useCallback(() => workshopApi.dailyReports(month).then((r) => setData(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) })), [month]);
  const loadDay = useCallback(() => { setDayData(null); workshopApi.dailyReportDay(day).then((r) => setDayData(r.data)).catch(() => {}); }, [day]);
  useEffect(() => { loadMonth(); }, [loadMonth]);
  useEffect(() => { loadDay(); }, [loadDay]);
  useEffect(() => { workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, []);

  const pickDay = (d) => { setDay(d); if (d.slice(0, 7) !== month) setMonth(d.slice(0, 7)); };
  const openEditor = async (d) => {
    const r = d === day && dayData ? dayData : (await workshopApi.dailyReportDay(d)).data;
    setEdit({ day: d, report: r.report, suggested: r.suggested });
  };
  const saved = (text, d) => { setMsg({ type: 'success', text }); setEdit(null); loadMonth(); if (d) pickDay(d); loadDay(); };

  const [y, mo] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const offset = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7;
  const byDay = Object.fromEntries((data?.reports || []).map((r) => [r.day, r]));
  const report = dayData?.report;

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Daily Operational Report"
        sub="The workshop supervisor lists every job done in the workshop each day. Jobs recorded in work orders that day are filled in for you."
        actions={meta?.canCreate && <Button variant="contained" startIcon={<AddIcon />} onClick={() => (byDay[T] ? pickDay(T) : openEditor(T))}>{byDay[T] ? "Open today's report" : "Write today's report"}</Button>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      <Tiles items={[
        ['Reports this month', data?.reports.length ?? '—', `${MON[mo - 1]} ${y}`, 'ok'],
        ['Jobs recorded', data?.jobs ?? '—', 'this month'],
        ['Days without report', data?.missing ?? '—', 'working days so far (Mon–Sat)', data?.missing ? 'due' : 'ok'],
        ['Total reports', data?.total ?? '—', 'all time']
      ]} />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1.15fr' }, gap: 2 }}>
        <Section title={`${MON[mo - 1]} ${y}`} sub="green = report saved · orange = working day without a report"
          actions={<><IconButton size="small" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></IconButton><Button size="small" onClick={() => pickDay(T)}>Today</Button><IconButton size="small" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></IconButton></>}>
          {!data ? <LinearProgress /> : (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.75, p: 1.5 }}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <Typography key={d} variant="caption" color="text.secondary" fontWeight={700} textAlign="center">{d}</Typography>)}
              {Array.from({ length: offset }).map((_, i) => <Box key={`b${i}`} />)}
              {Array.from({ length: days }).map((_, i) => {
                const key = `${month}-${pad(i + 1)}`;
                const r = byDay[key];
                const ev = data.eventCount[key] || 0;
                const future = key > T;
                const sunday = new Date(Date.UTC(y, mo - 1, i + 1)).getUTCDay() === 0;
                const miss = !r && !future && !sunday;
                return (
                  <ButtonBase key={key} onClick={() => pickDay(key)} disabled={future && !r}
                    sx={{
                      minHeight: 64, borderRadius: 1, border: '2px solid', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'space-between', p: 0.75,
                      borderColor: key === day ? 'primary.main' : 'divider', bgcolor: r ? (t) => (t.palette.mode === 'dark' ? t.palette.tint.green : '#dcfce7') : miss ? (t) => (t.palette.mode === 'dark' ? t.palette.tint.orange : '#fff7ed') : 'background.paper', opacity: future ? 0.45 : 1
                    }}>
                    <Typography variant="body2" fontWeight={key === T ? 900 : 600} color={miss ? 'warning.dark' : 'text.primary'}>{i + 1}</Typography>
                    {r ? <Typography variant="caption" color="success.dark" fontWeight={700}>{r.items.length} job{r.items.length === 1 ? '' : 's'}</Typography>
                      : ev ? <Typography variant="caption" color="text.secondary">{ev} WO event{ev === 1 ? '' : 's'}</Typography> : null}
                  </ButtonBase>
                );
              })}
            </Box>
          )}
        </Section>

        <Section title={fd(day)} sub="Daily operational report"
          actions={report ? <>
            <Button size="small" startIcon={<PrintIcon />} onClick={() => printReport(report, dayData.activity)}>Print</Button>
            {meta?.canUpdate && <Button size="small" onClick={() => openEditor(day)}>Edit</Button>}
            {meta?.canDelete && <Button size="small" color="error" onClick={() => workshopApi.removeDailyReport(report._id).then((r) => saved(r.message)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }))}>Delete</Button>}
          </> : (meta?.canCreate && day <= T && <Button size="small" variant="contained" onClick={() => openEditor(day)}>Write report for this day</Button>)}>
          {!dayData ? <LinearProgress /> : (
            <Box sx={{ p: 2 }}>
              {report ? (
                <>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1.5, mb: 1.5 }}>
                    {[['Supervisor', report.supervisor?.name], ['Shift', report.shift], ['Jobs', report.items.length], ['Staff present', report.present]].map(([k, v]) => (
                      <Box key={k}><Typography variant="caption" color="text.secondary" fontWeight={700}>{k}</Typography><Typography variant="body2" fontWeight={600}>{v || '—'}</Typography></Box>
                    ))}
                  </Box>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>#</TableCell><TableCell>Vehicle / machine</TableCell><TableCell>Work done</TableCell><TableCell>Done by</TableCell><TableCell>Status</TableCell><TableCell align="right">Hours</TableCell></TableRow></TableHead>
                    <TableBody>
                      {report.items.map((it, i) => (
                        <TableRow key={i}>
                          <TableCell>{i + 1}</TableCell>
                          <TableCell>{it.vehicle ? `${it.vehicle.plate} — ${it.vehicle.name}` : it.vehicleText || '—'}</TableCell>
                          <TableCell>{it.work}{it.workOrder && <Button size="small" sx={{ ml: 0.5, py: 0, minWidth: 0 }} onClick={() => navigate(`/admin/workshop/work-orders/${it.workOrder._id}`)}>{it.workOrder.woNumber}</Button>}</TableCell>
                          <TableCell>{it.mechanic?.name || '—'}</TableCell>
                          <TableCell><Pill state={it.status === 'Completed' ? 'ok' : 'due'}>{it.status}</Pill></TableCell>
                          <TableCell align="right">{it.hours ? nf(it.hours) : '—'}</TableCell>
                        </TableRow>
                      ))}
                      {!report.items.length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary">No jobs listed.</Typography></TableCell></TableRow>}
                    </TableBody>
                  </Table>
                  {report.notes && <Box sx={{ mt: 1.5 }}><Typography variant="caption" color="text.secondary" fontWeight={700}>OTHER NOTES</Typography><Typography variant="body2">{report.notes}</Typography></Box>}
                </>
              ) : <Typography color="text.secondary" sx={{ py: 1 }}>No operational report saved for this day.</Typography>}
              <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mt: 2, display: 'block' }}>WORK ORDER ACTIVITY THIS DAY</Typography>
              {dayData.activity.length ? dayData.activity.map((a, i) => (
                <Typography key={i} variant="body2" sx={{ py: 0.25 }}>
                  <Button size="small" sx={{ py: 0, minWidth: 0, mr: 1 }} onClick={() => navigate(`/admin/workshop/work-orders/${a.workOrder}`)}>{a.woNumber}</Button>
                  {a.note} <Typography component="span" variant="caption" color="text.secondary">— {a.by}</Typography>
                </Typography>
              )) : <Typography variant="body2" color="text.secondary">No work-order activity recorded on this day.</Typography>}
            </Box>
          )}
        </Section>
      </Box>

      <Section title="Recent reports">
        <Table size="small">
          <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Supervisor</TableCell><TableCell>Shift</TableCell><TableCell align="right">Jobs</TableCell><TableCell>Notes</TableCell></TableRow></TableHead>
          <TableBody>
            {(data?.recent || []).map((r) => (
              <TableRow key={r._id} hover sx={{ cursor: 'pointer' }} onClick={() => pickDay(r.day)}>
                <TableCell><b>{fd(r.day)}</b></TableCell><TableCell>{r.supervisor?.name || '—'}</TableCell><TableCell>{r.shift}</TableCell>
                <TableCell align="right">{r.items.length}</TableCell><TableCell>{(r.notes || '').slice(0, 90)}</TableCell>
              </TableRow>
            ))}
            {!data?.recent?.length && <TableRow><TableCell colSpan={5}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No reports saved yet.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table>
      </Section>

      {edit && <ReportDialog edit={edit} staff={meta?.staff || []} onClose={() => setEdit(null)} onSaved={saved} />}
    </Box>
  );
}

function ReportDialog({ edit, staff, onClose, onSaved }) {
  const r = edit.report;
  const blank = () => ({ vehicle: '', vehicleText: '', workOrder: null, work: '', mechanic: '', status: 'Completed', hours: '' });
  const supervisor = staff.find((s) => /supervisor/i.test(s.role || ''));
  const [vehicles, setVehicles] = useState([]);
  const [error, setError] = useState('');
  const [f, setF] = useState(() => ({
    _id: r?._id, day: edit.day, shift: r?.shift || 'Day', supervisor: r?.supervisor?._id || supervisor?._id || '',
    present: r?.present ?? staff.filter((s) => s.isMechanic || /mechanic|supervisor/i.test(s.role || '')).map((s) => s.name).join(', '),
    notes: r?.notes || '',
    items: r ? r.items.map((i) => ({ ...i, vehicle: i.vehicle?._id || '', mechanic: i.mechanic?._id || '', workOrder: i.workOrder?._id || null, hours: i.hours ?? '' }))
      : (edit.suggested.length ? edit.suggested.map((s) => ({ ...blank(), ...s, vehicle: s.vehicle || '', mechanic: s.mechanic || '', hours: s.hours ?? '' })) : [blank()])
  }));
  useEffect(() => { workshopApi.vehicles({}).then((res) => setVehicles(res.data)).catch(() => {}); }, []);
  const setItem = (i, k, v) => setF((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const save = () => workshopApi.saveDailyReport({ ...f, items: f.items.map((i) => ({ ...i, hours: i.hours === '' || i.hours === null || i.hours === undefined ? null : Number(i.hours) })) })
    .then((res) => onSaved(res.message, f.day)).catch((e) => setError(errMsg(e)));
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{r ? `Update daily report — ${fd(edit.day)}` : `Daily operational report — ${fd(edit.day)}`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!r && edit.suggested.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>{edit.suggested.length} job(s) filled in from work orders worked on this day. Check them and add anything else.</Alert>}
        <Stack direction={{ xs: 'column', md: 'row' }} gap={2} sx={{ mt: 1, mb: 2 }}>
          <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.day} inputProps={{ max: todayInput() }} onChange={(e) => setF({ ...f, day: e.target.value })} />
          <TextField select label="Supervisor" value={f.supervisor} onChange={(e) => setF({ ...f, supervisor: e.target.value })} sx={{ minWidth: 200 }}>
            <MenuItem value="">—</MenuItem>{staff.map((s) => <MenuItem key={s._id} value={s._id}>{s.name}</MenuItem>)}
          </TextField>
          <TextField select label="Shift" value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })} sx={{ width: 140 }}>
            {['Day', 'Night', 'Full day'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
          </TextField>
          <TextField label="Staff present" value={f.present} onChange={(e) => setF({ ...f, present: e.target.value })} sx={{ flex: 1 }} />
        </Stack>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>Work done today — one line per job</Typography>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell sx={{ minWidth: 220 }}>Vehicle / machine</TableCell><TableCell sx={{ minWidth: 260 }}>Work done</TableCell><TableCell sx={{ minWidth: 160 }}>Done by</TableCell><TableCell sx={{ minWidth: 170 }}>Status</TableCell><TableCell sx={{ width: 90 }}>Hours</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {f.items.map((it, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ py: 0.5 }}>
                    <TextField select size="small" fullWidth value={it.vehicle || ''} onChange={(e) => setItem(i, 'vehicle', e.target.value)}>
                      <MenuItem value="">— other (type in work) —</MenuItem>
                      {vehicles.map((v) => <MenuItem key={v._id} value={v._id}>{v.plate} — {v.name}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell sx={{ py: 0.5 }}><TextField size="small" fullWidth value={it.work} onChange={(e) => setItem(i, 'work', e.target.value)} /></TableCell>
                  <TableCell sx={{ py: 0.5 }}>
                    <TextField select size="small" fullWidth value={it.mechanic || ''} onChange={(e) => setItem(i, 'mechanic', e.target.value)}>
                      <MenuItem value="">—</MenuItem>{staff.map((s) => <MenuItem key={s._id} value={s._id}>{s.name}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell sx={{ py: 0.5 }}>
                    <TextField select size="small" fullWidth value={it.status} onChange={(e) => setItem(i, 'status', e.target.value)}>
                      {ITEM_STATUSES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell sx={{ py: 0.5 }}><TextField size="small" type="number" value={it.hours} onChange={(e) => setItem(i, 'hours', e.target.value)} /></TableCell>
                  <TableCell sx={{ py: 0.5 }}><IconButton size="small" onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }))}><DelIcon fontSize="small" /></IconButton></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => setF((x) => ({ ...x, items: [...x.items, blank()] }))} sx={{ mt: 1, mb: 2 }}>Add job</Button>
        <TextField fullWidth multiline minRows={2} label="Other notes (problems, parts needed, tools, safety)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save}>Save report</Button>
      </DialogActions>
    </Dialog>
  );
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Tovus-branded A4 portrait print (auto-fits one page, footer at the bottom of the sheet). */
function printReport(r, activity) {
  const win = window.open('', '_blank');
  if (!win) return;
  const rows = r.items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.vehicle ? `${it.vehicle.plate} — ${it.vehicle.name}` : it.vehicleText)}</td><td>${esc(it.work)}${it.workOrder && !String(it.work || '').includes(it.workOrder.woNumber) ? ` <small>(${esc(it.workOrder.woNumber)})</small>` : ''}</td><td>${esc(it.mechanic?.name || '')}</td><td>${esc(it.status)}</td><td class="n">${it.hours || ''}</td></tr>`).join('');
  win.document.write(brandPrintHtml(`<!DOCTYPE html><html><head><title>Daily Operational Report ${esc(r.day)}</title><style>
    body{font:12px Arial,sans-serif;color:#111}
    .meta{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0 12px}.meta b{display:block;font-size:10px;color:#555;text-transform:uppercase}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.n{text-align:right}
    .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:30px;margin-top:40px}.sig div{border-top:1px solid #333;padding-top:4px;text-align:center}
  </style></head><body>
    <div class="meta"><div><b>Department</b>Transport · Workshop</div><div><b>Report no.</b>DOR-${esc(r.day)}</div><div></div><div></div></div>
    <div class="meta"><div><b>Date</b>${esc(fd(r.day))}</div><div><b>Supervisor</b>${esc(r.supervisor?.name || '—')}</div><div><b>Shift</b>${esc(r.shift)}</div><div><b>Jobs</b>${r.items.length}</div></div>
    <div style="margin-bottom:8px"><b>Staff present:</b> ${esc(r.present || '—')}</div>
    <table><thead><tr><th>#</th><th>Vehicle / machine</th><th>Work done</th><th>Done by</th><th>Status</th><th class="n">Hours</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No jobs listed.</td></tr>'}</tbody></table>
    ${r.notes ? `<p><b>Other notes:</b> ${esc(r.notes)}</p>` : ''}
    ${activity.length ? `<p style="margin-top:12px"><b>Work order activity:</b><br>${activity.map((a) => `${esc(a.woNumber)} — ${esc(a.note)}`).join('<br>')}</p>` : ''}
    <div class="sig"><div>Workshop Supervisor</div><div>Transport Manager</div><div>Admin</div></div>
  </body></html>`, { title: 'Daily Operational Report', docRef: `DOR-${r.day}` }));
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 600);
}
