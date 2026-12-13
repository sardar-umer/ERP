import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton,
  LinearProgress, MenuItem, Snackbar, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import {
  ArrowBack as BackIcon, Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, CheckCircle as DoneIcon,
  PhotoCamera as PhotoIcon, MyLocation as LocationIcon
} from '@mui/icons-material';
import { getImageUrl } from '../../../utils/imageService';
import workshopApi, { errMsg } from './workshopApi';
import VehicleFormDialog from './VehicleFormDialog';
import { WorkshopThemeButton } from './workshopThemes';
import { NewWorkOrderDialog } from './workOrderUi';
import { CAT_LABEL, DOC_NAMES, Pill, Plate, Section, StatusPill, conditionPill, fd, inputDate, nf, pkr, todayInput, usePaged } from './workshopUi';

const BASIS_LABEL = { km: 'KM', hrs: 'Engine hours', days: 'Days' };

export default function WorkshopVehicleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const [v, setV] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [dlg, setDlg] = useState(null); // { type, ... }

  const load = useCallback(() => {
    workshopApi.vehicle(id).then((r) => { setV(r.data); setError(''); }).catch((e) => setError(errMsg(e, 'Could not open the vehicle')));
  }, [id]);
  useEffect(() => { load(); workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, [load]);
  const historySorted = useMemo(() => [...(v?.history || [])].sort((a, b) => new Date(b.date) - new Date(a.date)), [v]);
  const [pageHistory, pageHistoryPager] = usePaged(historySorted);
  const [pageReadings, pageReadingsPager, readingsOff] = usePaged(v?.readings);

  const run = async (fn, okMsg) => {
    try { const r = await fn(); setMsg(r?.message || okMsg || 'Saved'); setDlg(null); load(); return true; } catch (e) { setMsg(errMsg(e)); return false; }
  };

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert><Button sx={{ mt: 2 }} startIcon={<BackIcon />} onClick={() => navigate('/admin/workshop/vehicles')}>Vehicles</Button></Box>;
  if (!v) return <Box sx={{ p: 3 }}><LinearProgress /></Box>;
  const canEdit = meta?.canUpdate;
  const dueNow = [...v.serviceItems.map((s) => ({ name: s.name, st: s.status, kind: 'Service' })), ...v.documents.map((d) => ({ name: d.name, st: d.status, kind: 'Document' }))]
    .filter((x) => ['over', 'due'].includes(x.st.state));

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Button size="small" startIcon={<BackIcon />} onClick={() => navigate(v.category === 'squad' ? '/admin/workshop/personal-squad' : `/admin/workshop/vehicles?category=${v.category}`)} sx={{ mb: 1 }}>
        {v.category === 'squad' ? 'Personal Squad' : 'Vehicles'}
      </Button>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={1.5} sx={{ mb: 2 }}>
        <Box>
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Plate>{v.plate}</Plate>
            <Typography variant="h5" fontWeight={800}>{v.name}</Typography>
            <StatusPill status={v.status} />
            {!v.isActive && <Pill state="over">Removed from register</Pill>}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {v.code} · {CAT_LABEL[v.category]}{v.year ? ` · ${v.year}` : ''}{v.department ? ` · ${v.department}` : ''} · {v.reading ? `${nf(v.reading)} ${v.unit}` : `no ${v.unit === 'HRS' ? 'hours' : 'KM'} reading yet`}{v.readingDate ? ` (${fd(v.readingDate)})` : ''}
          </Typography>
        </Box>
        <Stack direction="row" gap={1} alignItems="center">
          {meta?.canCreate && v.isActive && v.status !== 'Condemned' && <Button variant="outlined" onClick={() => setDlg({ type: 'workorder' })}>New work order</Button>}
          {canEdit && <Button variant="outlined" onClick={() => setDlg({ type: 'reading' })}>Enter reading</Button>}
          {canEdit && <Button variant="contained" startIcon={<EditIcon />} onClick={() => setDlg({ type: 'edit' })}>Edit</Button>}
          {meta?.canDelete && v.isActive && (
            <Tooltip title="Remove from register (sold / condemned / duplicate). It can be restored.">
              <IconButton color="error" onClick={() => window.confirm(`Remove ${v.plate} from the vehicle register?`) && run(() => workshopApi.removeVehicle(v._id))}><DeleteIcon /></IconButton>
            </Tooltip>
          )}
          {meta?.canDelete && !v.isActive && <Button onClick={() => run(() => workshopApi.restoreVehicle(v._id))}>Restore</Button>}
          <WorkshopThemeButton />
        </Stack>
      </Stack>

      <Tabs value={tab} onChange={(e, t) => setParams({ tab: t })} variant="scrollable" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="overview" label="Overview" />
        <Tab value="service" label={`Service (${v.serviceItems.length})`} />
        <Tab value="documents" label={`Documents (${v.documents.length})`} />
        <Tab value="history" label={`Repair history (${v.history.length})`} />
        <Tab value="mileage" label="Mileage log" />
        <Tab value="fuel" label="Fuel" />
        <Tab value="location" label="Live location" />
      </Tabs>

      {tab === 'overview' && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
          <Box>
            <Section title="Details">
              <KV rows={[
                ['Vehicle no. / code', v.plate], ['Make / model', [v.make, v.model].filter(Boolean).join(' ') || '—'], ['Model year', v.year || '—'], ['Colour', v.colour || '—'],
                ['Department', v.department || '—'], ...(v.group && v.category === 'bike' ? [['Group', v.group]] : []), ['Fuel', v.fuel], ['Meter', v.unit === 'HRS' ? 'Engine hours' : 'Odometer (KM)'],
                ['Expected average', v.expectedAverage ? `${v.expectedAverage} ${v.unit === 'HRS' ? 'L / hour' : 'KM / L'}` : '—'],
                ['Driver / operator', v.driver ? `${v.driver.name}${v.driver.phone ? ` · ${v.driver.phone}` : ''}` : '—'],
                ['Chassis / engine no.', [v.chassisNo, v.engineNo].filter(Boolean).join(' / ') || '—'],
                ['Purchased', v.purchaseDate || v.purchasePrice ? `${fd(v.purchaseDate)}${v.purchasePrice ? ` · ${pkr(v.purchasePrice)}` : ''}` : '—'],
                ['Trakker', v.trakkerDeviceId ? `${v.trakkerDeviceId}${v.trakkerPhone ? ` · ${v.trakkerPhone}` : ''}` : 'Not linked'],
                ['Remarks', v.remarks || '—']
              ]} />
            </Section>
            {v.category === 'squad' && (
              <Section title="Personal Squad details">
                <KV rows={[['Group', v.group || '—'], ['Sr no.', v.squad?.sr ?? '—'], ['Reg (city)', v.squad?.regCity || '—'], ['Class', v.squad?.cls || '—'], ['Ownership', v.squad?.ownership || '—'], ['Condition', conditionPill(v.squad?.condition)], ['Sheet remarks', v.squad?.sheetRemarks || '—']]} />
              </Section>
            )}
            <Section title="Additional details" actions={canEdit && <Button size="small" startIcon={<EditIcon />} onClick={() => setDlg({ type: 'extra' })}>Edit</Button>}>
              {v.extra?.length ? <KV rows={v.extra.map((x) => [x.label, x.value || '—'])} /> : <Typography color="text.secondary" variant="body2" sx={{ p: 2 }}>Add any other detail (e.g. tyre size, battery type, key location).</Typography>}
            </Section>
          </Box>
          <Box>
            <Section title="Due now" sub="overdue or due soon">
              {dueNow.length ? (
                <Table size="small"><TableBody>
                  {dueNow.map((x, i) => (
                    <TableRow key={i} hover sx={{ cursor: 'pointer' }} onClick={() => setParams({ tab: x.kind === 'Service' ? 'service' : 'documents' })}>
                      <TableCell>{x.name}<Typography variant="caption" color="text.secondary" display="block">{x.kind}</Typography></TableCell>
                      <TableCell align="right"><Pill state={x.st.state}>{x.st.text}</Pill></TableCell>
                    </TableRow>
                  ))}
                </TableBody></Table>
              ) : <Typography color="text.secondary" variant="body2" sx={{ p: 2 }}>Nothing is due. Items with no last-done date show as “Not recorded” on the Service tab.</Typography>}
            </Section>
            <Photos v={v} canEdit={canEdit} onDone={(m) => { setMsg(m); load(); }} />
          </Box>
        </Box>
      )}

      {tab === 'service' && (
        <Section
          title="Service plan"
          sub={`Current reading: ${v.reading ? `${nf(v.reading)} ${v.unit}` : 'not entered'} · due soon = within 10% of the interval`}
          actions={canEdit && <Button size="small" startIcon={<EditIcon />} onClick={() => setDlg({ type: 'plan' })}>Edit plan</Button>}
        >
          <Table size="small">
            <TableHead><TableRow><TableCell>Item</TableCell><TableCell>Every</TableCell><TableCell>Last done</TableCell><TableCell>Next due</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {v.serviceItems.map((s) => (
                <TableRow key={s._id}>
                  <TableCell><b>{s.name}</b>{s.notes && <Typography variant="caption" display="block" color="text.secondary">{s.notes}</Typography>}</TableCell>
                  <TableCell>{nf(s.interval)} {BASIS_LABEL[s.basis]}</TableCell>
                  <TableCell>{s.basis === 'days' ? fd(s.lastDate) : (s.lastReading !== null && s.lastReading !== undefined ? `${nf(s.lastReading)} ${v.unit}${s.lastDate ? ` · ${fd(s.lastDate)}` : ''}` : '—')}</TableCell>
                  <TableCell>{s.basis === 'days' ? (s.status.due ? fd(s.status.due) : '—') : s.status.dueText}</TableCell>
                  <TableCell><Pill state={s.status.state}>{s.status.text}</Pill></TableCell>
                  <TableCell align="right">{canEdit && <Button size="small" startIcon={<DoneIcon />} onClick={() => setDlg({ type: 'done', item: s })}>Mark done</Button>}</TableCell>
                </TableRow>
              ))}
              {!v.serviceItems.length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No service items. Use “Edit plan”.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </Section>
      )}

      {tab === 'documents' && (
        <Section title="Documents" sub="token tax, insurance, registration… · due soon = within 30 days" actions={canEdit && <Button size="small" startIcon={<EditIcon />} onClick={() => setDlg({ type: 'docs' })}>Edit documents</Button>}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Document</TableCell><TableCell>Reference</TableCell><TableCell>Expiry</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
            <TableBody>
              {v.documents.map((d) => (
                <TableRow key={d._id}><TableCell><b>{d.name}</b></TableCell><TableCell>{d.ref || '—'}</TableCell><TableCell>{fd(d.expiry)}</TableCell><TableCell><Pill state={d.status.state}>{d.status.text}</Pill></TableCell></TableRow>
              ))}
              {!v.documents.length && <TableRow><TableCell colSpan={4}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No documents for this vehicle.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </Section>
      )}

      {tab === 'history' && (
        <Section title="Repair & service history" sub="work orders add lines here automatically; old paper records can be added by hand" actions={canEdit && <Button size="small" startIcon={<AddIcon />} onClick={() => setDlg({ type: 'history' })}>Add record</Button>}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Work order</TableCell><TableCell>Work done</TableCell><TableCell align="right">Reading</TableCell><TableCell align="right">Cost</TableCell><TableCell>By</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {pageHistory.map((h) => (
                <TableRow key={h._id}>
                  <TableCell>{fd(h.date)}</TableCell><TableCell>{h.workOrder ? <Button size="small" sx={{ p: 0, minWidth: 0 }} onClick={() => navigate(`/admin/workshop/work-orders/${h.workOrder}`)}>{h.workOrderNo}</Button> : h.workOrderNo || '—'}</TableCell><TableCell sx={{ whiteSpace: 'pre-wrap' }}>{h.work}</TableCell>
                  <TableCell align="right">{h.reading !== null && h.reading !== undefined ? nf(h.reading) : '—'}</TableCell><TableCell align="right">{h.cost ? pkr(h.cost) : '—'}</TableCell><TableCell>{h.by || '—'}</TableCell>
                  <TableCell align="right">{canEdit && !h.workOrder && <IconButton size="small" onClick={() => window.confirm('Remove this history line?') && run(() => workshopApi.removeHistory(v._id, h._id))}><DeleteIcon fontSize="small" /></IconButton>}</TableCell>
                </TableRow>
              ))}
              {!v.history.length && <TableRow><TableCell colSpan={7}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No history yet.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageHistoryPager}
          {v.history.length > 0 && <Typography variant="body2" sx={{ p: 1.5, textAlign: 'right' }}>Total spent: <b>{pkr(v.history.reduce((s, h) => s + (Number(h.cost) || 0), 0))}</b></Typography>}
        </Section>
      )}

      {tab === 'mileage' && (
        <Section title={v.unit === 'HRS' ? 'Engine hours log' : 'Mileage log'} sub="manual entries, tracker imports and work orders" actions={canEdit && <Button size="small" startIcon={<AddIcon />} onClick={() => setDlg({ type: 'reading' })}>Enter reading</Button>}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell align="right">Reading ({v.unit})</TableCell><TableCell align="right">Since previous</TableCell><TableCell>Source</TableCell><TableCell>Notes</TableCell><TableCell>By</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {pageReadings.map((r, i) => {
                const prev = v.readings[readingsOff + i + 1];
                return (
                  <TableRow key={r._id}>
                    <TableCell>{fd(r.date)}</TableCell><TableCell align="right"><b>{nf(r.reading)}</b></TableCell>
                    <TableCell align="right">{prev ? nf(r.reading - prev.reading) : '—'}</TableCell><TableCell>{r.source}</TableCell><TableCell>{r.notes || '—'}</TableCell>
                    <TableCell>{r.enteredBy ? `${r.enteredBy.firstName || ''} ${r.enteredBy.lastName || ''}` : '—'}</TableCell>
                    <TableCell align="right">{canEdit && r.source !== 'Fuel slip' && <IconButton size="small" onClick={() => window.confirm('Remove this reading?') && run(() => workshopApi.removeReading(r._id))}><DeleteIcon fontSize="small" /></IconButton>}</TableCell>
                  </TableRow>
                );
              })}
              {!v.readings.length && <TableRow><TableCell colSpan={7}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No readings yet.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageReadingsPager}
        </Section>
      )}

      {tab === 'fuel' && <VehicleFuel v={v} />}

      {tab === 'location' && <LiveLocation v={v} />}

      <NewWorkOrderDialog open={dlg?.type === 'workorder'} vehicle={v} onClose={() => setDlg(null)} onSaved={(r) => navigate(`/admin/workshop/work-orders/${r.data._id}`)} />
      <VehicleFormDialog open={dlg?.type === 'edit'} vehicle={v} meta={meta} onClose={() => setDlg(null)} onSaved={(x, m) => { setDlg(null); setMsg(m || 'Saved'); load(); }} />
      <ReadingDialog open={dlg?.type === 'reading'} v={v} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.addReading(v._id, b))} />
      <DoneDialog item={dlg?.type === 'done' ? dlg.item : null} v={v} staff={meta?.staff || []} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.serviceDone(v._id, dlg.item._id, b))} />
      <HistoryDialog open={dlg?.type === 'history'} v={v} onClose={() => setDlg(null)} onSave={(b) => run(() => workshopApi.addHistory(v._id, b))} />
      <RowsDialog
        open={dlg?.type === 'plan'} title="Service plan" onClose={() => setDlg(null)}
        rows={v.serviceItems.map((s) => ({ _id: s._id, name: s.name, basis: s.basis, interval: s.interval, lastReading: s.lastReading ?? '', lastDate: inputDate(s.lastDate), notes: s.notes || '' }))}
        blank={{ name: '', basis: v.unit === 'HRS' ? 'hrs' : 'km', interval: '', lastReading: '', lastDate: '', notes: '' }}
        cols={[
          { k: 'name', label: 'Item', w: 3 }, { k: 'basis', label: 'By', w: 1.5, options: [['km', 'KM'], ['hrs', 'Hours'], ['days', 'Days']] }, { k: 'interval', label: 'Every', w: 1.5, type: 'number' },
          { k: 'lastReading', label: 'Last done at (KM / hrs)', w: 2, type: 'number' }, { k: 'lastDate', label: 'Last done on', w: 2, type: 'date' }, { k: 'notes', label: 'Notes', w: 2 }
        ]}
        onSave={(rows) => run(() => workshopApi.updateVehicle(v._id, { serviceItems: rows }), 'Service plan saved')}
      />
      <RowsDialog
        open={dlg?.type === 'docs'} title="Documents" onClose={() => setDlg(null)}
        rows={v.documents.map((d) => ({ _id: d._id, name: d.name, ref: d.ref || '', expiry: inputDate(d.expiry) }))}
        blank={{ name: '', ref: '', expiry: '' }} suggestions={DOC_NAMES}
        cols={[{ k: 'name', label: 'Document', w: 4, suggest: true }, { k: 'ref', label: 'Reference / receipt no.', w: 4 }, { k: 'expiry', label: 'Expiry date', w: 3, type: 'date' }]}
        onSave={(rows) => run(() => workshopApi.updateVehicle(v._id, { documents: rows }), 'Documents saved')}
      />
      <RowsDialog
        open={dlg?.type === 'extra'} title="Additional details" onClose={() => setDlg(null)}
        rows={(v.extra || []).map((x) => ({ label: x.label, value: x.value }))} blank={{ label: '', value: '' }}
        cols={[{ k: 'label', label: 'Detail', w: 4 }, { k: 'value', label: 'Value', w: 7 }]}
        onSave={(rows) => run(() => workshopApi.updateVehicle(v._id, { extra: rows }), 'Saved')}
      />
      <Snackbar open={Boolean(msg)} autoHideDuration={3500} onClose={() => setMsg('')} message={msg} />
    </Box>
  );
}

