import {
  watchLogin, db, doc, setDoc, deleteDoc, collection, onSnapshot
} from "./firebase.js";

// ---------- 1. Find things on the page ----------
const studentBox = document.getElementById("hub-student");
const teacherBox = document.getElementById("hub-teacher");

// ---------- 2. What we remember while the page is open ----------
let me = null;           // the signed-in user
let profile = null;      // { role, classCode, ... } (updates live)
let code = null;         // the class code of the current class
let profileUnsub = null;
let projectsUnsub = null;
let groupUnsubs = {};    // project id -> function that stops its listener
let ideaUnsubs = {};     // group id -> function that stops its listener
let projects = [];
let groups = {};         // project id -> list of groups
let ideas = {};          // group id -> list of ideas
let selected = {};       // idea id -> true when picked for merging
const drafts = {};       // text people are typing, so redraws do not erase it

// ---------- 3. Small helpers ----------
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

function fail(error) {
  alert("Something went wrong (" + (error.code || error.message) + ").");
}

// A text box that remembers what the user typed, even when the screen redraws
function field(key, tag, placeholder, type) {
  const input = document.createElement(tag);
  if (tag === "input") {
    input.type = type || "text";
  } else {
    input.rows = 3;
    input.className = "note-input";
  }
  input.placeholder = placeholder;
  input.dataset.key = key;
  input.value = drafts[key] !== undefined ? drafts[key] : "";
  input.addEventListener("input", function () {
    drafts[key] = input.value;
  });
  return input;
}

function groupRef(g) {
  return doc(db, "classes", code, "projects", g.pid, "groups", g.id);
}

function stopListeners() {
  if (projectsUnsub) {
    projectsUnsub();
    projectsUnsub = null;
  }
  Object.keys(groupUnsubs).forEach(function (key) {
    groupUnsubs[key]();
  });
  Object.keys(ideaUnsubs).forEach(function (key) {
    ideaUnsubs[key]();
  });
  groupUnsubs = {};
  ideaUnsubs = {};
  projects = [];
  groups = {};
  ideas = {};
}

// ---------- 4. Live data: projects, groups and ideas ----------
function startClassListeners() {
  stopListeners();
  if (!code) {
    return;
  }

  projectsUnsub = onSnapshot(
    collection(db, "classes", code, "projects"),
    function (snap) {
      const list = [];
      snap.forEach(function (d) {
        const data = d.data();
        data.id = d.id;
        list.push(data);
      });
      list.sort(function (a, b) {
        return b.createdAt - a.createdAt;
      });
      projects = list;

      // Start a listener for every project's groups, stop the ones that are gone
      const ids = list.map(function (p) {
        return p.id;
      });
      ids.forEach(function (pid) {
        if (!groupUnsubs[pid]) {
          listenGroups(pid);
        }
      });
      Object.keys(groupUnsubs).forEach(function (pid) {
        if (ids.indexOf(pid) === -1) {
          groupUnsubs[pid]();
          delete groupUnsubs[pid];
          delete groups[pid];
        }
      });
      render();
    },
    function (error) {
      console.log("Could not load projects:", error.code);
    }
  );
}

function listenGroups(pid) {
  groupUnsubs[pid] = onSnapshot(
    collection(db, "classes", code, "projects", pid, "groups"),
    function (snap) {
      const list = [];
      snap.forEach(function (d) {
        const data = d.data();
        data.id = d.id;
        data.pid = pid;
        list.push(data);
      });
      list.sort(function (a, b) {
        return a.createdAt - b.createdAt;
      });
      groups[pid] = list;
      syncIdeaListeners();
      render();
    },
    function (error) {
      console.log("Could not load groups:", error.code);
    }
  );
}

