import { loginWithGoogle, logout, watchLogin, loadUserData, saveUserData } from "./firebase.js";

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

// ---------- 2. Our data (loaded from the cloud after sign-in) ----------
let subjects = [];
let tasks = [];
let hoursPerDay = 3;    // how many hours the user can study each day
let studyLog = {};      // hours studied per date, like { "2026-12-12": 2 }
let currentUser = null; // who is signed in (null means nobody)
let lastDone = -1;      // which assignment was just finished
let editingIndex = -1;  // which assignment is being edited (-1 means none)

// ---------- 3. Save everything to the cloud ----------
function saveAll() {
  if (currentUser === null) {
    return;
  }
  const data = {
    subjects: subjects,
    tasks: tasks,
    hoursPerDay: hoursPerDay,
    studyLog: studyLog
  };
  saveUserData(currentUser.uid, data).catch(function (error) {
    alert("Your changes could not be saved (" + error.code + ").");
  });
}

// ---------- 4. Date helpers ----------
function todayString() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

// A date some number of days from today, as text like 2026-12-05
function dateOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + month + "-" + day;
}

// How many days from date a to date b (both like 2026-12-05)
function daysBetween(a, b) {
  return Math.round((new Date(b) - new Date(a)) / 86400000);
}

// ---------- 5. THE PROGRESS CALCULATION ----------
function calculateProgress(list) {
  const today = todayString();
  let counted = 0;
  let credit = 0;
  let overdue = 0;

  list.forEach(function (task) {
    if (task.done) {
      counted = counted + 1;
      if (task.doneOn <= task.due) {
        credit = credit + 1;
      } else {
        credit = credit + 0.6;
      }
    } else if (task.due <= today) {
      counted = counted + 1;
      if (task.due < today) {
        overdue = overdue + 1;
      }
    }
  });

  let percent = 100;
  if (counted > 0) {
    percent = Math.round((credit / counted) * 100);
  }

  return { percent: percent, counted: counted, overdue: overdue };
}

// ---------- 5b. THE STATUS: turns numbers into a label and a colour ----------
function getStatus(percent, overdue) {
  if (percent < 60 || overdue >= 2) {
    return { label: "Behind", cls: "behind" };
  }
  if (percent < 85) {
    return { label: "Slightly behind", cls: "slight" };
  }
  return { label: "On track", cls: "ontrack" };
}

function makeChip(status) {
  const chip = document.createElement("span");
  chip.className = "chip " + status.cls;
  chip.textContent = status.label;
  return chip;
}

// ---------- 5c. THE STUDY PLAN ----------
// Hours an assignment needs, based on its subject's difficulty
function difficultyHours(level) {
  if (level === "Hard") {
    return 3;
  }
  if (level === "Medium") {
    return 2;
  }
  return 1;
}

// Builds a plan for the next 7 days. Returns a list of days.
function buildPlan() {
  const today = todayString();

  // Look up each subject's difficulty and how weak it is
  const difficultyOf = {};
  const weakBoost = {};
  subjects.forEach(function (subject) {
    difficultyOf[subject.name] = subject.difficulty;
    const subjectTasks = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const result = calculateProgress(subjectTasks);
    const status = getStatus(result.percent, result.overdue);
    if (status.cls === "behind") {
      weakBoost[subject.name] = 3;
    } else if (status.cls === "slight") {
      weakBoost[subject.name] = 1;
    } else {
      weakBoost[subject.name] = 0;
    }
  });

  // List the assignments that still need study hours
  const remaining = [];
  tasks.forEach(function (task, index) {
    if (task.done) {
      return;
    }
    const needed = difficultyHours(difficultyOf[task.subject]);
    const left = needed - (task.spent || 0);
    if (left > 0) {
      remaining.push({ index: index, left: left });
    }
  });

  const days = [];

  for (let d = 0; d < 7; d++) {
    const date = dateOffset(d);

    // Today has fewer hours available if some were already studied
    let capacity = hoursPerDay;
    if (d === 0) {
      capacity = Math.max(0, hoursPerDay - (studyLog[today] || 0));
    }

    const hoursGiven = {}; // assignment position -> hours given today

    for (let block = 0; block < capacity; block++) {
      let best = null;
      let bestScore = -1000;

      remaining.forEach(function (entry) {
        if (entry.left <= 0) {
          return;
        }
        const task = tasks[entry.index];
        const isOverdue = task.due < today;

        // Skip it if its deadline has passed before this day
        if (!isOverdue && task.due < date) {
          return;
        }

        let score = difficultyHours(difficultyOf[task.subject]);
        score = score + (weakBoost[task.subject] || 0);
        if (isOverdue) {
          score = score + 20;
        } else {
          score = score + 10 / (daysBetween(date, task.due) + 1);
        }
        // Spread the day out: lower the score for hours already given today
        score = score - 1.5 * (hoursGiven[entry.index] || 0);

        if (score > bestScore) {
          bestScore = score;
          best = entry;
        }
      });

      if (best === null) {
        break; // nothing left that can be studied on this day
      }
      best.left = best.left - 1;
      hoursGiven[best.index] = (hoursGiven[best.index] || 0) + 1;
    }

    const items = Object.keys(hoursGiven).map(function (key) {
      const task = tasks[Number(key)];
      return {
        index: Number(key),
        title: task.title,
        subject: task.subject,
        hours: hoursGiven[key],
        overdue: task.due < today
      };
    });

    days.push({ date: date, items: items });
  }

  // Hours that did not fit into the 7 days
  let notScheduled = 0;
  remaining.forEach(function (entry) {
    notScheduled = notScheduled + entry.left;
  });

  return { days: days, notScheduled: notScheduled };
}

