import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Download as DownloadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, Plate, Section, Tiles, fd, inputDate, nf, pkr, todayInput, usePaged } from './workshopUi';
import { MarketTable } from './WorkshopWorkOrders';

const UNITS = ['pc', 'pcs', 'can', 'drum', 'litre', 'bottle', 'tin', 'set', 'kg', 'pair', 'roll'];
const CATS = ['Oil & lubricants', 'Filters', 'Brakes', 'Electrical', 'Tyres & tubes', 'Belts & hoses', 'Bearings', 'Consumables', 'Tools', 'Other'];
const STATE = { out: ['over', 'Out of stock'], reorder: ['due', 'Reorder'], ok: ['ok', 'OK'] };
const who = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

/** Workshop Store — separate from the main Store: its own items, stock in / out log and market purchases. */
export default function WorkshopStore() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'items';
  const [items, setItems] = useState(null);
  const [txns, setTxns] = useState(null);
  const [market, setMarket] = useState(null);
  const [meta, setMeta] = useState(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState(null);
  const [itemDlg, setItemDlg] = useState(null);
  const [txnDlg, setTxnDlg] = useState(null);

  const load = useCallback(() => {
    workshopApi.storeItems().then((r) => setItems(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }));
    workshopApi.stockTxns().then((r) => setTxns(r.data)).catch(() => {});
    workshopApi.marketPurchases().then((r) => setMarket(r.data)).catch(() => {});
  }, []);
  useEffect(() => { load(); workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, [load]);

  const done = (r) => { setMsg({ type: 'success', text: r.message }); setItemDlg(null); setTxnDlg(null); load(); };
  const t = search.toLowerCase();
  const list = (items || []).filter((i) => !t || `${i.sku} ${i.name} ${i.category} ${i.location}`.toLowerCase().includes(t));
  const value = (items || []).reduce((s, i) => s + (i.value || 0), 0);
  const low = (items || []).filter((i) => i.state !== 'ok').length;

  const [pageList, pageListPager] = usePaged(list);
  const [pageTxns, pageTxnsPager] = usePaged(txns);
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet((items || []).map((i) => ({ Code: i.sku, Item: i.name, Category: i.category, Location: i.location, Unit: i.unit, 'In stock': i.stock, Minimum: i.min, 'Unit cost': i.unitCost, Value: i.value, Status: STATE[i.state][1] })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Workshop Store');
    XLSX.writeFile(wb, `workshop-store-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Workshop Store"
        sub="Separate from the main Store. Most parts are bought from the market against an approved Cash Approval; items used often (oil, filters, grease) are kept here."
        actions={meta?.canUpdate && <>
          <Button startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!items?.length}>Excel</Button>
          <Button variant="outlined" onClick={() => setTxnDlg({ type: 'IN' })} disabled={!items?.length}>+ Receive stock</Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setItemDlg({})}>New store item</Button>
        </>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      <Tiles items={[
        ['Store items', items?.length ?? '—', 'kept in the workshop store'],
        ['Stock value', pkr(value), 'at unit cost'],
        ['Reorder alerts', low, 'at or below minimum', low ? 'due' : 'ok', () => setSearch('')],
        ['Market purchases', market?.length ?? '—', 'lines against work orders', null, () => setParams({ tab: 'market' })]
      ]} />

      <Tabs value={tab} onChange={(e, v) => setParams({ tab: v })} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="items" label="Stock" />
        <Tab value="ledger" label="Stock in / out log" />
        <Tab value="market" label="Market purchases" />
      </Tabs>

      {tab === 'items' && (
        <Section title="Stock" sub="stock = opening + received − issued; correcting a log entry fixes the stock"
          actions={<TextField size="small" placeholder="Search code, item, rack" value={search} onChange={(e) => setSearch(e.target.value)} />}>
          {!items ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Code</TableCell><TableCell>Item</TableCell><TableCell>Rack / bin</TableCell><TableCell align="right">In stock</TableCell><TableCell align="right">Minimum</TableCell><TableCell align="right">Unit cost</TableCell><TableCell align="right">Value</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {pageList.map((i) => (
                    <TableRow key={i._id} hover>
                      <TableCell><Plate>{i.sku}</Plate></TableCell>
                      <TableCell><b>{i.name}</b>{i.category && <Typography variant="caption" color="text.secondary" display="block">{i.category}</Typography>}</TableCell>
                      <TableCell>{i.location || '—'}</TableCell>
                      <TableCell align="right"><b>{nf(i.stock)}</b> {i.unit}</TableCell><TableCell align="right">{nf(i.min)}</TableCell>
                      <TableCell align="right">{nf(i.unitCost)}</TableCell><TableCell align="right">{nf(i.value)}</TableCell>
                      <TableCell><Pill state={STATE[i.state][0]}>{STATE[i.state][1]}</Pill></TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {meta?.canUpdate && <>
                          <Button size="small" onClick={() => setTxnDlg({ type: 'OUT', item: i._id })} disabled={i.stock <= 0}>Issue</Button>
                          <Button size="small" onClick={() => setTxnDlg({ type: 'IN', item: i._id, unitCost: i.unitCost })}>Receive</Button>
                          <Button size="small" onClick={() => setItemDlg(i)}>Update</Button>
                        </>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!list.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{items.length ? 'No item matches the search.' : 'No store items yet. Add the items the workshop keeps in stock (engine oil, filters, grease…).'}</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageListPager}
            </Box>
          )}
        </Section>
      )}

      {tab === 'ledger' && (
        <Section title="Stock in / out log" sub="issues from work orders are written by the job and change only there">
          {!txns ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Item</TableCell><TableCell align="right">Qty</TableCell><TableCell align="right">Rate</TableCell><TableCell>For / from</TableCell><TableCell>Reference</TableCell><TableCell>By</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {pageTxns.map((x) => (
                    <TableRow key={x._id} hover>
                      <TableCell>{fd(x.date)}</TableCell>
                      <TableCell>{x.type === 'IN' ? <Pill state="ok">IN</Pill> : <Pill state="due">OUT</Pill>}</TableCell>
                      <TableCell>{x.item?.name || '—'}<Typography variant="caption" color="text.secondary" display="block">{x.item?.sku}</Typography></TableCell>
                      <TableCell align="right">{nf(x.qty)} {x.item?.unit}</TableCell><TableCell align="right">{nf(x.unitCost)}</TableCell>
                      <TableCell>{x.vehicle ? <><Plate>{x.vehicle.plate}</Plate> {x.vehicle.name}</> : x.supplier || (x.type === 'IN' ? 'Purchase' : 'Store')}</TableCell>
                      <TableCell>{x.workOrder ? <Button size="small" onClick={() => navigate(`/admin/workshop/work-orders/${x.workOrder._id}`)}>{x.workOrder.woNumber}</Button> : x.ref || '—'}{x.notes && <Typography variant="caption" color="text.secondary" display="block">{x.notes}</Typography>}</TableCell>
                      <TableCell>{who(x.enteredBy)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {x.auto ? <Typography variant="caption" color="text.secondary">From work order</Typography> : meta?.canUpdate && <>
                          <Button size="small" onClick={() => setTxnDlg({ ...x, item: x.item?._id, vehicle: x.vehicle?._id || '' })}>Update</Button>
                          {meta?.canDelete && <Button size="small" color="error" onClick={() => workshopApi.removeStockTxn(x._id).then(done).catch((e) => setMsg({ type: 'error', text: errMsg(e) }))}>Delete</Button>}
                        </>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!txns.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No movements yet.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageTxnsPager}
            </Box>
          )}
        </Section>
      )}

      {tab === 'market' && <MarketTable rows={market} onOpen={(id) => navigate(`/admin/workshop/work-orders/${id}`)} />}

      {itemDlg && <ItemDialog item={itemDlg} canDelete={meta?.canDelete} onClose={() => setItemDlg(null)} onSaved={done} />}
      {txnDlg && <TxnDialog txn={txnDlg} items={items || []} onClose={() => setTxnDlg(null)} onSaved={done} />}
    </Box>
  );
}

function ItemDialog({ item, canDelete, onClose, onSaved }) {
  const [f, setF] = useState({ unit: 'pc', opening: 0, min: 2, unitCost: 0, ...item });
  const [error, setError] = useState('');
  const save = (fn) => fn().then(onSaved).catch((e) => setError(errMsg(e)));
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{item._id ? `Update item — ${item.name}` : 'New store item'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField label="Item code" value={f.sku || ''} onChange={(e) => setF({ ...f, sku: e.target.value })} helperText={item._id ? '' : 'Leave empty for the next WS-nnn'} sx={{ width: 180 }} />
            <TextField label="Item name" required value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <Autocomplete freeSolo options={CATS} value={f.category || ''} onInputChange={(e, v) => setF((x) => ({ ...x, category: v }))} sx={{ flex: 1 }} renderInput={(p) => <TextField {...p} label="Category" />} />
            <Autocomplete freeSolo options={UNITS} value={f.unit || ''} onInputChange={(e, v) => setF((x) => ({ ...x, unit: v }))} sx={{ width: 140 }} renderInput={(p) => <TextField {...p} label="Unit" />} />
            <TextField label="Rack / bin" value={f.location || ''} onChange={(e) => setF({ ...f, location: e.target.value })} sx={{ width: 140 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Opening stock" value={f.opening} onChange={(e) => setF({ ...f, opening: e.target.value })} />
            <TextField type="number" label="Minimum (reorder level)" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} />
            <TextField type="number" label="Unit cost (PKR)" value={f.unitCost} onChange={(e) => setF({ ...f, unitCost: e.target.value })} />
          </Stack>
          <TextField label="Notes" value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        {item._id && canDelete && <Button color="error" sx={{ mr: 'auto' }} onClick={() => save(() => workshopApi.removeStoreItem(item._id))}>Remove item</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!String(f.name || '').trim()} onClick={() => save(() => workshopApi.saveStoreItem({
          _id: f._id, sku: f.sku, name: f.name, unit: f.unit, category: f.category, location: f.location, opening: Number(f.opening) || 0, min: Number(f.min) || 0, unitCost: Number(f.unitCost) || 0, notes: f.notes
        }))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function TxnDialog({ txn, items, onClose, onSaved }) {
  const [f, setF] = useState({ qty: '', ref: '', supplier: '', notes: '', vehicle: '', unitCost: '', ...txn, date: inputDate(txn.date) || todayInput() });
  const [vehicles, setVehicles] = useState([]);
  const [error, setError] = useState('');
  const isIn = f.type === 'IN';
  const item = items.find((i) => i._id === f.item);
  useEffect(() => { if (!isIn) workshopApi.vehicles({}).then((r) => setVehicles(r.data)).catch(() => {}); }, [isIn]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{txn._id ? 'Update entry' : isIn ? 'Receive stock' : 'Issue stock'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField select label="Item" value={f.item || ''} onChange={(e) => { const it = items.find((i) => i._id === e.target.value); setF({ ...f, item: e.target.value, unitCost: isIn && it ? it.unitCost : f.unitCost }); }} sx={{ flex: 1 }}>
              {items.map((i) => <MenuItem key={i._id} value={i._id}>{i.sku} · {i.name} ({nf(i.stock)} {i.unit})</MenuItem>)}
            </TextField>
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ width: 170 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label={`Quantity${item ? ` (${item.unit})` : ''}`} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} sx={{ flex: 1 }}
              helperText={!isIn && item ? `${nf(item.stock)} in stock` : ''} />
            {isIn && <TextField type="number" label="Rate (PKR)" value={f.unitCost} onChange={(e) => setF({ ...f, unitCost: e.target.value })} sx={{ flex: 1 }} helperText="also becomes the item's unit cost" />}
          </Stack>
          {isIn ? (
            <Stack direction="row" gap={2}>
              <TextField label="Supplier / shop" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} sx={{ flex: 1 }} />
              <TextField label="Bill / receipt no." value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} sx={{ flex: 1 }} />
            </Stack>
          ) : (
            <Stack direction="row" gap={2}>
              <TextField select label="Issued to (vehicle / machine)" value={f.vehicle || ''} onChange={(e) => setF({ ...f, vehicle: e.target.value })} sx={{ flex: 1 }}>
                <MenuItem value="">— Workshop use —</MenuItem>
                {vehicles.map((v) => <MenuItem key={v._id} value={v._id}>{v.plate} — {v.name}</MenuItem>)}
              </TextField>
              <TextField label="Slip / reference" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} sx={{ flex: 1 }} />
            </Stack>
          )}
          {!isIn && <Alert severity="info" sx={{ py: 0 }}>Parts for a work order are issued from the job itself (Record parts & work), not here.</Alert>}
          <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!f.item || !(Number(f.qty) > 0)}
          onClick={() => workshopApi.saveStockTxn({ _id: f._id, type: f.type, item: f.item, date: f.date, qty: Number(f.qty), unitCost: f.unitCost, ref: f.ref, supplier: f.supplier, vehicle: f.vehicle || null, notes: f.notes })
            .then(onSaved).catch((e) => setError(errMsg(e)))}>
          {isIn ? 'Receive' : 'Issue'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
