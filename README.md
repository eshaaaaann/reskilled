# ReSkilled - Teacher Training Platform

Frontend (HTML/CSS/JS) + REST API (Node.js, Express) + Firebase Firestore database.

## Run it locally
Requires Node.js 18+ and a Firebase service account key (see SETUP below).

    npm install
    npm start

Open http://localhost:3000 (don't open index.html directly - it needs the server).
On Windows PowerShell, if `npm` is blocked, use `npm.cmd install` and `npm.cmd start`.

## Firebase setup (once)
1. Create a Firebase project and a Firestore database (production mode).
2. Project settings > Service accounts > Generate new private key.
3. Locally: save the file as `serviceAccountKey.json` in this folder (it is git-ignored - never commit it).
4. On Render: add an environment variable `FIREBASE_SERVICE_ACCOUNT` containing the whole JSON file.
   Also set `JWT_SECRET` to a long random string.

## Super admin setup
Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD_HASH` as environment variables in your local shell or hosting secret settings. The super admin is a separate sign-in and is not created through the public registration form. The password must be stored as a bcrypt hash; never put the plaintext password in source control.

Generate a bcrypt hash locally with the installed `bcryptjs` package, then store its output as `SUPER_ADMIN_PASSWORD_HASH`:

    node -e "require('bcryptjs').hash('REPLACE_WITH_A_NEW_PASSWORD', 12).then(console.log)"

The default course catalog is copied into the Firestore `courses` collection the first time the course API is used. Removing a course archives it, so existing learners keep their progress and certificates. Ratings are stored under each course and can only be submitted by a learner who completed that course.

## Project structure
    server.js            API + static file server (talks to Firestore)
    courseCatalog.js     Firestore catalog, course validation and ratings
    quizzes.js           assessment questions for the default courses
    public/index.html    the website (calls the API)

## Firestore data
    users/{id}                       profile, hashed password
    users/{id}/enrollments/{course}  progress, best quiz score, certificate id
    users/{id}/quizSessions/{course} current assessment attempt and integrity flags
    malpracticeEvents/{auto}         permanent record of assessments shut down after 3 warnings
    courses/{id}                     course metadata, quiz bank and active status
    courses/{id}/ratings/{userId}    one editable 1–5 star rating per learner
    certificates/{RS-XXXXXXXX}       for the /verify page
    messages/{auto}                  contact + feedback messages

## API
| Method | Endpoint         | Auth | Purpose                          |
|--------|------------------|------|----------------------------------|
| POST   | /api/register    | -    | Create account, returns JWT      |
| POST   | /api/login       | -    | Login, returns JWT               |
| POST   | /api/admin/login | -    | Super admin sign-in              |
| GET    | /api/me          | JWT  | Current user profile             |
| GET    | /api/courses     | Optional JWT | Active courses and archived courses already enrolled by this learner |
| GET    | /api/enrollments | JWT  | User's courses + progress        |
| POST   | /api/enroll      | JWT  | Enroll in a course               |
| POST   | /api/progress    | JWT  | Save video watch time            |
| GET    | /api/quiz/:course  | JWT | Assessment questions            |
| POST   | /api/quiz/:course  | JWT | Submit answers (graded server-side) |
| POST   | /api/quiz/:course/start | JWT | Start a tracked assessment attempt |
| POST   | /api/quiz/:course/violation | JWT | Record a warning; the 4th violation shuts down the attempt |
| GET    | /api/admin/overview | Admin JWT | User count, courses, ratings and recent assessment shutdowns |
| POST   | /api/admin/courses | Admin JWT | Add a course and assessment |
| POST   | /api/admin/courses/:id/archive | Admin JWT | Remove from new enrollments |
| POST   | /api/admin/courses/:id/restore | Admin JWT | Restore an archived course |
| POST   | /api/courses/:id/rating | JWT | Rate a completed course (1–5 stars) |
| POST   | /api/chat        | Optional JWT | Assistant reply: course suggestions, platform questions and, when signed in, next steps. Paused (423) during an assessment |
| POST   | /api/messages    | -    | Save contact / feedback message  |
| GET    | /api/verify/:id  | -    | Certificate check (JSON)         |
| GET    | /verify/:id      | -    | Certificate check (web page)     |

A course completes when 80% of the video is watched AND the assessment is passed (60%+).

## Security
- Passwords hashed with bcrypt; login via signed JWT (7 days)
- Login/register rate limiting; output escaped against XSS
- Firebase key stays on the server (git-ignored / environment variable)
- Super admin access uses a separately configured bcrypt hash and signed role claim.
- Assessment focus and fullscreen checks issue three warnings; the fourth detected violation shuts down the attempt and records an admin-visible incident. Clipboard, context-menu and common devtools actions are also monitored. These browser checks are deterrence only; they cannot prevent a determined user from bypassing client-side controls. Use a managed lockdown browser for high-stakes exams.

## Assistant

The "Ask ReSkilled" assistant is rule-based and runs on the server (`chatbot.js`), so it needs no API key. It suggests courses from the live catalog by matching what a teacher describes, answers questions about enrolling, assessments, warnings, certificates and ratings using the server's own rules, and tells a signed-in learner what to do next in each enrolled course. It is hidden while an assessment is open, and the server refuses to answer while the learner has an assessment attempt in progress.
