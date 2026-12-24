/**
 * Audit → Annual Plan: which audits are done in a financial year, by whom and when.
 * Draft → sent for approval → approved. An approved plan is locked; the Audit Director or CEO can open it again with a reason.
 * An audit of the plan starts only after it was approved, and one changed later has to be approved again.
 */
const mongoose = require('mongoose');
const Plan = require('../models/audit/AuditPlan');
const Audit = require('../models/audit/Audit');
const User = require('../models/User');
const Department = require('../models/hr/Department');
const { AUDIT_TYPES, AUDIT_MODULES, RISK_LEVELS } = require('./auditTypes');
const { fyStartYearOf, fyLabel } = require('./fiscalYear');
const { pkParts } = require('./pakistanDay');
const { canPlanAudits } = require('../middleware/auditPlanAccess');
const { refuse, words, longText, isId, isoDay, line, readDay, readReason, changesOf, nameOf } = require('./tajSocietyCommon');

const PERSON = 'firstName lastName email';
const LABELS = { title: 'Title', auditType: 'Type', module: 'Area', department: 'Department', leadAuditor: 'Lead auditor', plannedStartDate: 'Start', plannedEndDate: 'End', riskLevel: 'Risk', description: 'Scope' };

/** The Pakistan calendar day as UTC midnight, as the planned dates are kept */
const today = () => { const { y, m, d } = pkParts(); return new Date(Date.UTC(y, m, d)); };
const thisYear = () => fyStartYearOf(new Date(today().getTime() + 12 * 36e5));
const yearDays = (year) => ({ from: `${year}-07-01`, to: `${year + 1}-06-30` });
const quarterOf = (d) => Math.floor(((new Date(d).getUTCMonth() + 6) % 12) / 3) + 1; // 1 = July to September
const isLate = (a) => !['completed', 'cancelled'].includes(a.status) && a.plannedEndDate < today();

/** May this audit of a plan start? */
const isApproved = (audit, plan) => plan.status === 'approved' || Boolean(plan.approvedAt && audit.planChangedAt && audit.planChangedAt <= plan.approvedAt);
/** Why an audit cannot start yet, or '' */
const whyNotYet = async (audit) => {
  if (!audit.plan) return '';
  const plan = await Plan.findById(audit.plan).lean();
  return plan && !isApproved(audit, plan) ? `The annual plan ${fyLabel(plan.year)} is not approved yet` : '';
};

const readYear = (v) => {
  const year = Number(v);
  if (!Number.isInteger(year) || year < 2020 || year > thisYear() + 2) throw refuse(400, 'Choose the year');
  return year;
};

const view = async (yearAsked, user) => {
  const year = yearAsked ? readYear(yearAsked) : thisYear();
  const [plan, plans] = await Promise.all([Plan.findOne({ year }).lean(), Plan.find().select('year status').lean()]);
  const audits = plan ? await Audit.find({ plan: plan._id, isActive: true }).select('auditNumber title description auditType module department leadAuditor plannedStartDate plannedEndDate riskLevel status progress totalFindings planChangedAt')
    .populate('department', 'name').populate('leadAuditor', PERSON).sort({ plannedStartDate: 1, plannedEndDate: 1, auditNumber: 1 }).lean() : [];
  const years = [...new Set([thisYear() + 1, thisYear(), year, ...plans.map((p) => p.year)])].sort((a, b) => b - a)
    .map((y) => ({ year: y, label: fyLabel(y), status: plans.find((p) => p.year === y)?.status || null }));
  const can = (action) => canPlanAudits(user, action);
  return {
    year, label: fyLabel(year), ...yearDays(year), years,
    plan: plan && { ...plan, id: String(plan._id), _id: undefined, __v: undefined },
    audits: audits.map((a) => ({
      ...a, id: String(a._id), _id: undefined, quarter: quarterOf(a.plannedStartDate), late: isLate(a), approved: isApproved(a, plan),
      leadAuditor: a.leadAuditor ? { _id: a.leadAuditor._id, name: nameOf(a.leadAuditor) } : null
    })),
    may: { change: can('update'), approve: can('approve'), decide: can('approve') && (isOverride(user) || String(plan?.submittedBy) !== String(user._id)) }
  };
};
const isOverride = (user) => ['super_admin', 'developer'].includes(user.role);

