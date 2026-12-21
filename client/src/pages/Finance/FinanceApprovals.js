import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, InputAdornment, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  CheckCircle as ApproveIcon,
  OpenInNew as OpenIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  Undo as ReturnIcon
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { formatPKR } from '../../utils/currency';
import { formatDate } from '../../utils/dateUtils';

const rowKey = (item) => `${item.type}:${item.id}`;
// Loan receipts need the receive-in account / cost center, so they are posted from their own dialog
const needsForm = (item) => Boolean(item.requiresForm);
// Developer / super admin see everything, but can only sign slots assigned to them
const canAct = (item) => item.canAct !== false;
const isSelectable = (item) => canAct(item) && !needsForm(item);

/**
 * Finance → Approvals: everything waiting on the logged-in user's finance authority signature
 * (Accounts Officer / AM, Sr Manager Accounts, GM Finance) across bill payments, cash approvals,
 * vendor advances, payroll and manual salary payments, and manual journal vouchers.
 * Approve / Return call each document's own endpoint, the same as the voucher page.
 */
const FinanceApprovals = () => {
  const navigate = useNavigate();
  const location = useLocation();
  // Where the user was when they opened a document from this list (kept on this page's own history entry)
  const [returnTo] = useState(() => location.state?.approvalsList || null);
  const returnRowPendingRef = useRef(Boolean(returnTo));
  const rowRefs = useRef({});
  const [highlightedKey, setHighlightedKey] = useState('');
  const [data, setData] = useState({ items: [], counts: {}, types: [] });
  const [scope, setScope] = useState(returnTo?.scope || 'all'); // 'all' | 'mine' — only offered to developer / super admin
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(null);
  const [typeFilter, setTypeFilter] = useState(returnTo?.typeFilter || 'all');
  const [search, setSearch] = useState(returnTo?.search || '');
  const [page, setPage] = useState(returnTo?.page || 0);
  const [rowsPerPage, setRowsPerPage] = useState(returnTo?.rowsPerPage || 25);
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // { mode: 'approve' | 'return', items: [] }
  const [comments, setComments] = useState('');

  // quiet: refresh the rows without taking the table away, so the page does not jump to the top
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/my-approvals', { params: { scope } });
      setData(res?.data?.data || { items: [], counts: {}, types: [] });
      setSelected(new Set());
    } catch (e) {
      setError(e?.response?.data?.message || 'Could not load your approvals.');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (!q) return true;
      return [item.number, item.party, item.detail, item.voucherNumber, item.typeLabel, item.createdBy]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [data.items, typeFilter, search]);

  // Approving the last rows of the last page leaves that page empty: show the one before it
  const shownPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / rowsPerPage) - 1));
  const pageRows = filtered.slice(shownPage * rowsPerPage, shownPage * rowsPerPage + rowsPerPage);

  const changeScope = (value) => { setScope(value); setPage(0); };
  const changeType = (value) => { setTypeFilter(value); setPage(0); };

  // Back from a document: show its row again. If it left this list, show the row now in its place.
  useEffect(() => {
    if (!returnRowPendingRef.current || loading) return;
    returnRowPendingRef.current = false;
    if (!pageRows.length) return;
    const same = pageRows.find((item) => rowKey(item) === returnTo.rowKey);
    const target = same || pageRows[Math.min(returnTo.rowIndex || 0, pageRows.length - 1)];
    rowRefs.current[rowKey(target)]?.scrollIntoView({ block: 'center' });
    if (same) setHighlightedKey(rowKey(same));
  }, [pageRows, loading, returnTo]);

  useEffect(() => {
    if (!highlightedKey) return undefined;
    const timer = setTimeout(() => setHighlightedKey(''), 3000);
    return () => clearTimeout(timer);
  }, [highlightedKey]);
  const selectedItems = data.items.filter((item) => selected.has(rowKey(item)) && isSelectable(item));
  const selectablePageRows = pageRows.filter(isSelectable);
  const selectedTotal = selectedItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const allOnPageSelected = selectablePageRows.length > 0 && selectablePageRows.every((item) => selected.has(rowKey(item)));

  const toggle = (item) => setSelected((prev) => {
    const next = new Set(prev);
    const key = rowKey(item);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const togglePage = () => setSelected((prev) => {
    const next = new Set(prev);
    selectablePageRows.forEach((item) => (allOnPageSelected ? next.delete(rowKey(item)) : next.add(rowKey(item))));
    return next;
  });

  /** Open a document and remember this place for the way back */
  const openItem = (item, rowIndex) => {
    const path = item.voucherId ? `/finance/vouchers/${item.voucherId}` : item.openUrl;
    if (!path) return;
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: {
        ...location.state,
        approvalsList: { scope, typeFilter, search, page: shownPage, rowsPerPage, rowKey: rowKey(item), rowIndex }
      }
    });
    navigate(path);
  };

  const runAction = async () => {
    if (!confirm) return;
    const { mode, items } = confirm;
    const text = comments.trim();
    if (mode === 'return' && !text) return;
    setBusy(true);
    let ok = 0;
    const failures = [];
    // One at a time: each approval may post a voucher to the ledger
    for (const item of items) {
      try {
        await api.put(mode === 'approve' ? item.approveUrl : item.rejectUrl, {
          comments: text || 'Approved from Finance Approvals'
        });
        ok += 1;
      } catch (e) {
        failures.push(`${item.typeLabel} ${item.number || item.voucherNumber}: ${e?.response?.data?.message || 'failed'}`);
      }
    }
    setBusy(false);
    setConfirm(null);
    setComments('');
    const verb = mode === 'approve' ? 'approved' : 'returned';
    const resultText = `${ok} of ${items.length} ${verb}.${failures.length ? ` Not done: ${failures.join('; ')}` : ''}`;
    setMessage({ severity: failures.length ? (ok ? 'warning' : 'error') : 'success', text: resultText });
    // The list keeps its place, so the message at the top may be out of sight
    if (failures.length) toast.error(resultText, { duration: 8000 }); else toast.success(resultText);
    load({ quiet: true });
  };

  const totalPending = data.items.length;

  return (
    <Box sx={{ p: { xs: 1.5, sm: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={600}>Approvals</Typography>
          <Typography variant="body2" color="text.secondary">
            {data.canSeeAll && scope === 'all'
              ? 'All documents waiting for a finance authority signature, plus HR loan receipts to post. You can sign only the slots assigned to you.'
              : 'Documents waiting for your signature as a finance authority, plus HR loan receipts to post. Approving here is the same as approving on the voucher.'}
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => load()} disabled={loading || busy}>Refresh</Button>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {message && <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert>}

      {data.canSeeAll && (
        <Stack direction="row" spacing={1} mb={1.5} alignItems="center">
          <Typography variant="body2" color="text.secondary">Show:</Typography>
          <Chip
            label="All pending approvals"
            color={scope === 'all' ? 'secondary' : 'default'}
            variant={scope === 'all' ? 'filled' : 'outlined'}
            onClick={() => changeScope('all')}
          />
          <Chip
            label="Only mine"
            color={scope === 'mine' ? 'secondary' : 'default'}
            variant={scope === 'mine' ? 'filled' : 'outlined'}
            onClick={() => changeScope('mine')}
          />
        </Stack>
      )}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
        <Chip
          label={`All (${totalPending})`}
          color={typeFilter === 'all' ? 'primary' : 'default'}
          variant={typeFilter === 'all' ? 'filled' : 'outlined'}
          onClick={() => changeType('all')}
        />
        {data.types.filter((t) => data.counts[t.type]).map((t) => (
          <Chip
            key={t.type}
            label={`${t.label} (${data.counts[t.type]})`}
            color={typeFilter === t.type ? 'primary' : 'default'}
            variant={typeFilter === t.type ? 'filled' : 'outlined'}
            onClick={() => changeType(t.type)}
          />
        ))}
      </Stack>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} mb={1.5}>
        <TextField
          size="small"
          placeholder="Search number, vendor, voucher…"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0); }}
          sx={{ minWidth: { md: 320 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
        <Box sx={{ flex: 1 }} />
        {selectedItems.length > 0 && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="body2">
              {selectedItems.length} selected · {formatPKR(selectedTotal)}
            </Typography>
            <Button size="small" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button
              size="small"
              variant="contained"
              color="success"
              startIcon={<ApproveIcon />}
              disabled={busy}
              onClick={() => setConfirm({ mode: 'approve', items: selectedItems })}
            >
              Approve selected
            </Button>
          </Stack>
        )}
      </Stack>

      <Paper variant="outlined">
        {loading ? (
          <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress size={28} /></Box>
        ) : !filtered.length ? (
          <Box sx={{ p: 6, textAlign: 'center' }}>
            <Typography color="text.secondary">
              {totalPending ? 'Nothing matches your search.' : 'Nothing is waiting for your approval.'}
            </Typography>
          </Box>
        ) : (
          <>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={allOnPageSelected} onChange={togglePage} inputProps={{ 'aria-label': 'Select all on this page' }} />
                    </TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Number</TableCell>
                    <TableCell>Vendor / Company</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell>Voucher</TableCell>
                    <TableCell>Signatures</TableCell>
                    <TableCell>{data.canSeeAll && scope === 'all' ? 'Your role / Waiting on' : 'Your role'}</TableCell>
                    <TableCell>Updated</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((item, rowIndex) => (
                    <TableRow
                      key={rowKey(item)}
                      hover
                      selected={selected.has(rowKey(item)) || highlightedKey === rowKey(item)}
                      ref={(el) => { if (el) rowRefs.current[rowKey(item)] = el; else delete rowRefs.current[rowKey(item)]; }}
                    >
                      <TableCell padding="checkbox">
                        <Checkbox size="small" checked={selected.has(rowKey(item))} onChange={() => toggle(item)} disabled={!isSelectable(item)} inputProps={{ 'aria-label': `Select ${item.number || item.voucherNumber}` }} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.typeLabel}</TableCell>
                      <TableCell sx={{ maxWidth: 180 }}>
                        <Typography variant="body2" fontWeight={500} noWrap title={item.number}>{item.number || '—'}</Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 260 }}>
                        <Typography variant="body2" noWrap title={item.party}>{item.party || '—'}</Typography>
                        {item.detail && (
                          <Typography variant="caption" color="text.secondary" noWrap component="div" title={item.detail}>{item.detail}</Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatPKR(item.amount)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.voucherNumber || '—'}</TableCell>
                      <TableCell>
                        {item.signaturesRequired == null ? (
                          <Typography variant="body2" color="text.secondary">—</Typography>
                        ) : (
                        <Tooltip
                          title={item.signed.length
                            ? item.signed.map((s) => `${s.label}: ${s.by || '—'}${s.at ? ` (${formatDate(s.at)})` : ''}`).join(' · ')
                            : 'No one has signed yet'}
                        >
                          <Chip size="small" variant="outlined" label={`${item.signaturesDone} of ${item.signaturesRequired}`} />
                        </Tooltip>
                        )}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 240 }}>
                        {item.mySlots.length ? (
                          <Typography variant="body2" noWrap>{item.mySlots.join(', ')}</Typography>
                        ) : (
                          <Typography variant="caption" color="text.secondary" component="div" title={(item.waitingOn || []).join(' · ')} sx={{ lineHeight: 1.3 }}>
                            Waiting on {(item.waitingOn || []).join(' · ') || '—'}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.date ? formatDate(item.date) : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title={needsForm(item) ? 'Open receipt' : 'Open voucher'}>
                          <span>
                            <IconButton size="small" onClick={() => openItem(item, rowIndex)} disabled={!item.voucherId && !item.openUrl} aria-label="Open voucher">
                              <OpenIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={!canAct(item) ? 'Only the assigned finance authority can sign' : needsForm(item) ? 'Receive & post voucher' : 'Approve'}>
                          <span>
                            <IconButton
                              size="small"
                              color="success"
                              disabled={busy || !canAct(item)}
                              onClick={() => (needsForm(item) ? openItem(item, rowIndex) : setConfirm({ mode: 'approve', items: [item] }))}
                              aria-label="Approve"
                            >
                              <ApproveIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={!canAct(item) ? 'Only the assigned finance authority can return' : needsForm(item) ? 'Return to HR' : 'Return with observation'}>
                          <span>
                            <IconButton size="small" color="error" disabled={busy || !canAct(item)} onClick={() => setConfirm({ mode: 'return', items: [item] })} aria-label="Return">
                              <ReturnIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={filtered.length}
              page={shownPage}
              onPageChange={(_, p) => setPage(p)}
              rowsPerPage={rowsPerPage}
              onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
              rowsPerPageOptions={[25, 50, 100]}
            />
          </>
        )}
      </Paper>

      <Dialog open={Boolean(confirm)} onClose={() => !busy && setConfirm(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {confirm?.mode === 'return' ? 'Return with observation' : `Approve ${confirm?.items.length === 1 ? 'document' : `${confirm?.items.length} documents`}`}
        </DialogTitle>
        <DialogContent>
          {confirm?.items.length === 1 ? (
            <Typography variant="body2" sx={{ mb: 2 }}>
              {confirm.items[0].typeLabel} {confirm.items[0].number || confirm.items[0].voucherNumber}
              {confirm.items[0].party ? ` · ${confirm.items[0].party}` : ''} · {formatPKR(confirm.items[0].amount)}
            </Typography>
          ) : (
            <Typography variant="body2" sx={{ mb: 2 }}>
              {confirm?.items.length} documents · {formatPKR((confirm?.items || []).reduce((s, i) => s + (Number(i.amount) || 0), 0))}
            </Typography>
          )}
          {confirm?.mode === 'return' && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {(confirm?.items || []).every(needsForm)
                ? 'The loan receipt goes back to HR with your observation. HR can correct and resubmit it.'
                : 'Returning rejects the document and cancels its draft voucher, the same as rejecting on the voucher page.'}
            </Alert>
          )}
          <TextField
            fullWidth
            multiline
            minRows={2}
            label={confirm?.mode === 'return' ? 'Observation (required)' : 'Comments (optional)'}
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            autoFocus
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setConfirm(null); setComments(''); }} disabled={busy}>Cancel</Button>
          <Button
            variant="contained"
            color={confirm?.mode === 'return' ? 'error' : 'success'}
            disabled={busy || (confirm?.mode === 'return' && !comments.trim())}
            onClick={runAction}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
          >
            {confirm?.mode === 'return' ? 'Return' : 'Approve'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default FinanceApprovals;
