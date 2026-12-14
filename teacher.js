import {
  logout, watchLogin, db, doc, getDoc, setDoc, deleteDoc, collection, onSnapshot
} from "./firebase.js";
import { subjects, tasks, calculateProgress, getStatus } from "./app.js";

// ---------- 1. Find things on the page ----------
const appScreen = document.getElementById("app-screen");
const roleScreen = document.getElementById("role-screen");
const teacherScreen = document.getElementById("teacher-screen");
const teacherContent = document.getElementById("teacher-content");
const classCard = document.getElementById("class-card");

// ---------- 2. What we remember while the page is open ----------
let me = null;            // the signed-in user
let profile = null;       // { role, name, email, classCode }
let membersUnsub = null;  // stops the teacher's live student list
let noteUnsub = null;     // stops the student's live note
let lastSummaryKey = "";  // the last summary we shared (to avoid repeats)
const drafts = {};        // notes a teacher is typing, so they are not lost

// ---------- 3. Small helpers ----------
// Makes an element with text (textContent keeps typed text safe)
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) {
    e.textContent = text;
  }
  if (cls) {
    e.className = cls;
  }
  return e;
}

function stopListeners() {
  if (membersUnsub) {
    membersUnsub();
    membersUnsub = null;
  }
  if (noteUnsub) {
    noteUnsub();
    noteUnsub = null;
  }
}

function saveProfile() {
  return setDoc(doc(db, "profiles", me.uid), profile);
}

// ---------- 4. Decide which screen to show ----------
function route() {
  stopListeners();
  if (profile === null || !profile.role) {
    appScreen.style.display = "none";
    teacherScreen.style.display = "none";
    roleScreen.style.display = "block";
    return;
  }
  roleScreen.style.display = "none";
  if (profile.role === "teacher") {
    appScreen.style.display = "none";
    teacherScreen.style.display = "block";
    document.getElementById("teacher-greeting").textContent = "Hi, " + (me.displayName || me.email) + "!";
    showTeacher();
  } else {
    teacherScreen.style.display = "none";
    appScreen.style.display = "block";
    showClassCard();
  }
}

async function chooseRole(role) {
  const previous = profile; // may remember a class from earlier
  let classCode = null;

  // A teacher gets their old class back, if it is still theirs
  if (role === "teacher" && previous && previous.lastClassCode) {
    try {
      const snap = await getDoc(doc(db, "classes", previous.lastClassCode));
      if (snap.exists() && snap.data().teacherUid === me.uid) {
        classCode = previous.lastClassCode;
      }
    } catch (error) {
      // if we cannot check, the teacher simply creates a new class
    }
  }

  profile = {
    role: role,
    name: me.displayName || me.email,
    email: me.email,
    classCode: classCode,
    lastClassCode: previous ? previous.lastClassCode || null : null
  };

  saveProfile()
    .then(route)
    .catch(function (error) {
      alert("Could not save your role (" + error.code + ").");
    });
}

async function resetRole() {
  const sure = confirm("Change your role? Students leave their class. Teachers keep their class and get it back if they choose teacher again.");
  if (!sure) {
    return;
  }
  try {
    // A student leaves their class
    if (profile && profile.role === "student" && profile.classCode) {
      await deleteDoc(doc(db, "classes", profile.classCode, "members", me.uid));
    }

    // Remember a teacher's class, so it is not lost
    let keep = null;
    if (profile) {
      keep = profile.role === "teacher" ? profile.classCode || profile.lastClassCode || null
                                        : profile.lastClassCode || null;
    }

    profile = {
      role: null,
      name: me.displayName || me.email,
      email: me.email,
      classCode: null,
      lastClassCode: keep
    };
    await saveProfile();
    lastSummaryKey = "";
    route();
  } catch (error) {
    alert("Could not change your role (" + error.code + ").");
  }
}



