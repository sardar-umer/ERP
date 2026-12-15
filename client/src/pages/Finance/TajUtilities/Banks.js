import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Close as CloseIcon,
  Edit as EditIcon,
  WarningAmber as WarningIcon,
  Sync as SyncIcon,
  AccountBalance as BankDetailsIcon
} from '@mui/icons-material';
import {
  createTajBank,
  deleteTajBank,
  fetchTajBankFinanceMapping,
  saveTajBankFinanceMapping,
  fetchTajFinancePostingOpen,
  postTajFinancePending,
  fetchTajFinanceCheck,
  updateTajBank
} from '../../../services/tajResidentsService';
import TajOlderRecordsCard from './TajOlderRecordsCard';
import TajBankDetailsDialog, { KIND_INFO, ACCOUNT_TYPE_LABEL } from './TajBankDetailsDialog';

// How money through a Taj bank is booked in Taj Residencia's books
const POSTING_TYPE_INFO = {
  bank: { label: 'Bank', color: 'primary', help: 'Real bank money. Pick the Taj Residencia bank account it lands in.' },
  cash: { label: 'Cash', color: 'success', help: 'Cash in hand. Pick the Taj Residencia cash account.' },
  adjustment: {
    label: 'Adjustment',
    color: 'warning',
    help: 'No money moves — the bill is reduced (waiver / correction). Pick the expense or revenue account the reduction is charged to. The receivable still goes down.'
  },
  refund: { label: 'Refund', color: 'secondary', help: 'Money given back to residents. Pick the account Finance books it to.' },
  none: { label: 'Not booked', color: 'default', help: 'Never booked in Finance (test or duplicate entries).' }
};

const formatCurrency = (value) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', minimumFractionDigits: 0 }).format(value || 0);

const POSTING_STATUS = {
  posted: { label: 'Booked', color: 'success' },
  pending: { label: 'Waiting for bank mapping', color: 'warning' },
  failed: { label: 'Failed', color: 'error' },
  skipped: { label: 'Not booked', color: 'default' },
  reversed: { label: 'Reversed', color: 'default' }
};
const KIND_LABEL = { deposit: 'Deposit', bill_payment: 'Bill payment', transfer: 'Transfer', receipt: 'Receipt' };

const accountLabel = (a) => (a ? `${a.accountNumber} — ${a.name}` : '');
const userName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');