function KV({ rows }) {
  return (
    <Table size="small"><TableBody>
      {rows.map(([k, val], i) => (
        <TableRow key={i}><TableCell sx={{ width: '38%', color: 'text.secondary' }}>{k}</TableCell><TableCell sx={{ fontWeight: 600 }}>{val}</TableCell></TableRow>
      ))}
    </TableBody></Table>
  );
}

function Photos({ v, canEdit, onDone }) {
  const [busy, setBusy] = useState(0);
  const upload = async (slot, file) => {
    if (!file) return;
    setBusy(slot);
    try { await workshopApi.uploadPhoto(v._id, slot, file); onDone('Photo saved'); } catch (e) { onDone(errMsg(e, 'Upload failed')); } finally { setBusy(0); }
  };
  return (
    <Section title="Photos" sub="up to 4 (front, back, sides, damage…)">
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1.5, p: 1.5 }}>
        {[1, 2, 3, 4].map((slot) => {
          const p = (v.photos || []).find((x) => x.slot === slot);
          return (
            <Box key={slot} sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 1, p: 1, textAlign: 'center' }}>
              {p ? (
                <a href={getImageUrl(p.url)} target="_blank" rel="noopener noreferrer"><Box component="img" src={getImageUrl(p.url)} alt={`${v.plate} ${slot}`} sx={{ width: '100%', height: 130, objectFit: 'cover', borderRadius: 1 }} /></a>
              ) : <Box sx={{ height: 130, display: 'grid', placeItems: 'center', color: 'text.disabled', bgcolor: 'grey.100', borderRadius: 1 }}>No photo {slot}</Box>}
              {canEdit && (
                <Stack direction="row" justifyContent="center" gap={1} sx={{ mt: 0.5 }}>
                  <Button size="small" component="label" startIcon={<PhotoIcon />} disabled={busy === slot}>
                    {busy === slot ? 'Uploading…' : p ? 'Replace' : 'Upload'}
                    <input hidden type="file" accept="image/*" onChange={(e) => upload(slot, e.target.files?.[0])} />
                  </Button>
                  {p && <Button size="small" color="error" onClick={() => workshopApi.removePhoto(v._id, slot).then(() => onDone('Photo removed')).catch((e) => onDone(errMsg(e)))}>Remove</Button>}
                </Stack>
              )}
            </Box>
          );
        })}
      </Box>
    </Section>
  );
}

