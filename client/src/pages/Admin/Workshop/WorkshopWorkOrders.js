import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, LinearProgress, Paper, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Download as DownloadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, Plate, Section, fd, nf, pkr, usePaged } from './workshopUi';
import { NewWorkOrderDialog, STAGES, STAGE_LABEL, StagePill } from './workOrderUi';

const TILES = [['open', 'All open'], ...STAGES, ['rejected', 'Rejected'], ['all', 'All']];

export function amountCell(w) {
  if (w.approval?.amount > 0 && ['approved', 'repair', 'completed'].includes(w.stage)) {
    return <>{pkr(w.stage === 'completed' ? w.actual : w.approval.amount)}<Typography variant="caption" color="text.secondary" display="block">{w.stage === 'completed' ? 'final cost' : 'approved'}</Typography></>;
  }
  if (w.estimate > 0) return <>{pkr(w.estimate)}<Typography variant="caption" color="text.secondary" display="block">estimate</Typography></>;
  return '—';
}

/** Work orders: department request → fault finding → ERP Cash Approval → repair → completion. */
export default function WorkshopWorkOrders() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const stage = params.get('stage') || 'open';
  const tab = params.get('tab') || 'list';
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [market, setMarket] = useState(null);
  const [error, setError] = useState('');
  const [newOpen, setNewOpen] = useState(params.get('new') === '1');

  const load = useCallback(() => {
    workshopApi.workOrders({ stage: 'all' }).then(setData).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (tab === 'market' && !market) workshopApi.marketPurchases().then((r) => setMarket(r.data)).catch((e) => setError(errMsg(e))); }, [tab, market]);

  const set = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); p.delete('new'); setParams(p, { replace: true }); };
  const t = search.toLowerCase();
  const rows = (data?.data || []).filter((w) => (stage === 'all' ? true : stage === 'open' ? !['completed', 'rejected'].includes(w.stage) : w.stage === stage))
    .filter((w) => !t || `${w.woNumber} ${w.department} ${w.requestedBy} ${w.complaint} ${w.vehicle?.plate} ${w.vehicle?.name} ${w.cashApproval?.caNumber || ''}`.toLowerCase().includes(t));

  const [pageRows, pageRowsPager] = usePaged(rows);
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(rows.map((w) => ({
      'WO no.': w.woNumber, Date: fd(w.date), Vehicle: w.vehicle?.plate, Name: w.vehicle?.name, Department: w.department, 'Requested by': w.requestedBy,
      Complaint: w.complaint, Priority: w.priority, Mechanic: w.mechanic?.name || '', Stage: STAGE_LABEL[w.stage], 'Cash Approval': w.cashApproval?.caNumber || '',
      'CA status': w.cashApproval?.status || '', Estimate: w.estimate, 'Approved amount': w.approval?.amount || 0, 'Actual cost': w.actual
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Work orders');
    XLSX.writeFile(wb, `workshop-work-orders-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Work orders"
        sub="Department request → fault finding → ERP Cash Approval (Manager / HOD → Audit → CEO) → repair → job closed and added to the vehicle history"
        actions={<>
          <Button startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!rows.length}>Excel</Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewOpen(true)}>New work order</Button>
        </>}
      />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Tabs value={tab} onChange={(e, v) => set('tab', v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="list" label="Work orders" />
        <Tab value="market" label="Market purchases" />
      </Tabs>

      {tab === 'list' && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', md: 'repeat(9, 1fr)' }, gap: 1, mb: 2 }}>
            {TILES.map(([k, l]) => (
              <Paper key={k} variant="outlined" onClick={() => set('stage', k)} sx={{ p: 1.25, cursor: 'pointer', borderColor: stage === k ? 'primary.main' : 'divider', borderWidth: stage === k ? 2 : 1, bgcolor: stage === k ? 'tint.blue' : 'background.paper' }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700} noWrap display="block">{l}</Typography>
                <Typography variant="h6" fontWeight={800} color={k === 'rejected' && data?.counts?.rejected ? 'error.main' : 'text.primary'}>{data?.counts?.[k] ?? '—'}</Typography>
              </Paper>
            ))}
          </Box>
          <Section title={`${TILES.find((x) => x[0] === stage)?.[1] || ''} work orders`} sub={`${rows.length} shown`}
            actions={<TextField size="small" placeholder="Search WO, vehicle, department, CA no." value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />}>
            {!data ? <LinearProgress /> : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow><TableCell>WO no.</TableCell><TableCell>Vehicle</TableCell><TableCell>Requested by</TableCell><TableCell>Complaint</TableCell><TableCell>Priority</TableCell><TableCell>Mechanic</TableCell><TableCell>Stage</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                  <TableBody>
                    {pageRows.map((w) => (
                      <TableRow key={w._id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/work-orders/${w._id}`)}>
                        <TableCell><b>{w.woNumber}</b><Typography variant="caption" color="text.secondary" display="block">{fd(w.date)} · {w.ageDays} day{w.ageDays === 1 ? '' : 's'} old</Typography></TableCell>
                        <TableCell><Plate>{w.vehicle?.plate}</Plate><Typography variant="caption" color="text.secondary" display="block">{w.vehicle?.name}</Typography></TableCell>
                        <TableCell>{w.department}<Typography variant="caption" color="text.secondary" display="block">{w.requestedBy}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 300 }}>{w.complaint}</TableCell>
                        <TableCell>{w.priority === 'High' ? <Pill state="over">High</Pill> : <Pill>Normal</Pill>}</TableCell>
                        <TableCell>{w.mechanic?.name || <Typography variant="body2" color="text.secondary">Not assigned</Typography>}</TableCell>
                        <TableCell><StagePill stage={w.stage} />{w.cashApproval && ['approval', 'rejected'].includes(w.stage) && <Typography variant="caption" color="text.secondary" display="block">{w.cashApproval.caNumber} · {w.caStage}</Typography>}</TableCell>
                        <TableCell align="right">{amountCell(w)}</TableCell>
                      </TableRow>
                    ))}
                    {!rows.length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No work orders in this view.</Typography></TableCell></TableRow>}
                  </TableBody>
                </Table>
                {pageRowsPager}
              </Box>
            )}
          </Section>
        </>
      )}

      {tab === 'market' && <MarketTable rows={market} onOpen={(id) => navigate(`/admin/workshop/work-orders/${id}`)} />}

      <NewWorkOrderDialog open={newOpen} onClose={() => setNewOpen(false)} onSaved={(r) => { setNewOpen(false); navigate(`/admin/workshop/work-orders/${r.data._id}`); }} />
    </Box>
  );
}

