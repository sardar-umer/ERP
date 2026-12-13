import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Box, Typography, Paper, Button, TextField, MenuItem, CircularProgress, Alert,
  Stack, Grid, Table, TableBody, TableCell, TableHead, TableRow,
  Card, CardContent, Stepper, Step, StepLabel, FormControl, FormHelperText,
  InputLabel, Select
} from '@mui/material';
import {
  CloudUpload as UploadIcon, AccountBalance as BankIcon, CheckCircle as DoneIcon, Download as DownloadIcon
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import { fetchPayFromAccounts } from '../../utils/payFromAccounts';

/**
 * Bank statement import: company → that company's bank account (chart of accounts) → file → optional column names → import.
 * Rows go to the same place as Bank Reconciliation → Bank Statement Matching (/finance/bank-statements/import), where
 * they are matched to the ledger. Duplicate rows (already imported for that account) are skipped.
 */
const STEPS = ['Company & Bank Account', 'Upload File', 'Column Names', 'Review & Import'];
const TEMPLATE_HREF = '/templates/Bank_Statement_Sample_Template.xlsx';
const COLUMN_FIELDS = [
  ['dateColumn', 'Date'],
  ['descColumn', 'Description / Narration'],
  ['chequeColumn', 'Cheque No'],
  ['referenceColumn', 'Reference'],
  ['debitColumn', 'Debit (money out)'],
  ['creditColumn', 'Credit (money in)'],
  ['balanceColumn', 'Balance']
];
const EMPTY_COLS = Object.fromEntries(COLUMN_FIELDS.map(([k]) => [k, '']));
const fmt = (n) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2 });
const dShort = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export default function BankStatementImport() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const { selectedCompanyId, companies, setSelectedCompanyId } = useFinanceCompany();
  const companyId = selectedCompanyId && selectedCompanyId !== 'all' ? selectedCompanyId : '';
  const companyName = (companies || []).find((c) => String(c._id) === String(companyId))?.name || '';

  const [step, setStep] = useState(0);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [bankAccountId, setBankAccountId] = useState('');
  const [file, setFile] = useState(null);
  const [colMap, setColMap] = useState(EMPTY_COLS);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  // Bank accounts of the selected company only (same list as Bank Reconciliation)
  const loadAccounts = useCallback(async () => {
    setBankAccountId('');
    if (!companyId) { setBankAccounts([]); return; }
    setLoadingAccounts(true);
    try {
      const list = await fetchPayFromAccounts(api, { companyId });
      setBankAccounts((list || [])
        .map((item) => ({
          _id: item.account?._id || item._id,
          name: item.account?.name || item.name,
          accountNumber: item.account?.accountNumber || item.accountNumber,
          depth: item.depth || 0
        }))
        .filter((a) => !/cash/i.test(a.name || '')));
    } catch (e) {
      setBankAccounts([]);
      setError(e.response?.data?.message || 'Could not load the bank accounts of this company');
    } finally {
      setLoadingAccounts(false);
    }
  }, [companyId]);

  useEffect(() => { loadAccounts(); }, [loadAccounts]);

  const selectedAccount = bankAccounts.find((a) => String(a._id) === String(bankAccountId));
  const accountLabel = selectedAccount ? `${selectedAccount.accountNumber || ''} — ${selectedAccount.name || ''}` : '—';

  const handleFileChange = (e) => {
    const f = e.target.files?.[0];
    if (f) { setFile(f); setError(''); }
  };

  const handleImport = async () => {
    if (!bankAccountId) { setError('Select a bank account'); return; }
    if (!file) { setError('Select a file to import'); return; }
    setImporting(true); setError(''); setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('accountId', bankAccountId);
      Object.entries(colMap).forEach(([k, v]) => { if (String(v || '').trim()) fd.append(k, String(v).trim()); });
      const res = await api.post('/finance/bank-statements/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setResult(res.data);
      setStep(3);
    } catch (e) {
      setError(e.response?.data?.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const reset = () => {
    setStep(0); setFile(null); setResult(null); setError('');
    setBankAccountId(''); setColMap(EMPTY_COLS);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const data = result?.data || {};

  return (
    <Box sx={{ p: 3, maxWidth: 900, mx: 'auto' }}>
      <Box display="flex" alignItems="center" gap={1} mb={3}>
        <BankIcon color="primary" />
        <Typography variant="h5" fontWeight={700}>Bank Statement Import</Typography>
      </Box>

      <Alert severity="info" sx={{ mb: 3 }}>
        Choose the <strong>company</strong> and its <strong>bank account</strong>, then upload the bank's statement (Excel .xlsx or CSV).
        Rows already imported for that account are skipped. Imported rows are matched to the ledger in
        <strong> Bank Reconciliation → Bank Statement Matching</strong>.
      </Alert>

      <Stepper activeStep={step} sx={{ mb: 4 }}>
        {STEPS.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
      </Stepper>

      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}

      {/* Step 0: company and bank account */}
      {step === 0 && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="subtitle1" fontWeight={700} mb={2}>Company &amp; Bank Account</Typography>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} md={5}>
              <FormControl fullWidth size="small" error={!companyId}>
                <InputLabel>Company *</InputLabel>
                <Select label="Company *" value={companyId} onChange={(e) => setSelectedCompanyId(e.target.value)}>
                  {(companies || []).filter((c) => c && c._id && c._id !== 'all').map((c) => (
                    <MenuItem key={c._id} value={String(c._id)}>{c.name}</MenuItem>
                  ))}
                </Select>
                {!companyId && <FormHelperText>Select the company first</FormHelperText>}
              </FormControl>
            </Grid>
            <Grid item xs={12} md={7}>
              <FormControl fullWidth size="small" disabled={!companyId || loadingAccounts}>
                <InputLabel>Bank Account *</InputLabel>
                <Select label="Bank Account *" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                  {bankAccounts.map((a) => (
                    <MenuItem key={a._id} value={a._id} sx={{ pl: 2 + (a.depth || 0) * 2.5 }}>
                      {a.depth > 0 && <span style={{ color: '#888', marginRight: 6 }}>↳</span>}
                      <b>{a.accountNumber || '—'}</b>&nbsp;—&nbsp;{a.name}
                    </MenuItem>
                  ))}
                </Select>
                {companyId && !loadingAccounts && !bankAccounts.length && <FormHelperText>No bank accounts on this company</FormHelperText>}
                {loadingAccounts && <FormHelperText>Loading bank accounts…</FormHelperText>}
              </FormControl>
            </Grid>
          </Grid>
          <Button variant="contained" disabled={!companyId || !bankAccountId} onClick={() => setStep(1)}>Next: Upload File</Button>
        </Paper>
      )}

      {/* Step 1: file */}
      {step === 1 && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>Upload Statement File</Typography>
            <Button size="small" startIcon={<DownloadIcon />} href={TEMPLATE_HREF} download>Sample Excel</Button>
          </Stack>
          <Box
            onClick={() => fileInputRef.current?.click()}
            sx={{ border: '2px dashed', borderColor: file ? 'success.main' : 'primary.light', borderRadius: 2, p: 5, textAlign: 'center', cursor: 'pointer', mb: 3 }}
          >
            <UploadIcon sx={{ fontSize: 48, color: file ? 'success.main' : 'primary.main' }} />
            <Typography variant="h6" color={file ? 'success.main' : 'primary.main'}>{file ? file.name : 'Click to choose the file'}</Typography>
            <Typography variant="body2" color="text.secondary" mt={0.5}>Excel (.xlsx, .xls) or CSV — first sheet, with Date, Debit and Credit (or Amount) columns</Typography>
            <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={handleFileChange} />
          </Box>
          <Stack direction="row" spacing={2}>
            <Button variant="outlined" onClick={() => setStep(0)}>Back</Button>
            <Button variant="contained" disabled={!file} onClick={() => setStep(2)}>Next: Column Names</Button>
          </Stack>
        </Paper>
      )}

      {/* Step 2: optional column names + summary */}
      {step === 2 && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="subtitle1" fontWeight={700} mb={1}>Column Names (optional)</Typography>
          <Typography variant="body2" color="text.secondary" mb={2}>
            Usual bank headings (Date / Transaction Date, Narration / Particulars, Cheque No, Debit / Withdrawal, Credit / Deposit, Balance)
            are found by themselves. Fill these in only if your file uses different headings.
          </Typography>
          <Grid container spacing={2} mb={3}>
            {COLUMN_FIELDS.map(([field, label]) => (
              <Grid item xs={12} sm={6} md={4} key={field}>
                <TextField fullWidth size="small" label={label} placeholder="found by itself" value={colMap[field]}
                  onChange={(e) => setColMap((p) => ({ ...p, [field]: e.target.value }))} InputLabelProps={{ shrink: true }} />
              </Grid>
            ))}
          </Grid>
          <Grid container spacing={2} mb={3}>
            {[['Company', companyName || '—'], ['Bank Account', accountLabel], ['File', file?.name || '—']].map(([k, v]) => (
              <Grid item xs={12} md={4} key={k}>
                <Card variant="outlined"><CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                  <Typography variant="caption" color="text.secondary">{k}</Typography>
                  <Typography variant="body2" fontWeight={700}>{v}</Typography>
                </CardContent></Card>
              </Grid>
            ))}
          </Grid>
          <Stack direction="row" spacing={2}>
            <Button variant="outlined" onClick={() => setStep(1)} disabled={importing}>Back</Button>
            <Button variant="contained" color="success" onClick={handleImport} disabled={importing}
              startIcon={importing ? <CircularProgress size={18} color="inherit" /> : <UploadIcon />}>
              {importing ? 'Importing…' : 'Import'}
            </Button>
          </Stack>
        </Paper>
      )}

      {/* Step 3: result */}
      {step === 3 && result && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center" mb={2}>
            <DoneIcon color="success" />
            <Typography variant="h6" fontWeight={700} color="success.main">{result.message}</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" mb={2}>{companyName} · {accountLabel}</Typography>
          <Grid container spacing={2} mb={2}>
            {[
              ['Imported', data.rowsImported, 'success.main'],
              ['Already imported (skipped)', data.duplicatesSkipped, 'text.secondary'],
              ['Unreadable rows', (data.invalid || []).length, (data.invalid || []).length ? 'error.main' : 'text.secondary'],
              ['Balance breaks', (data.balanceBreaks || []).length, (data.balanceBreaks || []).length ? 'warning.main' : 'text.secondary']
            ].map(([label, n, color]) => (
              <Grid item xs={6} md={3} key={label}>
                <Card variant="outlined"><CardContent sx={{ textAlign: 'center' }}>
                  <Typography variant="h4" fontWeight={900} color={color}>{n || 0}</Typography>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                </CardContent></Card>
              </Grid>
            ))}
          </Grid>
          {data.import && (
            <Typography variant="body2" mb={2}>
              Statement dates {dShort(data.import.fromDate)} to {dShort(data.import.toDate)}
              {data.import.closingBalance !== null && data.import.closingBalance !== undefined ? ` · closing balance ${fmt(data.import.closingBalance)}` : ''}
            </Typography>
          )}
          {(data.invalid || []).length > 0 && (
            <Box mb={2}>
              <Typography variant="subtitle2" fontWeight={700} mb={1} color="error.main">Unreadable rows (first 10)</Typography>
              <Table size="small">
                <TableHead><TableRow><TableCell>Row</TableCell><TableCell>Why</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.invalid.slice(0, 10).map((r) => (
                    <TableRow key={r.rowNo}><TableCell>{r.rowNo}</TableCell><TableCell>{r.reason}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
          {(data.balanceBreaks || []).length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              The running balance does not add up on {data.balanceBreaks.length} row(s) — a row may be missing from the file. Check it before matching.
            </Alert>
          )}
          <Stack direction="row" spacing={2}>
            <Button variant="outlined" onClick={reset}>Import Another File</Button>
            <Button variant="contained" onClick={() => navigate(`/finance/bank-reconciliation?accountId=${bankAccountId}`)}>
              Match in Bank Reconciliation
            </Button>
          </Stack>
        </Paper>
      )}
    </Box>
  );
}