/** Fuel slips of this vehicle and its fuel average. */
function VehicleFuel({ v }) {
  const navigate = useNavigate();
  const [slips, setSlips] = useState(null);
  const [avg, setAvg] = useState(undefined);
  useEffect(() => {
    workshopApi.fuelIssues({ vehicle: v._id }).then((r) => setSlips(r.data)).catch(() => setSlips([]));
    workshopApi.fuelAverages({ vehicle: v._id, days: 365 }).then((r) => setAvg(r.data[0] || null)).catch(() => setAvg(null));
  }, [v._id]);
  const a = avg?.average;
  const litres = (slips || []).reduce((t, s) => t + s.litres, 0);
  const amount = (slips || []).reduce((t, s) => t + (s.amount || 0), 0);
  const [pageSlips, pageSlipsPager, slipsOff] = usePaged(slips);
  return (
    <Section title="Fuel" sub="slips from the workshop tanks; the average uses the meter readings on the slips (last 12 months)"
      actions={<Button size="small" onClick={() => navigate('/admin/workshop/fuel')}>Open Fuel</Button>}>
      <Stack direction="row" gap={4} sx={{ px: 2, py: 1.5 }} flexWrap="wrap">
        <Box><Typography variant="caption" color="text.secondary">Fuel average (12 months)</Typography>
          <Typography variant="h6" fontWeight={800} sx={{ color: a?.flag ? 'accent.991b1b' : undefined }}>{a ? `${a.avg} ${a.unitLbl}` : '—'}</Typography>
          <Typography variant="caption" color="text.secondary">{a ? `${nf(a.dist)} ${v.unit === 'HRS' ? 'hrs' : 'km'} on ${nf(a.litres)} L` : 'needs two slips with a reading'}</Typography></Box>
        <Box><Typography variant="caption" color="text.secondary">Expected</Typography>
          <Typography variant="h6" fontWeight={800}>{v.expectedAverage ? `${v.expectedAverage} ${v.unit === 'HRS' ? 'L/hr' : 'km/L'}` : '—'}</Typography>
          {a?.flag ? <Pill state="over">High fuel use — check for misuse or a fault</Pill> : a && v.expectedAverage ? <Pill state="ok">Within 15%</Pill> : null}</Box>
        <Box><Typography variant="caption" color="text.secondary">All slips</Typography>
          <Typography variant="h6" fontWeight={800}>{nf(litres)} L</Typography><Typography variant="caption" color="text.secondary">{pkr(amount)}</Typography></Box>
      </Stack>
      {!slips ? <LinearProgress /> : (
        <Table size="small">
          <TableHead><TableRow><TableCell>Slip #</TableCell><TableCell>Date</TableCell><TableCell align="right">Reading ({v.unit})</TableCell><TableCell align="right">Since previous</TableCell><TableCell align="right">Litres</TableCell><TableCell align="right">Amount</TableCell><TableCell>Driver</TableCell><TableCell>Tank</TableCell></TableRow></TableHead>
          <TableBody>
            {pageSlips.map((s, i) => {
              const prev = slips.slice(slipsOff + i + 1).find((x) => x.reading !== null && x.reading !== undefined);
              const run = s.reading !== null && s.reading !== undefined && prev ? s.reading - prev.reading : null;
              return (
                <TableRow key={s._id}>
                  <TableCell><b>#{s.slipNo}</b></TableCell><TableCell>{fd(s.date)}</TableCell>
                  <TableCell align="right">{s.reading !== null && s.reading !== undefined ? nf(s.reading) : '—'}</TableCell>
                  <TableCell align="right">{run !== null ? `${nf(run)}${run > 0 && s.litres ? ` (${v.unit === 'HRS' ? `${(s.litres / run).toFixed(1)} L/hr` : `${(run / s.litres).toFixed(1)} km/L`})` : ''}` : '—'}</TableCell>
                  <TableCell align="right"><b>{nf(s.litres)}</b></TableCell><TableCell align="right">{nf(s.amount)}</TableCell>
                  <TableCell>{s.driver?.name || s.driverName || '—'}</TableCell><TableCell>{s.tank?.name}</TableCell>
                </TableRow>
              );
            })}
            {!slips.length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No fuel slips for this vehicle yet.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table>
      )}
      {slips && pageSlipsPager}
    </Section>
  );
}

function LiveLocation({ v }) {
  const [state, setState] = useState({ loading: false, data: null, error: '' });
  const fetchIt = () => {
    setState({ loading: true, data: null, error: '' });
    workshopApi.location(v._id).then((r) => setState({ loading: false, data: r.data?.location, error: '' })).catch((e) => setState({ loading: false, data: null, error: errMsg(e) }));
  };
  const loc = state.data || {};
  const lat = loc.Latitude ?? loc.latitude ?? loc.Lat; const lng = loc.Longitude ?? loc.longitude ?? loc.Lng ?? loc.Lon;
  return (
    <Section title="Live location (Trakker)" sub={v.trakkerDeviceId ? `Device ${v.trakkerDeviceId}` : 'Add the Trakker phone and device ID with Edit'}
      actions={<Button size="small" variant="contained" startIcon={<LocationIcon />} disabled={!v.trakkerDeviceId || state.loading} onClick={fetchIt}>{state.loading ? 'Asking Trakker…' : 'Get location'}</Button>}>
      <Box sx={{ p: 2 }}>
        {state.error && <Alert severity="error">{state.error}</Alert>}
        {state.data && (
          <>
            <KV rows={Object.entries(loc).filter(([, val]) => val !== null && typeof val !== 'object').slice(0, 14).map(([k, val]) => [k, String(val)])} />
            {lat && lng && <Button sx={{ mt: 1 }} href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer">Open in Google Maps</Button>}
          </>
        )}
        {!state.data && !state.error && <Typography color="text.secondary" variant="body2">Click “Get location” to ask Trakker where this vehicle is now.</Typography>}
      </Box>
    </Section>
  );
}

function ReadingDialog({ open, v, onClose, onSave }) {
  const [f, setF] = useState({ date: todayInput(), reading: '', notes: '', force: false });
  useEffect(() => { if (open) setF({ date: todayInput(), reading: '', notes: '', force: false }); }, [open]);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Enter {v.unit === 'HRS' ? 'engine hours' : 'odometer reading'}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Last: {v.reading ? `${nf(v.reading)} ${v.unit} on ${fd(v.readingDate)}` : 'none'}</Typography>
        <Stack gap={1.5}>
          <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <TextField size="small" type="number" label={`Reading (${v.unit})`} value={f.reading} onChange={(e) => setF({ ...f, reading: e.target.value })} autoFocus />
          <TextField size="small" label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          <FormControlLabel control={<Checkbox size="small" checked={f.force} onChange={(e) => setF({ ...f, force: e.target.checked })} />} label={<Typography variant="body2">Save anyway (meter changed / reset)</Typography>} />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={f.reading === ''} onClick={() => onSave(f)}>Save</Button></DialogActions>
    </Dialog>
  );
}

function DoneDialog({ item, v, staff, onClose, onSave }) {
  const [f, setF] = useState({});
  useEffect(() => { if (item) setF({ date: todayInput(), reading: v.reading || '', cost: '', by: '', notes: '' }); }, [item, v.reading]);
  if (!item) return null;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{item.name} — mark done</DialogTitle>
      <DialogContent dividers>
        <Stack gap={1.5}>
          <TextField size="small" type="date" label="Done on" InputLabelProps={{ shrink: true }} value={f.date || ''} onChange={(e) => setF({ ...f, date: e.target.value })} />
          {item.basis !== 'days' && <TextField size="small" type="number" label={`Done at (${v.unit})`} value={f.reading} onChange={(e) => setF({ ...f, reading: e.target.value })} />}
          <TextField size="small" select label="Done by" value={f.by || ''} onChange={(e) => setF({ ...f, by: e.target.value })}>
            <MenuItem value=""><em>—</em></MenuItem>
            {staff.map((s) => <MenuItem key={s._id} value={s.name}>{s.name} ({s.role})</MenuItem>)}
            <MenuItem value="Outside workshop">Outside workshop</MenuItem>
          </TextField>
          <TextField size="small" type="number" label="Cost (PKR)" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          <TextField size="small" label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={() => onSave(f)}>Save</Button></DialogActions>
    </Dialog>
  );
}

