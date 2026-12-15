// server.js - the backend: a REST API built with Express

const express = require("express");
const path = require("path");
const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const logic = require("./logic");

// ---------- 1. Connect to Firebase as an administrator ----------
function loadServiceAccount() {
  // On a hosting service the key comes from an environment variable;
  // on your laptop it comes from the file.
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  }
  return require("./serviceAccountKey.json");
}

initializeApp({ credential: cert(loadServiceAccount()) });
const db = getFirestore();

const app = express();
app.use(express.json({ limit: "1mb" }));

// ---------- 2. Logging: one line for every request ----------
app.use(function (req, res, next) {
  console.log(new Date().toISOString(), req.method, req.originalUrl);
  next();
});

// ---------- 3. Authentication: who is calling? ----------
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Missing sign-in token." });
  }
  try {
        req.user = await getAuth().verifyIdToken(token); // checks Google's signature
    next();
  } catch (error) {
    res.status(401).json({ error: "Invalid or expired sign-in token." });
  }
}

// ---------- 4. Checking and cleaning what the browser sends ----------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEVELS = ["Easy", "Medium", "Hard"];

function isDate(value) {
  return typeof value === "string" && DATE.test(value);
}

// Returns clean data, or null if the request is not valid
function cleanData(body) {
  if (!body || !Array.isArray(body.subjects) || !Array.isArray(body.tasks)) {
    return null;
  }
  if (body.subjects.length > 50 || body.tasks.length > 500) {
    return null;
  }

  const subjects = [];
  for (const s of body.subjects) {
    if (!s || typeof s.name !== "string" || LEVELS.indexOf(s.difficulty) === -1) {
      return null;
    }
    subjects.push({ name: s.name.trim().slice(0, 60), difficulty: s.difficulty });
  }

  const tasks = [];
  for (const t of body.tasks) {
    if (!t || typeof t.title !== "string" || typeof t.subject !== "string" || !isDate(t.due)) {
      return null;
    }
    if (t.doneOn && !isDate(t.doneOn)) {
      return null;
    }
    tasks.push({
      title: t.title.trim().slice(0, 100),
      subject: t.subject.slice(0, 60),
      due: t.due,
      done: !!t.done,
      doneOn: t.done && t.doneOn ? t.doneOn : null,
      spent: Math.max(0, Math.min(100, Number(t.spent) || 0))
    });
  }

  let hoursPerDay = Math.round(Number(body.hoursPerDay) || 3);
  hoursPerDay = Math.max(1, Math.min(12, hoursPerDay));

  const studyLog = {};
  if (body.studyLog && typeof body.studyLog === "object") {
    Object.keys(body.studyLog).slice(0, 400).forEach(function (key) {
      const value = Number(body.studyLog[key]);
      if (isDate(key) && value >= 0) {
        studyLog[key] = Math.min(24, value);
      }
    });
  }

  return { subjects: subjects, tasks: tasks, hoursPerDay: hoursPerDay, studyLog: studyLog };
}

// ---------- 5. The API ----------

// Is the server alive? (no sign-in needed)
app.get("/api/health", function (req, res) {
  res.json({ status: "ok", time: new Date().toISOString() });
});

// Who am I? Returns the signed-in user and their role/class
app.get("/api/me", requireAuth, async function (req, res, next) {
  try {
    const snap = await db.collection("profiles").doc(req.user.uid).get();
    res.json({
      uid: req.user.uid,
      email: req.user.email || null,
      name: req.user.name || null,
      profile: snap.exists ? snap.data() : null
    });
  } catch (error) {
    next(error);
  }
});

// Load my subjects and assignments, plus the dashboard calculated from them
app.get("/api/data", requireAuth, async function (req, res, next) {
  const today = req.query.today;
  if (!isDate(today)) {
    return res.status(400).json({ error: "A valid 'today' date (YYYY-MM-DD) is required." });
  }
  try {
    const snap = await db.collection("users").doc(req.user.uid).get();
    const saved = snap.exists ? snap.data() : {};
    const data = {
      subjects: saved.subjects || [],
      tasks: saved.tasks || [],
      hoursPerDay: saved.hoursPerDay || 3,
      studyLog: saved.studyLog || {}
    };
    res.json({ data: data, dashboard: logic.buildDashboard(data, today) });
  } catch (error) {
    next(error);
  }
});

// Save my data. Returns the fresh dashboard, and shares a summary with my class
app.put("/api/data", requireAuth, async function (req, res, next) {
  const today = req.body ? req.body.today : null;
  if (!isDate(today)) {
    return res.status(400).json({ error: "A valid 'today' date (YYYY-MM-DD) is required." });
  }
  const data = cleanData(req.body);
  if (data === null) {
    return res.status(400).json({ error: "The data sent was not valid." });
  }

  try {
    const uid = req.user.uid;
    await db.collection("users").doc(uid).set(data);

    // If I am a student in a class, update the summary my teacher sees
    const profileSnap = await db.collection("profiles").doc(uid).get();
    const profile = profileSnap.exists ? profileSnap.data() : null;
    if (profile && profile.role === "student" && profile.classCode) {
      const classSnap = await db.collection("classes").doc(profile.classCode).get();
      if (classSnap.exists) {
        const summary = logic.buildSummary(
          req.user.name || req.user.email, data.subjects, data.tasks, today
        );
        summary.updated = Date.now();
        await db.collection("classes").doc(profile.classCode)
          .collection("members").doc(uid).set(summary);
      }
    }

    res.json({ dashboard: logic.buildDashboard(data, today) });
  } catch (error) {
    next(error);
  }
});

// ---------- 6. Serve the website, handle unknown routes and errors ----------
app.use(express.static(path.join(__dirname, "public")));

app.use("/api", function (req, res) {
  res.status(404).json({ error: "No such API route." });
});

app.use(function (error, req, res, next) {
  console.error("Server error:", error.message);
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "The request body was not valid JSON." });
  }
  res.status(500).json({ error: "Something went wrong on the server." });
});

const PORT = process.env.PORT || 3000;

// Start our own server only when run with "npm start".
// On Vercel the app is exported instead, and Vercel runs it.
if (require.main === module) {
  app.listen(PORT, function () {
    console.log("Server running on http://localhost:" + PORT);
  });
}

module.exports = app;