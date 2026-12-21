/** Build multipart fields for cash approval line attachments */

export const CASH_APPROVAL_ATTACHMENT_MAX_MB = 50; // per file (server allows the same)
export const CASH_APPROVAL_UPLOAD_TIMEOUT = 10 * 60 * 1000; // large files need longer than the default 60 seconds

/** Returns the files within the size limit; tells the user which ones were left out. */
export function keepCashApprovalFilesWithinLimit(files) {
  const picked = Array.from(files || []);
  const maxBytes = CASH_APPROVAL_ATTACHMENT_MAX_MB * 1024 * 1024;
  const tooBig = picked.filter((f) => f.size > maxBytes);
  if (tooBig.length) {
    window.alert(`${tooBig.map((f) => f.name).join(', ')}: larger than ${CASH_APPROVAL_ATTACHMENT_MAX_MB} MB, not added. Each attachment can be up to ${CASH_APPROVAL_ATTACHMENT_MAX_MB} MB.`);
  }
  return picked.filter((f) => f.size <= maxBytes);
}

export function serializeCashApprovalItemsForSubmit(items) {
  return (items || []).map((item) => {
    const { _pendingFiles, _pendingFile, ...rest } = item;
    return {
      ...rest,
      attachments: (rest.attachments || []).filter((a) => a && (a.url || typeof a === 'string'))
    };
  });
}

export function appendCashApprovalLineAttachmentsToFormData(fd, items) {
  (items || []).forEach((line, idx) => {
    const pending = line._pendingFiles || (line._pendingFile ? [line._pendingFile] : []);
    pending.forEach((file, fileIdx) => {
      if (file instanceof File) {
        fd.append(`lineAttachment_${idx}_${fileIdx}`, file);
      }
    });
    const urls = (line.attachments || [])
      .map((a) => (typeof a === 'string' ? a : a?.url))
      .filter(Boolean);
    fd.append(`existingLineAttachments_${idx}`, JSON.stringify(urls));
  });
}

export const emptyCashApprovalLine = () => ({
  description: '',
  specification: '',
  brand: '',
  quantity: 1,
  unit: 'pcs',
  unitPrice: 0,
  taxRate: 0,
  discount: 0,
  amount: 0,
  attachments: [],
  _pendingFiles: []
});

export const emptyGeneralCashApprovalLine = () => ({
  itemName: '',
  description: '',
  location: '',
  unit: 'pcs',
  quantity: 1,
  unitPrice: 0,
  amount: 0,
  attachments: [],
  _pendingFiles: []
});
