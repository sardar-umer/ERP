import React, { useState, useMemo } from 'react';
import {
  Box, Typography, Card, CardContent, Button, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  IconButton, CircularProgress, Chip, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, FormControlLabel, Checkbox, Tooltip, Grid, Divider, Stack, MenuItem
} from '@mui/material';
import {
  Add as AddIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  PictureAsPdf as PdfIcon,
  CheckCircle as ApproveIcon,
  Cancel as RejectIcon,
  FactCheck as ProcessIcon
} from '@mui/icons-material';
import manualSalaryService from '../../services/manualSalaryService';
import ManualSalaryForm from './ManualSalaryForm';
import ManualSalaryMonthPrefill, { monthIndex } from './ManualSalaryMonthPrefill';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';
import { AuditActionAttachmentsPanel } from '../Audit/AuditActionAttachments';
import { AUDIT_RED_TEXT_SX } from '../Audit/auditRedBoxStyles';

const formatCurrency = (amount) => {
  if (amount === undefined || amount === null) return 'Rs 0';
  return `Rs ${amount.toLocaleString()}`;
};

const months = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const statusColor = (status) => {
  switch (status) {
    case 'Pending HOD HR': return 'warning';
    case 'Pending AVP': return 'info';
    case 'Forwarded to CEO': return 'secondary';
    case 'Approved by CEO': return 'success';
    case 'Pending Audit': return 'secondary';
    case 'Forwarded to Audit Director': return 'secondary';
    case 'Pending Finance': return 'warning';
    case 'Payment Pending': return 'info';
    case 'GM Finance Approved': return 'primary';
    case 'Paid': return 'success';
    case 'Rejected by CEO':
    case 'Returned': return 'error';
    default: return 'default';
  }
};

const sameId = (a, b) => String(a?._id || a || '') === String(b || '');

/** " by <name>" of the latest person who returned / rejected the record */
const sentBackByName = (r) => {
  const step = [...(r?.workflowHistory || [])].reverse().find((h) => /^(returned|rejected)/i.test(String(h?.toStatus || '')));
  const name = personName(step?.changedBy);
  return name ? ` by ${name}` : '';
};

const personName = (u) => (u && typeof u === 'object'
  ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email || ''
  : '');

const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : '');

/** Statuses after HR where the record can no longer be edited / deleted */
const LOCKED_STATUSES = ['Pending AVP', 'Forwarded to CEO', 'Approved by CEO', 'Pending Audit', 'Forwarded to Audit Director', 'Pending Finance', 'Payment Pending', 'GM Finance Approved', 'Paid'];

const AMOUNT_FIELDS = [
  ['Basic Salary', 'basicSalary'],
  ['House Rent', 'houseRentAllowance'],
  ['Medical Allowance', 'medicalAllowance'],
  ['Conveyance Allowance', 'conveyanceAllowance'],
  ['Vehicle Allowance', 'vehicleAllowance'],
  ['Fuel Allowance', 'fuelAllowance'],
  ['Food Allowance', 'foodAllowance'],
  ['Special Allowance', 'specialAllowance'],
  ['Other Allowance', 'otherAllowance'],
  ['Gross Salary', 'grossSalary'],
  ['Income Tax', 'incomeTax'],
  ['EOBI', 'eobi'],
  ['Net Payable', 'netPayable']
];

