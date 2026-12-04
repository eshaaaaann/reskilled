const DEFAULTS = {
  'Essential Classroom Management Strategies': {
    description: 'Practical, proven strategies to keep your classroom organised, calm and focused on learning.',
    video: 'https://youtu.be/muql7erdmZE'
  },
  'Classroom Management Tips': {
    description: 'Quick, easy-to-apply tips for handling everyday behaviour and keeping students engaged.',
    video: 'https://youtu.be/aXANPrUbbeE'
  },
  'Lesson Planning': {
    description: 'Learn how to plan clear, well-structured lessons that meet your learning goals.',
    video: 'https://youtu.be/GW4mf_S2kYc'
  },
  'Assessment Methods': {
    description: 'Explore different ways to measure student progress beyond traditional tests.',
    video: 'https://youtu.be/1Ylo8ha3tfk'
  },
  'KWL Charts': {
    description: 'Use KWL charts to activate prior knowledge and guide students through new topics.',
    video: 'https://youtu.be/HbvZ_fqbpP8'
  },
  'What to Do on the First Day of School': {
    description: 'Start the school year right with ideas for a confident, welcoming first day.',
    video: 'https://youtu.be/cbLoiUp9fIs'
  },
  'Out-of-the-Box Icebreaker Ideas': {
    description: 'Creative icebreakers that help students relax, connect and participate.',
    video: 'https://youtu.be/VdlPePv6BzM'
  },
  'How to Prepare for a Demo Lesson': {
    description: 'Get ready to teach a standout demo lesson with confidence.',
    video: 'https://youtu.be/QYuHCVSRvUs'
  },
  'Time Management': {
    description: 'Manage your lessons, planning and workload more effectively.',
    video: 'https://youtu.be/KJLHlOIdqA4'
  },
  'Task-Based Lesson Tips': {
    description: 'Practical tips for designing engaging task-based lessons.',
    video: 'https://youtu.be/8QJlor-CYpc'
  }
};

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const validId = value => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(value));
const alreadyExists = error => error && (error.code === 6 || error.code === 'already-exists');