// Students only need the ideas of the group(s) they belong to
function syncIdeaListeners() {
  if (!profile || profile.role !== "student") {
    return;
  }
  const mine = {};
  Object.keys(groups).forEach(function (pid) {
    groups[pid].forEach(function (g) {
      if (g.memberUids.indexOf(me.uid) !== -1) {
        mine[g.id] = g;
      }
    });
  });

  Object.keys(mine).forEach(function (gid) {
    if (!ideaUnsubs[gid]) {
      const g = mine[gid];
      ideaUnsubs[gid] = onSnapshot(
        collection(db, "classes", code, "projects", g.pid, "groups", gid, "ideas"),
        function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const data = d.data();
            data.id = d.id;
            list.push(data);
          });
          list.sort(function (a, b) {
            return (b.votes || []).length - (a.votes || []).length || a.createdAt - b.createdAt;
          });
          ideas[gid] = list;
          render();
        },
        function (error) {
          console.log("Could not load ideas:", error.code);
        }
      );
    }
  });

  Object.keys(ideaUnsubs).forEach(function (gid) {
    if (!mine[gid]) {
      ideaUnsubs[gid]();
      delete ideaUnsubs[gid];
      delete ideas[gid];
    }
  });
}

// ---------- 5. TEACHER actions ----------
function postProject() {
  const title = (drafts["p-title"] || "").trim();
  const description = (drafts["p-desc"] || "").trim();
  const due = drafts["p-due"] || "";
  let maxSize = Number(drafts["p-size"] || 3);
  if (title === "" || due === "") {
    alert("Please enter a project title and a due date.");
    return;
  }
  if (!maxSize || maxSize < 1) {
    maxSize = 1;
  }
  if (maxSize > 8) {
    maxSize = 8;
  }
  setDoc(doc(collection(db, "classes", code, "projects")), {
    title: title,
    description: description,
    due: due,
    maxSize: maxSize,
    createdAt: Date.now()
  })
    .then(function () {
      delete drafts["p-title"];
      delete drafts["p-desc"];
      delete drafts["p-due"];
      delete drafts["p-size"];
      render();
    })
    .catch(fail);
}

function deleteProject(project) {
  const sure = confirm("Delete the project \"" + project.title + "\" and hide all its groups?");
  if (!sure) {
    return;
  }
  deleteDoc(doc(db, "classes", code, "projects", project.id)).catch(fail);
}

// ---------- 6. STUDENT actions ----------
function myName() {
  return me.displayName || me.email;
}

function createGroup(project) {
  const key = "g-name-" + project.id;
  const name = (drafts[key] || "").trim();
  if (name === "") {
    alert("Please give your group a name.");
    return;
  }
  setDoc(doc(collection(db, "classes", code, "projects", project.id, "groups")), {
    name: name,
    memberUids: [me.uid],
    members: [{ uid: me.uid, name: myName() }],
    plan: "",
    tasks: [],
    ideaCount: 0,
    createdAt: Date.now()
  })
    .then(function () {
      delete drafts[key];
    })
    .catch(fail);
}

function joinGroup(group) {
  setDoc(groupRef(group), {
    memberUids: group.memberUids.concat([me.uid]),
    members: group.members.concat([{ uid: me.uid, name: myName() }])
  }, { merge: true }).catch(fail);
}

function leaveGroup(group) {
  const sure = confirm("Leave this group?");
  if (!sure) {
    return;
  }
  const remaining = group.members.filter(function (m) {
    return m.uid !== me.uid;
  });
  if (remaining.length === 0) {
    deleteDoc(groupRef(group)).catch(fail);
    return;
  }
  setDoc(groupRef(group), {
    memberUids: remaining.map(function (m) {
      return m.uid;
    }),
    members: remaining
  }, { merge: true }).catch(fail);
}

function addIdea(group) {
  const titleKey = "i-title-" + group.id;
  const detailsKey = "i-details-" + group.id;
  const title = (drafts[titleKey] || "").trim();
  const details = (drafts[detailsKey] || "").trim();
  if (title === "") {
    alert("Please give your idea a title.");
    return;
  }
  setDoc(doc(collection(db, "classes", code, "projects", group.pid, "groups", group.id, "ideas")), {
    title: title,
    details: details,
    authorUid: me.uid,
    authorName: myName(),
    votes: [],
    createdAt: Date.now()
  })
    .then(function () {
      delete drafts[titleKey];
      delete drafts[detailsKey];
      return setDoc(groupRef(group), { ideaCount: (group.ideaCount || 0) + 1 }, { merge: true });
    })
    .catch(fail);
}

