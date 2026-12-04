// Sets up the super admin sign-in in a local .env file.
// Usage: npm run admin:setup
// The password is typed hidden and only its bcrypt hash is saved.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const bcrypt = require('bcryptjs');

const ENV_PATH = path.join(__dirname, '..', '.env');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
let muted = false;
rl._writeToOutput = text => { if (!muted) rl.output.write(text); else if (text.includes('\n')) rl.output.write('\n'); };
// Answers are queued, so typed and piped input both work.
const queue = [], waiting = [];
rl.on('line', line => { const w = waiting.shift(); w ? w(line) : queue.push(line); });
rl.on('close', () => { while (waiting.length) waiting.shift()(''); });
const ask = (q, hidden = false) => {
  muted = false; rl.output.write(q); muted = hidden;
  return new Promise(res => {
    const done = line => { muted = false; if (hidden && !process.stdin.isTTY) rl.output.write('\n'); res(String(line).trim()); };
    queue.length ? done(queue.shift()) : waiting.push(done);
  });
};

(async () => {
  const email = (await ask('Super admin email: ')).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) { console.error('That is not a valid email address.'); process.exit(1); }
  const password = await ask('Super admin password (at least 8 characters): ', true);
  if (password.length < 8) { console.error('The password must be at least 8 characters.'); process.exit(1); }
  const again = await ask('Type the password again: ', true);
  if (again !== password) { console.error('The passwords do not match.'); process.exit(1); }
  rl.close();

  const values = { SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_PASSWORD_HASH: await bcrypt.hash(password, 12) };
  let lines = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/) : [];
  if (!lines.some(l => /^\s*JWT_SECRET\s*=/.test(l))) values.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  for (const [key, value] of Object.entries(values)) {
    const i = lines.findIndex(l => new RegExp('^\\s*' + key + '\\s*=').test(l));
    if (i >= 0) lines[i] = key + '=' + value; else lines.push(key + '=' + value);
  }
  fs.writeFileSync(ENV_PATH, lines.filter((l, i, a) => l || i < a.length - 1).join('\n') + '\n');
  console.log('Saved to .env. Restart the server (npm start), then sign in as ' + email + '.');
})();