const Banks = () => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState({ banks: [], unlisted: [], accounts: [], accountTypesFor: {}, canEdit: false, tajCompanyFound: true });

  // Add (detailsBank = null) or edit (detailsBank = the row) bank details
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsBank, setDetailsBank] = useState(null);

  const [mapBank, setMapBank] = useState(null);
  const [mapForm, setMapForm] = useState({ postingType: '', financeAccount: null, mappingNote: '' });
  const [mapError, setMapError] = useState('');
  const [openRows, setOpenRows] = useState([]);
  const [showOpen, setShowOpen] = useState(false);
  const [posting, setPosting] = useState(false);
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [res, open] = await Promise.all([fetchTajBankFinanceMapping(), fetchTajFinancePostingOpen()]);
      setData(res?.data?.data || {});
      setOpenRows(open?.data?.data || []);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load banks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const banks = useMemo(() => data.banks || [], [data.banks]);
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return banks;
    return banks.filter((b) => [b.name, b.bankName, b.branch, b.branchCode, b.accountTitle, b.accountNumber]
      .some((v) => String(v || '').toLowerCase().replace(/[\s-]/g, '').includes(q.replace(/[\s-]/g, ''))));
  }, [search, banks]);

  const unmappedWithMoney = banks.filter((b) => !b.mapped && b.deposits > 0);
  const unmappedAmount = unmappedWithMoney.reduce((s, b) => s + (b.depositAmount || 0), 0);

  const flash = (msg) => {
    setSuccess(msg);
    setTimeout(() => setSuccess(''), 3000);
  };

  const openDetails = (bank = null) => {
    setDetailsBank(bank ? { ...bank, used: bank.deposits || 0 } : null);
    setDetailsOpen(true);
  };

  const handleSaveDetails = useCallback(async (payload) => {
    setError('');
    const res = detailsBank ? await updateTajBank(detailsBank._id, payload) : await createTajBank(payload);
    setDetailsOpen(false);
    setDetailsBank(null);
    const msg = res?.data?.message || 'Saved';
    flash(detailsBank ? msg : `${msg} — set its Finance account so deposits through it can be booked`);
    loadData();
  }, [detailsBank, loadData]);

  const handleDeleteBank = useCallback(async (bank) => {
    const msg = bank.deposits > 0
      ? `"${bank.name}" is used in ${bank.deposits} deposit(s). Deleting it only removes it from this list — its deposits stay, but they can no longer be booked in Finance until a bank with this name is mapped again. Continue?`
      : `Delete bank "${bank.name}"?`;
    if (!window.confirm(msg)) return;
    try {
      setError('');
      await deleteTajBank(bank._id);
      flash(`Bank "${bank.name}" deleted`);
      loadData();
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to delete bank');
    }
  }, [loadData]);

  const runCheck = async () => {
    try {
      setChecking(true);
      const res = await fetchTajFinanceCheck();
      setCheck(res?.data?.data || null);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to compare Finance with Taj');
    } finally {
      setChecking(false);
    }
  };

  const afterPosting = useCallback(() => { setCheck(null); loadData(); }, [loadData]);

  const handlePostPending = async () => {
    try {
      setPosting(true);
      setError('');
      const res = await postTajFinancePending();
      flash(res?.data?.message || 'Done');
      loadData();
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to post pending items');
    } finally {
      setPosting(false);
    }
  };

  const openMapping = (bank) => {
    setMapBank(bank);
    setMapError('');
    // Nothing picked yet: start from the type and the account the bank details point to
    const suggested = !bank.financeAccount && bank.suggestedAccount
      ? (data.accounts || []).find((a) => a._id === bank.suggestedAccount._id) || bank.suggestedAccount
      : null;
    setMapForm({
      postingType: bank.postingType || bank.kind || '',
      financeAccount: bank.financeAccount ? (data.accounts || []).find((a) => a._id === bank.financeAccount._id) || bank.financeAccount : suggested,
      mappingNote: bank.mappingNote || ''
    });
  };

  const allowedAccounts = useMemo(() => {
    const types = (data.accountTypesFor || {})[mapForm.postingType] || [];
    return (data.accounts || []).filter((a) => types.includes(a.type));
  }, [data.accounts, data.accountTypesFor, mapForm.postingType]);

  const saveMapping = async () => {
    if (!mapBank) return;
    if (mapForm.postingType && mapForm.postingType !== 'none' && !mapForm.financeAccount) {
      setMapError('Pick the Taj Residencia account');
      return;
    }
    try {
      setSaving(true);
      setMapError('');
      await saveTajBankFinanceMapping(mapBank._id, {
        postingType: mapForm.postingType || null,
        financeAccount: mapForm.postingType && mapForm.postingType !== 'none' ? mapForm.financeAccount?._id : null,
        mappingNote: mapForm.mappingNote
      });
      flash(`Finance mapping saved for "${mapBank.name}"`);
      setMapBank(null);
      loadData();
    } catch (err) {
      setMapError(err?.response?.data?.message || 'Failed to save mapping');
    } finally {
      setSaving(false);
    }
  };

  const renderMapping = (row) => {
    if (!row.postingType) {
      return (
        <Box>
          <Chip size="small" color="error" variant="outlined" icon={<WarningIcon />} label="Not mapped" />
          {row.suggestedAccount && (
            <Typography variant="caption" color="text.secondary" display="block">Suggested: {accountLabel(row.suggestedAccount)}</Typography>
          )}
        </Box>
      );
    }
    const info = POSTING_TYPE_INFO[row.postingType] || {};
    return (
      <Box>
        <Chip size="small" color={info.color} label={info.label} sx={{ mb: row.financeAccount ? 0.5 : 0 }} />
        {row.financeAccount && (
          <Typography variant="body2">{accountLabel(row.financeAccount)}</Typography>
        )}
        {row.postingType !== 'none' && !row.financeAccount && (
          <Typography variant="caption" color="error" display="block">
            Account missing{row.suggestedAccount ? ` — suggested ${accountLabel(row.suggestedAccount)}` : ''}
          </Typography>
        )}
        {row.kindMismatch && (
          <Typography variant="caption" color="warning.main" display="block">
            Details say {KIND_INFO[row.kind]?.label}, Finance books it as {info.label}
          </Typography>
        )}
        {row.mappingNote && (
          <Typography variant="caption" color="text.secondary" display="block">{row.mappingNote}</Typography>
        )}
      </Box>
    );
  };

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h4" fontWeight={600}>Banks</Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => openDetails(null)}>
          Add Bank
        </Button>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Banks used in Taj Utilities deposits, and how money through each one is booked in Taj Residencia's books.
        Adjustments still lower the receivable — they just don't touch a bank.
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {success && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccess('')}>{success}</Alert>}
      {!loading && data.tajCompanyFound === false && (
        <Alert severity="error" sx={{ mb: 2 }}>Taj Residencia company not found in Finance — accounts can't be picked.</Alert>
      )}
      {!loading && unmappedWithMoney.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {unmappedWithMoney.length} bank(s) with {formatCurrency(unmappedAmount)} of deposits are not mapped to a Finance account yet:
          {' '}{unmappedWithMoney.map((b) => b.name).join(', ')}.
          {!data.canEdit && ' Ask Finance to map them.'}
        </Alert>
      )}
      {!loading && (data.unlisted || []).length > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Deposits with a bank that is not in this list:{' '}
          {data.unlisted.map((u) => `${u.name || '(no bank)'} — ${u.deposits} / ${formatCurrency(u.depositAmount)}`).join('; ')}.
          {' '}Deposits with no bank are booked as cash once a "Cash" bank is mapped.
        </Alert>
      )}

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
            <Box>
              <Typography variant="subtitle1" fontWeight={600}>Booked in Finance (since this went live)</Typography>
              <Typography variant="caption" color="text.secondary">
                Deposits, bill payments, transfers and receipts are booked in Taj Residencia as they are saved.
                Edited and deleted bills are corrected by themselves.
              </Typography>
            </Box>
            {data.canEdit && (
              <Button
                variant="outlined"
                startIcon={posting ? <CircularProgress size={16} /> : <SyncIcon />}
                disabled={posting || openRows.length === 0}
                onClick={handlePostPending}
              >
                Post pending ({openRows.length})
              </Button>
            )}
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1.5 }}>
            {Object.entries(POSTING_STATUS).map(([key, info]) => {
              const g = (data.posting || {})[key];
              if (!g) return null;
              return <Chip key={key} size="small" color={info.color} variant="outlined" label={`${info.label}: ${g.count} · ${formatCurrency(g.amount)}`} />;
            })}
            {!Object.keys(data.posting || {}).length && (
              <Typography variant="body2" color="text.secondary">Nothing booked yet.</Typography>
            )}
            {openRows.length > 0 && (
              <Button size="small" onClick={() => setShowOpen((v) => !v)}>{showOpen ? 'Hide' : 'Show'} waiting items</Button>
            )}
          </Box>
          <Box sx={{ mt: 2 }}>
            <Button size="small" variant="text" onClick={runCheck} disabled={checking} startIcon={checking ? <CircularProgress size={14} /> : null}>
              {check ? 'Compare again' : 'Compare Finance with Taj'}
            </Button>
            {check && (
              <TableContainer sx={{ mt: 1 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell />
                      <TableCell align="right">Finance (Taj Residencia)</TableCell>
                      <TableCell align="right">Taj Utilities</TableCell>
                      <TableCell align="right">Difference</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {check.rows.map((r) => (
                      <TableRow key={r.label}>
                        <TableCell>{r.label}</TableCell>
                        <TableCell align="right">{formatCurrency(r.finance)}</TableCell>
                        <TableCell align="right">{formatCurrency(r.taj)}</TableCell>
                        <TableCell align="right" sx={{ color: Math.abs(r.difference) < 1 ? 'success.main' : 'error.main', fontWeight: 600 }}>
                          {Math.abs(r.difference) < 1 ? 'Matches' : formatCurrency(r.difference)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {check.notes.map((n) => (
                  <Typography key={n} variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>• {n}</Typography>
                ))}
              </TableContainer>
            )}
          </Box>
          {showOpen && openRows.length > 0 && (
            <TableContainer sx={{ mt: 1.5, maxHeight: 320 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Date</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Resident / receipt</TableCell>
                    <TableCell>Bank</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell>Why it is waiting</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {openRows.map((r) => (
                    <TableRow key={r._id}>
                      <TableCell>{r.date ? new Date(r.date).toLocaleDateString('en-GB') : '—'}</TableCell>
                      <TableCell>{KIND_LABEL[r.kind] || r.kind}</TableCell>
                      <TableCell>{r.who || r.reference || '—'}</TableCell>
                      <TableCell>{r.bank || '—'}</TableCell>
                      <TableCell align="right">{formatCurrency(r.amount)}</TableCell>
                      <TableCell>
                        <Chip size="small" color={POSTING_STATUS[r.status]?.color} label={POSTING_STATUS[r.status]?.label || r.status} sx={{ mr: 1 }} />
                        <Typography variant="caption">{r.reason}</Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <TajOlderRecordsCard canEdit={data.canEdit} onPosted={afterPosting} />

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md={6}>
              <TextField fullWidth label="Search Bank" placeholder="Name, bank, branch or account number" value={search} onChange={(e) => setSearch(e.target.value)} />
            </Grid>
            <Grid item xs={12} md={6}>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Chip label={`Total Banks: ${banks.length}`} color="primary" variant="outlined" />
                <Chip label={`Mapped: ${banks.filter((b) => b.mapped).length}`} color="success" variant="outlined" />
                <Chip label={`Not mapped: ${banks.filter((b) => !b.mapped).length}`} color={banks.some((b) => !b.mapped) ? 'error' : 'default'} variant="outlined" />
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : filteredRows.length === 0 ? (
            <Box sx={{ textAlign: 'center', py: 4 }}>
              <Typography color="text.secondary">
                {banks.length === 0 ? 'No banks yet. Click "Add Bank" to create one.' : 'No banks match your search.'}
              </Typography>
            </Box>
          ) : (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Name on deposits</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Bank / Branch</TableCell>
                    <TableCell>Account</TableCell>
                    <TableCell align="right">Deposits</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell>Booked in Finance as</TableCell>
                    <TableCell>Last changed</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredRows.map((row) => (
                    <TableRow key={row._id} hover>
                      <TableCell>
                        <Typography fontWeight={500}>{row.name}</Typography>
                        {row.methods?.length > 0 && (
                          <Typography variant="caption" color="text.secondary">{row.methods.join(', ')}</Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.kind
                          ? <Chip size="small" variant="outlined" color={KIND_INFO[row.kind]?.color} label={KIND_INFO[row.kind]?.label} />
                          : <Chip size="small" variant="outlined" label="Details missing" onClick={() => openDetails(row)} />}
                      </TableCell>
                      <TableCell>
                        {row.kind === 'bank' ? (
                          <>
                            <Typography variant="body2">{row.bankName}</Typography>
                            <Typography variant="caption" color="text.secondary">
                              {row.branch}{row.branchCode ? ` (${row.branchCode})` : ''}
                            </Typography>
                          </>
                        ) : '—'}
                      </TableCell>
                      <TableCell>
                        {row.kind === 'bank' ? (
                          <>
                            <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>{row.accountNumber}</Typography>
                            <Typography variant="caption" color="text.secondary">
                              {ACCOUNT_TYPE_LABEL[row.accountType] || ''}{row.accountTitle ? ` · ${row.accountTitle}` : ''}
                            </Typography>
                          </>
                        ) : '—'}
                      </TableCell>
                      <TableCell align="right">{row.deposits || 0}</TableCell>
                      <TableCell align="right">{formatCurrency(row.depositAmount)}</TableCell>
                      <TableCell>{renderMapping(row)}</TableCell>
                      <TableCell>
                        {row.mappingUpdatedAt ? (
                          <Typography variant="caption" color="text.secondary">
                            {new Date(row.mappingUpdatedAt).toLocaleDateString('en-GB')}
                            {userName(row.mappingUpdatedBy) ? ` · ${userName(row.mappingUpdatedBy)}` : ''}
                          </Typography>
                        ) : '—'}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title="Bank details (type, branch, account number)">
                          <IconButton size="small" onClick={() => openDetails(row)}>
                            <BankDetailsIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={data.canEdit ? 'Set Finance account' : 'Only Finance can set the Finance account'}>
                          <span>
                            <IconButton size="small" color="primary" disabled={!data.canEdit} onClick={() => openMapping(row)}>
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title="Delete bank">
                          <IconButton size="small" color="error" onClick={() => handleDeleteBank(row)}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <TajBankDetailsDialog
        open={detailsOpen}
        bank={detailsBank}
        onClose={() => { setDetailsOpen(false); setDetailsBank(null); }}
        onSave={handleSaveDetails}
      />

      {/* Finance mapping dialog */}
      <Dialog open={Boolean(mapBank)} onClose={() => setMapBank(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Finance account — {mapBank?.name}</span>
          <IconButton onClick={() => setMapBank(null)} size="small"><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent>
          {mapBank && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {mapBank.deposits || 0} deposit(s) · {formatCurrency(mapBank.depositAmount)}
              {mapBank.kind === 'bank' && mapBank.accountNumber && (
                <> · {mapBank.bankName}, {mapBank.branch} · {ACCOUNT_TYPE_LABEL[mapBank.accountType] || ''} · <span style={{ fontFamily: 'monospace' }}>{mapBank.accountNumber}</span></>
              )}
            </Typography>
          )}
          {mapBank && !mapBank.financeAccount && mapBank.suggestedAccount && (
            <Alert severity="success" sx={{ mb: 2 }}>
              Filled in from the bank details: {accountLabel(mapBank.suggestedAccount)} carries the same account number. Check it and save.
            </Alert>
          )}
          {mapError && <Alert severity="error" sx={{ mb: 2 }}>{mapError}</Alert>}
          <FormControl fullWidth sx={{ mb: 2 }}>
            <InputLabel>Booked as</InputLabel>
            <Select
              label="Booked as"
              value={mapForm.postingType}
              onChange={(e) => {
                const postingType = e.target.value;
                const types = (data.accountTypesFor || {})[postingType] || [];
                setMapForm((f) => ({
                  ...f,
                  postingType,
                  financeAccount: f.financeAccount && types.includes(f.financeAccount.type) ? f.financeAccount : null
                }));
              }}
            >
              <MenuItem value=""><em>Not mapped</em></MenuItem>
              {Object.entries(POSTING_TYPE_INFO).map(([key, info]) => (
                <MenuItem key={key} value={key}>{info.label}</MenuItem>
              ))}
            </Select>
          </FormControl>
          {mapForm.postingType && (
            <Alert severity="info" sx={{ mb: 2 }}>{POSTING_TYPE_INFO[mapForm.postingType]?.help}</Alert>
          )}
          {mapForm.postingType && mapForm.postingType !== 'none' && (
            <Autocomplete
              options={allowedAccounts}
              value={mapForm.financeAccount}
              onChange={(e, v) => setMapForm((f) => ({ ...f, financeAccount: v }))}
              getOptionLabel={(a) => accountLabel(a)}
              isOptionEqualToValue={(a, b) => a._id === b._id}
              groupBy={(a) => a.type}
              renderInput={(params) => (
                <TextField {...params} label="Taj Residencia account" helperText={`${allowedAccounts.length} account(s) allowed`} />
              )}
              sx={{ mb: 2 }}
            />
          )}
          <TextField
            fullWidth
            label="Note (optional)"
            placeholder="e.g. Waivers approved by GM Finance"
            value={mapForm.mappingNote}
            onChange={(e) => setMapForm((f) => ({ ...f, mappingNote: e.target.value }))}
            inputProps={{ maxLength: 300 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMapBank(null)}>Cancel</Button>
          <Button variant="contained" onClick={saveMapping} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default Banks;
