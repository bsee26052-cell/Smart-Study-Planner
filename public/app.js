import { loginWithGoogle, logout, watchLogin, getToken } from "./firebase.js";

// ---------- 1. Find things on the page ----------
const nameBox = document.getElementById("subject-name");
const difficultyBox = document.getElementById("subject-difficulty");
const addButton = document.getElementById("add-subject");
const subjectList = document.getElementById("subject-list");

const taskTitleBox = document.getElementById("task-title");
const taskSubjectBox = document.getElementById("task-subject");
const taskDueBox = document.getElementById("task-due");
const addTaskButton = document.getElementById("add-task");
const cancelEditButton = document.getElementById("cancel-edit");
const taskList = document.getElementById("task-list");

const cheerBox = document.getElementById("cheer");
const overallBox = document.getElementById("overall-progress");
const weakestBox = document.getElementById("weakest-note");
const progressList = document.getElementById("progress-list");

const hoursBox = document.getElementById("hours-per-day");
const planNote = document.getElementById("plan-note");
const planList = document.getElementById("plan-list");

// ---------- 2. Our data ----------
let subjects = [];
let tasks = [];
let hoursPerDay = 3;
let studyLog = {};      // hours studied per date
let dash = null;        // the dashboard the SERVER calculated for us
let currentUser = null;
let lastDone = -1;      // which assignment was just finished
let editingIndex = -1;  // which assignment is being edited (-1 means none)

