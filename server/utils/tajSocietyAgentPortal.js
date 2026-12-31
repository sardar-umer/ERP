/**
 * Agent Portal: a sales agent signs in with an own email and password and sees the forms given to them in Form Series,
 * adds customers and tags them on the forms. As in the Taj ERP's portal, an agent sees nothing of other agents.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Login = require('../models/tajResidencia/TajSocietyAgentLogin');
const Form = require('../models/tajResidencia/TajSocietyForm');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const change = require('./tajSocietyChange');
const customers = require('./tajSocietyCustomers');
const forms = require('./tajSocietyForms');
const { agents } = require('./tajSocietyAgents');
const { withFile, readFile } = require('./tajSocietyApprovals');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { refuse, words, line, isId, mustBeOn } = require('./tajSocietyCommon');

const MAX_FILES = 10;
const SESSION_HOURS = 12;
// A key of its own: a portal sign-in is never accepted by the rest of Tovus, nor a Tovus sign-in by the portal
const key = () => crypto.createHmac('sha256', process.env.JWT_SECRET).update('society-agent-portal').digest('hex');
const tokenOf = (login) => jwt.sign({ login: String(login._id), session: login.session }, key(), { expiresIn: `${SESSION_HOURS}h` });
const publicOf = (login) => ({ name: login.agentName, email: login.email });

const readPassword = (v) => {
  if (typeof v !== 'string' || v.length < 8 || Buffer.byteLength(v) > 72) throw refuse(400, 'The password needs 8 to 72 characters');
  return v;
};
const readEmail = (v) => {
  const email = words(v, 150).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw refuse(400, 'Enter a correct email');
  return email;
};
const hash = (password) => bcrypt.hash(password, 12);

// ─── Signing in ───

let nobody = null; // compared when there is no such email, so that the answer takes as long
const login = async (body) => {
  const email = words(body?.email, 150).toLowerCase();
  const password = typeof body?.password === 'string' ? body.password : '';
  const found = email ? await Login.findOne({ email }).select('+passwordHash').lean() : null;
  nobody = nobody || await hash(crypto.randomUUID());
  const right = await bcrypt.compare(password, found?.passwordHash || nobody);
  if (!found || !right || !found.isActive) throw refuse(401, 'The email or password is not correct');
  await Login.updateOne({ _id: found._id }, { $set: { lastLoginAt: new Date() } });
  return { token: tokenOf(found), agent: publicOf(found) };
};
/** The signed-in agent of a token, or null */
const agentOf = async (token) => {
  let data;
  try {
    data = jwt.verify(token, key(), { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  const found = isId(data.login) ? await Login.findOne({ _id: data.login, isActive: true, session: data.session }).lean() : null;
  // _id and firstName: who did it, in the records' own history
  return found && { ...publicOf(found), _id: found._id, agentId: found.agentId, firstName: found.agentName, lastName: '(agent portal)' };
};
const changePassword = async (agent, body) => {
  const mine = await Login.findById(agent._id).select('+passwordHash').lean();
  if (!await bcrypt.compare(typeof body?.current === 'string' ? body.current : '', mine.passwordHash)) throw refuse(400, 'The current password is not correct');
  const password = readPassword(body.password);
  if (password === body.current) throw refuse(400, 'Choose a password that is different from the current one');
  const saved = await Login.findOneAndUpdate({ _id: mine._id, session: mine.session, isActive: true }, {
    $set: { passwordHash: await hash(password) }, $inc: { session: 1 }, $push: { log: line(agent, 'Password changed by the agent') }
  }, { new: true }).lean();
  if (!saved) throw refuse(409, 'The password was just changed. Sign in again.');
  return { token: tokenOf(saved) };
};

// ─── My Forms ───

const mineOnly = (agent) => ({ agentId: agent.agentId, isActive: true });
/** A customer can be tagged until an order is made, and changed until the office has received the form */
const mayTag = (f) => !f.isOrderCreated && !f.isReplaced && (!f.customerCode || !f.isReceived);
const myForms = async (agent) => {
  await forms.prepare();
  const rows = await forms.details(await Form.find(mineOnly(agent)).sort({ formNumber: 1 }).collation({ locale: 'en', numericOrdering: true }).lean());
  const waits = (f) => Number(mayTag(f) && !f.customerCode);
  rows.sort((x, y) => waits(y) - waits(x)); // the forms that still need a customer first
  const replaced = rows.map((f) => f.replacedBy).filter(Boolean);
  const notes = new Map(replaced.length ? (await Form.find({ formNumber: { $in: replaced } }).select('formNumber reference').lean()).map((f) => [f.formNumber, f.reference]) : []);
  return {
    on: paymentsInTovus(),
    rows: rows.map((f) => ({
      id: f.tajId, formNumber: f.formNumber, reference: f.reference, type: f.type, sector: f.sector, size: f.size, narration: f.narration, isReceived: f.isReceived, isOrderCreated: f.isOrderCreated, isConfirmed: f.isConfirmed,
      replacedBy: f.replacedBy, replacedByNote: notes.get(f.replacedBy) || '', customerName: f.customerName, customerCode: f.customerCode, orderNumber: f.orderNumber,
      files: (f.files || []).map(({ id, name }) => ({ id, name })), mayTag: paymentsInTovus() && mayTag(f)
    }))
  };
};

// ─── My Customers ───

const myCodes = async (agent) => (await Form.distinct('customerCode', mineOnly(agent))).filter(Boolean);
const myCustomers = async (agent) => {
  const codes = await myCodes(agent);
  const [rows, used] = await Promise.all([
    Customer.find({ removedFromTajAt: null, $or: [{ addedByAgentId: agent.agentId }, { code: { $in: codes } }] }).select('tajId code name relationName cnic mobile addedByAgentId').sort({ codeNumber: -1, tajId: -1 }).lean(),
    Form.find({ ...mineOnly(agent), customerCode: { $ne: '' } }).select('formNumber customerCode').lean()
  ]);
  return {
    on: paymentsInTovus(), ...customers.choices,
    rows: rows.map((c) => {
      const own = c.addedByAgentId === agent.agentId;
      // Of a customer the office registered, the agent does not get the contact details
      return { id: c.tajId, code: c.code, name: c.name, relationName: own ? c.relationName : '', cnic: c.cnic, mobile: own ? c.mobile : '', own, forms: used.filter((f) => f.customerCode === c.code).map((f) => f.formNumber) };
    })
  };
};
const addCustomer = (agent, body) => customers.add(body, agent, { addedByAgentId: agent.agentId });

const byCnic = async (v) => {
  const cnicDigits = String(typeof v === 'string' ? v : '').replace(/\D/g, '');
  if (cnicDigits.length !== 13) throw refuse(400, 'The CNIC must have 13 digits');
  return Customer.findOne({ cnicDigits, removedFromTajAt: null }).sort({ tajId: -1 }).select('tajId code name').lean();
};
/** A customer registered before is found by the whole CNIC only */
const findCustomer = async (body) => {
  const c = await byCnic(body?.cnic);
  return c ? { name: c.name, code: c.code } : null;
};

/** body: { customerId } of My Customers, or { cnic } of a customer registered before */
const tagCustomer = async (agent, id, body) => {
  mustBeOn('Forms are');
  const customer = body?.cnic ? await byCnic(body.cnic)
    : await Customer.findOne({ tajId: Number(body?.customerId) || 0, removedFromTajAt: null, $or: [{ addedByAgentId: agent.agentId }, { code: { $in: await myCodes(agent) } }] }).select('tajId code name').lean();
  if (!customer?.code) throw refuse(404, 'Choose one of your customers, or add a new one');
  const saved = await change(Form, { ...mineOnly(agent), tajId: Number(id) || 0 }, (f) => {
    if (f.isReplaced) throw refuse(409, `Form ${f.formNumber} was replaced: it can no longer be used`);
    if (!mayTag(f)) throw refuse(409, `Form ${f.formNumber} is already ${f.isOrderCreated ? 'used on an order' : 'received by the office'}: its customer can no longer be changed here`);
    if (f.customerCode === customer.code) throw refuse(400, `${customer.name} is already on this form`);
    return { customerCode: customer.code, log: [...(f.log || []), line(agent, `Customer: ${f.customerCode || 'none'} → ${customer.name}, ${customer.code}`)] };
  });
  if (!saved) throw refuse(404, 'This form is not with you');
  return { formNumber: saved.formNumber, customerName: customer.name };
};

// ─── Files of a form ───

const addFile = async (agent, id, upload) => {
  mustBeOn('Forms are');
  if (!upload) throw refuse(400, 'Choose a file');
  if (!/\.(pdf|jpe?g|png)$/i.test(upload.originalname)) throw refuse(400, 'Choose a PDF or a picture (JPG, PNG)');
  const filter = { ...mineOnly(agent), tajId: Number(id) || 0 };
  if (!await Form.exists(filter)) throw refuse(404, 'This form is not with you');
  await withFile(upload, agent, async (file) => {
    const saved = await change(Form, filter, (f) => {
      if ((f.files || []).length >= MAX_FILES) throw refuse(409, `A form can have up to ${MAX_FILES} files`);
      return { files: [...(f.files || []), { ...file, at: new Date(), byName: agent.name }], log: [...(f.log || []), line(agent, `File added: ${file.name}`)] };
    });
    if (!saved) throw refuse(404, 'This form is not with you');
  });
  return {};
};
const fileOf = async (agent, id, fileId) => {
  const form = await Form.findOne({ ...mineOnly(agent), tajId: Number(id) || 0 }).select('files').lean();
  if (!(form?.files || []).some((f) => String(f.id) === fileId)) throw refuse(404, 'This file does not exist');
  return readFile(fileId);
};

// ─── Who may sign in (for the society's staff) ───

const logins = async () => {
  const rows = await Login.find().sort({ agentName: 1 }).lean();
  const counts = new Map((await Form.aggregate([{ $match: { isActive: true, agentId: { $in: rows.map((r) => r.agentId) } } }, { $group: { _id: '$agentId', n: { $sum: 1 } } }])).map((c) => [c._id, c.n]));
  return { rows: rows.map((r) => ({ id: r._id, agentId: r.agentId, agentName: r.agentName, email: r.email, isActive: r.isActive, lastLoginAt: r.lastLoginAt, forms: counts.get(r.agentId) || 0, log: r.log })) };
};
const twin = (err) => { throw err.code === 11000 ? refuse(409, err.keyPattern?.email ? 'This email is already used by another agent' : 'This agent already has a login') : err; };
const addLogin = async (body, user) => {
  const agent = (await agents()).find((a) => a.id === Number(body?.agentId) && body.agentId !== '' && body.agentId !== null);
  if (!agent) throw refuse(400, 'Choose the agent');
  const email = readEmail(body.email);
  const passwordHash = await hash(readPassword(body.password));
  await Login.init();
  await Login.create({ agentId: agent.id, agentName: agent.shortName || agent.name, email, passwordHash, log: [line(user, 'Login added')] }).catch(twin);
  return {};
};
/** body: { email, password (empty = stays), isActive } */
const editLogin = async (id, body, user) => {
  const old = isId(id) ? await Login.findById(id).lean() : null;
  if (!old) throw refuse(404, 'This login does not exist');
  const email = readEmail(body?.email);
  const isActive = body.isActive !== false;
  const password = body.password ? readPassword(body.password) : '';
  const notes = [email !== old.email && `Email: ${old.email} → ${email}`, password && 'New password', isActive !== old.isActive && (isActive ? 'Switched on' : 'Switched off')].filter(Boolean);
  if (!notes.length) throw refuse(400, 'Nothing was changed');
  await Login.updateOne({ _id: old._id }, {
    $set: { email, isActive, ...(password ? { passwordHash: await hash(password) } : {}) }, $push: { log: line(user, notes.join('; ')) }, ...(password || !isActive ? { $inc: { session: 1 } } : {})
  }).catch(twin);
  return {};
};

module.exports = { login, agentOf, changePassword, myForms, myCustomers, addCustomer, findCustomer, tagCustomer, addFile, fileOf, logins, addLogin, editLogin };