function toggleVote(group, idea) {
  let votes = idea.votes || [];
  if (votes.indexOf(me.uid) === -1) {
    votes = votes.concat([me.uid]);
  } else {
    votes = votes.filter(function (uid) {
      return uid !== me.uid;
    });
  }
  setDoc(
    doc(db, "classes", code, "projects", group.pid, "groups", group.id, "ideas", idea.id),
    { votes: votes },
    { merge: true }
  ).catch(fail);
}

function deleteIdea(group, idea) {
  const sure = confirm("Delete the idea \"" + idea.title + "\"?");
  if (!sure) {
    return;
  }
  deleteDoc(doc(db, "classes", code, "projects", group.pid, "groups", group.id, "ideas", idea.id))
    .catch(fail);
}

// Combines the ticked ideas (most votes first) into the group's plan
function mergeIdeas(group) {
  const picked = (ideas[group.id] || []).filter(function (idea) {
    return selected[idea.id];
  });
  if (picked.length === 0) {
    alert("Tick at least one idea to merge.");
    return;
  }
  const lines = picked.map(function (idea, n) {
    let line = (n + 1) + ". " + idea.title;
    if (idea.details) {
      line = line + " - " + idea.details;
    }
    return line + " (by " + idea.authorName + ", " + (idea.votes || []).length + " vote(s))";
  });
  const key = "plan-" + group.id;
  const current = drafts[key] !== undefined ? drafts[key] : group.plan;
  const newPlan = (current ? current + "\n\n" : "") + "Combined plan:\n" + lines.join("\n");

  setDoc(groupRef(group), { plan: newPlan }, { merge: true })
    .then(function () {
      delete drafts[key];
      picked.forEach(function (idea) {
        delete selected[idea.id];
      });
    })
    .catch(fail);
}

function savePlan(group) {
  const key = "plan-" + group.id;
  const text = drafts[key] !== undefined ? drafts[key] : group.plan;
  setDoc(groupRef(group), { plan: text }, { merge: true })
    .then(function () {
      delete drafts[key];
    })
    .catch(fail);
}

function saveTasks(group, tasks) {
  setDoc(groupRef(group), { tasks: tasks }, { merge: true }).catch(fail);
}

function addGroupTask(group) {
  const key = "t-text-" + group.id;
  const text = (drafts[key] || "").trim();
  if (text === "") {
    return;
  }
  delete drafts[key];
  saveTasks(group, (group.tasks || []).concat([{ text: text, done: false }]));
}

// ---------- 7. Drawing: teacher side ----------
function renderTeacher() {
  teacherBox.innerHTML = "";
  const card = el("section", undefined, "card");
  card.appendChild(el("h2", "Class Projects"));
  card.appendChild(el("p",
    "Post a project for your class. Students form groups, share ideas, vote and merge them into one plan.",
    "small-note"));

  const form = el("div", undefined, "row");
  form.appendChild(field("p-title", "input", "Project title"));
  form.appendChild(field("p-due", "input", "Due date", "date"));
  const size = field("p-size", "input", "Max group size", "number");
  size.min = 1;
  size.max = 8;
  size.title = "Maximum group size";
  size.style.width = "110px";
  form.appendChild(size);
  card.appendChild(form);
  card.appendChild(field("p-desc", "textarea", "What should the groups build or solve?"));

  const post = el("button", "Post project");
  post.addEventListener("click", postProject);
  card.appendChild(post);
  teacherBox.appendChild(card);

  projects.forEach(function (project) {
    const box = el("section", undefined, "card project");
    box.appendChild(el("h2", project.title));
    box.appendChild(el("p", "Due " + project.due + " · groups of up to " + project.maxSize, "small-note"));
    if (project.description) {
      box.appendChild(el("p", project.description));
    }

    const list = groups[project.id] || [];
    if (list.length === 0) {
      box.appendChild(el("p", "No groups yet.", "small-note"));
    }
    list.forEach(function (g) {
      const gbox = el("div", undefined, "group-box");
      gbox.appendChild(el("h3", g.name));
      gbox.appendChild(el("p",
        g.members.map(function (m) {
          return m.name;
        }).join(", "), "small-note"));

      const tasks = g.tasks || [];
      const done = tasks.filter(function (t) {
        return t.done;
      }).length;
      gbox.appendChild(el("p",
        (g.ideaCount || 0) + " idea(s) · " + done + " of " + tasks.length + " task(s) done",
        "small-note"));

      const details = document.createElement("details");
      details.appendChild(el("summary", "Combined plan"));
      details.appendChild(el("div", g.plan ? g.plan : "No plan yet.", "plan-text"));
      gbox.appendChild(details);
      box.appendChild(gbox);
    });

    const remove = el("button", "Delete project", "ghost");
    remove.addEventListener("click", function () {
      deleteProject(project);
    });
    box.appendChild(remove);
    teacherBox.appendChild(box);
  });
}