// ---------- 3. Talking to our server ----------
async function api(method, url, body) {
  const token = await getToken();
  const options = { method: method, headers: { "Authorization": "Bearer " + token } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  let result = {};
  try {
    result = await response.json();
  } catch (error) {
    result = {};
  }
  if (!response.ok) {
    throw new Error(result.error || "Request failed (" + response.status + ")");
  }
  return result;
}

// Sends our data to the server; the server answers with a fresh dashboard
function saveAll() {
  if (currentUser === null) {
    return Promise.resolve();
  }
  return api("PUT", "/api/data", {
    today: todayString(),
    subjects: subjects,
    tasks: tasks,
    hoursPerDay: hoursPerDay,
    studyLog: studyLog
  })
    .then(function (result) {
      dash = result.dashboard;
    })
    .catch(function (error) {
      alert("Your changes could not be saved (" + error.message + ").");
    });
}

// After any change: redraw the lists at once, save, then redraw the dashboard
async function commit() {
  drawLists();
  await saveAll();
  drawDashboard();
}

// Loads everything from the server after signing in
async function loadAll() {
  try {
    const result = await api("GET", "/api/data?today=" + todayString());
    subjects = result.data.subjects;
    tasks = result.data.tasks;
    hoursPerDay = result.data.hoursPerDay;
    studyLog = result.data.studyLog;
    dash = result.dashboard;
    hoursBox.value = hoursPerDay;
    drawLists();
    drawDashboard();
  } catch (error) {
    alert("Your data could not be loaded (" + error.message + ").");
  }
}

// ---------- 4. Date helpers ----------
function todayString() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

function dateOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

function dayName(offset, date) {
  if (offset === 0) {
    return "Today";
  }
  if (offset === 1) {
    return "Tomorrow";
  }
  const d = new Date(date + "T00:00:00");
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

// ---------- 5. Drawing the dashboard (everything comes from the server) ----------
function makeChip(status) {
  const chip = document.createElement("span");
  chip.className = "chip " + status.cls;
  chip.textContent = status.label;
  return chip;
}

function drawProgress() {
  progressList.innerHTML = "";
  if (dash === null) {
    return;
  }

  overallBox.textContent = "Overall progress: " + dash.overall.percent + "%";
  overallBox.appendChild(makeChip(dash.overall.status));

  dash.subjects.forEach(function (s) {
    const row = document.createElement("div");
    row.className = "progress-row";

    const label = document.createElement("div");
    label.textContent = s.name + ": " + s.percent + "%";
    label.appendChild(makeChip(s.status));

    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("div");
    fill.className = "bar-fill " + s.status.cls;
    fill.style.width = s.percent + "%";
    bar.appendChild(fill);

    const note = document.createElement("div");
    note.className = "small-note";
    note.textContent = s.counted + " counted, " + s.overdue + " overdue";

    row.appendChild(label);
    row.appendChild(bar);
    row.appendChild(note);
    progressList.appendChild(row);
  });

  if (dash.weakest === null) {
    weakestBox.textContent = "Add subjects and assignments to see where you stand.";
  } else if (dash.weakest.cls === "ontrack") {
    weakestBox.textContent = "You are on track in every subject. Keep it up!";
  } else {
    weakestBox.textContent = "Focus first on: " + dash.weakest.name + " (" + dash.weakest.percent + "%)";
  }
}

function drawPlan() {
  planList.innerHTML = "";

  if (tasks.length === 0) {
    planNote.textContent = "Add subjects and assignments to get a study plan.";
    return;
  }
  if (dash === null) {
    return;
  }

  const plan = dash.plan;
  if (plan.notScheduled > 0) {
    planNote.textContent = plan.notScheduled + " hour(s) of work do not fit into the next 7 days at " +
      hoursPerDay + " hour(s) per day. Try adding more study hours.";
  } else {
    planNote.textContent = "Your plan is recalculated every time something changes.";
  }

  plan.days.forEach(function (day, offset) {
    const card = document.createElement("div");
    card.className = "plan-day";

    const heading = document.createElement("h3");
    heading.textContent = dayName(offset, day.date);
    card.appendChild(heading);

    if (day.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "plan-empty";
      empty.textContent = "Nothing planned. Enjoy the break!";
      card.appendChild(empty);
    }

    day.items.forEach(function (item) {
      const row = document.createElement("div");
      row.className = "plan-item";

      const hours = document.createElement("span");
      hours.className = "plan-hours";
      hours.textContent = item.hours + "h";

      const text = document.createElement("span");
      text.textContent = item.title + " (" + item.subject + ")";

      row.appendChild(hours);
      row.appendChild(text);

      if (item.overdue) {
        const tag = document.createElement("span");
        tag.className = "plan-tag";
        tag.textContent = "overdue";
        row.appendChild(tag);
      }

      if (offset === 0) {
        const doneButton = document.createElement("button");
        doneButton.textContent = "I studied this";
        doneButton.addEventListener("click", function () {
          logStudyHours(item.index, item.hours);
        });
        row.appendChild(doneButton);
      }

      card.appendChild(row);
    });

    planList.appendChild(card);
  });
}

function drawSummary() {
  const hour = new Date().getHours();
  let hello = "Good evening";
  if (hour < 12) {
    hello = "Good morning";
  } else if (hour < 18) {
    hello = "Good afternoon";
  }
  let firstName = "";
  if (currentUser !== null) {
    firstName = (currentUser.displayName || currentUser.email).split(" ")[0];
  }
  document.getElementById("hero-title").textContent = hello + ", " + firstName + "!";
  document.getElementById("hero-sub").textContent =
    new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  const quotes = [
    "Small steps every day add up.",
    "Progress, not perfection.",
    "One focused hour beats three distracted ones.",
    "Future you will thank you for today.",
    "Start with the hardest thing while your energy is fresh."
  ];
  document.getElementById("hero-quote").textContent = quotes[new Date().getDate() % quotes.length];

  if (dash === null) {
    return;
  }

  document.getElementById("stat-progress").textContent = dash.overall.percent + "%";
  const chipBox = document.getElementById("stat-progress-chip");
  chipBox.innerHTML = "";
  chipBox.appendChild(makeChip(dash.overall.status));

  document.getElementById("stat-overdue").textContent = dash.overall.overdue;
  if (dash.overall.overdue === 0) {
    document.getElementById("stat-overdue-sub").textContent = "Nothing overdue. Nice!";
  } else {
    document.getElementById("stat-overdue-sub").textContent = "Catch up on these first";
  }

  document.getElementById("stat-today").textContent = dash.stats.plannedToday + "h";
  document.getElementById("stat-today-sub").textContent =
    "Studied so far today: " + dash.stats.studiedToday + "h";

  const next = dash.stats.next;
  if (next === null) {
    document.getElementById("stat-next").textContent = "None";
    document.getElementById("stat-next-sub").textContent = "You are all caught up";
  } else {
    let when = "Due in " + next.daysLeft + " days";
    if (next.daysLeft === 0) {
      when = "Due today";
    } else if (next.daysLeft === 1) {
      when = "Due tomorrow";
    }
    document.getElementById("stat-next").textContent = next.title;
    document.getElementById("stat-next-sub").textContent = when;
  }
}

function drawDashboard() {
  drawProgress();
  drawPlan();
  drawSummary();
}

// ---------- 6. Drawing the lists (subjects and assignments) ----------
function fillSubjectChoices() {
  const current = taskSubjectBox.value;
  taskSubjectBox.innerHTML = "";
  subjects.forEach(function (subject) {
    const option = document.createElement("option");
    option.value = subject.name;
    option.textContent = subject.name;
    taskSubjectBox.appendChild(option);
  });
  if (current !== "") {
    taskSubjectBox.value = current;
  }
}

function drawSubjects() {
  subjectList.innerHTML = "";
  subjects.forEach(function (subject) {
    const item = document.createElement("li");
    item.textContent = subject.name + " (" + subject.difficulty + ")";
    subjectList.appendChild(item);
  });
}

function drawTasks() {
  taskList.innerHTML = "";
  tasks.forEach(function (task, index) {
    const item = document.createElement("li");

    let classes = "task";
    if (task.done) {
      classes = classes + " done";
    }
    if (index === lastDone) {
      classes = classes + " pop";
    }
    if (index === editingIndex) {
      classes = classes + " editing";
    }
    item.className = classes;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = task.done;
    checkbox.addEventListener("change", function () {
      toggleTask(index);
    });

    const text = document.createElement("span");
    text.className = "task-text";
    text.textContent = " " + task.title + " - " + task.subject + " - due " + task.due;

    item.appendChild(checkbox);
    item.appendChild(text);

    if (task.done) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "✓ Done";
      item.appendChild(badge);
    }

    const editButton = document.createElement("button");
    editButton.className = "edit-btn";
    editButton.textContent = "✎";
    editButton.title = "Edit this assignment";
    editButton.addEventListener("click", function () {
      startEdit(index);
    });
    item.appendChild(editButton);

    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-btn";
    deleteButton.textContent = "✕";
    deleteButton.title = "Delete this assignment";
    deleteButton.addEventListener("click", function () {
      deleteTask(index);
    });
    item.appendChild(deleteButton);

    taskList.appendChild(item);
  });
  lastDone = -1;
}

function drawLists() {
  drawSubjects();
  fillSubjectChoices();
  drawTasks();
}

// ---------- 7. Cheer message ----------
function showCheer(title) {
  const messages = ["Nice work!", "Crushed it!", "One step closer!", "Well done!"];
  const pick = messages[Math.floor(Math.random() * messages.length)];
  cheerBox.textContent = pick + " " + title + " is done.";
  cheerBox.className = "show";
  setTimeout(function () {
    cheerBox.className = "";
  }, 3000);
}

// ---------- 8. Subjects: add ----------
function addSubject() {
  const name = nameBox.value.trim();
  if (name === "") {
    return;
  }
  subjects.push({ name: name, difficulty: difficultyBox.value });
  nameBox.value = "";
  commit();
}

addButton.addEventListener("click", addSubject);

nameBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    addSubject();
  }
});

