const express = require('express');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Load local settings from .env (one KEY=value per line) when the file exists.
// Variables already set in the environment, such as Render's, take precedence.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (e) { if (e.code !== 'ENOENT') console.warn('Could not read .env:', e.message); }

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
if (!process.env.JWT_SECRET) console.warn('⚠  JWT_SECRET not set - using an insecure dev secret. Set it before deploying.');

const QUIZ = require('./quizzes');
const { createCourseCatalog, slug } = require('./courseCatalog');
const chatbot = require('./chatbot');
const PASS = 60, WATCH = 0.8;   // pass mark (%) and share of the video that must be watched
const LEVELS = ['Primary', 'Middle School', 'High School', 'Lecturer', 'Assistant Professor', 'Associate Professor', 'Professor'];
const SUPER_ADMIN_EMAIL = String(process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
const SUPER_ADMIN_PASSWORD_HASH = String(process.env.SUPER_ADMIN_PASSWORD_HASH || '');

// ---------- Firebase / Firestore ----------
function credentials() {
  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT) return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    const f = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) { console.error('❌ Could not read the Firebase key:', e.message); process.exit(1); }
  console.error('❌ Firebase key not found. Put serviceAccountKey.json in this folder, or set the FIREBASE_SERVICE_ACCOUNT environment variable.');
  process.exit(1);
}
try { initializeApp({ credential: cert(credentials()) }); }
catch (e) { console.error('❌ Invalid Firebase key:', e.message); process.exit(1); }
const db = getFirestore();
db.settings({ ignoreUndefinedProperties: true });

const users = db.collection('users'), certs = db.collection('certificates'), msgs = db.collection('messages');
const malpracticeEvents = db.collection('malpracticeEvents');
const QUIZ_WARNING_LIMIT = 3;
const catalog = createCourseCatalog({ db, quizBanks: QUIZ });
const uidOf = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
const enrRef = (uid, course) => users.doc(uid).collection('enrollments').doc(slug(course));
const today = () => new Date().toISOString().slice(0, 10);
const exists = e => e && (e.code === 6 || e.code === 'already-exists');

db.collection('users').limit(1).get()
  .then(() => console.log('✅ Connected to Firestore'))
  .catch(e => console.error('⚠  Could not reach Firestore:', e.message, '\n   Check that the Firestore database is created and the key belongs to this project.'));

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isEmail = e => /^\S+@\S+\.\S+$/.test(e || '');
const token = (id, role = 'user') => jwt.sign({ uid: id, role }, SECRET, { expiresIn: role === 'superAdmin' ? '4h' : '7d' });

// Very small in-memory login rate limiter (10 tries / 15 min / IP)
const tries = new Map();
function limiter(req, res, next) {
  const now = Date.now(), k = req.ip, t = (tries.get(k) || []).filter(x => now - x < 15 * 60 * 1000);
  if (t.length >= 10) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  t.push(now); tries.set(k, t); next();
}
function auth(req, res, next) {
  try {
    const payload = jwt.verify((req.headers.authorization || '').slice(7), SECRET);
    req.uid = payload.uid; req.role = payload.role === 'superAdmin' ? 'superAdmin' : 'user'; next();
  }
  catch { res.status(401).json({ error: 'Please login first.' }); }
}
function userAuth(req, res, next) {
  auth(req, res, () => req.role === 'user' ? next() : res.status(403).json({ error: 'A learner account is required.' }));
}
function adminAuth(req, res, next) {
  auth(req, res, () => req.role === 'superAdmin' ? next() : res.status(403).json({ error: 'Super admin access is required.' }));
}
const publicUser = u => ({ name: u.name, email: u.email, school: u.school, level: u.level, qualifications: u.qualifications, joined: u.joined });