document.getElementById("role-student").addEventListener("click", function () {
  chooseRole("student");
});
document.getElementById("role-teacher").addEventListener("click", function () {
  chooseRole("teacher");
});
document.getElementById("teacher-switch").addEventListener("click", resetRole);
document.getElementById("student-switch").addEventListener("click", resetRole);
document.getElementById("teacher-logout").addEventListener("click", function () {
  logout();
});

// ---------- 5. STUDENT: the "My Class" card ----------
function showClassCard() {
  if (noteUnsub) {
    noteUnsub();
    noteUnsub = null;
  }
  if (profile.classCode) {
    showJoined();
    return;
  }

  classCard.innerHTML = "";
  classCard.appendChild(el("h2", "My Class"));
  classCard.appendChild(el("p",
    "Have a class code from your teacher? Enter it to share a progress summary with them. " +
    "They will see your percentages and weakest subjects, not the details of each assignment.",
    "small-note"));

  const row = el("div", undefined, "row");
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Class code, e.g. K7M2QX";
  input.maxLength = 6;
  const button = el("button", "Join class");

  button.addEventListener("click", function () {
    joinClass(input.value);
  });
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      joinClass(input.value);
    }
  });

  row.appendChild(input);
  row.appendChild(button);
  classCard.appendChild(row);
}

async function showJoined() {
  const code = profile.classCode;
  classCard.innerHTML = "";
  classCard.appendChild(el("h2", "My Class"));

  let snap;
  try {
    snap = await getDoc(doc(db, "classes", code));
  } catch (error) {
    classCard.appendChild(el("p", "Could not load your class (" + error.code + ")."));
    return;
  }

  if (!snap.exists()) {
    classCard.appendChild(el("p", "This class no longer exists."));
    const leave = el("button", "Leave class", "ghost");
    leave.addEventListener("click", leaveClass);
    classCard.appendChild(leave);
    return;
  }

  const cls = snap.data();
  classCard.appendChild(el("p", cls.name + " · taught by " + cls.teacherName, "class-line"));
  classCard.appendChild(el("p",
    "Your teacher can see your progress summary. Class code: " + code, "small-note"));

  const noteBox = el("div", undefined, "note-from");
  noteBox.style.display = "none";
  classCard.appendChild(noteBox);

  const leave = el("button", "Leave class", "ghost");
  leave.addEventListener("click", leaveClass);
  classCard.appendChild(leave);

  // Show the teacher's note live, if there is one
  noteUnsub = onSnapshot(
    doc(db, "classes", code, "notes", me.uid),
    function (noteSnap) {
      if (noteSnap.exists() && noteSnap.data().text) {
        noteBox.textContent = "Note from " + cls.teacherName + ": " + noteSnap.data().text;
        noteBox.style.display = "block";
      } else {
        noteBox.style.display = "none";
      }
    },
    function () {
      noteBox.style.display = "none";
    }
  );
}

async function joinClass(rawCode) {
  const code = rawCode.trim().toUpperCase();
  if (code === "") {
    return;
  }
  try {
    const snap = await getDoc(doc(db, "classes", code));
    if (!snap.exists()) {
      alert("No class found with that code. Check it and try again.");
      return;
    }
    profile.classCode = code;
    await saveProfile();
    lastSummaryKey = "";
    showClassCard();
    document.dispatchEvent(new CustomEvent("planner-updated")); // share a summary now
  } catch (error) {
    alert("Could not join the class (" + error.code + ").");
  }
}

async function leaveClass() {
  const sure = confirm("Leave this class? Your teacher will stop seeing your summary.");
  if (!sure) {
    return;
  }
  try {
    await deleteDoc(doc(db, "classes", profile.classCode, "members", me.uid));
  } catch (error) {
    // the member record may not exist; that is fine
  }
  profile.classCode = null;
  lastSummaryKey = "";
  try {
    await saveProfile();
  } catch (error) {
    alert("Could not update your profile (" + error.code + ").");
  }
  showClassCard();
}