/** Approval trail: Initiated → GM HR → Finance (AVP / Audit shown only on older records that went through them) */
const approvalSteps = (r) => {
  const status = r.workflowStatus || 'Pending HOD HR';
  const steps = [
    { label: 'Initiated', by: personName(r.initiator), at: r.initiatedAt || r.createdAt, done: true, note: r.requesterSignature ? `Signed: ${r.requesterSignature}` : '' },
    {
      label: 'GM HR',
      by: personName(r.hodApprovedBy) || personName(r.assignedHod),
      at: r.hodApprovedAt,
      done: Boolean(r.hodApprovedAt),
      current: status === 'Pending HOD HR',
      note: r.hodComments
    },
    ...(r.avpApprovedAt || status === 'Pending AVP' ? [{
      label: 'AVP',
      by: personName(r.avpApprovedBy) || personName(r.assignedAvp),
      at: r.avpApprovedAt,
      done: Boolean(r.avpApprovedAt),
      current: status === 'Pending AVP',
      note: r.avpComments
    }] : []),
    // Records approved under the old flow keep their CEO step in the trail
    ...(r.ceoApprovedAt || status === 'Forwarded to CEO' ? [{
      label: 'CEO (old flow)',
      by: personName(r.ceoApprovedBy),
      at: r.ceoApprovedAt,
      done: Boolean(r.ceoApprovedAt),
      current: status === 'Forwarded to CEO',
      note: r.ceoComments
    }] : []),
    // Audit is no longer in the chain (2026-11-23); older records that went through it keep these steps
    ...(r.preAuditInitialApprovedAt || r.auditApprovedAt || ['Pending Audit', 'Approved by CEO', 'Forwarded to Audit Director'].includes(status) ? [
      {
        label: 'Pre-Audit',
        by: personName(r.preAuditInitialApprovedBy),
        at: r.preAuditInitialApprovedAt,
        done: Boolean(r.preAuditInitialApprovedAt) || Boolean(r.auditApprovedAt),
        current: ['Pending Audit', 'Approved by CEO'].includes(status),
        note: r.preAuditInitialComments
      },
      {
        label: 'Audit Director',
        by: personName(r.auditApprovedBy),
        at: r.auditApprovedAt,
        done: Boolean(r.auditApprovedAt),
        current: status === 'Forwarded to Audit Director',
        note: r.auditComments
      }
    ] : []),
    {
      label: 'Finance Payment',
      by: personName(r.paidBy),
      at: r.paidAt,
      done: status === 'Paid',
      current: ['Pending Finance', 'Payment Pending', 'GM Finance Approved'].includes(status),
      note: ''
    }
  ];
  return steps;
};