/** Change a plan that is still as the user saw it */
const move = async (id, status, rev, set, note, user, reason) => {
  if (!isId(id)) throw refuse(404, 'This plan does not exist');
  const saved = await Plan.findOneAndUpdate({ _id: id, status, ...(rev === undefined ? {} : { rev: Number(rev) || 0 }) },
    { $set: set, $inc: { rev: 1 }, $push: { log: { ...line(user, note), ...(reason ? { reason } : {}) } } }, { new: true }).lean();
  if (saved) return saved;
  const now = await Plan.findById(id).select('status').lean();
  if (!now) throw refuse(404, 'This plan does not exist');
  throw refuse(409, now.status === status ? 'Somebody else has just changed this plan. Load it again.' : { draft: 'The plan is a draft: it is not waiting for a decision', submitted: 'The plan is waiting for approval', approved: 'The plan is approved. It has to be opened again to change it.' }[now.status]);
};

const create = async (body, user) => {
  const year = readYear(body?.year);
  try {
    await Plan.create({ year, objective: longText(body.objective, 2000), createdBy: user._id, log: [line(user, 'Plan made')] });
  } catch (err) {
    if (err.code === 11000) throw refuse(409, `There is already a plan for ${fyLabel(year)}`);
    throw err;
  }
  return view(year, user);
};

const setObjective = async (id, body, user) => { await move(id, 'draft', body?.rev, { objective: longText(body?.objective, 2000) }, 'Purpose of the plan changed', user); };

const readAudit = async (body, plan) => {
  const title = words(body?.title, 200);
  if (title.length < 3) throw refuse(400, 'Write the title of the audit');
  if (!AUDIT_TYPES.includes(body.auditType)) throw refuse(400, 'Choose the type of audit');
  if (!AUDIT_MODULES.includes(body.module)) throw refuse(400, 'Choose the area');
  if (!RISK_LEVELS.includes(body.riskLevel)) throw refuse(400, 'Choose the risk');
  const [department, lead] = await Promise.all([
    isId(body.department) ? Department.findById(body.department).select('name').lean() : null,
    isId(body.leadAuditor) ? User.findOne({ _id: body.leadAuditor, isActive: true }).select(PERSON).lean() : null
  ]);
  if (!department) throw refuse(400, 'Choose the department');
  if (!lead) throw refuse(400, 'Choose the lead auditor');
  const start = readDay(body.plannedStartDate, 'start day');
  const end = readDay(body.plannedEndDate, 'end day');
  if (end < start) throw refuse(400, 'The end is before the start');
  const { from, to } = yearDays(plan.year);
  if (isoDay(start) < from || isoDay(end) > to) throw refuse(400, `The audit has to be inside ${fyLabel(plan.year)}: 1 July ${plan.year} to 30 June ${plan.year + 1}`);
  return {
    values: { title, description: longText(body.description), auditType: body.auditType, category: 'Annual plan', module: body.module, riskLevel: body.riskLevel, department: department._id, leadAuditor: lead._id, plannedStartDate: start, plannedEndDate: end },
    shown: { title, description: longText(body.description), auditType: body.auditType, module: body.module, riskLevel: body.riskLevel, department: department.name, leadAuditor: nameOf(lead), plannedStartDate: isoDay(start), plannedEndDate: isoDay(end) }
  };
};
const draftOf = async (id) => {
  const plan = isId(id) ? await Plan.findById(id).lean() : null;
  if (!plan) throw refuse(404, 'This plan does not exist');
  return plan;
};

const addAudit = async (id, body, user) => {
  const plan = await draftOf(id);
  const { values } = await readAudit(body, plan);
  await move(id, 'draft', undefined, {}, `Added: ${values.title}`, user);
  for (let tries = 0; ; tries += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await new Audit({ ...values, plan: plan._id, planChangedAt: new Date(), createdBy: user._id }).save();
      return;
    } catch (err) {
      // Two audits were made at the same moment: the next number is taken
      if (err.code !== 11000 || tries >= 5) throw err;
    }
  }
};

/** An audit that has started is no longer the plan's to change */
const plannedAudit = async (planId, auditId) => {
  const audit = isId(auditId) ? await Audit.findOne({ _id: auditId, plan: planId, isActive: true }).populate('department', 'name').populate('leadAuditor', PERSON).lean() : null;
  if (!audit) throw refuse(404, 'This audit is not in the plan');
  if (audit.status !== 'planned') throw refuse(409, 'This audit has already started or was cancelled');
  return audit;
};