// ---------- 6. STUDENT: share a progress summary with the teacher ----------
function buildSummary() {
  const overall = calculateProgress(tasks);
  const status = getStatus(overall.percent, overall.overdue);

  let weakest = null;
  const perSubject = [];

  subjects.forEach(function (subject) {
    const list = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const result = calculateProgress(list);
    const subjectStatus = getStatus(result.percent, result.overdue);
    perSubject.push({ name: subject.name, percent: result.percent, cls: subjectStatus.cls });
    if (result.counted > 0) {
      if (weakest === null || result.percent < weakest.percent) {
        weakest = { name: subject.name, percent: result.percent };
      }
    }
  });

  return {
    name: me.displayName || me.email,
    percent: overall.percent,
    overdue: overall.overdue,
    status: status.label,
    statusCls: status.cls,
    weakest: weakest ? weakest.name : "",
    weakestPercent: weakest ? weakest.percent : null,
    subjects: perSubject
  };
}

// app.js announces "planner-updated" whenever the screen is redrawn
document.addEventListener("planner-updated", function () {
  if (me === null || profile === null) {
    return;
  }
  if (profile.role !== "student" || !profile.classCode) {
    return;
  }
  const summary = buildSummary();
  const key = JSON.stringify(summary);
  if (key === lastSummaryKey) {
    return; // nothing changed, so do not write again
  }
  lastSummaryKey = key;
  summary.updated = Date.now();
  setDoc(doc(db, "classes", profile.classCode, "members", me.uid), summary)
    .catch(function () {
      lastSummaryKey = "";
    });
});

// ---------- 7. TEACHER: create a class or show the dashboard ----------
function makeCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alike characters
  let code = "";
  for (let i = 0; i < 6; i++) {
    code = code + letters[Math.floor(Math.random() * letters.length)];
  }
  return code;
}

async function createClass(name) {
  const className = name.trim();
  if (className === "") {
    alert("Please type a name for your class.");
    return;
  }
  try {
    let code = makeCode();
    let taken = await getDoc(doc(db, "classes", code));
    while (taken.exists()) {
      code = makeCode();
      taken = await getDoc(doc(db, "classes", code));
    }
    await setDoc(doc(db, "classes", code), {
      teacherUid: me.uid,
      teacherName: me.displayName || me.email,
      name: className,
      createdAt: Date.now()
    });
    profile.classCode = code;
    await saveProfile();
    showTeacher();
  } catch (error) {
    alert("Could not create the class (" + error.code + ").");
  }
}

function showTeacher() {
  teacherContent.innerHTML = "";

  if (!profile.classCode) {
    const card = el("section", undefined, "card");
    card.appendChild(el("h2", "Create your class"));
    card.appendChild(el("p",
      "Give your class a name. You will get a code to share with your students.", "small-note"));
    const row = el("div", undefined, "row");
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "Class name, e.g. Pharmacology Section A";
    const button = el("button", "Create class");
    button.addEventListener("click", function () {
      createClass(input.value);
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        createClass(input.value);
      }
    });
    row.appendChild(input);
    row.appendChild(button);
    card.appendChild(row);
    teacherContent.appendChild(card);
    return;
  }

  showClassDashboard();
}

