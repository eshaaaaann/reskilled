// ReSkilled assistant: a rule-based chatbot that
//   1. recommends courses from the live catalog,
//   2. answers questions about how the platform works,
//   3. tells a signed-in teacher what to do next in their courses.
// It never answers while the teacher has an assessment in progress (checked in server.js).

const STOP = new Set(('a an and are as at be but by can do does for from get got have how i i\'m im in into is it its me my of on or our so some that the their them there these they this to too up us was we what when where which who why will with you your about would could should want need help please any more very just like really also'
).split(' '));

// Words teachers use for a problem, mapped to words that appear in course titles and descriptions.
const SYNONYMS = {
  noisy: 'behaviour calm classroom management', noise: 'behaviour calm classroom management',
  talk: 'behaviour classroom management', talking: 'behaviour classroom management', chatter: 'behaviour classroom management',
  discipline: 'behaviour classroom management', disruptive: 'behaviour classroom management', disrupt: 'behaviour classroom management',
  misbehave: 'behaviour classroom management', misbehaviour: 'behaviour classroom management', behavior: 'behaviour',
  chaos: 'organised calm classroom management', chaotic: 'organised calm classroom management', control: 'classroom management',
  rowdy: 'behaviour calm classroom management', unruly: 'behaviour classroom management', manage: 'management',
  focus: 'focused engaged', distracted: 'focused engaged', attention: 'focused engaged',
  bored: 'engaged participate engaging icebreaker', boring: 'engaged engaging', engagement: 'engaged engaging participate',
  quiet: 'participate relax connect icebreaker', shy: 'participate relax connect icebreaker', participation: 'participate',
  introduce: 'icebreaker connect', introduction: 'icebreaker connect', 'ice': 'icebreaker', breaker: 'icebreaker', icebreakers: 'icebreaker',
  plan: 'planning lesson', plans: 'planning lesson', planner: 'planning', structure: 'structured planning lesson',
  objective: 'goals planning', objectives: 'goals planning', outcome: 'goals planning', syllabus: 'planning lesson',
  test: 'assessment measure progress', tests: 'assessment measure progress', exam: 'assessment measure', exams: 'assessment measure',
  grade: 'assessment measure progress', grading: 'assessment measure progress', marks: 'assessment measure progress',
  evaluate: 'assessment measure', evaluation: 'assessment measure', feedback: 'assessment progress', assess: 'assessment',
  understanding: 'assessment prior knowledge', knowledge: 'prior knowledge kwl', topic: 'topics', curiosity: 'kwl prior knowledge',
  first: 'first day', day: 'first day', beginning: 'first day start year', new: 'first day start', start: 'first day start',
  year: 'school year', welcome: 'welcoming first day',
  demo: 'demo lesson', interview: 'demo lesson confidence', observation: 'demo lesson', observed: 'demo lesson', standout: 'demo',
  nervous: 'confidence confident', confidence: 'confident',
  time: 'time management workload', busy: 'time management workload', workload: 'time management workload',
  overwhelmed: 'time management workload', deadline: 'time management', deadlines: 'time management', schedule: 'time management',
  paperwork: 'time management workload', late: 'time management',
  task: 'task-based tasks', tasks: 'task-based', activity: 'task-based engaging', activities: 'task-based engaging', project: 'task-based',
  group: 'task-based participate', groupwork: 'task-based participate'
};

