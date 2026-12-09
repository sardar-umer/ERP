import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Box, Typography, Button, Paper, Stack, Alert, CircularProgress, TextField, MenuItem,
  Dialog, DialogTitle, DialogContent, DialogActions, IconButton, Tooltip, Menu,
  FormControlLabel, Switch, Chip, Divider, Autocomplete, Checkbox
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import AddIcon from '@mui/icons-material/Add';
import PrintIcon from '@mui/icons-material/Print';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MoveDownIcon from '@mui/icons-material/MoveDown';
import api from '../../../services/api';
import storeService from '../../../services/storeService';
import BinPicker, { NO_BIN, clearBinStockCache } from '../../../components/Procurement/Store/BinPicker';
import { printTovusElement } from '../../../utils/tovusPrintBrand';

const TYPES = ['area', 'rack', 'shelf', 'bin'];
const TYPE_LABEL = { area: 'Sub-Store / Area', rack: 'Rack', shelf: 'Shelf', bin: 'Bin' };
const childTypes = (parentType) => (parentType ? TYPES.slice(TYPES.indexOf(parentType) + 1) : TYPES.slice());
const label = (n) => n.name || n.code;
const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;

const pad = (n, w) => String(n).padStart(Math.max(1, Number(w) || 1), '0');
const DEFAULT_LEVELS = [
  { type: 'area', count: 17, codePrefix: 'OF', namePrefix: 'Office ', pad: 2, start: 1 },
  { type: 'shelf', count: 3, codePrefix: 'SH', namePrefix: 'Shelf No. ', pad: 2, start: 1 },
  { type: 'bin', count: 4, codePrefix: 'B', namePrefix: '', pad: 2, start: 1 }
];

