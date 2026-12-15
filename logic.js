// logic.js - the rules of the planner (no database, no web code)

function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
}

// Progress for a list of assignments
function calculateProgress(tasks, today) {
  let counted = 0;
  let credit = 0;
  let overdue = 0;

  tasks.forEach(function (task) {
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

function getStatus(percent, overdue) {
  if (percent < 60 || overdue >= 2) {
    return { label: "Behind", cls: "behind" };
  }
  if (percent < 85) {
    return { label: "Slightly behind", cls: "slight" };
  }
  return { label: "On track", cls: "ontrack" };
}

function difficultyHours(level) {
  if (level === "Hard") {
    return 3;
  }
  if (level === "Medium") {
    return 2;
  }
  return 1;
}

// The 7-day study plan
function buildPlan(subjects, tasks, hoursPerDay, studyLog, today) {
  const difficultyOf = {};
  const weakBoost = {};
  subjects.forEach(function (subject) {
    difficultyOf[subject.name] = subject.difficulty;
    const list = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const result = calculateProgress(list, today);
    const status = getStatus(result.percent, result.overdue);
    if (status.cls === "behind") {
      weakBoost[subject.name] = 3;
    } else if (status.cls === "slight") {
      weakBoost[subject.name] = 1;
    } else {
      weakBoost[subject.name] = 0;
    }
  });

  const remaining = [];
  tasks.forEach(function (task, index) {
    if (task.done) {
      return;
    }
    const left = difficultyHours(difficultyOf[task.subject]) - (task.spent || 0);
    if (left > 0) {
      remaining.push({ index: index, left: left });
    }
  });

  const days = [];
  for (let d = 0; d < 7; d++) {
    const date = addDays(today, d);

    let capacity = hoursPerDay;
    if (d === 0) {
      capacity = Math.max(0, hoursPerDay - (studyLog[today] || 0));
    }

    const hoursGiven = {};
    for (let block = 0; block < capacity; block++) {
      let best = null;
      let bestScore = -1000;

      remaining.forEach(function (entry) {
        if (entry.left <= 0) {
          return;
        }
        const task = tasks[entry.index];
        const isOverdue = task.due < today;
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
        score = score - 1.5 * (hoursGiven[entry.index] || 0);

        if (score > bestScore) {
          bestScore = score;
          best = entry;
        }
      });

      if (best === null) {
        break;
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

  let notScheduled = 0;
  remaining.forEach(function (entry) {
    notScheduled = notScheduled + entry.left;
  });
  return { days: days, notScheduled: notScheduled };
}

// Everything the dashboard needs, in one object
function buildDashboard(data, today) {
  const subjects = data.subjects;
  const tasks = data.tasks;
  const studyLog = data.studyLog || {};

  const overallRaw = calculateProgress(tasks, today);
  const overall = {
    percent: overallRaw.percent,
    counted: overallRaw.counted,
    overdue: overallRaw.overdue,
    status: getStatus(overallRaw.percent, overallRaw.overdue)
  };

  let weakest = null;
  const subjectRows = subjects.map(function (subject) {
    const list = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const r = calculateProgress(list, today);
    const status = getStatus(r.percent, r.overdue);
    if (r.counted > 0 && (weakest === null || r.percent < weakest.percent)) {
      weakest = { name: subject.name, percent: r.percent, cls: status.cls };
    }
    return {
      name: subject.name,
      difficulty: subject.difficulty,
      percent: r.percent,
      counted: r.counted,
      overdue: r.overdue,
      status: status
    };
  });

  const plan = buildPlan(subjects, tasks, data.hoursPerDay || 3, studyLog, today);
  let plannedToday = 0;
  plan.days[0].items.forEach(function (item) {
    plannedToday = plannedToday + item.hours;
  });

  let next = null;
  tasks.forEach(function (task) {
    if (!task.done && task.due >= today && (next === null || task.due < next.due)) {
      next = task;
    }
  });

  return {
    overall: overall,
    subjects: subjectRows,
    weakest: weakest,
    plan: plan,
    stats: {
      plannedToday: plannedToday,
      studiedToday: studyLog[today] || 0,
      next: next ? { title: next.title, due: next.due, daysLeft: daysBetween(today, next.due) } : null
    }
  };
}

// The short summary a teacher sees for each student
function buildSummary(name, subjects, tasks, today) {
  const overall = calculateProgress(tasks, today);
  const status = getStatus(overall.percent, overall.overdue);

  let weakest = null;
  const perSubject = [];
  subjects.forEach(function (subject) {
    const list = tasks.filter(function (task) {
      return task.subject === subject.name;
    });
    const r = calculateProgress(list, today);
    const subjectStatus = getStatus(r.percent, r.overdue);
    perSubject.push({ name: subject.name, percent: r.percent, cls: subjectStatus.cls });
    if (r.counted > 0 && (weakest === null || r.percent < weakest.percent)) {
      weakest = { name: subject.name, percent: r.percent };
    }
  });

  return {
    name: name,
    percent: overall.percent,
    overdue: overall.overdue,
    status: status.label,
    statusCls: status.cls,
    weakest: weakest ? weakest.name : "",
    weakestPercent: weakest ? weakest.percent : null,
    subjects: perSubject
  };
}

module.exports = {
  addDays: addDays,
  daysBetween: daysBetween,
  calculateProgress: calculateProgress,
  getStatus: getStatus,
  difficultyHours: difficultyHours,
  buildPlan: buildPlan,
  buildDashboard: buildDashboard,
  buildSummary: buildSummary
};