// ---------- 9. Assignments: tick, delete, edit, add ----------
function toggleTask(index) {
  const task = tasks[index];
  task.done = !task.done;
  if (task.done) {
    task.doneOn = todayString();
    lastDone = index;
  } else {
    task.doneOn = null;
  }
  commit();
  if (task.done) {
    showCheer(task.title);
  }
}

function deleteTask(index) {
  const task = tasks[index];
  const sure = confirm("Delete \"" + task.title + "\"?");
  if (!sure) {
    return;
  }
  resetEditForm();
  tasks.splice(index, 1);
  commit();
}

function resetEditForm() {
  editingIndex = -1;
  taskTitleBox.value = "";
  taskDueBox.value = "";
  addTaskButton.textContent = "Add assignment";
  cancelEditButton.style.display = "none";
}

function startEdit(index) {
  const task = tasks[index];
  editingIndex = index;

  taskTitleBox.value = task.title;
  taskSubjectBox.value = task.subject;
  taskDueBox.value = task.due;

  addTaskButton.textContent = "Save changes";
  cancelEditButton.style.display = "inline";

  taskTitleBox.focus();
  drawTasks();
}

function cancelEdit() {
  resetEditForm();
  drawTasks();
}

cancelEditButton.addEventListener("click", cancelEdit);