export function MarketTable({ rows, onOpen }) {
  return (
    <Section title="Market purchases" sub="parts bought from the market against approved work orders (from each job's repair record)">
      {!rows ? <LinearProgress /> : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell>WO no.</TableCell><TableCell>Cash Approval</TableCell><TableCell>Vehicle</TableCell><TableCell>Part</TableCell><TableCell align="right">Qty</TableCell><TableCell>Shop / receipt</TableCell><TableCell align="right">Cost</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((m, i) => (
                <TableRow key={i} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(m.workOrder._id)}>
                  <TableCell>{fd(m.date)}</TableCell><TableCell>{m.workOrder.woNumber}</TableCell><TableCell>{m.cashApproval?.caNumber || '—'}</TableCell>
                  <TableCell><Plate>{m.vehicle?.plate}</Plate></TableCell><TableCell>{m.name}{m.scrap ? <Pill sx={{ ml: 1 }}>old part to scrap</Pill> : null}</TableCell>
                  <TableCell align="right">{nf(m.qty)} {m.unit}</TableCell><TableCell>{m.shop || '—'}</TableCell><TableCell align="right">{nf(m.cost)}</TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No market purchases yet.</Typography></TableCell></TableRow>}
              {rows.length > 0 && <TableRow><TableCell colSpan={7}><b>Total</b></TableCell><TableCell align="right"><b>{nf(rows.reduce((s, m) => s + (m.cost || 0), 0))}</b></TableCell></TableRow>}
            </TableBody>
          </Table>
        </Box>
      )}
    </Section>
  );
}