function HistoryDialog({ open, v, onClose, onSave }) {
  const [f, setF] = useState({});
  useEffect(() => { if (open) setF({ date: todayInput(), workOrderNo: '(paper record)', work: '', reading: '', cost: '', by: '' }); }, [open]);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add history record</DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={1.5}>
          <Grid item xs={6}><TextField fullWidth size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date || ''} onChange={(e) => setF({ ...f, date: e.target.value })} /></Grid>
          <Grid item xs={6}><TextField fullWidth size="small" label="Work order / reference" value={f.workOrderNo || ''} onChange={(e) => setF({ ...f, workOrderNo: e.target.value })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Work done" value={f.work || ''} onChange={(e) => setF({ ...f, work: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label={`Reading (${v.unit})`} value={f.reading || ''} onChange={(e) => setF({ ...f, reading: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Cost (PKR)" value={f.cost || ''} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Grid>
          <Grid item xs={4}><TextField fullWidth size="small" label="Done by" value={f.by || ''} onChange={(e) => setF({ ...f, by: e.target.value })} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={!String(f.work || '').trim()} onClick={() => onSave(f)}>Add</Button></DialogActions>
    </Dialog>
  );
}

/** Editable table of rows (service plan, documents, extra details). */
function RowsDialog({ open, title, rows, blank, cols, suggestions, onClose, onSave }) {
  const [list, setList] = useState([]);
  useEffect(() => { if (open) setList(rows.length ? rows : [{ ...blank }]); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i, k, val) => setList((l) => l.map((r, j) => (j === i ? { ...r, [k]: val } : r)));
  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        {list.map((r, i) => (
          <Grid container spacing={1} key={i} sx={{ mb: 1 }} alignItems="center">
            {cols.map((c) => (
              <Grid item xs={12} sm={c.w} key={c.k}>
                <TextField
                  fullWidth size="small" label={c.label} value={r[c.k] ?? ''} type={c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text'}
                  InputLabelProps={c.type === 'date' ? { shrink: true } : undefined} select={Boolean(c.options)}
                  onChange={(e) => set(i, c.k, e.target.value)} inputProps={c.suggest ? { list: 'ws-suggest' } : undefined}
                >
                  {c.options?.map(([val, l]) => <MenuItem key={val} value={val}>{l}</MenuItem>)}
                </TextField>
              </Grid>
            ))}
            <Grid item xs={12} sm={1}><IconButton onClick={() => setList((l) => l.filter((x, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton></Grid>
          </Grid>
        ))}
        {suggestions && <datalist id="ws-suggest">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
        <Button startIcon={<AddIcon />} onClick={() => setList((l) => [...l, { ...blank }])}>Add row</Button>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={() => onSave(list)}>Save</Button></DialogActions>
    </Dialog>
  );
}