function addTask() {
  const title = taskTitleBox.value.trim();
  const subject = taskSubjectBox.value;
  const due = taskDueBox.value;

  if (title === "" || subject === "" || due === "") {
    alert("Please add a subject first, then enter a title, choose a subject and pick a due date.");
    return;
  }

  if (editingIndex !== -1) {
    const task = tasks[editingIndex];
    task.title = title;
    task.subject = subject;
    task.due = due;
    resetEditForm();
    commit();
    return;
  }

  tasks.push({
    title: title,
    subject: subject,
    due: due,
    done: false,
    doneOn: null,
    spent: 0
  });
  taskTitleBox.value = "";
  commit();
}

addTaskButton.addEventListener("click", addTask);

taskTitleBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    addTask();
  }
});

// ---------- 10. Study hours ----------
function logStudyHours(taskIndex, hours) {
  const task = tasks[taskIndex];
  task.spent = (task.spent || 0) + hours;
  const today = todayString();
  studyLog[today] = (studyLog[today] || 0) + hours;
  commit();
}

function applyHours() {
  let value = Number(hoursBox.value);
  if (!value || value < 1) {
    value = 1;
  }
  if (value > 12) {
    value = 12;
  }
  hoursPerDay = value;
  hoursBox.value = value;
  commit();
}

hoursBox.addEventListener("change", applyHours);
hoursBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    applyHours();
  }
});

// ---------- 11. Sample data (a stand-in for a Google Classroom import) ----------
function makeSampleTask(title, subject, dueOffset, doneOffset) {
  return {
    title: title,
    subject: subject,
    due: dateOffset(dueOffset),
    done: doneOffset !== null,
    doneOn: doneOffset !== null ? dateOffset(doneOffset) : null,
    spent: 0
  };
}

function loadSampleData() {
  const sure = confirm("This will replace your current subjects and assignments with sample data. Continue?");
  if (!sure) {
    return;
  }

  subjects = [
    { name: "Pharmacology", difficulty: "Hard" },
    { name: "Physiology", difficulty: "Medium" },
    { name: "Biochemistry", difficulty: "Hard" },
    { name: "English", difficulty: "Easy" }
  ];

  tasks = [
    makeSampleTask("Lab report", "Pharmacology", -6, -7),
    makeSampleTask("Case study", "Pharmacology", -3, -1),
    makeSampleTask("Quiz 2 prep", "Pharmacology", -2, null),
    makeSampleTask("Drug classification", "Pharmacology", 4, null),

    makeSampleTask("Cardio worksheet", "Physiology", -5, -6),
    makeSampleTask("Lab quiz", "Physiology", -1, -1),
    makeSampleTask("Respiratory report", "Physiology", 3, null),
    makeSampleTask("Exam revision", "Physiology", 6, null),

    makeSampleTask("Enzyme report", "Biochemistry", -4, null),
    makeSampleTask("Metabolism assignment", "Biochemistry", -2, null),
    makeSampleTask("Protein quiz", "Biochemistry", 2, null),

    makeSampleTask("Essay draft", "English", -3, -4),
    makeSampleTask("Presentation", "English", 5, null)
  ];

  studyLog = {};
  resetEditForm();
  commit();
}

function clearAllData() {
  const sure = confirm("This will delete ALL your subjects and assignments. Continue?");
  if (!sure) {
    return;
  }
  subjects = [];
  tasks = [];
  studyLog = {};
  resetEditForm();
  commit();
}

document.getElementById("load-sample").addEventListener("click", loadSampleData);
document.getElementById("clear-all").addEventListener("click", clearAllData);

// teacher.js announces this when a student joins a class: saving makes the server
// share a fresh summary with the new teacher
document.addEventListener("planner-updated", function () {
  saveAll();
});

// ---------- 12. Login: show the right screen and load the user's data ----------
const loginScreen = document.getElementById("login-screen");
const appScreen = document.getElementById("app-screen");
const loginError = document.getElementById("login-error");
const greeting = document.getElementById("user-greeting");

document.getElementById("google-login").addEventListener("click", function () {
  loginError.textContent = "";
  loginWithGoogle().catch(function (error) {
    loginError.textContent = "Sign-in did not work (" + error.code + ").";
  });
});

document.getElementById("logout").addEventListener("click", function () {
  logout();
});

watchLogin(function (user) {
  if (user) {
    currentUser = user;
    const name = user.displayName || user.email;
    greeting.textContent = "Hi, " + name + "!";
    loginScreen.style.display = "none";
    appScreen.style.display = "block";
    loadAll();
  } else {
    currentUser = null;
    subjects = [];
    tasks = [];
    studyLog = {};
    dash = null;
    appScreen.style.display = "none";
    loginScreen.style.display = "block";
  }
});