const editAudit = async (id, auditId, body, user) => {
  const plan = await draftOf(id);
  const audit = await plannedAudit(plan._id, auditId);
  const { values, shown } = await readAudit(body, plan);
  const before = { ...audit, description: audit.description || '', department: audit.department?.name, leadAuditor: audit.leadAuditor ? nameOf(audit.leadAuditor) : '', plannedStartDate: isoDay(audit.plannedStartDate), plannedEndDate: isoDay(audit.plannedEndDate) };
  const note = changesOf(LABELS, before, shown);
  if (!note) throw refuse(400, 'Nothing was changed');
  await move(id, 'draft', undefined, {}, `${audit.title}: ${note}`, user);
  await Audit.updateOne({ _id: audit._id, status: 'planned' }, { $set: { ...values, planChangedAt: new Date(), updatedBy: user._id } });
};

const removeAudit = async (id, auditId, user) => {
  const plan = await draftOf(id);
  const audit = await plannedAudit(plan._id, auditId);
  await move(id, 'draft', undefined, {}, `Taken out: ${audit.title}`, user);
  await Audit.updateOne({ _id: audit._id, status: 'planned' }, { $set: { isActive: false, updatedBy: user._id } });
};

// ─── Approval ───

const tell = async (recipientIds, title, message, user, plan) => {
  try {
    await require('../services/realtimeNotificationService').createAndEmitNotification({
      recipientIds, title, message: message.slice(0, 500), type: 'info', category: 'approval', actionUrl: `/audit/annual-plan?year=${plan.year}`,
      createdBy: user._id, excludeUserId: user._id, metadata: { module: 'audit', entityId: plan._id, entityType: 'AuditPlan' }
    });
  } catch (err) {
    console.error('Audit plan notification failed:', err.message);
  }
};
const approvers = async () => {
  const users = await User.find({ isActive: true, role: { $nin: ['super_admin', 'developer'] } }).select('role roleRef roles subRoles email').populate('roleRef').populate('roles').populate('subRoles').lean();
  return users.filter((u) => canPlanAudits(u, 'approve')).map((u) => u._id);
};

const submit = async (id, body, user) => {
  const plan = await draftOf(id);
  const count = await Audit.countDocuments({ plan: plan._id, isActive: true, status: { $ne: 'cancelled' } });
  if (!count) throw refuse(400, 'Add at least one audit first');
  const saved = await move(id, 'draft', body?.rev ?? 0, { status: 'submitted', submittedBy: user._id, submittedByName: nameOf(user), submittedAt: new Date() }, `Sent for approval with ${count} audit${count === 1 ? '' : 's'}`, user);
  await tell(await approvers(), `Annual audit plan ${fyLabel(saved.year)}`, `${nameOf(user)} sent the annual audit plan for approval: ${count} audits`, user, saved);
};

const notOwn = (plan, user) => {
  if (!isOverride(user) && String(plan.submittedBy) === String(user._id)) throw refuse(403, 'You sent this plan yourself: somebody else has to approve it');
};
const approve = async (id, body, user) => {
  notOwn(await draftOf(id), user);
  const saved = await move(id, 'submitted', body?.rev ?? 0, { status: 'approved', approvedBy: user._id, approvedByName: nameOf(user), approvedAt: new Date() }, 'Approved', user);
  const leads = await Audit.distinct('leadAuditor', { plan: new mongoose.Types.ObjectId(id), isActive: true, status: 'planned' });
  await tell([saved.submittedBy, ...leads], `Annual audit plan ${fyLabel(saved.year)} approved`, `${nameOf(user)} approved the plan. The audits can start on their planned days.`, user, saved);
};
const sendBack = async (id, body, user) => {
  notOwn(await draftOf(id), user);
  const reason = readReason(body?.reason);
  const saved = await move(id, 'submitted', body?.rev ?? 0, { status: 'draft' }, 'Returned', user, reason);
  await tell([saved.submittedBy], `Annual audit plan ${fyLabel(saved.year)} returned`, `${nameOf(user)}: ${reason}`, user, saved);
};
const reopen = async (id, body, user) => {
  const reason = readReason(body?.reason);
  const saved = await move(id, 'approved', body?.rev ?? 0, { status: 'draft' }, 'Opened again', user, reason);
  await tell([saved.submittedBy], `Annual audit plan ${fyLabel(saved.year)} opened again`, `${nameOf(user)}: ${reason}`, user, saved);
};

const departments = () => Department.find({ isActive: { $ne: false } }).select('name').sort({ name: 1 }).lean();

module.exports = { view, create, setObjective, addAudit, editAudit, removeAudit, submit, approve, sendBack, reopen, departments, whyNotYet, isLate };