async function showClassDashboard() {
  const code = profile.classCode;

  let snap;
  try {
    snap = await getDoc(doc(db, "classes", code));
  } catch (error) {
    teacherContent.appendChild(el("p", "Could not load your class (" + error.code + ")."));
    return;
  }
  if (!snap.exists()) {
    teacherContent.appendChild(el("p", "Your class could not be found."));
    return;
  }
  const cls = snap.data();

  const header = el("section", undefined, "card");
  header.appendChild(el("h2", cls.name));
  header.appendChild(el("p", "Share this code with your students:", "small-note"));
  header.appendChild(el("div", code, "class-code"));
  const summaryLine = el("p", "Waiting for students...", "class-line");
  header.appendChild(summaryLine);
    const deleteButton = el("button", "Delete class", "ghost");
  deleteButton.addEventListener("click", deleteClass);
  header.appendChild(deleteButton);
  teacherContent.appendChild(header);

  const grid = el("div", undefined, "student-grid");
  teacherContent.appendChild(grid);

  // Live list: this runs again whenever any student's summary changes
  membersUnsub = onSnapshot(
    collection(db, "classes", code, "members"),
    function (listSnap) {
      const students = [];
      listSnap.forEach(function (d) {
        const data = d.data();
        data.uid = d.id;
        students.push(data);
      });

      // Students who need the most help come first
      students.sort(function (a, b) {
        return a.percent - b.percent;
      });

      let behind = 0;
      students.forEach(function (s) {
        if (s.statusCls === "behind") {
          behind = behind + 1;
        }
      });

      if (students.length === 0) {
        summaryLine.textContent = "No students have joined yet. Share the code above.";
      } else {
        summaryLine.textContent = students.length + " student(s) · " + behind + " need attention";
      }

      grid.innerHTML = "";
      students.forEach(function (student) {
        grid.appendChild(makeStudentCard(student, code));
      });
    },
    function (error) {
      summaryLine.textContent = "Could not load students (" + error.code + ").";
    }
  );
}
async function deleteClass() {
  const sure = confirm("Delete this class? The class code will stop working and students will lose access. This cannot be undone.");
  if (!sure) {
    return;
  }
  try {
    const code = profile.classCode;
    stopListeners();
    await deleteDoc(doc(db, "classes", code));
    profile.classCode = null;
    profile.lastClassCode = null;
    await saveProfile();
    showTeacher();
  } catch (error) {
    alert("Could not delete the class (" + error.code + ").");
  }
}
function makeStudentCard(student, code) {
  const card = el("div", undefined, "student-card");

  const top = el("div", undefined, "student-top");
  top.appendChild(el("h3", student.name));
  top.appendChild(el("span", student.status, "chip " + student.statusCls));
  card.appendChild(top);

  card.appendChild(el("div", student.percent + "% overall · " + student.overdue + " overdue", "small-note"));

  if (student.weakest) {
    card.appendChild(el("p", "Needs help with: " + student.weakest + " (" + student.weakestPercent + "%)", "weak-line"));
  } else {
    card.appendChild(el("p", "No subjects tracked yet.", "small-note"));
  }

  (student.subjects || []).forEach(function (s) {
    const row = el("div", undefined, "mini-subject");
    row.appendChild(el("span", s.name + " " + s.percent + "%"));
    const bar = el("div", undefined, "bar");
    const fill = el("div", undefined, "bar-fill " + s.cls);
    fill.style.width = s.percent + "%";
    bar.appendChild(fill);
    row.appendChild(bar);
    card.appendChild(row);
  });

  // Note box
  const box = document.createElement("textarea");
  box.className = "note-input";
  box.placeholder = "Write a note to " + student.name + "...";
  box.rows = 2;
  box.value = drafts[student.uid] || "";
  box.addEventListener("input", function () {
    drafts[student.uid] = box.value;
  });
  card.appendChild(box);

  const send = el("button", "Send note");
  send.addEventListener("click", function () {
    setDoc(doc(db, "classes", code, "notes", student.uid), {
      text: box.value.trim(),
      at: Date.now()
    })
      .then(function () {
        send.textContent = "Sent ✓";
        setTimeout(function () {
          send.textContent = "Send note";
        }, 2000);
      })
      .catch(function (error) {
        alert("Could not send the note (" + error.code + ").");
      });
  });
  card.appendChild(send);

  return card;
}

// ---------- 8. React to signing in and out ----------
watchLogin(async function (user) {
  stopListeners();
  lastSummaryKey = "";
  if (!user) {
    me = null;
    profile = null;
    roleScreen.style.display = "none";
    teacherScreen.style.display = "none";
    return;
  }
  me = user;
  try {
    const snap = await getDoc(doc(db, "profiles", user.uid));
    profile = snap.exists() ? snap.data() : null;
    route();
  } catch (error) {
    alert("Could not load your profile (" + error.code + ").");
  }
});