// ─── Generate layout dialog ──────────────────────────────────────────────────
const GenerateDialog = ({ open, onClose, store, parent, onDone }) => {
  const [levels, setLevels] = useState(DEFAULT_LEVELS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setLevels(parent ? DEFAULT_LEVELS.filter((l) => childTypes(parent.type).includes(l.type)) : DEFAULT_LEVELS);
  }, [open, parent]);

  const setLevel = (i, field, value) => setLevels((ls) => ls.map((l, k) => (k === i ? { ...l, [field]: value } : l)));
  const typeOptions = (i) => childTypes(i === 0 ? parent?.type : levels[i - 1]?.type);

  const preview = useMemo(() => {
    let mult = 1;
    let total = 0;
    const first = [];
    const last = [];
    const names = [];
    levels.forEach((l) => {
      const c = Math.max(0, Math.floor(Number(l.count) || 0));
      mult *= c;
      total += mult;
      const seg = (n) => `${String(l.codePrefix || '').toUpperCase().replace(/\s+/g, '')}${pad(n, l.pad)}`;
      first.push(seg(Number(l.start) || 1));
      last.push(seg((Number(l.start) || 1) + c - 1));
      if (l.namePrefix) names.push(`${l.namePrefix}${Number(l.start) || 1} … ${l.namePrefix}${(Number(l.start) || 1) + c - 1}`);
    });
    const prefix = parent ? `${parent.code}-` : '';
    return { total, first: prefix + first.join('-'), last: prefix + last.join('-'), names };
  }, [levels, parent]);

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await storeService.generateStoreLocations({ store: store._id, parent: parent?._id, levels });
      onDone(res.message);
    } catch (e) {
      setError(errMsg(e, 'Could not generate the layout'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Generate layout {parent ? `under ${parent.code}` : `for ${store?.name || ''}`}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          One row per level, top to bottom. Codes are joined with “-” (e.g. SS01-SH01-B01). Existing codes are kept, so you can
          run it again with a bigger count to add more.
        </Typography>
        <Stack spacing={1.5}>
          {levels.map((l, i) => (
            <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <TextField select size="small" label="Level" value={l.type} onChange={(e) => setLevel(i, 'type', e.target.value)} sx={{ minWidth: 170 }}>
                {typeOptions(i).map((t) => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
              </TextField>
              <TextField size="small" type="number" label="How many" value={l.count} onChange={(e) => setLevel(i, 'count', e.target.value)} inputProps={{ min: 1, max: 500 }} sx={{ width: 110 }} />
              <TextField size="small" label="Code prefix" value={l.codePrefix} onChange={(e) => setLevel(i, 'codePrefix', e.target.value)} sx={{ width: 120 }} />
              <TextField size="small" label="Name prefix (optional)" value={l.namePrefix} onChange={(e) => setLevel(i, 'namePrefix', e.target.value)} sx={{ flex: 1 }} />
              <TextField size="small" type="number" label="Digits" value={l.pad} onChange={(e) => setLevel(i, 'pad', e.target.value)} inputProps={{ min: 1, max: 4 }} sx={{ width: 80 }} />
              <TextField size="small" type="number" label="Start at" value={l.start} onChange={(e) => setLevel(i, 'start', e.target.value)} inputProps={{ min: 0 }} sx={{ width: 90 }} />
              <IconButton size="small" onClick={() => setLevels((ls) => ls.filter((_, k) => k !== i))} disabled={levels.length === 1}>
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
        </Stack>
        <Button
          size="small"
          startIcon={<AddIcon />}
          sx={{ mt: 1 }}
          disabled={!typeOptions(levels.length).length}
          onClick={() => setLevels((ls) => [...ls, { type: typeOptions(ls.length)[0], count: 1, codePrefix: '', namePrefix: '', pad: 2, start: 1 }])}
        >
          Add level
        </Button>
        <Alert severity={preview.total > 5000 ? 'error' : 'info'} sx={{ mt: 2 }}>
          {preview.total} location(s): from <strong>{preview.first}</strong> to <strong>{preview.last}</strong>
          {preview.total > 5000 ? ' — the limit is 5000 per run' : ''}
          {preview.names.length > 0 && <Box component="span" sx={{ display: 'block' }}>Names: {preview.names.join(' · ')}</Box>}
        </Alert>
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving || preview.total < 1 || preview.total > 5000} startIcon={saving ? <CircularProgress size={14} /> : <AutoAwesomeIcon />}>
          Generate
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// ─── Add / edit one location ─────────────────────────────────────────────────
const LocationDialog = ({ open, onClose, store, parent, editing, onDone }) => {
  const [v, setV] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setV(editing
      ? { code: editing.code, name: editing.name || '', description: editing.description || '', capacity: editing.capacity ?? '' }
      : { type: childTypes(parent?.type)[0], segment: '', name: '', description: '', capacity: '' });
  }, [open, editing, parent]);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = editing
        ? await storeService.updateStoreLocation(editing._id, v)
        : await storeService.createStoreLocation({ ...v, store: store._id, parent: parent?._id });
      onDone(res.message);
    } catch (err) {
      setError(errMsg(err, 'Could not save'));
    } finally {
      setSaving(false);
    }
  };

  const f = (field) => ({ value: v[field] ?? '', onChange: (e) => setV((s) => ({ ...s, [field]: e.target.value })), size: 'small', fullWidth: true });

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>
          {editing ? `Edit ${TYPE_LABEL[editing.type]} ${editing.code}` : `Add location ${parent ? `under ${parent.code}` : `to ${store?.name || ''}`}`}
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {!editing && (
              <TextField select label="Level" {...f('type')}>
                {childTypes(parent?.type).map((t) => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
              </TextField>
            )}
            {editing ? (
              <TextField label="Code" required helperText="Changing it also changes the codes of everything under it" {...f('code')} />
            ) : (
              <TextField
                label="Code"
                required
                helperText={parent ? `Full code: ${parent.code}-${String(v.segment || '…').toUpperCase()}` : 'Short, used on labels — e.g. OF18'}
                {...f('segment')}
              />
            )}
            <TextField label="Name (optional)" placeholder="e.g. Office 18" {...f('name')} />
            <TextField label="Description" {...f('description')} />
            {(editing?.type || v.type) === 'bin' && (
              <TextField label="Capacity (units, optional)" type="number" inputProps={{ min: 0 }} {...f('capacity')} />
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};

// ─── Layout drawing (same look as the paper layout) ──────────────────────────
const NAVY = '#1f3864';
const PALE = '#dbe5f1';

const Cell = ({ node, onClick, highlight, stock }) => (
  <Box
    onClick={(e) => onClick(e, node)}
    title={[node.code, node.name, node.description].filter(Boolean).join(' — ')}
    sx={{
      border: '1px solid #9fb3cc',
      px: 0.5,
      py: 1,
      fontSize: '0.68rem',
      textAlign: 'center',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      bgcolor: highlight ? '#fff59d' : node.isActive ? '#fff' : '#eee',
      color: node.isActive ? 'inherit' : '#999',
      textDecoration: node.isActive ? 'none' : 'line-through',
      '&:hover': { bgcolor: 'tint.blue' }
    }}
  >
    {node.code}
    {stock?.items > 0 && (
      <Box component="span" sx={{ display: 'block', fontSize: '0.6rem', color: '#2e7d32', fontWeight: 700 }}>
        {stock.items} item{stock.items === 1 ? '' : 's'}
      </Box>
    )}
  </Box>
);

const Section = ({ node, onClick, isMatch, stockOf, depth = 0 }) => {
  const leaves = node.children.filter((c) => c.children.length === 0);
  const branches = node.children.filter((c) => c.children.length > 0);
  return (
    <Box>
      <Box
        onClick={(e) => onClick(e, node)}
        sx={{
          bgcolor: depth === 0 ? NAVY : PALE,
          color: depth === 0 ? '#fff' : NAVY,
          fontWeight: 700,
          fontSize: depth === 0 ? '0.8rem' : '0.72rem',
          textAlign: 'center',
          py: 0.4,
          cursor: 'pointer',
          opacity: node.isActive ? 1 : 0.5,
          outline: isMatch(node) ? '2px solid #fbc02d' : 'none'
        }}
      >
        {label(node)}{!node.isActive ? ' (inactive)' : ''}
      </Box>
      {leaves.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(leaves.length, 4)}, minmax(0, 1fr))` }}>
          {leaves.map((c) => <Cell key={c._id} node={c} onClick={onClick} highlight={isMatch(c)} stock={stockOf(c)} />)}
        </Box>
      )}
      {branches.map((c) => <Section key={c._id} node={c} onClick={onClick} isMatch={isMatch} stockOf={stockOf} depth={depth + 1} />)}
    </Box>
  );
};

// ─── Move stock between bins (put-away) ──────────────────────────────────────
const MoveDialog = ({ open, onClose, store, preset, projects, onDone }) => {
  const [project, setProject] = useState('');
  const [stock, setStock] = useState([]);
  const [item, setItem] = useState(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [makeDefault, setMakeDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setProject(preset?.projectId ? String(preset.projectId) : '');
    setItem(null);
    setFrom(preset?.fromLocation ? String(preset.fromLocation) : '');
    setTo('');
    setQty('');
    setReason('');
    setMakeDefault(false);
  }, [open, preset]);

  // Items this store + project holds
  useEffect(() => {
    if (!open || !store || !project) { setStock([]); return; }
    let alive = true;
    api.get('/procurement/stock-balance', { params: { storeId: store._id, project } })
      .then((r) => {
        if (!alive) return;
        const list = (r.data?.data?.balances || []).filter((b) => b.balance > 0);
        setStock(list);
        if (preset?.itemId) setItem(list.find((b) => String(b.item) === String(preset.itemId)) || null);
      })
      .catch(() => { if (alive) setStock([]); });
    return () => { alive = false; };
  }, [open, store, project, preset]);

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await storeService.moveBinStock({
        store: store._id,
        project,
        item: item.item,
        fromLocation: from === NO_BIN ? null : from,
        toLocation: to === NO_BIN ? null : to,
        quantity: Number(qty),
        reason,
        makeDefault: makeDefault && to !== NO_BIN
      });
      clearBinStockCache();
      onDone(res.message);
    } catch (e) {
      setError(errMsg(e, 'Could not move the stock'));
    } finally {
      setSaving(false);
    }
  };

  const ready = project && item && from && to && from !== to && Number(qty) > 0;

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Move stock between bins</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Puts stock away into a bin or moves it to another bin in {store?.name}. The stock stays in the same store and
          project, so its value and accounts do not change.
        </Typography>
        <Stack spacing={2}>
          <TextField select size="small" label="Project" value={project} onChange={(e) => { setProject(e.target.value); setItem(null); }}>
            {projects.map((p) => <MenuItem key={p._id} value={p._id}>{p.name}</MenuItem>)}
          </TextField>
          <Autocomplete
            size="small"
            options={stock}
            value={item}
            disabled={!project}
            onChange={(_, v) => { setItem(v); setQty(''); }}
            isOptionEqualToValue={(a, b) => String(a.item) === String(b.item)}
            getOptionLabel={(o) => `${o.itemCode ? `${o.itemCode} — ` : ''}${o.itemName} (${o.balance} ${o.unit || ''})`}
            renderInput={(params) => <TextField {...params} label="Item" placeholder={project ? 'Select item' : 'Select the project first'} />}
          />
          <BinPicker storeId={store?._id} value={from} onChange={(id) => setFrom(id)} itemId={item?.item} projectId={project}
            showStock allowNoBin disabled={!item} label="From" />
          <BinPicker storeId={store?._id} value={to} onChange={(id) => setTo(id)} itemId={item?.item} projectId={project}
            allowNoBin disabled={!item} label="To" />
          <TextField size="small" type="number" label={`Quantity${item?.unit ? ` (${item.unit})` : ''}`} value={qty}
            onChange={(e) => setQty(e.target.value)} inputProps={{ min: 0, step: 'any' }} disabled={!item} />
          <TextField size="small" label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Put-away after GRN" />
          <FormControlLabel
            control={<Checkbox checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} disabled={!to || to === NO_BIN} />}
            label="Make the To bin this item's default bin (GRN will suggest it)"
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!ready || saving} startIcon={saving ? <CircularProgress size={14} /> : <MoveDownIcon />}>
          Move
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// ─── Items held in one location (and everything under it) ────────────────────
const StockDialog = ({ open, onClose, store, node, onMove }) => {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!open || !node) return;
    setRows(null);
    storeService.getStoreBinStock(store._id, { location: node._id })
      .then((r) => setRows(r?.data?.rows || []))
      .catch(() => setRows([]));
  }, [open, node, store]);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Stock in {node?.code}{node?.name ? ` — ${node.name}` : ''}</DialogTitle>
      <DialogContent dividers>
        {rows === null ? (
          <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress size={24} /></Box>
        ) : rows.length === 0 ? (
          <Alert severity="info">Nothing is booked into this location.</Alert>
        ) : (
          <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& td, & th': { border: (t) => `1px solid ${t.palette.divider}`, p: 0.75, fontSize: '0.8rem' }, '& th': { bgcolor: 'grey.100', textAlign: 'left' } }}>
            <thead>
              <tr><th>Bin</th><th>Item</th><th>Project</th><th style={{ textAlign: 'right' }}>Qty</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.location}</td>
                  <td>{r.itemCode} – {r.itemName}</td>
                  <td>{r.project}</td>
                  <td style={{ textAlign: 'right' }}>{r.quantity} {r.unit || ''}</td>
                  <td style={{ textAlign: 'center' }}>
                    <Button size="small" onClick={() => onMove({ projectId: r.projectId, itemId: r.itemId, fromLocation: r.locationId })}>Move</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Box>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
};

// ─── Page ────────────────────────────────────────────────────────────────────
const LocationMaster = () => {
  const [stores, setStores] = useState([]);
  const [storeId, setStoreId] = useState('');
  const [tree, setTree] = useState([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState(null);
  const [menu, setMenu] = useState(null); // { anchor, node }
  const [genFor, setGenFor] = useState(null); // { parent }
  const [locDlg, setLocDlg] = useState(null); // { parent, editing }
  const [stockDlg, setStockDlg] = useState(null); // node
  const [moveDlg, setMoveDlg] = useState(null); // preset { projectId, itemId, fromLocation }
  const [projects, setProjects] = useState([]);
  const [binStock, setBinStock] = useState({});
  const printRef = useRef(null);

  const store = stores.find((s) => s._id === storeId);

  useEffect(() => {
    storeService.getStores({ activeOnly: 'true' })
      .then((r) => {
        const list = r?.data || [];
        setStores(list);
        if (list.length && !storeId) setStoreId(list[0]._id);
      })
      .catch(() => setStores([]));
    api.get('/finance/fixed-assets/projects')
      .then((r) => setProjects(r.data?.data || []))
      .catch(() => api.get('/projects').then((r) => setProjects(Array.isArray(r.data?.data) ? r.data.data : [])).catch(() => setProjects([])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    try {
      const [r, st] = await Promise.all([
        storeService.getStoreLocations(storeId, { tree: 'true', includeInactive: showInactive ? 'true' : 'false' }),
        storeService.getStoreBinStock(storeId).catch(() => null)
      ]);
      setTree(r?.data || []);
      setCount(r?.total || 0);
      setBinStock(st?.data?.byLocation || {});
    } catch (e) {
      setMsg({ type: 'error', text: errMsg(e, 'Could not load locations') });
    } finally {
      setLoading(false);
    }
  }, [storeId, showInactive]);

  useEffect(() => { load(); }, [load]);

  const stockOf = useCallback((n) => binStock[String(n._id)], [binStock]);
  const q = search.trim().toUpperCase();
  const isMatch = useCallback((n) => !!q && (n.code.includes(q) || String(n.name || '').toUpperCase().includes(q)), [q]);

  const done = (text) => {
    setGenFor(null);
    setLocDlg(null);
    setMoveDlg(null);
    setMsg({ type: 'success', text });
    load();
  };

  const toggleRequireBin = async (on) => {
    try {
      const r = await storeService.setRequireBin(storeId, on);
      setStores((list) => list.map((s) => (s._id === storeId ? { ...s, requireBin: on } : s)));
      setMsg({ type: 'success', text: r.message });
    } catch (e) {
      setMsg({ type: 'error', text: errMsg(e, 'Could not change the setting') });
    }
  };

  const openMenu = (e, node) => setMenu({ anchor: e.currentTarget, node });
  const closeMenu = () => setMenu(null);

  const toggleActive = async (node) => {
    closeMenu();
    if (node.isActive && !window.confirm(`Deactivate ${node.code}${node.children.length ? ' and everything under it' : ''}?`)) return;
    try {
      const r = await storeService.setStoreLocationActive(node._id, !node.isActive);
      done(r.message);
    } catch (e) {
      setMsg({ type: 'error', text: errMsg(e, 'Could not update') });
    }
  };

  const remove = async (node) => {
    closeMenu();
    if (!window.confirm(`Delete ${node.code}? This cannot be undone.`)) return;
    try {
      const r = await storeService.deleteStoreLocation(node._id);
      done(r.message);
    } catch (e) {
      setMsg({ type: 'error', text: errMsg(e, 'Could not delete') });
    }
  };

  const typeCounts = useMemo(() => {
    const c = { area: 0, rack: 0, shelf: 0, bin: 0 };
    const walk = (list) => list.forEach((n) => { c[n.type] += 1; walk(n.children); });
    walk(tree);
    return c;
  }, [tree]);

  const topBranches = tree.filter((n) => n.children.length > 0);
  const topLeaves = tree.filter((n) => n.children.length === 0);

  const print = () => printTovusElement(printRef.current, {
    title: `${store?.name || 'Store'} – Layout`,
    pageSize: 'A4 landscape',
    strip: ['.lm-no-print']
  });

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Location Master</Typography>
          <Typography variant="body2" color="text.secondary">
            Sub-stores, racks, shelves and bins inside each store. Click any box to edit it or add under it.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" startIcon={<AutoAwesomeIcon />} disabled={!store} onClick={() => setGenFor({ parent: null })}>Generate layout</Button>
          <Button variant="outlined" startIcon={<AddIcon />} disabled={!store} onClick={() => setLocDlg({ parent: null, editing: null })}>Add location</Button>
          <Button variant="outlined" startIcon={<MoveDownIcon />} disabled={!count} onClick={() => setMoveDlg({})}>Move stock</Button>
          <Button variant="outlined" startIcon={<PrintIcon />} disabled={!count} onClick={print}>Print</Button>
          <Tooltip title="Refresh"><span><IconButton onClick={load} disabled={!store || loading}><RefreshIcon /></IconButton></span></Tooltip>
        </Stack>
      </Stack>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <TextField select size="small" label="Store" value={storeId} onChange={(e) => setStoreId(e.target.value)} sx={{ minWidth: 280 }}>
            {stores.map((s) => (
              <MenuItem key={s._id} value={s._id}>{s.name} ({s.code}){s.type === 'sub' ? ' — sub-store' : ''}</MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Find code or name" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} />
          <FormControlLabel control={<Switch checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />} label="Show inactive" />
          <Tooltip title="When on, GRN submit, SIN and transfers into this store refuse a line without a bin">
            <FormControlLabel
              control={<Switch checked={!!store?.requireBin} disabled={!store || !count} onChange={(e) => toggleRequireBin(e.target.checked)} />}
              label="Bin required on GRN / SIN"
            />
          </Tooltip>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {TYPES.filter((t) => typeCounts[t]).map((t) => <Chip key={t} size="small" label={`${typeCounts[t]} ${TYPE_LABEL[t]}`} />)}
          </Stack>
        </Stack>
      </Paper>

      {msg && <Alert severity={msg.type} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}

      {loading ? (
        <Box sx={{ textAlign: 'center', py: 6 }}><CircularProgress /></Box>
      ) : !store ? (
        <Alert severity="info">Create a store first in Stores &amp; Locations.</Alert>
      ) : count === 0 ? (
        <Alert severity="info" action={<Button color="inherit" onClick={() => setGenFor({ parent: null })}>Generate layout</Button>}>
          No locations yet for {store.name}. Use “Generate layout” to build the whole layout in one go (for example 17 sub-stores × 3 shelves × 4 bins).
        </Alert>
      ) : (
        <Paper ref={printRef} sx={{ p: 2 }}>
          <Typography align="center" fontWeight={700} sx={{ mb: 0.5 }}>{store.name} – Layout</Typography>
          <Typography align="center" variant="caption" color="text.secondary" component="div" sx={{ mb: 2 }} className="lm-no-print">
            {count} location(s)
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 2, alignItems: 'start' }}>
            {topBranches.map((n) => (
              <Box key={n._id} sx={{ border: `1px solid ${NAVY}`, breakInside: 'avoid' }}>
                <Section node={n} onClick={openMenu} isMatch={isMatch} stockOf={stockOf} />
              </Box>
            ))}
            {topLeaves.length > 0 && (
              <Box sx={{ border: `1px solid ${NAVY}`, breakInside: 'avoid' }}>
                <Box sx={{ bgcolor: NAVY, color: '#fff', fontWeight: 700, fontSize: '0.8rem', textAlign: 'center', py: 0.4 }}>
                  {store.name}
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(topLeaves.length, 4)}, minmax(0, 1fr))` }}>
                  {topLeaves.map((c) => <Cell key={c._id} node={c} onClick={openMenu} highlight={isMatch(c)} stock={stockOf(c)} />)}
                </Box>
              </Box>
            )}
          </Box>
        </Paper>
      )}

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={closeMenu}>
        {menu && [
          <MenuItem key="h" disabled sx={{ opacity: '1 !important', fontWeight: 700 }}>
            {TYPE_LABEL[menu.node.type]} {menu.node.code}{menu.node.name ? ` — ${menu.node.name}` : ''}
          </MenuItem>,
          <Divider key="d" />,
          <MenuItem key="s" onClick={() => { setStockDlg(menu.node); closeMenu(); }}>Stock here</MenuItem>,
          menu.node.children.length === 0 && menu.node.isActive && (
            <MenuItem key="m" onClick={() => { setMoveDlg({ fromLocation: menu.node._id }); closeMenu(); }}>Move stock out of it…</MenuItem>
          ),
          <MenuItem key="e" onClick={() => { setLocDlg({ parent: null, editing: menu.node }); closeMenu(); }}>Edit</MenuItem>,
          childTypes(menu.node.type).length > 0 && menu.node.isActive && (
            <MenuItem key="a" onClick={() => { setLocDlg({ parent: menu.node, editing: null }); closeMenu(); }}>Add one under it</MenuItem>
          ),
          childTypes(menu.node.type).length > 0 && menu.node.isActive && (
            <MenuItem key="g" onClick={() => { setGenFor({ parent: menu.node }); closeMenu(); }}>Generate under it…</MenuItem>
          ),
          <MenuItem key="t" onClick={() => toggleActive(menu.node)}>{menu.node.isActive ? 'Deactivate' : 'Activate'}</MenuItem>,
          menu.node.children.length === 0 && (
            <MenuItem key="x" onClick={() => remove(menu.node)} sx={{ color: 'error.main' }}>Delete</MenuItem>
          )
        ].filter(Boolean)}
      </Menu>

      <StockDialog open={!!stockDlg} onClose={() => setStockDlg(null)} store={store} node={stockDlg}
        onMove={(preset) => { setStockDlg(null); setMoveDlg(preset); }} />
      <MoveDialog open={!!moveDlg} onClose={() => setMoveDlg(null)} store={store} preset={moveDlg} projects={projects} onDone={done} />
      <GenerateDialog open={!!genFor} onClose={() => setGenFor(null)} store={store} parent={genFor?.parent} onDone={done} />
      <LocationDialog open={!!locDlg} onClose={() => setLocDlg(null)} store={store} parent={locDlg?.parent} editing={locDlg?.editing} onDone={done} />
    </Box>
  );
};

export default LocationMaster;
