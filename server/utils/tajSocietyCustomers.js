/**
 * Customers added and changed in Tovus, by the Taj ERP's rules (CustomerController): the CNIC is unique, the code is
 * the highest + 1, one address is the current one. A changed name or CNIC follows to the customer's orders and
 * receipts, which find their customer by code and CNIC.
 */
const crypto = require('crypto');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const Receipt = require('../models/tajResidencia/TajSocietyReceipt');
const History = require('../models/tajResidencia/TajSocietyHistory');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { nameOf } = require('./tajSocietyReceipts');
const { paymentsInTovus } = require('./tajSocietyMaster');

const RELATIONS = ['Son', 'Daughter', 'Wife', 'Husband', 'Brother', 'Sister', 'Mother', 'Father', 'Others'];
const ADDRESS_TYPES = ['Permanent', 'Temporary'];
const GENDERS = ['Male', 'Female', 'Other'];
const MAX_ROWS = 30;

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const words = (v, max = 100) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'Customers are still kept in the Taj ERP. Adding and changing them in Tovus starts on the day of the switch-over.');
};

/** 13 digits, written 00000-0000000-0 as in the Taj ERP. A value that was there before may stay as it is */
const readCnic = (v, label, { required = false, before } = {}) => {
  const text = words(v, 60);
  if (before !== undefined && text === before) return text;
  if (!text && !required) return '';
  const d = digits(text);
  if (d.length !== 13 || /[^\d\s-]/.test(text)) throw refuse(400, `${label} must have 13 digits`);
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
};
const readPhone = (v, label, { required = false, before } = {}) => {
  const text = words(v, 60);
  if (before !== undefined && text === before) return text;
  if (!text && !required) return '';
  // Some customers have two: "0300-0000000 / 0333-0000000"
  if (text.split(/[/,]/).some((p) => /[^\d\s+()-]/.test(p) || digits(p).length < 7 || digits(p).length > 15)) throw refuse(400, `Enter a correct ${label}`);
  return text;
};
const readEmail = (v, label, before) => {
  const text = words(v);
  if (text && text !== before && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw refuse(400, `Enter a correct ${label}`);
  return text;
};
const rowsOf = (v, label) => {
  if (!Array.isArray(v) || v.length > MAX_ROWS || v.some((r) => !r || typeof r !== 'object')) throw refuse(400, `The ${label} are not correct`);
  return v;
};
const idOf = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : crypto.randomUUID());

const readAddresses = (v, before = []) => {
  const list = rowsOf(v, 'addresses').map((a) => ({
    id: idOf(a.id), type: words(a.type), text: words(a.text, 500), city: words(a.city), country: words(a.country), isCurrent: a.isCurrent === true
  }));
  list.forEach((a) => {
    const old = before.find((b) => b.id === a.id);
    if (a.text.length < 3) throw refuse(400, 'Write the address');
    if (!ADDRESS_TYPES.includes(a.type) && a.type !== old?.type) throw refuse(400, 'Choose if the address is permanent or temporary');
  });
  const keys = list.filter((a) => !before.some((b) => b.id === a.id && b.text === a.text)).map((a) => a.text.toLowerCase());
  const all = list.map((a) => a.text.toLowerCase());
  if (keys.some((k) => all.filter((x) => x === k).length > 1)) throw refuse(409, 'The same address is there twice');
  if (list.filter((a) => a.isCurrent).length > 1) throw refuse(400, 'Only one address can be the current one');
  return list;
};
const readContacts = (v, before = []) => rowsOf(v, 'next of kin').map((c) => {
  const id = idOf(c.id);
  const old = before.find((b) => b.id === id);
  const name = words(c.name);
  if (name.length < 2) throw refuse(400, 'Write the name of the next of kin');
  const relation = words(c.relation);
  if (!RELATIONS.includes(relation) && relation !== old?.relation) throw refuse(400, `Choose how ${name} is related`);
  const gender = words(c.gender);
  if (gender && !GENDERS.includes(gender) && gender !== old?.gender) throw refuse(400, 'Choose the gender from the list');
  return {
    id, name, relation, gender,
    cnic: readCnic(c.cnic, `The CNIC of ${name}`, { before: old?.cnic }), mobile: readPhone(c.mobile, `mobile number for ${name}`, { before: old?.mobile }),
    email: readEmail(c.email, `email for ${name}`, old?.email)
  };
});

