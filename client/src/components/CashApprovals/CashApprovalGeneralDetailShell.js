import React, { useState } from 'react';
import { Box, Button, Chip, Stack } from '@mui/material';
import { ArrowBack as ArrowBackIcon, History as HistoryIcon, Print as PrintIcon } from '@mui/icons-material';
import CashApprovalGeneralDocument from './CashApprovalGeneralDocument';
import LightDocument from '../../theme/LightDocument';
import { usePrintGate, usePrintReadiness, BlockBrowserPrint } from '../Finance/PrintGate';
import CashApprovalCompanyChip from './CashApprovalCompanyChip';
import CashApprovalResubmissionPanel from './CashApprovalResubmissionPanel';
import WorkflowHistoryDialog from '../WorkflowHistoryDialog';
import { WorkflowAuditFeedbackPanel } from '../Admin/workflowAuditReturn';
import {
  formatDateTime,
  getStatusColor,
  printGeneralCashApproval,
  userDisplayName
} from './cashApprovalGeneralDocumentUtils';

/**
 * Toolbar + document layout for General cash approvals (full page or embedded in dialogs).
 */
const CashApprovalGeneralDetailShell = ({
  ca,
  embedded = false,
  hideBack = false,
  backLabel = 'Back',
  onBack,
  toolbarActions = null,
  topAlerts = null,
  showStatusChips = true
}) => {
  // In its Finance stage it prints only after the finance signers sign digitally (else a guide opens)
  const { guardPrint, printGateDialog } = usePrintGate();
  const printReadiness = usePrintReadiness('cash_approval', ca?._id, ca);
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!ca) return null;

  const handlePrint = () => {
    guardPrint({ kind: 'cash_approval', id: ca._id }, ({ watermark }) => printGeneralCashApproval(ca, (msg) => {
      if (typeof window !== 'undefined') window.alert(msg);
    }, watermark));
  };

  return (
    <Box sx={{ p: embedded ? 0 : 3 }}>
      {(!hideBack || toolbarActions || showStatusChips) && (
        <Box
          display="flex"
          justifyContent="space-between"
          alignItems="center"
          mb={embedded ? 1.5 : 3}
          gap={2}
          flexWrap="wrap"
          className="app-print-hide"
        >
          {!hideBack && onBack ? (
            <Button startIcon={<ArrowBackIcon />} onClick={onBack}>
              {backLabel}
            </Button>
          ) : (
            <Box />
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <CashApprovalCompanyChip ca={ca} className="app-print-hide" />
            {showStatusChips && (
              <>
                <Chip label={`Status: ${ca.status}`} color={getStatusColor(ca.status)} size="small" />
                {ca.departmentApprovalStatus && (
                  <Chip label={`Dept: ${ca.departmentApprovalStatus}`} size="small" variant="outlined" />
                )}
              </>
            )}
            {/* Dialogs that embed this view have their own Workflow History button */}
            {!embedded && (
              <Button variant="outlined" startIcon={<HistoryIcon />} onClick={() => setHistoryOpen(true)}>
                Workflow History
              </Button>
            )}
            <Button variant="outlined" startIcon={<PrintIcon />} onClick={handlePrint}>
              Print
            </Button>
            {toolbarActions}
          </Stack>
        </Box>
      )}

      {topAlerts}

      <WorkflowAuditFeedbackPanel
        document={ca}
        formatDateTime={formatDateTime}
        userDisplayName={userDisplayName}
        returnedIntro={(
          <>
            This cash approval was returned or rejected. Review the observations below, use <strong>Edit</strong> to
            update the request, then resubmit for approval.
          </>
        )}
      />

      <CashApprovalResubmissionPanel ca={ca} />

      <LightDocument>
        <Box className="ca-general-print-doc" sx={{ color: 'text.primary' }}>
          <CashApprovalGeneralDocument ca={ca} elevation={embedded ? 0 : 2} />
        </Box>
      </LightDocument>
      {printGateDialog}
      {!embedded && <WorkflowHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} document={ca} />}
      {/* The browser's own print (Ctrl+P) shows a notice until it is signed */}
      <BlockBrowserPrint active={!printReadiness?.ready} selector=".ca-general-print-doc" />
    </Box>
  );
};

export default CashApprovalGeneralDetailShell;