const ManualSalarySheet = ({ manualSalaries, loading, onRefresh }) => {
  const { user } = useAuth();
  const userId = user?.id || user?._id;
  const [exportLoading, setExportLoading] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  // Month being worked on; 'all' shows every month like before
  const [view, setView] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}`;
  });
  const [editData, setEditData] = useState(null);
  const [actionDialog, setActionDialog] = useState({ open: false, type: 'approve', record: null });
  const [comments, setComments] = useState('');
  const [agree, setAgree] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const groupedSalaries = useMemo(() => {
    if (!manualSalaries || manualSalaries.length === 0) return [];

    const groups = manualSalaries.reduce((acc, salary) => {
      const key = `${salary.month}-${salary.year}`;
      if (!acc[key]) {
        acc[key] = {
          month: salary.month,
          year: salary.year,
          monthName: months[salary.month - 1],
          records: [],
          totalNet: 0
        };
      }
      acc[key].records.push(salary);
      acc[key].totalNet += salary.netPayable || 0;
      return acc;
    }, {});

    return Object.values(groups).sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return b.month - a.month;
    });
  }, [manualSalaries]);

  // Months to pick: every month with a sheet, this month, and the next few months
  const monthOptions = useMemo(() => {
    const set = new Map();
    const add = (m, y) => set.set(`${y}-${m}`, { month: m, year: y });
    (manualSalaries || []).forEach((r) => add(Number(r.month), Number(r.year)));
    const d = new Date();
    for (let i = -1; i <= 3; i += 1) {
      const dt = new Date(d.getFullYear(), d.getMonth() + i, 1);
      add(dt.getMonth() + 1, dt.getFullYear());
    }
    return [...set.values()].sort((a, b) => monthIndex(b.month, b.year) - monthIndex(a.month, a.year));
  }, [manualSalaries]);
  const [viewYear, viewMonth] = view === 'all' ? [null, null] : view.split('-').map(Number);
  const visibleGroups = view === 'all'
    ? groupedSalaries
    : groupedSalaries.filter((g) => g.month === viewMonth && g.year === viewYear);

  const canActOn = (row) => {
    const status = row.workflowStatus || 'Pending HOD HR';
    if (status === 'Pending HOD HR' && sameId(row.assignedHod, userId)) return 'HOD';
    if (status === 'Pending AVP' && sameId(row.assignedAvp, userId)) return 'AVP';
    return null;
  };

  const isAdmin = ['super_admin', 'admin', 'developer'].includes(user?.role);
  const isLocked = (row) => LOCKED_STATUSES.includes(row.workflowStatus || 'Pending HOD HR');
  // Admins may still edit a locked record (the server allows it); nobody can delete one
  const canEdit = (row) => !isLocked(row) || isAdmin;
  const canDelete = (row) => !isLocked(row);
  const [detailRecord, setDetailRecord] = useState(null);

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this record?')) return;
    try {
      await manualSalaryService.remove(id);
      onRefresh();
    } catch (error) {
      console.error('Error deleting record:', error);
      toast.error(error.response?.data?.message || 'Failed to delete record');
    }
  };

  const openAction = (type, record) => {
    setActionDialog({ open: true, type, record });
    setComments('');
    setAgree(false);
  };

  const handleActionSubmit = async () => {
    const { type, record } = actionDialog;
    if (!agree) {
      toast.error('Please confirm the checkbox');
      return;
    }
    if (type === 'reject' && !comments.trim()) {
      toast.error('Please provide comments for rejection');
      return;
    }
    const role = canActOn(record);
    if (!role) {
      toast.error('You are not the current approver');
      return;
    }
    const signature = user?.digitalSignature
      || (user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : user?.email || '');
    const payload = { comments, signature };
    try {
      setActionLoading(true);
      if (type === 'approve') {
        if (role === 'HOD') await manualSalaryService.approveByHOD(record._id, payload);
        else await manualSalaryService.approveByAVP(record._id, payload);
        toast.success('Approved successfully');
      } else {
        if (role === 'HOD') await manualSalaryService.rejectByHOD(record._id, payload);
        else await manualSalaryService.rejectByAVP(record._id, payload);
        toast.success('Returned / rejected');
      }
      setActionDialog({ open: false, type: 'approve', record: null });
      onRefresh();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Action failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleExport = async (month, year, records, monthName) => {
    try {
      setExportLoading(`${month}-${year}`);

      const jsPDF = (await import('jspdf')).default;
      await import('jspdf-autotable');
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

      doc.setFontSize(18);
      doc.setTextColor(0, 51, 102);
      // Company on the sheet: the records' company when they share one
      const sheetCompanies = [...new Set(records.map((r) => r.companyName).filter(Boolean))];
      const sheetTitle = sheetCompanies.length === 1 ? sheetCompanies[0] : 'Sardar Group of Companies';
      doc.text(sheetTitle.toUpperCase(), doc.internal.pageSize.width / 2, 15, { align: 'center' });

      doc.setFontSize(12);
      doc.setTextColor(50, 50, 50);
      doc.text(`Manual Salary Sheet - ${monthName} ${year}`, doc.internal.pageSize.width / 2, 22, { align: 'center' });

      const tableData = records.map((r, i) => [
        i + 1,
        r.empId || '',
        r.name || '',
        r.designation || '',
        r.project || '',
        r.doj || '',
        formatCurrency(r.basicSalary),
        formatCurrency(r.houseRentAllowance),
        formatCurrency(r.medicalAllowance),
        formatCurrency(r.conveyanceAllowance),
        formatCurrency(r.vehicleAllowance),
        formatCurrency(r.fuelAllowance),
        formatCurrency(r.foodAllowance),
        `${formatCurrency(r.specialAllowance)}${r.specialAllowance > 0 && r.specialAllowanceReason ? `\n(${r.specialAllowanceReason})` : ''}`,
        formatCurrency(r.otherAllowance),
        formatCurrency(r.grossSalary),
        formatCurrency(r.incomeTax),
        formatCurrency(r.eobi),
        formatCurrency(r.netPayable),
        r.workflowStatus || '',
        r.remarks || ''
      ]);

      const totalNet = records.reduce((sum, r) => sum + (r.netPayable || 0), 0);

      tableData.push([
        { content: 'Total', colSpan: 18, styles: { halign: 'right', fontStyle: 'bold' } },
        { content: formatCurrency(totalNet), styles: { fontStyle: 'bold', fillColor: [255, 255, 0] } },
        '',
        ''
      ]);

      doc.autoTable({
        startY: 30,
        head: [['Sr.', 'Emp ID', 'Name', 'Designation', 'Project', 'DOJ', 'Basic Salary', 'House Rent', 'Medical Allow.', 'Conv. Allow.', 'Vehicle Allow.', 'Fuel Allow.', 'Food Allow.', 'Special Allow.', 'Other Allow.', 'Gross Salary', 'Income Tax', 'EOBI', 'Net Payable', 'Status', 'Remarks']],
        body: tableData,
        theme: 'grid',
        styles: { fontSize: 7, cellPadding: 1.5 },
        headStyles: { fillColor: [200, 200, 200], textColor: [0, 0, 0], fontStyle: 'bold' }
      });

      doc.save(`Manual_Salary_Sheet_${monthName}_${year}.pdf`);
    } catch (error) {
      console.error('Error exporting PDF:', error);
      alert('Failed to export PDF');
    } finally {
      setExportLoading(null);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ mt: 3 }}>
      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
            <Box>
              <Typography variant="h6" color="primary.main" sx={{ fontWeight: 600 }}>
                Manual Salary Processing
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Approval: GM HR → Finance
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField
                select
                size="small"
                label="Month"
                value={view}
                onChange={(e) => setView(e.target.value)}
                sx={{ minWidth: 180 }}
              >
                {monthOptions.map((o) => (
                  <MenuItem key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>
                    {months[o.month - 1]} {o.year}
                  </MenuItem>
                ))}
                <MenuItem value="all">All months</MenuItem>
              </TextField>
              <Button
                variant="contained"
                color="primary"
                startIcon={<AddIcon />}
                onClick={() => { setEditData(null); setFormOpen(true); }}
              >
                Add Entry
              </Button>
            </Stack>
          </Box>

          {view !== 'all' && (
            <ManualSalaryMonthPrefill
              month={viewMonth}
              year={viewYear}
              manualSalaries={manualSalaries || []}
              onDone={onRefresh}
            />
          )}

          {visibleGroups.length > 0 ? (
            visibleGroups.map((group) => (
              <Box key={`${group.month}-${group.year}`} sx={{ mb: 5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                  <Typography variant="subtitle1" fontWeight="bold">
                    {group.monthName} {group.year}
                  </Typography>
                  <Button
                    variant="outlined"
                    color="secondary"
                    size="small"
                    startIcon={exportLoading === `${group.month}-${group.year}` ? <CircularProgress size={16} /> : <PdfIcon />}
                    onClick={() => handleExport(group.month, group.year, group.records, group.monthName)}
                  >
                    Export Sheet
                  </Button>
                </Box>

                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead sx={{ bgcolor: 'grey.100' }}>
                      <TableRow>
                        <TableCell>Sr. No</TableCell>
                        <TableCell>Emp ID</TableCell>
                        <TableCell>Name</TableCell>
                        <TableCell>Designation</TableCell>
                        <TableCell>Project</TableCell>
                        <TableCell>Company</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="right" sx={{ bgcolor: 'yellow', fontWeight: 'bold' }}>Net Payable</TableCell>
                        <TableCell align="center">Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {group.records.map((row, index) => {
                        const actRole = canActOn(row);
                        return (
                          <TableRow key={row._id}>
                            <TableCell>{index + 1}</TableCell>
                            <TableCell>{row.empId}</TableCell>
                            <TableCell>{row.name}</TableCell>
                            <TableCell>{row.designation}</TableCell>
                            <TableCell>{row.project}</TableCell>
                            <TableCell>{row.companyName || '—'}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={row.workflowStatus || 'Pending HOD HR'}
                                color={statusColor(row.workflowStatus)}
                              />
                            </TableCell>
                            <TableCell align="right" sx={{ fontWeight: 'bold', bgcolor: 'tint.yellow' }}>
                              {formatCurrency(row.netPayable)}
                            </TableCell>
                            <TableCell align="center" sx={{ whiteSpace: 'nowrap' }}>
                              <Tooltip title="Process — details & approvals">
                                <IconButton size="small" color="info" onClick={() => setDetailRecord(row)}>
                                  <ProcessIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              {actRole && (
                                <>
                                  <IconButton size="small" color="success" title="Approve" onClick={() => openAction('approve', row)}>
                                    <ApproveIcon fontSize="small" />
                                  </IconButton>
                                  <IconButton size="small" color="error" title="Reject / Return" onClick={() => openAction('reject', row)}>
                                    <RejectIcon fontSize="small" />
                                  </IconButton>
                                </>
                              )}
                              <Tooltip title={canEdit(row) ? 'Edit' : `Locked: ${row.workflowStatus}`}>
                                <span>
                                  <IconButton
                                    size="small"
                                    color="primary"
                                    disabled={!canEdit(row)}
                                    onClick={() => { setEditData(row); setFormOpen(true); }}
                                  >
                                    <EditIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title={canDelete(row) ? 'Delete' : `Locked: ${row.workflowStatus}`}>
                                <span>
                                  <IconButton
                                    size="small"
                                    color="error"
                                    disabled={!canDelete(row)}
                                    onClick={() => handleDelete(row._id)}
                                  >
                                    <DeleteIcon fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      <TableRow sx={{ bgcolor: 'grey.300' }}>
                        <TableCell colSpan={7} align="right" sx={{ fontWeight: 'bold' }}>Total</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 'bold', bgcolor: 'yellow' }}>{formatCurrency(group.totalNet)}</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            ))
          ) : view === 'all' ? (
            <Box sx={{ p: 4, textAlign: 'center' }}>
              <Typography variant="body1" color="textSecondary">
                No manual salaries found.
              </Typography>
            </Box>
          ) : null}
        </CardContent>
      </Card>

      <ManualSalaryForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onRefresh={onRefresh}
        editData={editData}
        defaultPeriod={view === 'all' ? null : { month: viewMonth, year: viewYear }}
      />


      <Dialog open={Boolean(detailRecord)} onClose={() => setDetailRecord(null)} maxWidth="md" fullWidth>
        {detailRecord && (
          <>
            <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
              <Box>
                <Typography variant="h6" component="div">{detailRecord.name}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {[detailRecord.empId, detailRecord.designation, detailRecord.project, detailRecord.companyName].filter(Boolean).join(' · ')}
                  {' · '}{months[detailRecord.month - 1]} {detailRecord.year}
                </Typography>
              </Box>
              <Chip label={detailRecord.workflowStatus || 'Pending HOD HR'} color={statusColor(detailRecord.workflowStatus)} />
            </DialogTitle>
            <DialogContent dividers>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Salary</Typography>
              <Grid container spacing={1.5} sx={{ mb: 2 }}>
                {AMOUNT_FIELDS.filter(([, k]) => Number(detailRecord[k]) > 0 || ['grossSalary', 'netPayable'].includes(k)).map(([label, k]) => (
                  <Grid item xs={6} sm={4} md={3} key={k}>
                    <Paper variant="outlined" sx={{ p: 1.25, bgcolor: k === 'netPayable' ? 'tint.yellow' : undefined }}>
                      <Typography variant="caption" color="text.secondary">
                        {k === 'specialAllowance' && detailRecord.specialAllowanceReason ? `${label} — ${detailRecord.specialAllowanceReason}` : label}
                      </Typography>
                      <Typography variant="body2" fontWeight={k === 'netPayable' || k === 'grossSalary' ? 700 : 500}>
                        {formatCurrency(detailRecord[k])}
                      </Typography>
                    </Paper>
                  </Grid>
                ))}
              </Grid>
              {detailRecord.doj ? (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Date of joining: {detailRecord.doj}</Typography>
              ) : null}
              {detailRecord.remarks ? (
                <Typography variant="body2" sx={{ mb: 2 }}><strong>Remarks:</strong> {detailRecord.remarks}</Typography>
              ) : null}

              <Divider sx={{ my: 2 }} />
              <Typography variant="subtitle2" sx={{ mb: 1.5 }}>Approval trail</Typography>
              <Stack spacing={1}>
                {approvalSteps(detailRecord).map((st) => (
                  <Paper
                    key={st.label}
                    variant="outlined"
                    sx={{
                      p: 1.25,
                      borderLeft: 4,
                      borderLeftColor: st.done ? 'success.main' : st.current ? 'warning.main' : 'grey.300'
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1}>
                      <Typography variant="body2" fontWeight={700}>{st.label}</Typography>
                      <Chip
                        size="small"
                        label={st.done ? 'Done' : st.current ? 'Waiting' : 'Not yet'}
                        color={st.done ? 'success' : st.current ? 'warning' : 'default'}
                        variant={st.done ? 'filled' : 'outlined'}
                      />
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {[st.by, st.at ? fmtDateTime(st.at) : ''].filter(Boolean).join(' · ') || '—'}
                    </Typography>
                    {st.note ? <Typography variant="body2" sx={{ mt: 0.5 }}>“{st.note}”</Typography> : null}
                  </Paper>
                ))}
              </Stack>
              {(detailRecord.rejectionComments || detailRecord.returnComments) && (
                <Paper variant="outlined" sx={{ p: 1.25, mt: 1.5, borderLeft: 4, borderLeftColor: 'error.main' }}>
                  <Typography variant="body2" fontWeight={700} color="error.main">Rejected / Returned{sentBackByName(detailRecord)}</Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', ...AUDIT_RED_TEXT_SX }}>{detailRecord.rejectionComments || detailRecord.returnComments}</Typography>
                </Paper>
              )}
              <AuditActionAttachmentsPanel documentId={detailRecord._id} title="Attachments from Audit" sx={{ mt: 1.5, mb: 0 }} />
            </DialogContent>
            <DialogActions>
              {canActOn(detailRecord) && (
                <>
                  <Button color="error" startIcon={<RejectIcon />} onClick={() => { openAction('reject', detailRecord); setDetailRecord(null); }}>
                    Reject / Return
                  </Button>
                  <Button variant="contained" color="success" startIcon={<ApproveIcon />} onClick={() => { openAction('approve', detailRecord); setDetailRecord(null); }}>
                    Approve
                  </Button>
                </>
              )}
              {canEdit(detailRecord) && (
                <Button startIcon={<EditIcon />} onClick={() => { setEditData(detailRecord); setFormOpen(true); setDetailRecord(null); }}>
                  Edit
                </Button>
              )}
              <Button onClick={() => setDetailRecord(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <Dialog open={actionDialog.open} onClose={() => setActionDialog({ open: false, type: 'approve', record: null })} maxWidth="sm" fullWidth>
        <DialogTitle>
          {actionDialog.type === 'approve' ? 'Approve' : 'Reject / Return'} Manual Salary — {actionDialog.record?.name}
        </DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            multiline
            minRows={3}
            label="Comments"
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            sx={{ mt: 1 }}
          />
          <FormControlLabel
            control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />}
            label={actionDialog.type === 'approve' ? 'I confirm this approval' : 'I confirm this rejection / return'}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setActionDialog({ open: false, type: 'approve', record: null })}>Cancel</Button>
          <Button
            variant="contained"
            color={actionDialog.type === 'approve' ? 'success' : 'error'}
            disabled={actionLoading}
            onClick={handleActionSubmit}
          >
            {actionLoading ? <CircularProgress size={22} /> : (actionDialog.type === 'approve' ? 'Approve' : 'Reject')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default ManualSalarySheet;
