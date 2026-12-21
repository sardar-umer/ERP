import React, { useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { UploadFile as UploadIcon } from '@mui/icons-material';
import { importBOQ } from '../../services/projectManagementService';
import {
  IMPORT_CATEGORIES, buildImportItems, checkAgainstFile, combineBoqSheets, readBoqSheet, readBoqWorkbook
} from '../../utils/boqExcelImport';

const money = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const rateText = (n) => Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const COST_TYPES = ['Materials', 'Labor', 'Equipment', 'Subcontractor', 'Contingency', 'Other'];

/**
 * Import a contractor work-order BOQ from Excel: pick the file, check what was read against the file's own
 * total, tick the sheets that belong to it, rename sections or untick lines, then save everything as one BOQ document.
 */
const BoqImportDialog = ({ projectId, projectName, existingCount, onClose, onImported }) => {
  const fileRef = useRef(null);
  const workbook = useRef(null); // { XLSX, book }
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState([]);
  const [summary, setSummary] = useState(null);
  const [ticked, setTicked] = useState([]); // sheets to import, in file order
  const [read, setRead] = useState(null);
  const [lines, setLines] = useState([]);
  const [excluded, setExcluded] = useState(() => new Set());
  const [extras, setExtras] = useState([]);
  const [names, setNames] = useState({});
  const [discount, setDiscount] = useState('');
  const [added, setAdded] = useState(''); // tax the summary sheet adds on the whole contract
  const [title, setTitle] = useState('');
  const [costType, setCostType] = useState('Materials');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const show = (result) => {
    setError(result.error || '');
    setRead(result.error ? null : result);
    setLines(result.lines || []);
    setExcluded(new Set());
    setExtras(result.extras || []);
    setNames({});
    setDiscount(result.discount ? String(result.discount) : '');
    setAdded(result.added ? String(result.added) : '');
    setCostType(result.labourRate ? 'Labor' : 'Materials');
  };

  const showSheets = (all, indexes, itsSummary) => {
    setTicked(indexes);
    const chosen = indexes.map((index) => ({ index, name: all[index].name, result: all[index].result }));
    if (chosen.length) show(chosen.length === 1 && chosen[0].result.error ? chosen[0].result : combineBoqSheets(chosen, itsSummary));
    else { show({}); setRead(null); }
  };

  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoading(true);
    setError('');
    setRead(null);
    setSheets([]);
    setTicked([]);
    setFileName(file.name);
    setTitle(file.name.replace(/\.(xlsx|xls|xlsm)$/i, '').replace(/\s+/g, ' ').trim());
    try {
      const XLSX = await import('xlsx');
      const { book, sheets: found, summary: itsSummary, ticked: first } = readBoqWorkbook(XLSX, new Uint8Array(await file.arrayBuffer()));
      workbook.current = { XLSX, book };
      setSheets(found);
      setSummary(itsSummary);
      if (found.length) showSheets(found, first, itsSummary);
      else show({ error: 'This file has no sheets.' });
    } catch (err) {
      setError('This file could not be read. Save it as .xlsx in Excel and try again.');
    } finally {
      setLoading(false);
    }
  };

  const tickSheet = (i, on) => showSheets(sheets, on ? [...ticked, i].sort((a, b) => a - b) : ticked.filter((x) => x !== i), summary);
  const changeRate = (index, rateIndex) => {
    const { XLSX, book } = workbook.current;
    const result = readBoqSheet(XLSX, book.Sheets[sheets[index].name], rateIndex);
    const next = sheets.map((s, i) => (i === index ? { ...s, result, net: buildImportItems(result).net } : s));
    setSheets(next);
    showSheets(next, ticked, summary);
  };
  // One sheet always shows where its rates come from; of several, only those with a choice
  const rateSheets = ticked.filter((i) => ticked.length === 1 || sheets[i].result.rateColumns?.length > 1);
  const leftOut = sheets.filter((s, i) => s.count > 0 && !s.hidden && !ticked.includes(i));

  const setLine = (key, patch) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const toggle = (keys, on) => setExcluded((prev) => {
    const next = new Set(prev);
    keys.forEach((k) => (on ? next.delete(k) : next.add(k)));
    return next;
  });

  const kept = useMemo(() => lines.filter((l) => !excluded.has(l.key)), [lines, excluded]);
  // The whole file is compared with its own total; lines left out by the user are then taken off
  const whole = useMemo(
    () => buildImportItems({ lines, extras, sections: read?.sections || [], names, discount, added }),
    [lines, extras, read, names, discount, added]
  );
  const result = useMemo(
    () => buildImportItems({ lines: kept, extras, sections: read?.sections || [], names, discount, added, fullGross: whole.gross }),
    [kept, extras, read, names, discount, added, whole.gross]
  );
  const check = read ? checkAgainstFile(read.totals, whole.net) : null;
  const { share } = result;
  const missingUnit = kept.filter((l) => !String(l.unit || '').trim()).length;
  const missingTitle = kept.filter((l) => !String(l.title || '').trim()).length;

  // Lines grouped by the section they sit in, in file order
  const groups = useMemo(() => {
    const out = [];
    lines.forEach((l) => {
      const key = l.sectionIds.join('/');
      let g = out.find((x) => x.key === key);
      if (!g) { g = { key, sectionIds: l.sectionIds, lines: [] }; out.push(g); }
      g.lines.push(l);
    });
    return out;
  }, [lines]);
  const sectionName = (id) => names[id] ?? read?.sections.find((s) => s.id === id)?.name ?? '';
  const groupTitle = (g) => g.sectionIds.map(sectionName).filter(Boolean).join(' – ') || 'General';

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const from = ticked.map((i) => {
        const { name, result: r } = sheets[i];
        const rate = r.rateColumns[r.rateIndex];
        return `sheet "${name}", rates from column ${rate.column} (${rate.label})`;
      });
      const res = await importBOQ(projectId, {
        title: title.trim(),
        description: read.heading,
        notes: [
          `Imported from ${fileName}, ${from.join('; ')}`,
          Number(added) > 0 ? `${money(added)} (${read.addedLabel || 'tax'}) added to the rates` : '',
          Number(discount) > 0 ? `Discount of ${money(discount)} taken off every rate` : ''
        ].filter(Boolean).join('. '),
        cbsCategory: costType,
        items: result.items
      });
      onImported(res.data?.message || 'BOQ imported');
    } catch (err) {
      setError(err.response?.data?.message || 'The BOQ could not be imported');
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        Import BOQ from Excel
        <Typography variant="body2" color="text.secondary">{projectName}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.xlsm" hidden onChange={pickFile} data-testid="boq-file" />
        <Stack direction="row" alignItems="center" gap={2} flexWrap="wrap" sx={{ mb: 2 }}>
          <Button variant={read ? 'outlined' : 'contained'} startIcon={<UploadIcon />} onClick={() => fileRef.current?.click()} disabled={loading || saving}>
            {fileName ? 'Choose another file' : 'Choose Excel file'}
          </Button>
          {loading && <CircularProgress size={20} />}
          <Typography variant="body2" color="text.secondary">
            {fileName || 'The contractor’s work-order BOQ, .xlsx or .xls. You check everything before it is saved.'}
          </Typography>
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {existingCount > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            This project already has {existingCount} BOQ line{existingCount === 1 ? '' : 's'}. The import adds to them; check that this work is not entered already.
          </Alert>
        )}

        {sheets.length > 1 && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2">Sheets to import</Typography>
            {summary && <Typography variant="body2" color="text.secondary">The summary sheet lists {summary.parts.length} sheets, so they are ticked. Each becomes a section.</Typography>}
            {!summary && leftOut.length > 0 && (
              <Typography variant="body2" color="text.secondary">Tick every sheet that is part of this contract. Leave out older versions of the same work.</Typography>
            )}
            {sheets.map((s, i) => (
              <FormControlLabel key={s.name} sx={{ display: 'flex' }}
                control={<Checkbox size="small" checked={ticked.includes(i)} disabled={saving || (!s.count && !ticked.includes(i))} onChange={(e) => tickSheet(i, e.target.checked)} />}
                label={(
                  <Typography variant="body2">
                    {s.name}{s.hidden ? ' (hidden in Excel)' : ''}: {s.count ? <>{s.count} lines, <strong>{money(s.net)}</strong></> : 'no priced lines'}
                  </Typography>
                )} />
            ))}
          </Box>
        )}
        {sheets.length > 0 && !ticked.length && <Alert severity="info">Tick at least one sheet.</Alert>}

        {read && (
          <>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid item xs={12} md={6}>
                <TextField fullWidth size="small" required label="BOQ document name" value={title} onChange={(e) => setTitle(e.target.value)} />
              </Grid>
              {rateSheets.map((i) => {
                const { name, result: r } = sheets[i];
                return (
                  <Grid item xs={12} sm={6} md={3} key={name}>
                    <TextField fullWidth select size="small" label={ticked.length > 1 ? `Rates from (${name})` : 'Rates from'} value={r.rateIndex}
                      onChange={(e) => changeRate(i, Number(e.target.value))} helperText={r.rateColumns.length > 1 ? 'Choose the awarded contractor’s rates' : ''}>
                      {r.rateColumns.map((c, at) => <MenuItem key={c.column} value={at}>{c.label} (column {c.column})</MenuItem>)}
                    </TextField>
                  </Grid>
                );
              })}
              <Grid item xs={12} sm={6} md={3}>
                <TextField fullWidth select size="small" label="Cost type" value={costType} onChange={(e) => setCostType(e.target.value)}>
                  {COST_TYPES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </TextField>
              </Grid>
              {read.added > 0 && (
                <Grid item xs={12} sm={6} md={3}>
                  <TextField fullWidth size="small" type="number" label="Tax on the whole contract (Rs)" value={added}
                    onChange={(e) => setAdded(e.target.value)} inputProps={{ min: 0 }} helperText={read.addedLabel} />
                </Grid>
              )}
              <Grid item xs={12} sm={6} md={3}>
                <TextField fullWidth size="small" type="number" label="Discount on the whole contract (Rs)" value={discount}
                  onChange={(e) => setDiscount(e.target.value)} inputProps={{ min: 0 }}
                  helperText={share ? `Every rate is ${share > 0 ? 'lowered' : 'raised'} by ${Math.abs(share * 100).toFixed(2)}%` : 'None'} />
              </Grid>
              {extras.length > 0 && (
                <Grid item xs={12} md={9}>
                  <Typography variant="body2" fontWeight={600}>Amounts added below the lines</Typography>
                  {extras.map((x) => (
                    <FormControlLabel key={x.key} sx={{ display: 'flex' }}
                      control={<Checkbox size="small" checked={x.include} onChange={(e) => setExtras((prev) => prev.map((y) => (y.key === x.key ? { ...y, include: e.target.checked } : y)))} />}
                      label={<Typography variant="body2">{x.title}: <strong>{money(x.amount)}</strong></Typography>} />
                  ))}
                </Grid>
              )}
            </Grid>

            <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
              <Stack direction="row" gap={4} flexWrap="wrap">
                {[
                  ['Lines', result.items.length.toLocaleString('en-PK')],
                  [Number(added) > 0 ? 'Before tax and discount' : 'Before discount', money(result.gross)],
                  ['Total to import', money(result.net)]
                ].map(([label, value]) => (
                  <Box key={label}>
                    <Typography variant="caption" color="text.secondary">{label}</Typography>
                    <Typography variant="h6">{value}</Typography>
                  </Box>
                ))}
              </Stack>
            </Paper>
            <Alert severity={check.ok ? 'success' : 'warning'} sx={{ mb: 2 }}>
              {check.message}
              {excluded.size > 0 && <div>You left out {excluded.size} line{excluded.size === 1 ? '' : 's'} worth {money(whole.net - result.net)}.</div>}
            </Alert>
            {(read.warnings.length > 0 || read.zeroLines.length > 0) && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {read.zeroLines.length > 0 && <div>{read.zeroLines.length} line{read.zeroLines.length === 1 ? ' has' : 's have'} a quantity of 0 in the file and {read.zeroLines.length === 1 ? 'is' : 'are'} left out.</div>}
                {read.warnings.slice(0, 8).map((w) => <div key={w}>{w}</div>)}
                {read.warnings.length > 8 && <div>and {read.warnings.length - 8} more</div>}
              </Alert>
            )}

            {read.sections.length > 0 && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="subtitle2">Sections (saved as the Phase of each line)</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Shorten or correct a name here and it changes on all its lines.</Typography>
                <Stack gap={1}>
                  {read.sections.map((s) => (
                    <TextField key={s.id} size="small" value={names[s.id] ?? s.name} sx={{ ml: s.level * 3, maxWidth: 620 }}
                      onChange={(e) => setNames((prev) => ({ ...prev, [s.id]: e.target.value }))}
                      inputProps={{ 'aria-label': `Section name: ${s.full}`, title: s.full }} />
                  ))}
                </Stack>
              </Box>
            )}

            <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 520 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={kept.length === lines.length} indeterminate={kept.length > 0 && kept.length < lines.length}
                        onChange={(e) => toggle(lines.map((l) => l.key), e.target.checked)} inputProps={{ 'aria-label': 'Select all lines' }} />
                    </TableCell>
                    <TableCell>No.</TableCell>
                    <TableCell sx={{ minWidth: 320 }}>Title</TableCell>
                    <TableCell sx={{ minWidth: 170 }}>Category</TableCell>
                    <TableCell>Unit</TableCell>
                    <TableCell align="right">Quantity</TableCell>
                    <TableCell align="right">Rate</TableCell>
                    <TableCell align="right">Amount</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {groups.map((g) => {
                    const inGroup = g.lines.filter((l) => !excluded.has(l.key));
                    return (
                      <React.Fragment key={g.key || 'general'}>
                        <TableRow sx={{ bgcolor: 'action.hover' }}>
                          <TableCell padding="checkbox">
                            <Checkbox size="small" checked={inGroup.length === g.lines.length} indeterminate={inGroup.length > 0 && inGroup.length < g.lines.length}
                              onChange={(e) => toggle(g.lines.map((l) => l.key), e.target.checked)} inputProps={{ 'aria-label': `Select ${groupTitle(g)}` }} />
                          </TableCell>
                          <TableCell colSpan={6}><Typography variant="body2" fontWeight={700}>{groupTitle(g)}</Typography></TableCell>
                          <TableCell align="right">
                            <Typography variant="body2" fontWeight={700} noWrap>{money(inGroup.reduce((s, l) => s + l.quantity * l.rate * (1 - share), 0))}</Typography>
                          </TableCell>
                        </TableRow>
                        {g.lines.map((l) => {
                          const off = excluded.has(l.key);
                          return (
                            <TableRow key={l.key} sx={off ? { opacity: 0.45 } : undefined}>
                              <TableCell padding="checkbox">
                                <Checkbox size="small" checked={!off} onChange={(e) => toggle([l.key], e.target.checked)} inputProps={{ 'aria-label': `Import ${l.title}` }} />
                              </TableCell>
                              <TableCell sx={{ whiteSpace: 'nowrap' }}>{l.itemCode || '–'}</TableCell>
                              <TableCell>
                                <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{l.description}</span>} placement="bottom-start" enterDelay={600}>
                                  <TextField fullWidth multiline variant="standard" value={l.title} disabled={off} error={!off && !l.title.trim()}
                                    onChange={(e) => setLine(l.key, { title: e.target.value })}
                                    InputProps={{ disableUnderline: true, sx: { fontSize: 14 } }} inputProps={{ 'aria-label': `Title of row ${l.excelRow}${ticked.length > 1 ? `, ${groupTitle(g)}` : ''}` }} />
                                </Tooltip>
                              </TableCell>
                              <TableCell>
                                <TextField select fullWidth variant="standard" value={l.category} disabled={off} onChange={(e) => setLine(l.key, { category: e.target.value })}
                                  InputProps={{ disableUnderline: true, sx: { fontSize: 14 } }} inputProps={{ 'aria-label': `Category of row ${l.excelRow}` }}>
                                  {IMPORT_CATEGORIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                                </TextField>
                              </TableCell>
                              <TableCell>
                                <TextField variant="standard" value={l.unit} disabled={off} error={!off && !l.unit.trim()} onChange={(e) => setLine(l.key, { unit: e.target.value })}
                                  InputProps={{ disableUnderline: !off && Boolean(l.unit.trim()), sx: { fontSize: 14, width: 52 } }} inputProps={{ 'aria-label': `Unit of row ${l.excelRow}` }} />
                              </TableCell>
                              <TableCell align="right">{l.quantity.toLocaleString('en-PK')}</TableCell>
                              <TableCell align="right">
                                {rateText(l.rate * (1 - share))}
                                {(share !== 0 || l.fileRate) && <Typography variant="caption" color="text.secondary" display="block">was {rateText(l.fileRate ?? l.rate)}</Typography>}
                              </TableCell>
                              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(l.quantity * l.rate * (1 - share))}</TableCell>
                            </TableRow>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
      </DialogContent>
      <DialogActions>
        {(missingUnit > 0 || missingTitle > 0) && (
          <Typography variant="body2" color="error" sx={{ mr: 'auto', pl: 2 }}>
            {[missingUnit && `${missingUnit} without a unit`, missingTitle && `${missingTitle} without a title`].filter(Boolean).join(', ')}
          </Typography>
        )}
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!read || saving || !result.items.length || !title.trim() || missingUnit > 0 || missingTitle > 0}>
          {saving ? 'Importing…' : `Import ${read ? `${result.items.length} lines` : ''}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default BoqImportDialog;
