/**
 * Help Center guides — "how to create a document", step by step.
 *
 * To add a guide: append an object to HELP_GUIDES. Fields:
 *   id          url slug (/help/<id>)
 *   title       document name as users know it
 *   module      group shown on the Help page
 *   summary     one or two lines: what the document is for
 *   menuPath    where to click in the left menu
 *   formPath    the create page (an "Open the form" button is shown when the user can access it)
 *   beforeYouStart  things to have ready
 *   steps       [{ title, details: [..] }] — what to do on the form, in order
 *   afterSubmit what happens next (approval route)
 *   commonErrors [{ message, fix }] — the exact messages the form shows
 *   tips        short extra hints
 * Keep wording in sync with the form labels so users can match what they read with what they see.
 */

export const HELP_GUIDES = [
  {
    id: 'indent',
    title: 'Indent (Purchase Requisition)',
    module: 'General',
    summary:
      'Request items or services to be purchased for your department. After approval it goes to Store (stock check) and then Procurement, who buy it.',
    menuPath: ['General Module', 'Indents', 'Create Indent'],
    formPath: '/general/indents/create',
    keywords: ['indent', 'requisition', 'purchase request', 'pr', 'buy', 'items'],
    beforeYouStart: [
      'The list of items you need, with brand, quantity, unit and an estimated cost for each.',
      'Why you need them (justification).',
      'The date you need them by.',
      'Who your Head of Department (HOD) approver is.',
      'Quotations, pictures or other supporting files (optional — images or PDF, up to 10 files).'
    ],
    steps: [
      {
        title: 'Open the form',
        details: ['From the left menu go to General Module → Indents → Create Indent.']
      },
      {
        title: 'Fill the top section',
        details: [
          'Title — a short name for the request, e.g. "Printer toner for Accounts".',
          'Date is filled in for you. Set the Required Date (when you need the items).',
          'Indent No. — you can keep it or type your own; it must be unique. If it shows "Already taken", change it.'
        ]
      },
      {
        title: 'Department, Originator, Priority and Category',
        details: [
          'Choose your Department and the Company.',
          'Originator — the person who actually needs the items.',
          'Priority — Low / Medium / High / Urgent.',
          'Category — what kind of items. If you pick Others, also fill "Specify what is required".',
          'Cost center — pick it when the form asks for one.'
        ]
      },
      {
        title: 'Project (only if this is for a project)',
        details: [
          'Turn on "For a project" and choose the Project and Sub-Project.',
          'Each item row will then also ask for a Budget Category.'
        ]
      },
      {
        title: 'Add the items',
        details: [
          'Click Add Item for each line.',
          'Fill Item Name, Item Description, Brand, Unit, Qty., Purpose and Est. Cost on every row.',
          'Quantity must be at least 1.'
        ]
      },
      {
        title: 'Justification and attachments',
        details: [
          'Write the Justification — why this purchase is needed.',
          'Attach supporting files if you have them (images or PDF only).'
        ]
      },
      {
        title: 'Choose your approver and submit',
        details: [
          'In the Approvals section, select the Head of Department approver (you may select yourself if you are the HOD).',
          'Click Save Draft to keep it and finish later, or Submit for Approval to send it.'
        ]
      }
    ],
    afterSubmit: [
      'Your HOD approves or rejects it from their approvals.',
      'Once approved, Store checks if the items are already in stock.',
      'Items not in stock go to Procurement, who get quotations and raise a Purchase Order.',
      'If it is rejected, open it, make the changes asked for, and click Save & Resubmit — it goes straight back to the person who rejected it.'
    ],
    commonErrors: [
      { message: 'Required date is required', fix: 'Pick the date you need the items by.' },
      { message: 'Justification is required', fix: 'Write why the items are needed in the Justification box.' },
      { message: 'At least one item is required', fix: 'Click Add Item and fill at least one row.' },
      { message: 'Item 1: Brand is required (or Purpose / Unit / Estimated cost)', fix: 'Every item row needs all its columns filled. The message tells you which row and which column.' },
      { message: 'Submitting for approval requires Head of Department approver.', fix: 'Select your HOD in the Approvals section before clicking Submit for Approval.' },
      { message: 'Cost center is required', fix: 'Choose the cost center this purchase is charged to.' }
    ],
    tips: [
      'You can only edit an indent while it is a Draft or after it has been rejected.',
      'Track it any time from General Module → Indents → All Indents.'
    ]
  },

  {
    id: 'cash-approval',
    title: 'Cash Approval (Advance Request)',
    module: 'General',
    summary:
      'Ask for a cash advance to an employee for a purchase or expense. After approvals, Finance issues the advance; the employee then submits the bills (evidence) to settle it.',
    menuPath: ['General Module', 'Cash Approvals', 'New request'],
    formPath: '/general/cash-approvals/create',
    keywords: ['cash approval', 'ca', 'advance', 'cash', 'petty', 'expense'],
    beforeYouStart: [
      'The employee who will receive the advance.',
      'What the money is for (purpose) and a line for each item with quantity and rate.',
      'Two approvers: a Manager and a Head of Department — both must be different people, and neither can be you.',
      'Quotations or other files for each line (optional).'
    ],
    steps: [
      {
        title: 'Open the form',
        details: ['From the left menu go to General Module → Cash Approvals → New request.']
      },
      {
        title: 'Fill the header',
        details: [
          'Choose the Company and Department.',
          'Set the Priority and the Approval date.',
          'Purpose / narration — what the advance is for.',
          'Advance to (employee) — search and select the employee who will get the cash.',
          'Cost center — pick it when the form asks for one.',
          'Notes are optional.'
        ]
      },
      {
        title: 'Add the line items',
        details: [
          'Click Add item for each line.',
          'Fill Item name (or Description / narration), Location, Unit, quantity and Rate — the Total is worked out for you.',
          'Attach files to a line if you have them.',
          'Enter a Discount if there is one; the Net Total updates.'
        ]
      },
      {
        title: 'Choose approvers and submit',
        details: [
          'In Approvals, select the Manager approver and the Head of department approver.',
          'Click Save draft to finish later, or Submit for approval to send it.'
        ]
      }
    ],
    afterSubmit: [
      'Your Manager approves, then your Head of Department.',
      'It then goes to Audit for review.',
      'Then to the CEO Secretariat and the CEO for final approval.',
      'Finance issues the advance to the employee.',
      'After buying, the employee uploads the bills / receipts as evidence so the advance can be settled.',
      'If it is returned or rejected at any step, edit it and click Resubmit — it goes back to the step that sent it back.'
    ],
    commonErrors: [
      { message: 'Advance to (employee) is required', fix: 'Search and select the employee who will receive the cash.' },
      { message: 'Purpose / narration is required', fix: 'Describe what the advance is for.' },
      { message: 'Add at least one line item with name and amount', fix: 'Click Add item and fill at least one line.' },
      { message: 'Line 1: quantity must be greater than zero', fix: 'Enter a quantity above 0 on that line.' },
      { message: 'Select Manager Approver and Head Of Department Approver before submitting', fix: 'Pick both approvers in the Approvals section.' },
      { message: 'Requester cannot be selected as Manager or HOD approver', fix: 'You cannot approve your own request — choose someone else.' },
      { message: 'Manager and HOD approvers must be different', fix: 'Choose two different people.' }
    ],
    tips: [
      'Track your requests from General Module → Cash Approvals → All requests.'
    ]
  },

  {
    id: 'store-bill',
    title: 'Store / Utility Bill',
    module: 'General',
    summary:
      'Submit a bill for payment — a vendor bill for store items, or a utility bill (electricity, gas, water, internet, etc.). After approval it goes to Audit, then the CEO, and then Finance for payment.',
    menuPath: ['General Module', 'Centralized Store', 'Create Bill'],
    formPath: '/general/centralized-store/bill/new',
    keywords: ['bill', 'utility', 'electricity', 'gas', 'water', 'internet', 'store', 'vendor', 'payment'],
    beforeYouStart: [
      'The bill itself (to attach) with its bill date, due date and amount.',
      'Who gets paid: a supplier / vendor, or an employee (for reimbursement).',
      'The company the bill is for, and the cost center.',
      'Your Manager and Head of Department approvers.'
    ],
    steps: [
      {
        title: 'Open the form',
        details: ['From the left menu go to General Module → Centralized Store → Create Bill.']
      },
      {
        title: 'Choose who gets paid',
        details: [
          'For a store bill, keep "Use Centralized Store (vendor + line items)" on.',
          'Payee type — Vendor or Employee — then select the Supplier / Vendor or the Employee.',
          'If the vendor is not in the list, add it from the vendor option on the form (Vendor name, Contact person, Phone, Email).'
        ]
      },
      {
        title: 'Company and department',
        details: [
          'Select the Company first — every item on the bill is for that company.',
          'Choose the Department.'
        ]
      },
      {
        title: 'Add the items',
        details: [
          'Select the Category and Sub Category, pick the Item, then click Add Item.',
          'On each row enter the Amount and Due Date, and select a Cost center.',
          'For utility lines also fill Amount after Due Date (it does not change the bill amount).',
          'Add a Narration describing the bill.'
        ]
      },
      {
        title: 'Choose approvers and submit',
        details: [
          'Select the Manager Approver and Head Of Department Approver.',
          'If needed, tick Require Sr Manager approval / Require AVP Taj approval and pick that person.',
          'Click Save Draft to finish later, or Submit for Approval to send it.'
        ]
      },
      {
        title: 'If you see "Possible duplicate bill"',
        details: [
          'The system found a similar bill already entered. If yours really is a different bill, say why (e.g. "separate invoice for October") and continue.'
        ]
      }
    ],
    afterSubmit: [
      'Your selected approvers approve it in order (Manager, then Head of Department, then Sr Manager / AVP if you ticked them).',
      'It then goes to Audit for review (Pre-Audit, then the Audit Director).',
      'After the Audit Director it goes to the CEO Dashboard. When the CEO approves, it goes to Finance for payment.',
      'If Audit or the CEO returns it for correction, edit it and use Resend to Pre-Audit. You cannot edit it while it is with Audit or the CEO.'
    ],
    commonErrors: [
      { message: 'Select the company first — every item on the bill is for that company.', fix: 'Choose the Company before adding items.' },
      { message: 'Add at least one item: select category, pick item, click Add Item, and enter amount.', fix: 'Follow those four steps for at least one line.' },
      { message: 'Each line item must have a due date.', fix: 'Fill Due Date on every row.' },
      { message: 'Select a cost center on every item row', fix: 'Every row needs its own cost center.' },
      { message: 'Please select Manager Approver and Head Of Department Approver before submitting.', fix: 'Pick both approvers in the approvals section.' },
      { message: 'Each approval authority must be a different person.', fix: 'Do not pick the same person twice, and do not pick yourself.' }
    ],
    tips: [
      'See all your bills under General Module → Centralized Store → Bills.'
    ]
  },

  /* ─── Procurement & Store ──────────────────────────────────────────────── */
  {
    id: 'purchase-order',
    title: 'Purchase Order (PO)',
    module: 'Procurement',
    summary:
      'Order items from a vendor against an approved indent. A PO is made from the finalized quotation, goes through Audit, the CEO and Finance, and is then sent to Store to receive the goods.',
    menuPath: ['Procurement Module', 'Quotations'],
    formPath: '/procurement/quotations',
    keywords: ['po', 'purchase order', 'order', 'vendor', 'quotation', 'comparative', 'split po', 'procurement'],
    beforeYouStart: [
      'An approved indent (requisition) assigned to you in Procurement.',
      'Quotations from vendors entered against that requisition, and the Comparative Statement done.',
      'The cost center the purchase is charged to.',
      'Any files to attach (vendor quotation, specs).'
    ],
    steps: [
      {
        title: 'Finalize the winning quotation',
        details: [
          'Go to Procurement Module → Quotations and find the requisition.',
          'Finalize the quotation you are buying from. Only one quotation per requisition can be finalized or shortlisted at a time.'
        ]
      },
      {
        title: 'Click Create PO',
        details: [
          'On the finalized quotation, click the Create PO button. The Purchase Order form opens already filled from the quotation and comparative statement.',
          'Buying different items from different vendors? Assign vendors in the Comparative Statement, then use Create Split POs on the Quotations page — one PO is made per vendor.'
        ]
      },
      {
        title: 'Check the order details',
        details: [
          'Vendor, Company and Priority. Keep Status as Draft.',
          'Order Date, Expected Delivery Date and Delivery Address.',
          'Cost center — required.'
        ]
      },
      {
        title: 'Check the items and totals',
        details: [
          'Each line: Description, Quantity, Unit, Unit Price, Tax % and Discount.',
          'Shipping Cost, Order Discount, Payment Terms and Notes.',
          'Attach files if needed. Check the Approval authorities (filled from the comparative statement).'
        ]
      },
      {
        title: 'Save, then send to Audit',
        details: [
          'Click Create Purchase Order — it is saved as a Draft.',
          'In the Purchase Orders list, click the Send to Audit button on that PO to start approvals.'
        ]
      },
      {
        title: 'After approval: send to Store',
        details: [
          'When the PO shows Approved, click Send to Store so Store can receive the goods (GRN).'
        ]
      }
    ],
    afterSubmit: [
      'Audit reviews it (Pending Audit), then the Audit Director.',
      'It goes to the CEO Secretariat (Send to CEO Office), who forward it to the CEO.',
      'After the CEO approves: for Full Advance or Partial Advance terms, Finance enters the vendor advance, three finance authorities sign it and the voucher is marked signed (Vendor Advance, Advance history tab, "Mark as signed"); the PO then becomes Approved by itself. For Partial Advance this is the agreed advance written on the PO. With no advance, the PO is Approved straight away.',
      'You send it to Store; Store receives the goods and makes the GRN.',
      'If it is returned (from Audit, CEO Secretariat or Finance), correct it and click Send to Audit again. If it is rejected, use Release for re-sourcing to reopen the comparative statement and quotation, or create a new PO that replaces it.'
    ],
    commonErrors: [
      { message: 'Cannot create Purchase Order: Please add at least one item with a valid description and quantity.', fix: 'Every PO needs at least one line with a description and a quantity above 0.' },
      { message: 'Cost center is required', fix: 'Choose the cost center the purchase is charged to.' },
      { message: 'Cannot finalize: Quotation … is currently shortlisted for this requisition.', fix: 'Another quotation is already finalized or shortlisted for this requisition. Change that one back first.' },
      { message: 'Justification is required to replace a rejected purchase order.', fix: 'When making a new PO in place of a rejected one, explain why in Justification.' }
    ],
    tips: [
      'Track POs from Procurement Module → Purchase Orders. The Status column shows exactly where each PO is.',
      'A PO cannot be edited while it is with Audit, the CEO office or Finance — wait until it is returned.'
    ]
  },

  {
    id: 'grn',
    title: 'Goods Received Note (GRN)',
    module: 'Store',
    summary:
      'Record goods received from a vendor against a Purchase Order. Submitting the GRN adds the items to stock and sends it to Procurement for billing.',
    menuPath: ['Procurement Module', 'Store', 'Goods Received Notes (GRN)'],
    formPath: '/procurement/store/goods-receive',
    keywords: ['grn', 'goods received', 'receive', 'store', 'stock', 'delivery', 'gate pass', 'delivery challan'],
    beforeYouStart: [
      'The PO must have been sent to Store (status Sent to Store, GRN Created or Partially Received).',
      'The vendor\'s delivery challan / gate pass, and the quantities that actually arrived.',
      'For a full-advance PO: a delivery challan that has passed QA (Store → Delivery Challans, then DC Quality Check).',
      'Photos or scanned documents to attach (optional, up to 10 files).'
    ],
    steps: [
      {
        title: 'Open the GRN screen',
        details: [
          'Go to Procurement Module → Store → Goods Received Notes (GRN) and click Create GRN.',
          'Or use Create GRN on the PO from the Store Dashboard — the form opens with that PO filled in.'
        ]
      },
      {
        title: 'Pick the PO',
        details: [
          'Select the Purchase Order — the supplier, P.O No. and items fill in.',
          'If the PO was paid fully in advance, also pick the Delivery challan (QA passed).'
        ]
      },
      {
        title: 'Fill the header',
        details: [
          'Project and Store (where the goods are kept) are required.',
          'Check Date and Narration; enter the Gate Pass No.'
        ]
      },
      {
        title: 'Enter what actually arrived',
        details: [
          'Tick each item received and enter the Quantity received. Each row shows the PO quantity and how much is still left on the PO.',
          'If only part came, enter only that — the rest can be received on a later GRN.',
          'Add Service / Packing / Loading Charges or a Total Discount if they apply, and an Observation if something was wrong.'
        ]
      },
      {
        title: 'Save as draft',
        details: [
          'Attach the challan / photos and click Save as Draft. Nothing is added to stock yet.'
        ]
      },
      {
        title: 'Submit from the GRN list',
        details: [
          'Check the draft, then click Submit on it in the GRN list and confirm.',
          'Submitting adds the items to inventory and updates the received quantity on the PO.'
        ]
      }
    ],
    afterSubmit: [
      'Stock is updated and the PO shows Partially Received or Received.',
      'The GRN goes to Procurement → GRN\'s & Bills, where the vendor bill is made from it.',
      'The bill then goes to Audit and Finance for payment.',
      'If GRN\'s & Bills rejects it, the stock is reversed and it comes back to Store marked "Rejected — correct & resubmit". Correct it, save, and Resubmit from the GRN list.'
    ],
    commonErrors: [
      { message: 'Please select a project', fix: 'Choose the project the goods are for.' },
      { message: 'Please select the receiving store', fix: 'Choose the Store where the goods are kept.' },
      { message: 'Select a QA-passed delivery challan for this full-advance PO (Store → Delivery challans).', fix: 'This PO was paid in advance, so its delivery challan must pass QA first. Do the challan and its quality check, then pick it here.' },
      { message: 'Select at least one item and set quantity received', fix: 'Tick at least one item and enter how many arrived.' },
      { message: 'Maximum 10 attachments allowed', fix: 'Attach 10 files or fewer — combine pages into one PDF if needed.' }
    ],
    tips: [
      'A Draft GRN can be edited or deleted; a submitted one cannot.',
      'Don\'t see your PO in the list? It has not been sent to Store yet — ask Procurement to click Send to Store.'
    ]
  },

  /* ─── Project Management ───────────────────────────────────────────────── */
  {
    id: 'project-budget',
    title: 'Project Budget',
    module: 'Project Management',
    summary:
      'Set the budget of a main project, split across its sub projects. Until the budget is approved, no sublet contracts can be made in its sub projects.',
    menuPath: ['General Module', 'Project Management', 'Projects'],
    formPath: '/general/project-management/projects',
    keywords: ['budget', 'project budget', 'sub project', 'approval', 'revise budget', 'project management'],
    beforeYouStart: [
      'The sub projects must already be created — the budget is split among them.',
      'The amount for each sub project, and anything already spent before the project came into the ERP.',
      'Who must approve it, in order (e.g. Director, CEO).'
    ],
    steps: [
      {
        title: 'Open the project\'s Budget tab',
        details: ['Go to General Module → Project Management → Projects, open the main project and click the Budget tab.']
      },
      {
        title: '1. Purpose and scope',
        details: ['Write what will be built and why — at least a full sentence. Approvers read this first.']
      },
      {
        title: '2. Budget by sub project',
        details: [
          'Enter the amount for each sub project, and a short line on what it covers.',
          'Already utilized — money spent before the ERP. It counts in the total but cannot be used for new contracts.'
        ]
      },
      {
        title: '3. Assumptions and remarks (optional)',
        details: ['e.g. rates basis, contingency, what is excluded.']
      },
      {
        title: 'Approvers',
        details: [
          'Click Add approver for each person, give their Role on the document and pick the Person. Each approves after the one above.',
          'Audit (Initial Audit, then Audit Director) always checks the budget first — you don\'t need to add them.'
        ]
      },
      {
        title: 'Preview and send',
        details: [
          'Click Preview document to see what the approvers will see.',
          'Click Save draft to finish later, or Send for approval.'
        ]
      }
    ],
    afterSubmit: [
      'Audit checks it first (Initial Audit, then Audit Director).',
      'Then each approver approves in the order you set — they act on it from Project Management → Budget Approvals.',
      'On the last approval the budget is in force and each sub project gets its share.',
      'If an approver rejects it, it comes back to the project team and must be approved again from the start.',
      'To change an approved budget, use Revise budget. The old budget stays in force until the revision is approved.'
    ],
    commonErrors: [
      { message: 'Create the sub projects first — the budget is split among them.', fix: 'Add the sub projects to the main project, then come back to the Budget tab.' },
      { message: 'To send it, add: purpose and scope', fix: 'Write a fuller Purpose and scope (at least 10 characters).' },
      { message: 'To send it, add: budget for at least one sub project', fix: 'Enter an amount above 0 for at least one sub project.' },
      { message: 'To send it, add: a person for every approver', fix: 'Every approver row needs a Person selected — or remove the empty row.' }
    ],
    tips: [
      'Sub projects can only make sublet contracts inside their approved share of the budget.'
    ]
  },

  {
    id: 'check-request',
    title: 'Check Request (Subcontractor Work Claim)',
    module: 'Project Management',
    summary:
      'Claim work a subcontractor has finished on a sub project so it can be physically inspected and verified. A Verified Check Request is required before the subcontractor can be paid through an IPC.',
    menuPath: ['General Module', 'Project Management', 'Projects'],
    formPath: '/general/project-management/projects',
    keywords: ['check request', 'claim', 'subcontractor', 'inspection', 'verify', 'boq', 'slab', 'wbs', 'sublet'],
    beforeYouStart: [
      'The subcontractor must have an active Sublet Contract on this sub project.',
      'What work was done: the slab (stage) or the BOQ quantities, the WBS activity, and which units it was done on.',
      'At least one supporting document — measurement sheet, photos or the contractor\'s bill.'
    ],
    steps: [
      {
        title: 'Open the sub project',
        details: ['Go to General Module → Project Management → Projects, open the sub project and click the Check Requests tab.']
      },
      {
        title: 'Start a new request',
        details: [
          'Click New Check Request and give it a Title.',
          'Select the Subcontractor — only those with an active sublet contract here are listed. If none appear, go to Sublet Contracts first.'
        ]
      },
      {
        title: 'Say what is being claimed',
        details: [
          'Slab-wise contract: select the Slab (stage), the WBS activity and the units the stage is claimed for.',
          'BOQ-wise contract: select the WBS activity, the units, then enter the Claimed Qty on each BOQ line.'
        ]
      },
      {
        title: 'Attach proof and save',
        details: [
          'Attach the supporting documents (at least one) and add Notes if needed.',
          'Save — it stays a Draft until you submit it.'
        ]
      },
      {
        title: 'Submit for inspection',
        details: ['In the list, click Submit on the request.']
      }
    ],
    afterSubmit: [
      'An inspection report is created on the request. Every inspector checks the work on site and signs it.',
      'When all have signed, the request becomes Verified (with the verified quantities).',
      'Then a Subcontractor IPC can be raised from it in the Invoices tab — see the "Subcontractor IPC" guide.',
      'If it is rejected, the reason is shown; correct it and submit again.'
    ],
    commonErrors: [
      { message: 'Title is required', fix: 'Give the request a short title.' },
      { message: 'Select the subcontractor this check request is for', fix: 'Pick the subcontractor. If the list is empty, the subcontractor has no active Sublet Contract here.' },
      { message: 'Attach at least one supporting document (measurement sheet, photos or the contractor’s bill)', fix: 'Upload at least one proof document.' },
      { message: 'Select the slab (stage) being claimed', fix: 'For a slab-wise contract, choose which stage is finished.' },
      { message: 'Select the WBS activity this check request is for', fix: 'Choose the WBS activity the work belongs to.' },
      { message: 'Select at least one BOQ line with claimed quantity', fix: 'Enter a claimed quantity on at least one BOQ line.' },
      { message: '… is too much — BOQ quantity …, up to … allowed with the 5% margin', fix: 'Work may go up to 5% over an item\'s BOQ quantity, counting all its check requests together. Reduce the quantity to the limit shown.' }
    ],
    tips: [
      'Order of work: Check Request → inspection → Verified → IPC. There is no way to pay a subcontractor for work without a Verified Check Request.'
    ]
  },

  {
    id: 'subcontractor-ipc',
    title: 'Subcontractor IPC (Running Bill)',
    module: 'Project Management',
    summary:
      'Bill a subcontractor\'s verified work for payment (Interim Payment Certificate / RA bill), with retention, advance recovery and tax deducted. Goes through Audit and the CEO before Finance pays it.',
    menuPath: ['General Module', 'Project Management', 'Projects'],
    formPath: '/general/project-management/projects',
    keywords: ['ipc', 'interim payment', 'ra bill', 'running bill', 'subcontractor', 'contractor payment', 'retention', 'advance', 'wht'],
    beforeYouStart: [
      'A Verified Check Request for the work being billed (see the "Check Request" guide).',
      'The retention %, any advance to recover, and the WHT tax % for this subcontractor.'
    ],
    steps: [
      {
        title: 'Open the sub project\'s Invoices tab',
        details: ['Go to General Module → Project Management → Projects, open the sub project and click the Invoices tab.']
      },
      {
        title: 'Create the bill',
        details: [
          'Click Create Bill / IPC.',
          'Billing Category / Mode: choose Subcontractor IPC (RA Bill against BOQ).'
        ]
      },
      {
        title: 'Pick the verified work',
        details: [
          'Select the Verified Check Request — the subcontractor and the verified, not-yet-billed quantities load.',
          'In Bill now, enter how much of each line to bill (up to the verified, unbilled quantity).'
        ]
      },
      {
        title: 'Deductions',
        details: [
          'Set Retention Money (%), Advance Recovery (PKR) and WHT Tax (%). WHT is cut on the amount left after retention and advance.',
          'Check the Net Amount Payable to Subcontractor.'
        ]
      },
      {
        title: 'Approver, dates and notes, then save',
        details: ['Select the Approver (e.g. the project manager) who signs before Pre-Audit. You cannot choose yourself.', 'Set Issue Date and Due Date, add Description / Bill Notes, and save. It is a Draft until submitted.']
      },
      {
        title: 'Submit for approval',
        details: [
          'In the list, click Submit for approval, check the approver and click Submit.',
          'After submitting it cannot be edited unless it is rejected.'
        ]
      }
    ],
    afterSubmit: [
      'The approver gets an alert and signs it in Project Management → Approvals → Waiting for me.',
      'Pre-Audit reviews it, then the Audit Director.',
      'Then the CEO Secretariat forwards it to the CEO.',
      'It reaches Finance for payment only after the CEO approves.',
      'If rejected, answer the observations, make the changes and click Resubmit — it goes back to the desk that rejected it.',
      'Cancelling an IPC frees the verified work so it can be billed again.'
    ],
    commonErrors: [
      { message: 'Select a Verified Check Request first. IPC cannot be created without it.', fix: 'Pick a Verified Check Request. If none appears, the work has not been verified yet.' },
      { message: 'Enter billable quantities from the Check Request.', fix: 'Enter a quantity in Bill now on at least one line.' },
      { message: 'Quantity for "…" is more than the verified unbilled …', fix: 'You can only bill up to what was verified and not billed already. Lower the quantity.' },
      { message: 'Deductions are more than the gross bill', fix: 'Retention, advance recovery and tax together can\'t be more than the bill. Check the amounts.' }
    ],
    tips: [
      'To pay a mobilisation advance or release held retention, use the Advance and Release Retention buttons in the same Invoices tab.',
      'The summary at the top of the Invoices tab shows each subcontractor\'s retention held and advance outstanding.'
    ]
  },

  {
    id: 'sublet-contract',
    title: 'Sublet Contract',
    module: 'Project Management',
    summary:
      'Give part of a sub project\'s work to a subcontractor at agreed rates — BOQ-wise (by measured quantities) or slab-wise (by stages). Check Requests and IPCs can only be made against an active sublet contract.',
    menuPath: ['General Module', 'Project Management', 'Projects'],
    formPath: '/general/project-management/projects',
    keywords: ['sublet', 'contract', 'subcontractor', 'boq', 'slab', 'barter', 'property', 'project management'],
    beforeYouStart: [
      'The main project\'s budget must be approved, with a share for this sub project (see the "Project Budget" guide).',
      'The subcontractor, the start and end dates, and the agreed rates.',
      'BOQ-wise: the BOQ lines and quantities being sublet. Slab-wise: the stages (slabs) with their percentages, and the units covered.',
      'If the project pays partly or fully in property (barter): the property share %.'
    ],
    steps: [
      {
        title: 'Open the sub project\'s Sublet Contracts tab',
        details: ['Go to General Module → Project Management → Projects, open the sub project and click the Sublet Contracts tab.']
      },
      {
        title: 'Start a new contract',
        details: [
          'Click New Sublet Contract. If the button is greyed out, hover over it — it tells you why (usually the budget is not approved yet).',
          'Choose BOQ Wise or Slab Wise (Percentage).'
        ]
      },
      {
        title: 'Contract details',
        details: [
          'Check Main Project, Sub Project, Sector / Block and Society.',
          'Enter the Title and select the Subcontractor.',
          'Set Start Date and End Date, and any Notes.'
        ]
      },
      {
        title: 'What is being sublet',
        details: [
          'BOQ Wise: tick the BOQ lines and enter the Sublet Qty and rate on each.',
          'Slab Wise: select the units, enter the Contract Value (PKR) (or rate per unit), then add the slabs — pick them from Slab Templates or type them. Every slab needs a name and the percentages must add up to 100%.',
          'Mixed payment projects: enter the Property share (%) — the rest is paid in cash.'
        ]
      },
      {
        title: 'Save',
        details: [
          'Save Draft to finish later, or Save & Activate when it is final.',
          'A Draft contract can also be activated later with the Activate button in the list.'
        ]
      }
    ],
    afterSubmit: [
      'Once Active, the subcontractor appears when you raise a Check Request on this sub project.',
      'Their verified work is then billed through Subcontractor IPCs.',
      'When the work is finished, use Mark Completed. Cancel shows the settlement at cancellation.',
      'For barter / mixed contracts, use the "Properties given in exchange" button to record the properties handed over.'
    ],
    commonErrors: [
      { message: 'The Main Project budget is not approved yet', fix: 'Get the main project\'s budget approved first (Budget tab of the main project).' },
      { message: 'This sub project is not in the approved budget yet — add it with a budget revision', fix: 'Revise the main project budget to give this sub project a share, and get it approved.' },
      { message: 'Subcontractor is required', fix: 'Select the subcontractor.' },
      { message: 'Slab percentages must total 100%', fix: 'Adjust the slab percentages so they add up to exactly 100.' },
      { message: 'Select at least one BOQ line with quantity to sublet', fix: 'Tick at least one BOQ line and enter its sublet quantity.' },
      { message: 'Enter the property share — between 1% and 99%', fix: 'For a mixed (cash + property) contract, enter the property part as a percentage.' }
    ],
    tips: [
      'A sub project can only sublet work within its approved share of the budget — the strip at the top of the tab shows how much is left.'
    ]
  },

  {
    id: 'delivery-challan',
    title: 'Delivery Challan & QA Check (full-advance POs)',
    module: 'Store',
    summary:
      'When a PO was paid fully in advance, goods are first recorded on a delivery challan and checked by QA. Only a challan that passes QA can be used to make the GRN.',
    menuPath: ['Procurement Module', 'Store', 'Delivery Challans'],
    formPath: '/procurement/store/delivery-challans',
    keywords: ['delivery challan', 'dc', 'qa', 'quality check', 'full advance', 'gate pass', 'store'],
    beforeYouStart: [
      'A full-advance PO that has reached Store (its payment terms are full advance).',
      'The vendor\'s delivery challan and the quantity of each item that arrived.'
    ],
    steps: [
      {
        title: 'Record the challan',
        details: [
          'Go to Procurement Module → Store → Delivery Challans and click New delivery challan.',
          'Select the Purchase order. Only full-advance POs that are still open for new challans are listed.',
          'Enter the Vendor DC reference (optional).'
        ]
      },
      {
        title: 'Enter quantities and create',
        details: [
          'Under Quantities per PO line, enter the Qty on DC for each item that arrived.',
          'Click Create. A challan number and a gate pass number are given, and it waits for QA (QA pending).'
        ]
      },
      {
        title: 'QA checks the goods',
        details: [
          'QA goes to Procurement Module → Store → DC Quality Check (Pending QA tab).',
          'Click QA decision on the challan, choose Pass QA or Fail QA, write Remarks, and Submit.'
        ]
      },
      {
        title: 'Make the GRN',
        details: [
          'Create the GRN as usual (see the "GRN" guide) and pick this challan in "Delivery challan (QA passed)".'
        ]
      }
    ],
    afterSubmit: [
      'Passed: the challan can now be used on a GRN, which adds the goods to stock.',
      'Failed: the goods are not accepted. Sort it out with the vendor; a new challan is needed for the replacement delivery.'
    ],
    commonErrors: [
      { message: 'Select a purchase order', fix: 'Choose the PO this delivery is for.' },
      { message: 'Enter quantity on at least one line', fix: 'Enter the delivered quantity for at least one item.' },
      { message: 'Delivery challans are only for full-advance POs (check payment terms)', fix: 'This PO is not full-advance. Skip the challan and make the GRN directly.' }
    ],
    tips: [
      'Normal (not full-advance) POs don\'t need a delivery challan — go straight to the GRN.'
    ]
  },

  {
    id: 'store-issue-note',
    title: 'Store Issue Note (SIN)',
    module: 'Store',
    summary:
      'Issue items out of the store — to a department or project for internal use, or to a customer as a sale. Creating the SIN takes the items out of stock straight away.',
    menuPath: ['Procurement Module', 'Store', 'Store Issue Notes (SIN)'],
    formPath: '/procurement/store/goods-issue',
    keywords: ['sin', 'store issue', 'issue', 'stock out', 'material issue', 'store', 'customer sale'],
    beforeYouStart: [
      'Which store the items come from, and the items with quantities.',
      'Who it is for: department / project (internal use) or a customer (sale).',
      'If the material is used on a construction site: the project, sub-project and budget category it is charged to.'
    ],
    steps: [
      {
        title: 'Open the form',
        details: ['Go to Procurement Module → Store → Store Issue Notes (SIN) and click Create Store Issue Note.']
      },
      {
        title: 'Choose the issue type',
        details: [
          'Project (internal use) — for your own departments / projects.',
          'Customer (sale) — then select the Customer (customers come from Finance → Customers).'
        ]
      },
      {
        title: 'Fill the details',
        details: [
          'Select the Company, Project (or "Issue Stock From Project" for a sale) and the Store.',
          'Fill Cost Center, Required For, Justification, Department, Requested By, EPR No. and Purpose as needed.',
          'Optionally link the Reference Indent, PO or GRN.'
        ]
      },
      {
        title: 'Used on a construction site?',
        details: [
          'Turn on "Used on a construction sub-project" and choose the project, sub-project and budget category, so the cost lands on that project.'
        ]
      },
      {
        title: 'Add the items',
        details: [
          'Use Inventory Search or Scan Item Barcode, or click Add Item.',
          'For each line pick the Item, enter Qty Issued (not more than Available) and the Issue From Location.'
        ]
      },
      {
        title: 'Create',
        details: [
          'Add Notes if needed and click Create Store Issue Note. Stock is reduced immediately.'
        ]
      }
    ],
    afterSubmit: [
      'The items are taken out of stock at once and the SIN can be printed.',
      'If items come back unused, use the Return items to store button on that SIN (Store Returns).',
      'A wrong SIN can be cancelled with Cancel SIN (reverse all), which puts the stock back.'
    ],
    commonErrors: [
      { message: 'Please select the company', fix: 'Choose the company whose stock is being issued.' },
      { message: 'Please select the store', fix: 'Choose the store the items come from.' },
      { message: 'Please select the customer', fix: 'For a Customer (sale) issue, pick the customer.' },
      { message: 'Select the construction project, sub-project and budget category, or turn off "Used on a construction sub-project"', fix: 'Fill all three, or switch the option off if the material is not for a site.' }
    ],
    tips: [
      'There is no draft for a SIN — check the quantities before clicking Create.'
    ]
  },

  {
    id: 'vendor-bill-from-grn',
    title: 'Vendor Bill from GRN',
    module: 'Procurement',
    summary:
      'Turn received goods (GRNs) into the vendor\'s bill for payment. The bill goes to the Procurement approval authority, then Audit, then Finance.',
    menuPath: ['Procurement Module', "GRN's & Bills"],
    formPath: '/procurement/vendor-bills',
    keywords: ['vendor bill', 'bill', 'grn', 'invoice', 'supplier', 'payment', 'billing', 'procurement'],
    beforeYouStart: [
      'Submitted GRNs for the vendor (they show under Unbilled GRNs).',
      'The vendor\'s invoice — number, date and a copy to attach.',
      'The Approval Authority (Manager Procurement) who will approve the bill.'
    ],
    steps: [
      {
        title: 'Open GRN\'s & Bills',
        details: ['Go to Procurement Module → GRN\'s & Bills. Stay on the Unbilled GRNs tab.']
      },
      {
        title: 'Pick the vendor and GRNs',
        details: [
          'Select the Supplier/Vendor — their unbilled GRNs are listed.',
          'Tick the GRNs this invoice covers. Check the Amount on each (it can be part of the remaining amount).',
          'Something wrong with a GRN? Open it with the eye button and reject it with an observation — it goes back to Store.'
        ]
      },
      {
        title: 'Bill details',
        details: [
          'Set Bill Date and Terms, and enter the Vendor Bill No. (the vendor\'s invoice number).',
          'Select the Approval Authority (Manager Procurement).',
          'Add Notes and attach the vendor\'s invoice.'
        ]
      },
      {
        title: 'Create',
        details: ['Click Create Bill. It moves to the Created Vendor Bills tab and goes to the approval authority.']
      }
    ],
    afterSubmit: [
      'The approval authority approves it (it then goes to Audit) or rejects it back to you.',
      'Audit reviews it; then Finance pays the vendor.',
      'If Audit rejects it, open it from Created Vendor Bills, fix it, say "What did you correct?" and click Resubmit.',
      'Deleting a bill puts its amount back on the GRNs, which show again under Unbilled GRNs. Stock is not changed.'
    ],
    commonErrors: [
      { message: 'Select vendor and at least one GRN', fix: 'Choose the vendor and tick at least one GRN.' },
      { message: 'Select the approval authority (a Procurement department user) for this bill', fix: 'Pick the Manager Procurement who approves this bill.' }
    ],
    tips: [
      'The Created Vendor Bills tab shows how many bills are awaiting your approval or were rejected.',
      'A GRN not in the list? It is still a Draft (submit it in Store) or already fully billed.'
    ]
  },

  /* ─── HR ───────────────────────────────────────────────────────────────── */
  {
    id: 'leave-request',
    title: 'Leave Request',
    module: 'HR',
    summary:
      'Record an employee\'s leave. It is added as pending and becomes final when approved in Leave Approval. Leave taken beyond the balance is deducted from payroll.',
    menuPath: ['HR Module', 'Leave Management', 'All Leaves'],
    formPath: '/hr/leaves',
    keywords: ['leave', 'annual', 'sick', 'casual', 'medical', 'holiday', 'absence', 'hr'],
    beforeYouStart: [
      'The employee, the leave type and the dates.',
      'The reason, and who takes over the work (handover).'
    ],
    steps: [
      {
        title: 'Open Leave Management',
        details: ['Go to HR Module → Leave Management → All Leaves and click Add Leave Request.']
      },
      {
        title: 'Employee and leave type',
        details: [
          'Select the Employee — their leave balances (annual, sick / medical, casual) show.',
          'Select the Leave Type.'
        ]
      },
      {
        title: 'Dates',
        details: [
          'Set Start Date and End Date; Total Days is worked out (you can adjust it, e.g. for a half day).',
          'Under Total Days you see "Available: X days". If the leave is more than that, the extra days are shown as Advance and will be deducted from payroll.'
        ]
      },
      {
        title: 'Reason and handover',
        details: [
          'Write the Reason and the Work Handover.',
          'Click Add Leave Request.'
        ]
      }
    ],
    afterSubmit: [
      'The request is saved as pending.',
      'It is approved or rejected from HR Module → Leave Management → Leave Approval.',
      'Once approved, the days are taken from the employee\'s balance and show in the Leave Calendar.'
    ],
    commonErrors: [
      { message: 'This leave request overlaps with an existing approved leave. Please choose different dates.', fix: 'The employee already has approved leave on some of these dates. Change the dates.' }
    ],
    tips: [
      'The Add Leave Request button stays grey until Employee, Leave Type, Start Date, Total Days and Reason are filled.'
    ]
  },

  {
    id: 'loan-application',
    title: 'Employee Loan Application',
    module: 'HR',
    summary:
      'Apply for a loan for an employee, repaid in monthly instalments (EMI) taken from salary. Also used to bring in a loan that was already running before the ERP.',
    menuPath: ['HR Module', 'Loan Management'],
    formPath: '/hr/loans/new',
    keywords: ['loan', 'advance', 'emi', 'installment', 'instalment', 'salary deduction', 'guarantor', 'hr'],
    beforeYouStart: [
      'The employee, loan type, purpose and amount (at least PKR 1,000).',
      'The term in months (1–120) and the month salary deduction should start.',
      'Guarantor details and documents: employee ID card, last 3 months\' salary slips, bank statement, guarantor ID card, purpose documents (each file up to 10 MB).'
    ],
    steps: [
      {
        title: 'Open the form',
        details: [
          'Go to HR Module → Loan Management and click New Loan Application.',
          'Or open the employee\'s profile and click Add Loan — the employee is filled in.'
        ]
      },
      {
        title: 'Step 1 — Basic Information',
        details: ['Select the Employee, Loan Type and write the Loan Purpose. Click Next.']
      },
      {
        title: 'Step 2 — Loan Details',
        details: [
          'Enter Loan Amount (PKR), Interest Rate (%) and Loan Term (Months).',
          'Choose the Deduction Start Month. The Monthly EMI is worked out; the last month may differ slightly — it is shown. Tick Custom EMI to set your own.',
          'Loan already running outside the system? Switch to Ongoing and enter the Loan Start Date and EMIs Already Paid.',
          'Keep "Enable salary deduction for loan repayment" on so payroll takes the EMI.',
          'Add Collateral Description / Value if there is any. Click Next.'
        ]
      },
      {
        title: 'Step 3 — Guarantor & Documents',
        details: [
          'Fill Guarantor Name, Relationship, Phone Number and ID Card Number.',
          'Attach the documents, then click Submit Application.'
        ]
      }
    ],
    afterSubmit: [
      'The application is Pending until it is approved (or rejected) in Loan Management.',
      'After approval it is disbursed to the employee.',
      'From the deduction start month, the EMI is taken from salary in payroll until the loan is repaid.'
    ],
    commonErrors: [
      { message: 'Loan purpose is required', fix: 'Write what the loan is for.' },
      { message: 'Loan amount must be at least 1,000 PKR', fix: 'Enter PKR 1,000 or more.' },
      { message: 'Loan term must be between 1 and 120 months', fix: 'Enter a term from 1 to 120 months.' },
      { message: 'Choose the month payroll deduction starts', fix: 'Pick the Deduction Start Month.' },
      { message: 'Start date is required for ongoing loans', fix: 'For an Ongoing loan, enter when it originally started.' },
      { message: 'Enter how many EMIs are already paid (0 if none)', fix: 'For an Ongoing loan, enter the number of instalments already paid.' }
    ],
    tips: [
      'Wrong amount after submitting? Open the loan and use Update Application while it is still Pending.'
    ]
  }
];

export const HELP_MODULES = [...new Set(HELP_GUIDES.map((g) => g.module))];

export const findHelpGuide = (id) => HELP_GUIDES.find((g) => g.id === id) || null;