const tokenize = text => String(text || '').toLowerCase().replace(/[^a-z0-9\s'-]/g, ' ').split(/\s+/)
  .map(w => w.replace(/^'+|'+$/g, '')).filter(w => w && !STOP.has(w));
const stem = w => w.length > 4 ? w.replace(/(ing|ers|er|ed|es|s)$/, '') : w;

function scoreCourses(message, courses) {
  const words = tokenize(message);
  const expanded = [];
  for (const w of words) { expanded.push(w); if (SYNONYMS[w]) expanded.push(...SYNONYMS[w].split(' ')); }
  const query = new Set(expanded.map(stem));
  const docs = courses.map(course => ({ course, title: new Set(tokenize(course.title).map(stem)), body: new Set(tokenize(course.description).map(stem)) }));
  // Words found in many courses (like "classroom" or "lesson") count for less than rare ones.
  const df = w => docs.filter(d => d.title.has(w) || d.body.has(w)).length || 1;
  return docs.map(({ course, title, body }) => {
    let score = 0;
    for (const q of query) { const weight = 1 / df(q); if (title.has(q)) score += 3 * weight; if (body.has(q)) score += weight; }
    return { course, score };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
}

const has = (text, ...patterns) => patterns.some(p => p.test(text));
const pct = n => Math.round(n * 100);

function progressOf(e, rules) {
  const watched = e.duration ? e.watched / e.duration : 0;
  if (e.done) return { state: 'done', text: `${e.course}: completed${e.cert_id ? `, certificate ${e.cert_id}` : ''}` };
  if (watched < rules.watch) return { state: 'watch', watched, text: `${e.course}: ${pct(watched)}% of the video watched. Watch at least ${pct(rules.watch)}% to finish the video step.` };
  if ((e.best_score ?? -1) < 0) return { state: 'assess', text: `${e.course}: video done. Take the assessment next; the pass mark is ${rules.pass}%.` };
  return { state: 'retake', text: `${e.course}: your best score is ${e.best_score}%. You need ${rules.pass}% to pass, so try the assessment again.` };
}

/**
 * @param {string} message           what the teacher typed
 * @param {object} ctx
 * @param {Array}  ctx.courses       active courses: { id, title, description }
 * @param {object} [ctx.user]        signed-in learner: { name, level }
 * @param {Array}  [ctx.enrollments] { course, done, watched, duration, best_score, cert_id }
 * @param {object} ctx.rules         { pass, watch, warnings }
 */
function reply(message, ctx) {
  const text = String(message || '').toLowerCase();
  const { courses, user, enrollments = [], rules } = ctx;
  const courseCard = c => ({ id: c.id, title: c.title, description: c.description, enrolled: enrollments.some(e => e.course === c.title) });
  const base = { courses: [], actions: [], suggestions: [] };

  // Greeting or "what can you do"
  if (!text.trim() || has(text, /^(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/, /what can you do|how can you help|^help$/)) {
    return { ...base,
      reply: `Hello${user ? ' ' + user.name.split(' ')[0] : ''}. I can suggest a course for a classroom situation, explain how courses, assessments and certificates work${user ? ', and tell you what to do next in your courses' : ''}.`,
      suggestions: user ? ['What should I do next?', 'Students talk over each other', 'How do I get a certificate?']
                        : ['Students talk over each other', 'I have a demo lesson next week', 'How do I get a certificate?'] };
  }

  // 3. Progress and next steps
  if (has(text, /\bmy progress\b/, /what (should|do) i do next/, /\bnext step/, /where (was|am) i\b/, /\bmy courses\b/, /\bcontinue my\b/, /\bhow am i doing\b/, /\bmy certificates?\b/, /courses? (i'?m|i am|i'?ve|i have) (enrolled|taking|started)/)) {
    if (!user) return { ...base, reply: 'Log in to see your progress. Once you are signed in I can tell you what to do next in each course you have enrolled in.', actions: [{ label: 'Log in', action: 'login' }] };
    if (!enrollments.length) {
      const picks = courses.slice(0, 3).map(courseCard);
      return { ...base, reply: 'You have not enrolled in a course yet. Tell me about a situation in your classroom and I will suggest one, or start with one of these.', courses: picks, suggestions: ['Students talk over each other', 'I want to plan better lessons'] };
    }
    const lines = enrollments.map(e => progressOf(e, rules));
    const open = lines.filter(l => l.state !== 'done');
    const done = lines.length - open.length;
    const summary = open.length
      ? `You have ${open.length} course${open.length > 1 ? 's' : ''} in progress${done ? ` and ${done} completed` : ''}.`
      : `You have completed all ${done} of your courses.`;
    const nextUp = open.length ? `\nNext: ${open[0].text}` : '\nPick a new course whenever you are ready.';
    const others = open.length ? lines.filter(l => l !== open[0]) : lines;
    return { ...base,
      reply: summary + nextUp + (others.length ? '\n\n' + others.map(l => '• ' + l.text).join('\n') : ''),
      actions: [{ label: 'Open dashboard', action: 'dashboard' }],
      suggestions: open.length ? ['How does the assessment work?', 'Suggest another course'] : ['Suggest another course'] };
  }

  // 2. How the platform works
  if (has(text, /warning|shut ?down|malpractice|violation|(switch|leave|change)\w*.{0,12}\btabs?\b|full ?screen|copy.{0,10}paste|leave the (page|assessment)|cheat.{0,20}(assessment|quiz|test)/)) {
    return { ...base, reply: `During an assessment the page runs in full screen. Switching tabs, leaving the page, exiting full screen, copying, pasting or opening developer tools each count as a violation. You get ${rules.warnings} warnings; the next violation ends the attempt and it cannot be submitted. Ended attempts are recorded for the administrator. You can start a new attempt afterwards.`,
      suggestions: ['How do I get a certificate?', 'What is the pass mark?'] };
  }
  if (has(text, /certificate|certified|verify|verification/)) {
    return { ...base, reply: `You earn a certificate when you complete a course: watch at least ${pct(rules.watch)}% of its video and score ${rules.pass}% or more in its assessment. Your certificates are in your dashboard, where you can download them as images. Each one has an ID that anyone can check at /verify/ followed by the ID.`,
      actions: user ? [{ label: 'Open dashboard', action: 'dashboard' }] : [], suggestions: ['How does the assessment work?', 'What should I do next?'] };
  }
  if (has(text, /pass mark|passing (mark|score)|my score|how many questions|\b(the|an|this|course'?s?) (assessment|quiz)\b|assessment (work|rules)|\bquiz\b|retake|\battempt\b/)) {
    return { ...base, reply: `Each course has a short multiple-choice assessment. It unlocks once you enroll, and the pass mark is ${rules.pass}%. It runs in full screen with up to ${rules.warnings} warnings for leaving it. An attempt expires after 90 minutes. If you do not pass, you can take it again; your best score is kept.`,
      suggestions: ['What counts as a warning?', 'How do I get a certificate?'] };
  }
  if (has(text, /complete (a|the|my|this) course|course (is )?complet|completion|finish (a|the|my|this) course|80 ?%|watch(ed)? enough/)) {
    return { ...base, reply: `A course is complete when you have watched at least ${pct(rules.watch)}% of its video and passed its assessment with ${rules.pass}% or more. Your progress bar shows a small tick at ${pct(rules.watch)}%.`,
      suggestions: ['What should I do next?', 'How do I get a certificate?'] };
  }
  if (has(text, /enrol|join a course|sign up for|start a course|unlock/)) {
    return { ...base, reply: 'Open Courses, pick a course and choose Enroll. Enrolling unlocks the video and the assessment. You need an account first.',
      actions: user ? [{ label: 'Go to courses', action: 'courses' }] : [{ label: 'Create an account', action: 'register' }, { label: 'Go to courses', action: 'courses' }] };
  }
  if (has(text, /\brat(e|ing) (a|the|this|my)? ?course|course rating|\bstars?\b/)) {
    return { ...base, reply: 'You can rate a course from one to five stars once you have completed it. Use Rate course on the course card or in your dashboard.' };
  }
  if (has(text, /forgot|reset (my )?password|change (my )?password/)) {
    return { ...base, reply: 'ReSkilled does not have a password reset yet. Send a message through Contact with the email you registered with, and the team can help.', actions: [{ label: 'Contact us', action: 'contact' }] };
  }
  if (has(text, /\bregister\b|\baccount\b|sign ?in|log ?in|\blogin\b|password|sign ?up/)) {
    return { ...base, reply: user ? `You are signed in as ${user.name}. To use a different account, log out first.` : 'Create an account with your name, email, school and teaching level, then log in with your email and password. If you cannot get in, send us a message through Contact.',
      actions: user ? [] : [{ label: 'Create an account', action: 'register' }, { label: 'Log in', action: 'login' }] };
  }
  if (has(text, /contact|feedback|support|complain|report a problem|talk to (a|someone)/)) {
    return { ...base, reply: 'Send a message to the ReSkilled team through Contact. Choose Feedback as the type if it is a suggestion.', actions: [{ label: 'Contact us', action: 'contact' }] };
  }

  // 1. Course recommendations
  const ranked = scoreCourses(message, courses);
  const wantsAny = has(text, /suggest|recommend|another course|which course|what course|any course/);
  if (ranked.length) {
    const top = ranked.slice(0, 3).filter((r, i) => i === 0 || r.score >= ranked[0].score / 3).map(r => courseCard(r.course));
    return { ...base,
      reply: top.length === 1 ? 'This course fits what you described.' : `These ${top.length} courses fit what you described, best match first.`,
      courses: top, suggestions: ['How does the assessment work?', user ? 'What should I do next?' : 'How do I get a certificate?'] };
  }
  if (wantsAny) {
    const notTaken = courses.filter(c => !enrollments.some(e => e.course === c.title));
    return { ...base, reply: 'Tell me about a situation in your classroom for a closer match. Meanwhile, here are some courses to start with.', courses: (notTaken.length ? notTaken : courses).slice(0, 3).map(courseCard) };
  }
  return { ...base,
    reply: 'I could not match that to a course or a question about the platform. Try describing a classroom situation, or ask about assessments, certificates or your progress.',
    suggestions: ['Students talk over each other', 'I have a demo lesson next week', 'What is the pass mark?'] };
}

module.exports = { reply, scoreCourses, tokenize };