// ---------- 8. Drawing: student side ----------
function renderWorkspace(box, group) {
  const work = el("div", undefined, "group-box");
  work.appendChild(el("h3", "Your group: " + group.name));
  work.appendChild(el("p",
    group.members.map(function (m) {
      return m.name;
    }).join(", "), "small-note"));

  // --- Ideas ---
  work.appendChild(el("h4", "Ideas"));
  const form = el("div", undefined, "row");
  form.appendChild(field("i-title-" + group.id, "input", "Idea title"));
  const addIdeaButton = el("button", "Add idea");
  addIdeaButton.addEventListener("click", function () {
    addIdea(group);
  });
  form.appendChild(addIdeaButton);
  work.appendChild(form);
  work.appendChild(field("i-details-" + group.id, "textarea", "Describe your idea (optional)"));

  const list = ideas[group.id] || [];
  if (list.length === 0) {
    work.appendChild(el("p", "No ideas yet. Be the first!", "small-note"));
  }
  list.forEach(function (idea) {
    const votes = idea.votes || [];
    const row = el("div", undefined, "idea-row");

    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = !!selected[idea.id];
    check.title = "Tick to include in the merged plan";
    check.addEventListener("change", function () {
      selected[idea.id] = check.checked;
    });
    row.appendChild(check);

    const text = el("div", undefined, "idea-text");
    text.appendChild(el("strong", idea.title));
    if (idea.details) {
      text.appendChild(el("div", idea.details));
    }
    text.appendChild(el("div", "by " + idea.authorName, "small-note"));
    row.appendChild(text);

    const voted = votes.indexOf(me.uid) !== -1;
    const vote = el("button", "👍 " + votes.length, voted ? "vote-btn voted" : "vote-btn");
    vote.title = "Vote for this idea";
    vote.addEventListener("click", function () {
      toggleVote(group, idea);
    });
    row.appendChild(vote);

    if (idea.authorUid === me.uid) {
      const del = el("button", "✕", "delete-btn");
      del.title = "Delete your idea";
      del.addEventListener("click", function () {
        deleteIdea(group, idea);
      });
      row.appendChild(del);
    }
    work.appendChild(row);
  });

  const merge = el("button", "Merge ticked ideas into the plan");
  merge.addEventListener("click", function () {
    mergeIdeas(group);
  });
  work.appendChild(merge);

  // --- Combined plan ---
  work.appendChild(el("h4", "Combined plan"));
  const planKey = "plan-" + group.id;
  const plan = field(planKey, "textarea", "Your merged plan will appear here. You can edit it freely.");
  plan.rows = 7;
  plan.value = drafts[planKey] !== undefined ? drafts[planKey] : (group.plan || "");
  work.appendChild(plan);
  const save = el("button", "Save plan");
  save.addEventListener("click", function () {
    savePlan(group);
  });
  work.appendChild(save);

  // --- Tasks ---
  work.appendChild(el("h4", "Tasks"));
  const tasks = group.tasks || [];
  tasks.forEach(function (task, index) {
    const row = el("div", undefined, "idea-row");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = task.done;
    check.addEventListener("change", function () {
      const updated = tasks.map(function (t, i) {
        return i === index ? { text: t.text, done: check.checked } : t;
      });
      saveTasks(group, updated);
    });
    row.appendChild(check);
    row.appendChild(el("div", task.text, task.done ? "idea-text done-text" : "idea-text"));
    const del = el("button", "✕", "delete-btn");
    del.addEventListener("click", function () {
      saveTasks(group, tasks.filter(function (t, i) {
        return i !== index;
      }));
    });
    row.appendChild(del);
    work.appendChild(row);
  });
  const taskForm = el("div", undefined, "row");
  taskForm.appendChild(field("t-text-" + group.id, "input", "Add a task, e.g. Write the introduction"));
  const addTaskButton = el("button", "Add task");
  addTaskButton.addEventListener("click", function () {
    addGroupTask(group);
  });
  taskForm.appendChild(addTaskButton);
  work.appendChild(taskForm);

  const leave = el("button", "Leave group", "ghost");
  leave.addEventListener("click", function () {
    leaveGroup(group);
  });
  work.appendChild(leave);

  box.appendChild(work);
}