// ---- Auth ----
app.post('/api/register', limiter, async (req, res) => {
  const { name, email, school, level, qualifications, password } = req.body || {};
  if (!name || !school || !isEmail(email) || !qualifications || !String(qualifications).trim())
    return res.status(400).json({ error: 'Please fill in all fields correctly.' });
  if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Please choose a valid teaching level or designation.' });
  if (!password || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  const mail = String(email).trim().toLowerCase(), uid = uidOf(mail);
  if (SUPER_ADMIN_EMAIL && mail === SUPER_ADMIN_EMAIL) return res.status(409).json({ error: 'This email is reserved for the super admin.' });
  try {
    await users.doc(uid).create({
      name: String(name).trim().slice(0, 80), email: mail, school: String(school).trim().slice(0, 120), level,
      qualifications: String(qualifications).trim().slice(0, 300), pass: await bcrypt.hash(String(password), 10), joined: today()
    });
  } catch (e) {
    if (exists(e)) return res.status(409).json({ error: 'This email is already registered. Please login.' });
    throw e;
  }
  res.json({ token: token(uid) });
});

app.post('/api/login', limiter, async (req, res) => {
  const snap = await users.doc(uidOf(String(req.body?.email || '').trim().toLowerCase())).get();
  const u = snap.exists && snap.data();
  if (!u || !(await bcrypt.compare(String(req.body?.password || ''), u.pass)))
    return res.status(401).json({ error: 'Incorrect email or password.' });
  res.json({ token: token(snap.id) });
});

app.post('/api/admin/login', limiter, async (req, res) => {
  if (!isEmail(SUPER_ADMIN_EMAIL) || !/^\$2[aby]\$\d\d\$/.test(SUPER_ADMIN_PASSWORD_HASH))
    return res.status(503).json({ error: 'Super admin sign-in has not been configured on this server.' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  let passwordMatches = false;
  try { passwordMatches = await bcrypt.compare(String(req.body?.password || ''), SUPER_ADMIN_PASSWORD_HASH); }
  catch { return res.status(503).json({ error: 'Super admin sign-in is misconfigured on this server.' }); }
  if (email !== SUPER_ADMIN_EMAIL || !passwordMatches) return res.status(401).json({ error: 'Incorrect email or password.' });
  res.json({ token: token('admin:' + uidOf(email), 'superAdmin') });
});

app.get('/api/me', auth, async (req, res) => {
  if (req.role === 'superAdmin') return res.json({ user: { name: 'Super Admin', email: SUPER_ADMIN_EMAIL, isAdmin: true } });
  const snap = await users.doc(req.uid).get();
  if (!snap.exists) return res.status(401).json({ error: 'Account not found.' });
  res.json({ user: { ...publicUser(snap.data()), isAdmin: false } });
});

// ---- Courses ----
app.get('/api/courses', async (req, res) => {
  const courses = await catalog.list();
  let enrolled = new Set();
  try {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) throw new Error('No bearer token');
    const payload = jwt.verify(header.slice(7), SECRET);
    if (payload.role !== 'superAdmin') {
      const enrollments = await users.doc(payload.uid).collection('enrollments').get();
      enrolled = new Set(enrollments.docs.map(doc => doc.data().course));
    }
  } catch {}
  res.json({ courses: courses.filter(course => course.active || enrolled.has(course.title)).map(({ id, title, description, video, active }) => ({ id, title, description, video, active: !!active })) });
});

app.get('/api/enrollments', userAuth, async (req, res) => {
  const qs = await users.doc(req.uid).collection('enrollments').get();
  const enrollments = await Promise.all(qs.docs.map(async doc => {
    const e = doc.data();
    return {
      course: e.course, done: e.done ? 1 : 0, date: e.date, cert_id: e.cert_id || null,
      watched: e.watched || 0, duration: e.duration || 0, best_score: e.best_score ?? -1,
      rating: await catalog.userRating(req.uid, doc.id), at: e.at || 0
    };
  }));
  res.json(enrollments.sort((a, b) => a.at - b.at).map(({ at, ...enrollment }) => enrollment));
});

app.post('/api/enroll', userAuth, async (req, res) => {
  const { course } = req.body || {};
  const record = await catalog.getByTitle(course);
  if (!record || !record.active) return res.status(400).json({ error: 'Unknown course.' });
  try {
    await enrRef(req.uid, course).create({ course, done: false, date: today(), watched: 0, duration: 0, best_score: -1, at: Date.now() });
  } catch (e) { if (!exists(e)) throw e; }   // already enrolled = fine
  res.json({ ok: true });
});

// Writes an enrollment update inside a transaction. A course is completed when 80% of the video
// is watched AND the assessment is passed (60%+); then a certificate record is created.
function save(t, ref, e, patch, uid, name) {
  const n = { ...e, ...patch };
  if (!n.done && n.duration > 0 && n.watched / n.duration >= WATCH && n.best_score >= PASS) {
    const id = 'RS-' + crypto.randomBytes(4).toString('hex').toUpperCase(), date = today();
    Object.assign(patch, { done: true, date, cert_id: id });
    t.create(certs.doc(id), { name, course: n.course, date, uid });
    n.done = true;
  }
  t.update(ref, patch);
  return !!n.done;
}

app.post('/api/progress', userAuth, async (req, res) => {
  const { course } = req.body || {}, d = Math.floor(+req.body?.duration), w = Math.floor(+req.body?.watched);
  if (!(d > 0 && d < 36000) || !(w >= 0) || !(await catalog.getByTitle(course))) return res.status(400).json({ error: 'Invalid progress.' });
  const ref = enrRef(req.uid, course), uref = users.doc(req.uid);
  const completed = await db.runTransaction(async t => {
    const [es, us] = await Promise.all([t.get(ref), t.get(uref)]);   // all reads first
    if (!es.exists) return null;
    const e = es.data();
    return save(t, ref, e, { watched: Math.max(e.watched || 0, Math.min(w, d)), duration: d }, req.uid, us.exists ? us.data().name : '');
  });
  if (completed === null) return res.status(400).json({ error: 'Enroll first.' });
  res.json({ ok: true, completed });
});

app.get('/api/admin/overview', adminAuth, async (req, res) => {
  const [userCount, courses, events] = await Promise.all([
    users.count().get(), catalog.adminSummary(),
    malpracticeEvents.orderBy('shutdownAt', 'desc').limit(50).get()
  ]);
  res.json({
    registeredUsers: userCount.data().count,
    courses,
    assessmentShutdowns: events.docs.map(doc => {
      const event = doc.data();
      return {
        id: doc.id,
        userName: event.userName,
        userEmail: event.userEmail,
        courseTitle: event.courseTitle,
        warningCount: event.warningCount,
        reason: event.reason,
        shutdownAt: event.shutdownAt
      };
    })
  });
});

app.post('/api/admin/courses', adminAuth, async (req, res) => {
  const course = await catalog.create(req.body || {});
  res.status(201).json({ course: { id: course.id, title: course.title } });
});

app.post('/api/admin/courses/:courseId/archive', adminAuth, async (req, res) => {
  await catalog.setActive(req.params.courseId, false);
  res.json({ ok: true });
});

app.post('/api/admin/courses/:courseId/restore', adminAuth, async (req, res) => {
  await catalog.setActive(req.params.courseId, true);
  res.json({ ok: true });
});

function quizSessionRef(uid, courseId) {
  return users.doc(uid).collection('quizSessions').doc(courseId);
}

app.post('/api/quiz/:course/start', userAuth, async (req, res) => {
  const course = await catalog.getByTitle(req.params.course);
  if (!course) return res.status(404).json({ error: 'No assessment for this course.' });
  const enrollment = await enrRef(req.uid, course.title).get();
  if (!enrollment.exists) return res.status(403).json({ error: 'Enroll first.' });
  const attemptId = crypto.randomBytes(18).toString('hex'), startedAt = Date.now();
  await quizSessionRef(req.uid, course.id).set({
    attemptId, courseTitle: course.title, startedAt, expiresAt: startedAt + 90 * 60 * 1000,
    invalidated: false, violations: 0, warnings: 0, consumed: false, status: 'active'
  });
  res.json({
    attemptId,
    questions: course.quiz.map(([q, options]) => ({ q, o: options }))
  });
});

app.post('/api/quiz/:course/violation', userAuth, async (req, res) => {
  const course = await catalog.getByTitle(req.params.course);
  const attemptId = String(req.body?.attemptId || '');
  const reason = ['tab_hidden', 'fullscreen_exit', 'clipboard', 'context_menu', 'devtools_shortcut'].includes(req.body?.reason)
    ? req.body.reason : 'focus_lost';
  if (!course || !attemptId) return res.status(400).json({ error: 'Invalid assessment attempt.' });
  const ref = quizSessionRef(req.uid, course.id);
  const userRef = users.doc(req.uid), eventRef = malpracticeEvents.doc();
  const result = await db.runTransaction(async transaction => {
    const [snap, userSnap] = await Promise.all([transaction.get(ref), transaction.get(userRef)]);
    if (!snap.exists || snap.data().attemptId !== attemptId || snap.data().consumed || snap.data().invalidated)
      return { active: false };
    const session = snap.data();
    const warnings = (session.warnings || 0) + 1;
    const shutdown = warnings > QUIZ_WARNING_LIMIT;
    transaction.update(ref, {
      invalidated: shutdown,
      violations: (session.violations || 0) + 1,
      warnings,
      lastViolation: reason,
      lastViolationAt: Date.now(),
      status: shutdown ? 'shutdown_malpractice' : 'active'
    });
    if (shutdown) {
      const profile = userSnap.exists ? userSnap.data() : {};
      transaction.set(eventRef, {
        uid: req.uid,
        userName: profile.name || 'Unknown learner',
        userEmail: profile.email || '',
        courseTitle: session.courseTitle || course.title,
        warningCount: warnings,
        reason,
        shutdownAt: Date.now(),
        attemptId
      });
    }
    return { active: true, warnings, remainingWarnings: Math.max(0, QUIZ_WARNING_LIMIT - warnings), shutdown };
  });
  if (!result.active) return res.status(409).json({ error: 'This assessment attempt is no longer active.' });
  res.json({ ok: true, ...result });
});

app.get('/api/quiz/:course', userAuth, async (req, res) => {
  const course = await catalog.getByTitle(req.params.course);
  if (!course) return res.status(404).json({ error: 'No assessment for this course.' });
  if (!(await enrRef(req.uid, course.title).get()).exists) return res.status(403).json({ error: 'Enroll first.' });
  res.json({ questions: course.quiz.map(([q, o]) => ({ q, o })) });   // answers are never sent to the browser
});

app.post('/api/quiz/:course', userAuth, async (req, res) => {
  const course = await catalog.getByTitle(req.params.course), a = req.body && req.body.answers;
  if (!course) return res.status(404).json({ error: 'No assessment for this course.' });
  const bank = course.quiz;
  if (!Array.isArray(a) || a.length !== bank.length || a.some((answer, i) => !Number.isInteger(answer) || answer < 0 || answer >= bank[i][1].length))
    return res.status(400).json({ error: 'Answer every question.' });
  const attemptId = String(req.body?.attemptId || '');
  if (!attemptId) return res.status(400).json({ error: 'Start the assessment before submitting answers.' });
  const correct = bank.map(b => b[2]), score = correct.filter((x, i) => a[i] === x).length;
  const pct = Math.round(100 * score / bank.length);
  const ref = enrRef(req.uid, course.title), uref = users.doc(req.uid), attemptRef = quizSessionRef(req.uid, course.id);
  const result = await db.runTransaction(async t => {
    const [es, us, attempt] = await Promise.all([t.get(ref), t.get(uref), t.get(attemptRef)]);
    if (!es.exists) return { error: 'Enroll first.', status: 403 };
    if (!attempt.exists || attempt.data().attemptId !== attemptId || attempt.data().consumed)
      return { error: 'This assessment attempt has expired. Start again.', status: 409 };
    if (attempt.data().invalidated) return { error: 'This attempt was ended after leaving the assessment.', status: 409 };
    if (Date.now() > attempt.data().expiresAt) return { error: 'This assessment attempt has expired. Start again.', status: 409 };
    const e = es.data();
    const completed = save(t, ref, e, { best_score: Math.max(e.best_score ?? -1, pct) }, req.uid, us.exists ? us.data().name : '');
    t.update(attemptRef, { consumed: true, finishedAt: Date.now() });
    return { completed };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json({ score, pct, passed: pct >= PASS, correct, completed: result.completed });
});

app.post('/api/courses/:courseId/rating', userAuth, async (req, res) => {
  const courseId = String(req.params.courseId || '');
  const rating = Number(req.body?.rating);
  const result = await catalog.rate({ uid: req.uid, courseId, value: rating });
  res.json({ ok: true, ...result });
});

// ---- Contact / feedback ----
// ---- Assistant ----
// Rule-based helper: course suggestions, platform questions and the learner's next steps.
// It is paused while the learner has an assessment in progress.
const chatTries = new Map();
app.post('/api/chat', async (req, res) => {
  const now = Date.now(), key = req.ip, recent = (chatTries.get(key) || []).filter(x => now - x < 60 * 1000);
  if (recent.length >= 30) return res.status(429).json({ error: 'Too many messages. Wait a minute and try again.' });
  recent.push(now); chatTries.set(key, recent);
  const message = String(req.body?.message || '').slice(0, 500);

  let payload = null;
  const header = String(req.headers.authorization || '');
  if (header.startsWith('Bearer ')) { try { payload = jwt.verify(header.slice(7), SECRET); } catch {} }

  let user = null, enrollments = [];
  if (payload && payload.role !== 'superAdmin') {
    const ref = users.doc(payload.uid);
    const [snap, sessions, enrolled] = await Promise.all([
      ref.get(), ref.collection('quizSessions').where('consumed', '==', false).get(), ref.collection('enrollments').get()
    ]);
    const live = sessions.docs.map(d => d.data()).find(q => !q.invalidated && now < (q.expiresAt || 0));
    if (live) return res.status(423).json({
      blocked: true,
      reply: `The assistant is paused while your ${live.courseTitle} assessment is in progress. Submit the assessment, or wait for the attempt to expire, and then ask again.`
    });
    if (snap.exists) user = { name: snap.data().name || 'there', level: snap.data().level || '' };
    enrollments = enrolled.docs.map(d => d.data()).sort((a, b) => (a.at || 0) - (b.at || 0)).map(e => ({
      course: e.course, done: !!e.done, watched: e.watched || 0, duration: e.duration || 0, best_score: e.best_score ?? -1, cert_id: e.cert_id || null
    }));
  }

  const courses = (await catalog.list()).filter(c => c.active).map(({ id, title, description }) => ({ id, title, description }));
  res.json(chatbot.reply(message, { courses, user, enrollments, rules: { pass: PASS, watch: WATCH, warnings: QUIZ_WARNING_LIMIT } }));
});

app.post('/api/messages', async (req, res) => {
  const { type, name, email, msg } = req.body || {};
  if (!name || !isEmail(email) || !msg) return res.status(400).json({ error: 'Name, valid email and message are required.' });
  await msgs.add({ type: type === 'Feedback' ? 'Feedback' : 'Contact', name: String(name).slice(0, 80), email: String(email).slice(0, 120), msg: String(msg).slice(0, 2000), date: new Date().toISOString() });
  res.json({ ok: true });
});

// ---- Certificate verification ----
async function lookup(id) {
  id = String(id).toUpperCase();
  if (!/^RS-[0-9A-F]{8}$/.test(id)) return null;
  const s = await certs.doc(id).get();
  return s.exists ? s.data() : null;
}
app.get('/api/verify/:id', async (req, res) => {
  const c = await lookup(req.params.id);
  res.json(c ? { valid: true, name: c.name, course: c.course, date: c.date } : { valid: false });
});
app.get('/verify/:id', async (req, res) => {
  const c = await lookup(req.params.id), id = esc(req.params.id.toUpperCase());
  res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify Certificate - ReSkilled</title><style>body{font-family:Segoe UI,sans-serif;background:#f8f9fa;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1rem}
.box{background:#fff;padding:2.5rem;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,.1);max-width:480px;text-align:center}
h1{color:${c ? '#2e7d32' : '#e74c3c'}}a{color:#3498db}</style></head><body><div class="box">
${c ? `<h1>✅ Valid Certificate</h1><p><b>${esc(c.name)}</b> completed</p><h2>${esc(c.course)}</h2><p>on ${esc(c.date)}</p><small>ID: ${id}</small>`
    : `<h1>❌ Not Found</h1><p>No certificate with ID <b>${id}</b> exists.</p>`}
<p style="margin-top:1.5rem"><a href="/">← Back to ReSkilled</a></p></div></body></html>`);
});

// Any unexpected error (e.g. Firestore unreachable) becomes a clean JSON message instead of a crash
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error. Please try again in a moment.' });
});

app.listen(PORT, () => console.log(`ReSkilled running at http://localhost:${PORT}`));