function problem(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validateCourse(input) {
  const title = String(input?.title || '').trim();
  const description = String(input?.description || '').trim();
  const video = String(input?.video || '').trim();
  if (title.length < 3 || title.length > 100) throw problem('Course title must be 3–100 characters.');
  if (!description || description.length > 600) throw problem('Add a description of up to 600 characters.');
  if (video) {
    let url;
    try { url = new URL(video); } catch { throw problem('Enter a valid video URL or leave it blank.'); }
    if (url.protocol !== 'https:') throw problem('Course video links must use HTTPS.');
  }
  if (!Array.isArray(input?.quiz) || input.quiz.length < 1 || input.quiz.length > 30)
    throw problem('Add between 1 and 30 assessment questions.');
  const quiz = input.quiz.map((row, index) => {
    if (!Array.isArray(row) || row.length !== 3) throw problem(`Question ${index + 1} must contain a prompt, options, and answer index.`);
    const question = String(row[0] || '').trim();
    const options = row[1];
    const answer = row[2];
    if (!question || question.length > 500 || !Array.isArray(options) || options.length < 2 || options.length > 6)
      throw problem(`Question ${index + 1} needs a prompt and 2–6 answer options.`);
    const cleanOptions = options.map(option => String(option || '').trim());
    if (cleanOptions.some(option => !option || option.length > 250)) throw problem(`Question ${index + 1} has an empty or overlong option.`);
    if (!Number.isInteger(answer) || answer < 0 || answer >= cleanOptions.length) throw problem(`Question ${index + 1} has an invalid correct answer index.`);
    return [question, cleanOptions, answer];
  });
  const id = slug(title);
  if (!id || id.length > 120) throw problem('Course title cannot be used as an identifier.');
  return { id, title, description, video, quiz };
}

function createCourseCatalog({ db, quizBanks }) {
  const courses = db.collection('courses');
  let initialization;

  async function ensureDefaults() {
    if (!initialization) {
      const seed = (async () => {
        for (const [title, quiz] of Object.entries(quizBanks)) {
          const metadata = DEFAULTS[title];
          if (!metadata) throw new Error(`Missing default course metadata for ${title}.`);
          const id = slug(title), ref = courses.doc(id);
          try {
            await ref.create({ id, title, ...metadata, quiz, active: true, createdAt: Date.now(), updatedAt: Date.now() });
          } catch (error) {
            if (!alreadyExists(error)) throw error;
          }
        }
      })();
      initialization = seed.catch(error => { initialization = null; throw error; });
    }
    return initialization;
  }

  async function getById(id) {
    await ensureDefaults();
    if (!validId(id)) return null;
    const snap = await courses.doc(String(id)).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }

  async function getByTitle(title) {
    const course = await getById(slug(title));
    return course && course.title === title ? course : null;
  }

  async function list({ includeArchived = true } = {}) {
    await ensureDefaults();
    const snap = await courses.get();
    return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(course => includeArchived || course.active)
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  async function create(input) {
    await ensureDefaults();
    const course = validateCourse(input);
    const ref = courses.doc(course.id);
    try {
      await ref.create({ ...course, active: true, createdAt: Date.now(), updatedAt: Date.now() });
    } catch (error) {
      if (alreadyExists(error)) throw problem('A course with this title already exists.', 409);
      throw error;
    }
    return { id: course.id, ...course, active: true };
  }

  async function setActive(id, active) {
    await ensureDefaults();
    if (!validId(id)) throw problem('Course not found.', 404);
    const ref = courses.doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) throw problem('Course not found.', 404);
    await ref.update({ active: !!active, updatedAt: Date.now() });
    return { id: snap.id, ...snap.data(), active: !!active };
  }

  async function rate({ uid, courseId, value }) {
    if (!Number.isInteger(value) || value < 1 || value > 5) throw problem('Choose a rating from 1 to 5.');
    await ensureDefaults();
    if (!validId(courseId)) throw problem('Course not found.', 404);
    const courseRef = courses.doc(String(courseId));
    const enrollmentRef = db.collection('users').doc(uid).collection('enrollments').doc(String(courseId));
    const ratingRef = courseRef.collection('ratings').doc(uid);
    await db.runTransaction(async transaction => {
      const [courseSnap, enrollmentSnap] = await Promise.all([transaction.get(courseRef), transaction.get(enrollmentRef)]);
      if (!courseSnap.exists) throw problem('Course not found.', 404);
      if (!enrollmentSnap.exists || !enrollmentSnap.data().done) throw problem('Complete this course before rating it.', 403);
      transaction.set(ratingRef, { rating: value, updatedAt: Date.now() });
    });
    return { rating: value };
  }

  async function userRating(uid, courseId) {
    const snap = await courses.doc(String(courseId)).collection('ratings').doc(uid).get();
    return snap.exists ? snap.data().rating : null;
  }

  async function adminSummary() {
    const all = await list();
    return Promise.all(all.map(async course => {
      const ratingSnap = await courses.doc(course.id).collection('ratings').get();
      const distribution = [0, 0, 0, 0, 0];
      let total = 0;
      for (const ratingDoc of ratingSnap.docs) {
        const rating = ratingDoc.data().rating;
        if (Number.isInteger(rating) && rating >= 1 && rating <= 5) { distribution[rating - 1]++; total += rating; }
      }
      return {
        id: course.id, title: course.title, description: course.description, video: course.video,
        active: !!course.active, ratingCount: distribution.reduce((sum, count) => sum + count, 0),
        averageRating: total ? Number((total / distribution.reduce((sum, count) => sum + count, 0)).toFixed(1)) : null,
        distribution
      };
    }));
  }

  return { ensureDefaults, getById, getByTitle, list, create, setActive, rate, userRating, adminSummary };
}

module.exports = { createCourseCatalog, validateCourse, slug };