function renderStudent() {
  studentBox.style.display = "block";
  studentBox.innerHTML = "";
  studentBox.appendChild(el("h2", "Class Projects"));

  if (projects.length === 0) {
    studentBox.appendChild(el("p", "Your teacher has not posted any projects yet.", "small-note"));
    return;
  }

  projects.forEach(function (project) {
    const box = el("div", undefined, "project");
    box.appendChild(el("h3", project.title));
    box.appendChild(el("p", "Due " + project.due + " · groups of up to " + project.maxSize, "small-note"));
    if (project.description) {
      box.appendChild(el("p", project.description));
    }

    const list = groups[project.id] || [];
    const mine = list.find(function (g) {
      return g.memberUids.indexOf(me.uid) !== -1;
    });

    if (mine) {
      renderWorkspace(box, mine);
    } else {
      box.appendChild(el("h4", "Join a group or start your own"));
      list.forEach(function (g) {
        const row = el("div", undefined, "idea-row");
        const text = el("div", undefined, "idea-text");
        text.appendChild(el("strong", g.name));
        text.appendChild(el("div",
          g.members.map(function (m) {
            return m.name;
          }).join(", "), "small-note"));
        row.appendChild(text);

        const full = g.members.length >= project.maxSize;
        const join = el("button", full ? "Full" : "Join");
        join.disabled = full;
        join.addEventListener("click", function () {
          joinGroup(g);
        });
        row.appendChild(join);
        box.appendChild(row);
      });

      const form = el("div", undefined, "row");
      form.appendChild(field("g-name-" + project.id, "input", "New group name"));
      const create = el("button", "Create group");
      create.addEventListener("click", function () {
        createGroup(project);
      });
      form.appendChild(create);
      box.appendChild(form);
    }
    studentBox.appendChild(box);
  });
}

// ---------- 9. Pick the right drawing, and keep the cursor where it was ----------
function render() {
  // Remember which box the user is typing in
  const active = document.activeElement;
  const activeKey = active && active.dataset ? active.dataset.key : null;
  let cursor = null;
  if (activeKey && typeof active.selectionStart === "number") {
    cursor = active.selectionStart;
  }

  if (!me || !profile || !code) {
    studentBox.style.display = "none";
    teacherBox.innerHTML = "";
    return;
  }

  if (profile.role === "teacher") {
    studentBox.style.display = "none";
    renderTeacher();
  } else if (profile.role === "student") {
    teacherBox.innerHTML = "";
    renderStudent();
  }

  // Put the cursor back
  if (activeKey) {
    const again = document.querySelector("[data-key=\"" + activeKey + "\"]");
    if (again) {
      again.focus();
      if (cursor !== null && again.setSelectionRange && again.type !== "date" && again.type !== "number") {
        again.setSelectionRange(cursor, cursor);
      }
    }
  }
}

// ---------- 10. React to signing in and out ----------
watchLogin(function (user) {
  if (profileUnsub) {
    profileUnsub();
    profileUnsub = null;
  }
  stopListeners();
  code = null;
  profile = null;
  me = user;

  if (!user) {
    render();
    return;
  }

  // Watch the profile live, so joining or leaving a class updates the hub
  profileUnsub = onSnapshot(
    doc(db, "profiles", user.uid),
    function (snap) {
      profile = snap.exists() ? snap.data() : null;
      const newCode = profile && profile.classCode ? profile.classCode : null;
      if (newCode !== code) {
        code = newCode;
        startClassListeners();
      }
      render();
    },
    function (error) {
      console.log("Could not load profile:", error.code);
    }
  );
});