// A friendly name for each day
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

// The user says "I studied this": log the hours
function logStudyHours(taskIndex, hours) {
  const task = tasks[taskIndex];
  task.spent = (task.spent || 0) + hours;
  const today = todayString();
  studyLog[today] = (studyLog[today] || 0) + hours;
  saveAll();
  showPlan();
}

// ---------- 5d. Draw the plan ----------
function showPlan() {
  planList.innerHTML = "";

  if (tasks.length === 0) {
    planNote.textContent = "Add subjects and assignments to get a study plan.";
    return;
  }

  const plan = buildPlan();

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

      // Only today's sessions can be marked as studied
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

// Reads the hours box, keeps it between 1 and 12, and rebuilds the plan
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
  saveAll();
  showPlan();
}

// Update when the user clicks away or uses the arrows...
hoursBox.addEventListener("change", applyHours);

// ...and also when they press Enter
hoursBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    applyHours();
  }
});

// ---------- 6. Draw the progress section ----------
function showProgress() {
  progressList.innerHTML = "";

  const overall = calculateProgress(tasks);
  const overallStatus = getStatus(overall.percent, overall.overdue);
  overallBox.textContent = "Overall progress: " + overall.percent + "%";
  overallBox.appendChild(makeChip(overallStatus));

  let weakest = null;

  subjects.forEach(function (subject) {
    const subjectTasks = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const result = calculateProgress(subjectTasks);
    const status = getStatus(result.percent, result.overdue);

    if (result.counted > 0) {
      if (weakest === null || result.percent < weakest.percent) {
        weakest = { name: subject.name, percent: result.percent, status: status };
      }
    }

    const row = document.createElement("div");
    row.className = "progress-row";

    const label = document.createElement("div");
    label.textContent = subject.name + ": " + result.percent + "%";
    label.appendChild(makeChip(status));

    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("div");
    fill.className = "bar-fill " + status.cls;
    fill.style.width = result.percent + "%";
    bar.appendChild(fill);

    const note = document.createElement("div");
    note.className = "small-note";
    note.textContent = result.counted + " counted, " + result.overdue + " overdue";

    row.appendChild(label);
    row.appendChild(bar);
    row.appendChild(note);
    progressList.appendChild(row);
  });

  if (weakest === null) {
    weakestBox.textContent = "Add subjects and assignments to see where you stand.";
  } else if (weakest.status.cls === "ontrack") {
    weakestBox.textContent = "You are on track in every subject. Keep it up!";
  } else {
    weakestBox.textContent = "Focus first on: " + weakest.name + " (" + weakest.percent + "%)";
  }

  showPlan();
  showSummary();
  document.dispatchEvent(new CustomEvent("planner-updated"));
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

// ---------- 8. Subjects: draw the list and the dropdown ----------
function fillSubjectChoices() {
  taskSubjectBox.innerHTML = "";
  for (let i = 0; i < subjects.length; i++) {
    const option = document.createElement("option");
    option.value = subjects[i].name;
    option.textContent = subjects[i].name;
    taskSubjectBox.appendChild(option);
  }
}

function showSubjects() {
  subjectList.innerHTML = "";
  for (let i = 0; i < subjects.length; i++) {
    const item = document.createElement("li");
    item.textContent = subjects[i].name + " (" + subjects[i].difficulty + ")";
    subjectList.appendChild(item);
  }
  fillSubjectChoices();
  showProgress();
}

function addSubject() {
  const name = nameBox.value.trim();
  if (name === "") {
    return;
  }
  const newSubject = {
    name: name,
    difficulty: difficultyBox.value
  };
  subjects.push(newSubject);
  saveAll();
  showSubjects();
  nameBox.value = "";
}

addButton.addEventListener("click", addSubject);

nameBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    addSubject();
  }
});

// ---------- 9. Assignments: draw the list ----------
function showTasks() {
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
  showProgress();
}

// ---------- 10. Assignments: tick or untick as done ----------
function toggleTask(index) {
  const task = tasks[index];
  task.done = !task.done;
  if (task.done) {
    task.doneOn = todayString();
    lastDone = index;
  } else {
    task.doneOn = null;
  }
  saveAll();
  showTasks();
  if (task.done) {
    showCheer(task.title);
  }
}

// ---------- 11. Assignments: delete one ----------
function deleteTask(index) {
  const task = tasks[index];
  const sure = confirm("Delete \"" + task.title + "\"?");
  if (!sure) {
    return;
  }
  cancelEdit();
  tasks.splice(index, 1);
  saveAll();
  showTasks();
}

