/**
 * Reset one user's password. The new password is typed at the prompt (not passed on the command line,
 * so it stays out of shell history), then hashed by the User model like a normal password change.
 *
 *   node server/scripts/reset-user-password.js user@tovus.net            uses MONGODB_URI
 *   node server/scripts/reset-user-password.js user@tovus.net --prod     production through the SSH tunnel
 *                                                                         (.env.production URI on port 27018)
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
if (!email) { console.error('Usage: node server/scripts/reset-user-password.js <email> [--prod]'); process.exit(1); }

const uri = () => {
  if (!args.includes('--prod')) {
    require('dotenv').config();
    return process.env.MONGODB_URI;
  }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const raw = text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, '');
  const u = new URL(raw);
  u.port = '27018';
  u.pathname = '/sgc_erp';
  u.searchParams.set('directConnection', 'true');
  return u.toString();
};

const ask = (q, hidden) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
});

(async () => {
  const User = require('../models/User');
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const user = await User.findOne({ email });
  if (!user) throw new Error(`No user with email ${email}`);
  console.log(`User: ${[user.firstName, user.lastName].filter(Boolean).join(' ')} (${user.email}), role ${user.role}, active ${user.isActive !== false}`);
  const pw = await ask('New password: ', true);
  const again = await ask('Repeat password: ', true);
  if (!pw || pw !== again) throw new Error('Passwords are empty or do not match — nothing changed');
  if (pw.length < 6) throw new Error('Password must be at least 6 characters — nothing changed');
  user.password = pw;
  await user.save();
  console.log('Password changed.');
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