/** Addresses and next of kin: as saved in Tovus, or else the Taj ERP's */
const peopleOf = async (customer) => {
  if (customer.peopleAt) return { addresses: customer.addresses || [], contacts: customer.contacts || [] };
  if (!customer.code) return { addresses: [], contacts: [] };
  const rows = await History.find({
    kind: { $in: ['address', 'contact'] }, customers: customer.code, ...(customer.cnicDigits ? { cnics: customer.cnicDigits } : {})
  }).sort({ tajId: -1 }).lean();
  const addresses = rows.filter((r) => r.kind === 'address' && r.text);
  const valid = addresses.filter((r) => !r.deletedInTaj);
  const current = valid.find((r) => r.type === 'Permanent') || valid[0]; // the one the account statement prints
  return {
    addresses: addresses.map((r) => ({ id: `taj-${r.tajId}`, type: r.type, text: r.text, city: '', country: '', isCurrent: r === current })),
    contacts: rows.filter((r) => r.kind === 'contact' && !r.deletedInTaj && r.people[0]?.role !== 'Customer').map((r) => ({
      id: `taj-${r.tajId}`, relation: r.people[0]?.role || '', name: r.people[0]?.name || '', cnic: r.people[0]?.cnic || '', mobile: r.people[0]?.mobile || '',
      email: r.more?.Email || '', gender: r.more?.Gender || ''
    }))
  };
};

/** The address to print on a customer's papers */
const addressOf = async (customer) => {
  const { addresses } = await peopleOf(customer);
  return (addresses.find((a) => a.isCurrent) || (customer.peopleAt ? addresses[0] : null))?.text || '';
};

const LABELS = {
  firstName: 'First name', lastName: 'Last name', relationName: 'Relation name', cnic: 'CNIC', mobile: 'Mobile', landline: 'Landline', email: 'Email',
  isFiler: 'Filer', notes: 'Notes', referralName: 'Referral name', referralCnic: 'Referral CNIC'
};

const readCustomer = (body, old) => {
  const b = body && typeof body === 'object' ? body : {};
  const v = {
    firstName: words(b.firstName), lastName: words(b.lastName), relationName: words(b.relationName, 150),
    cnic: readCnic(b.cnic, 'The CNIC', { required: true, before: old?.cnic || undefined }),
    mobile: readPhone(b.mobile, 'mobile number', { required: true, before: old?.mobile || undefined }),
    landline: readPhone(b.landline, 'landline number', { before: old?.landline }),
    email: readEmail(b.email, 'email', old?.email),
    isFiler: b.isFiler === true, notes: words(b.notes, 1000), referralName: words(b.referralName),
    referralCnic: readCnic(b.referralCnic, 'The referral CNIC', { before: old?.referralCnic })
  };
  if (v.firstName.length < 2 && v.firstName !== old?.firstName) throw refuse(400, 'Write the first name');
  if (v.lastName.length < 2 && v.lastName !== old?.lastName) throw refuse(400, 'Write the last name');
  if (!v.relationName && old?.relationName !== '') throw refuse(400, 'Write the father\'s or husband\'s name (S/O, D/O, W/O)');
  return {
    ...v, name: words(`${v.firstName} ${v.lastName}`, 201), cnicDigits: digits(v.cnic),
    phoneDigits: [digits(v.mobile), digits(v.landline)].filter(Boolean).join(' ')
  };
};

const refuseSameCnic = async (cnicDigits, notId) => {
  const other = await Customer.findOne({ cnicDigits, removedFromTajAt: null, ...(notId ? { _id: { $ne: notId } } : {}) }).select('code name').lean();
  if (other) throw refuse(409, `This CNIC is already registered: ${other.name || 'no name'}, code ${other.code}`);
};

const highestOf = (field) => async () => (await Customer.findOne().sort({ [field]: -1 }).select(field).lean())?.[field];

/** more: fields that do not come from the form, such as the agent who added the customer in the Agent Portal */
const add = async (body, user, more = {}) => {
  mustBeOn();
  const values = readCustomer(body);
  const addresses = readAddresses(body.addresses || []);
  const contacts = readContacts(body.contacts || []);
  await refuseSameCnic(values.cnicDigits);
  const [tajId] = await nextNumbers('customer', { highest: highestOf('tajId'), taken: (n) => Customer.exists({ tajId: { $in: n } }) });
  const [codeNumber] = await nextNumbers('customer-code', { highest: highestOf('codeNumber'), taken: (n) => Customer.exists({ codeNumber: { $in: n } }) });
  const made = await Customer.create({
    ...values, ...more, tajId, codeNumber, code: String(codeNumber), addresses, contacts, peopleAt: new Date(), enteredByName: nameOf(user),
    changeLog: [{ at: new Date(), by: user._id, byName: nameOf(user), note: 'Customer added' }]
  });
  try {
    await refuseSameCnic(values.cnicDigits, made._id); // somebody saved the same person at the same moment
  } catch (err) {
    await Customer.deleteOne({ _id: made._id });
    throw err;
  }
  return { tajId, code: made.code, name: made.name };
};