// ---------- 12. Assignments: edit one ----------
function startEdit(index) {
  const task = tasks[index];
  editingIndex = index;

  taskTitleBox.value = task.title;
  taskSubjectBox.value = task.subject;
  taskDueBox.value = task.due;

  addTaskButton.textContent = "Save changes";
  cancelEditButton.style.display = "inline";

  taskTitleBox.focus();
  showTasks();
}

function cancelEdit() {
  editingIndex = -1;
  taskTitleBox.value = "";
  taskDueBox.value = "";
  addTaskButton.textContent = "Add assignment";
  cancelEditButton.style.display = "none";
  showTasks();
}

cancelEditButton.addEventListener("click", cancelEdit);

// ---------- 13. Assignments: add a new one, or save an edit ----------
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
    saveAll();
    cancelEdit();
    return;
  }

  const newTask = {
    title: title,
    subject: subject,
    due: due,
    done: false,
    doneOn: null,
    spent: 0
  };
  tasks.push(newTask);
  saveAll();
  showTasks();
  taskTitleBox.value = "";
}

addTaskButton.addEventListener("click", addTask);

taskTitleBox.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    addTask();
  }
});

// ---------- 14. Sample data (a stand-in for a Google Classroom import) ----------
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
  saveAll();
  cancelEdit();
  showSubjects();
  showTasks();
}

function clearAllData() {
  const sure = confirm("This will delete ALL your subjects and assignments. Continue?");
  if (!sure) {
    return;
  }
  subjects = [];
  tasks = [];
  studyLog = {};
  saveAll();
  cancelEdit();
  showSubjects();
  showTasks();
}

document.getElementById("load-sample").addEventListener("click", loadSampleData);
document.getElementById("clear-all").addEventListener("click", clearAllData);

// ---------- 15. Login: show the right screen and load the user's data ----------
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

    loadUserData(user.uid)
      .then(function (data) {
        if (data !== null) {
          subjects = data.subjects || [];
          tasks = data.tasks || [];
          hoursPerDay = data.hoursPerDay || 3;
          studyLog = data.studyLog || {};
        } else {
          subjects = [];
          tasks = [];
          hoursPerDay = 3;
          studyLog = {};
        }
        hoursBox.value = hoursPerDay;
        showSubjects();
        showTasks();
      })
      .catch(function (error) {
        alert("Your data could not be loaded (" + error.code + ").");
      });
  } else {
    currentUser = null;
    subjects = [];
    tasks = [];
    studyLog = {};
    appScreen.style.display = "none";
    loginScreen.style.display = "block";
  }
});
// ---------- 16. Greeting banner and summary cards ----------
function showSummary() {
  const today = todayString();
  const overall = calculateProgress(tasks);
  const status = getStatus(overall.percent, overall.overdue);

  // Greeting that depends on the time of day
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

  // A different encouragement line each day
  const quotes = [
    "Small steps every day add up.",
    "Progress, not perfection.",
    "One focused hour beats three distracted ones.",
    "Future you will thank you for today.",
    "Start with the hardest thing while your energy is fresh."
  ];
  document.getElementById("hero-quote").textContent = quotes[new Date().getDate() % quotes.length];

  // Card 1: overall progress
  document.getElementById("stat-progress").textContent = overall.percent + "%";
  const chipBox = document.getElementById("stat-progress-chip");
  chipBox.innerHTML = "";
  chipBox.appendChild(makeChip(status));

  // Card 2: overdue
  document.getElementById("stat-overdue").textContent = overall.overdue;
  if (overall.overdue === 0) {
    document.getElementById("stat-overdue-sub").textContent = "Nothing overdue. Nice!";
  } else {
    document.getElementById("stat-overdue-sub").textContent = "Catch up on these first";
  }

  // Card 3: hours planned for today
  const plan = buildPlan();
  let planned = 0;
  plan.days[0].items.forEach(function (item) {
    planned = planned + item.hours;
  });
  document.getElementById("stat-today").textContent = planned + "h";
  document.getElementById("stat-today-sub").textContent =
    "Studied so far today: " + (studyLog[today] || 0) + "h";

  // Card 4: the nearest upcoming deadline
  let next = null;
  tasks.forEach(function (task) {
    if (!task.done && task.due >= today) {
      if (next === null || task.due < next.due) {
        next = task;
      }
    }
  });
  if (next === null) {
    document.getElementById("stat-next").textContent = "None";
    document.getElementById("stat-next-sub").textContent = "You are all caught up";
  } else {
    const left = daysBetween(today, next.due);
    let when = "Due in " + left + " days";
    if (left === 0) {
      when = "Due today";
    } else if (left === 1) {
      when = "Due tomorrow";
    }
    document.getElementById("stat-next").textContent = next.title;
    document.getElementById("stat-next-sub").textContent = when;
  }
}
// ---------- 17. Let teacher.js read our data and use our progress rules ----------
export { subjects, tasks, calculateProgress, getStatus };