/** The orders and receipts show the customer's name and CNIC, as in the Taj ERP */
const followOnOrders = async (old, values) => {
  const { name, cnic, cnicDigits, mobile } = values;
  if (old.code) {
    const mine = { customerCode: old.code, cnicDigits: { $in: [old.cnicDigits, cnicDigits] } };
    await Order.updateMany(mine, { $set: { customerName: name, cnic, cnicDigits } });
  }
  await Promise.all([
    Order.updateMany({ 'jointOwners.tajId': old.tajId }, { $set: { 'jointOwners.$[o].name': name, 'jointOwners.$[o].cnic': cnic, 'jointOwners.$[o].mobile': mobile } }, { arrayFilters: [{ 'o.tajId': old.tajId }] }),
    Receipt.updateMany({ customerTajId: old.tajId }, { $set: { customerName: name } })
  ]);
};

const edit = async (id, body, user) => {
  mustBeOn();
  const tajId = Number(id);
  if (!Number.isInteger(tajId)) throw refuse(400, 'This customer is not correct');
  const saved = await change(Customer, { tajId }, async (old) => {
    if (body?.rev !== (old.rev ?? 0)) throw refuse(409, 'Somebody else has just changed this customer. Open it again.');
    const people = await peopleOf(old);
    const values = readCustomer(body, old);
    const addresses = body.addresses === undefined ? people.addresses : readAddresses(body.addresses, people.addresses);
    const contacts = body.contacts === undefined ? people.contacts : readContacts(body.contacts, people.contacts);
    if (values.cnicDigits !== old.cnicDigits) await refuseSameCnic(values.cnicDigits, old._id);
    if (/^\s*suspense\b/i.test(old.name) !== /^\s*suspense\b/i.test(values.name)) throw refuse(409, 'Customers named Suspense hold money that is not matched yet: this name cannot be changed from or to Suspense');
    const show = (x) => (typeof x === 'boolean' ? (x ? 'Yes' : 'No') : x || 'empty');
    const notes = Object.entries(LABELS).filter(([key]) => (old[key] ?? '') !== values[key] && !(key === 'isFiler' && Boolean(old[key]) === values[key]))
      .map(([key, label]) => `${label}: ${show(old[key])} → ${show(values[key])}`);
    const plain = (list, keys) => list.map((x) => keys.map((k) => x[k] || ''));
    if (!same(plain(people.addresses, ['type', 'text', 'city', 'country', 'isCurrent']), plain(addresses, ['type', 'text', 'city', 'country', 'isCurrent']))) notes.push('Addresses changed');
    if (!same(plain(people.contacts, ['relation', 'name', 'cnic', 'mobile', 'email', 'gender']), plain(contacts, ['relation', 'name', 'cnic', 'mobile', 'email', 'gender']))) notes.push('Next of kin changed');
    if (!notes.length) throw refuse(400, 'Nothing was changed');
    // The orders first: if this is cut off, saving again finishes it
    if (['name', 'cnic', 'mobile'].some((k) => old[k] !== values[k])) await followOnOrders(old, values);
    return {
      ...values, addresses, contacts, peopleAt: old.peopleAt || new Date(),
      changeLog: [...(old.changeLog || []), { at: new Date(), by: user._id, byName: nameOf(user), note: notes.join('; ') }]
    };
  });
  if (!saved) throw refuse(404, 'Customer not found');
  return { tajId, code: saved.code, name: saved.name };
};

const choices = { relations: RELATIONS, addressTypes: ADDRESS_TYPES, genders: GENDERS };
const setup = () => ({ on: paymentsInTovus(), ...choices });

// The approvals need this file for transfers: loaded only when a picture is there
const files = () => require('./tajSocietyApprovals');
const savePhoto = async (id, upload, user) => {
  mustBeOn();
  if (!upload || !/\.(jpe?g|png)$/i.test(upload.originalname)) throw refuse(400, 'Choose a picture (JPG or PNG)');
  const tajId = Number(id) || 0;
  if (!await Customer.exists({ tajId })) throw refuse(404, 'Customer not found');
  await files().withFile(upload, user, (photo) => change(Customer, { tajId }, (c) => ({
    photo, changeLog: [...(c.changeLog || []), { at: new Date(), by: user._id, byName: nameOf(user), note: c.photo?.id ? 'Picture replaced' : 'Picture added' }]
  })));
  return { tajId };
};
const photoOf = async (id) => {
  const c = await Customer.findOne({ tajId: Number(id) || 0 }).select('photo').lean();
  if (!c?.photo?.id) throw refuse(404, 'This customer has no picture in Tovus');
  return files().readFile(String(c.photo.id));
};

module.exports = { savePhoto, photoOf, choices, setup, add, edit, peopleOf, addressOf };
