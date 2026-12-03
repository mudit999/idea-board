// ==========================================================
// Idea Board — vanilla JS
// ==========================================================

// ---------- Settings you can change ----------

// Colors that sheets can choose from. Add or remove hex codes here.
const PALETTE = [
  "#378ADD", // blue
  "#888780", // gray
  "#D85A30", // orange
  "#1D9E75", // green
  "#7F77DD", // purple
  "#D4537E", // pink
  "#BA7517", // amber
  "#639922", // lime
  "#E24B4A", // red
];

// Sheets created the first time the board opens.
const DEFAULT_SHEETS = [
  { name: "Idea", color: "#378ADD" },
  { name: "Scratch pad", color: "#888780" },
  { name: "Today's pick", color: "#D85A30" },
  { name: "Shortlisted idea", color: "#1D9E75" },
];

// Your Supabase project. The publishable key is meant to be public:
// your data is protected by your sign-in and the rules in supabase/setup.sql.
const SUPABASE_URL = "https://bnvdyuqitjkkxzxhfemw.supabase.co";
const SUPABASE_KEY = "sb_publishable_-WNUzKBr-q-tpBvazub8KQ_3ngzWYsj";

const LOCAL_KEY = "ideaBoard.cache"; // copy of the board kept on this device

// ---------- State ----------
// All data lives in one object. render() draws the screen from it.

let state = null; // the board: loaded from this device and Supabase after you sign in
let selectedId = null; // idea currently selected
let editingId = null; // idea currently being edited
let menuSheetId = null; // sheet whose ▾ menu is open
let menuView = "main"; // "main" or "color"
let renamingSheetId = null; // sheet whose name is being edited on its tab
let dragSheetId = null; // sheet tab being dragged

// Phone only
let actionIdeaId = null; // idea whose slide-up menu is open
let confirmDelete = false; // Delete was tapped once and is waiting for a second tap
let sheetsOpen = false; // full-screen sheet manager is showing
let sheetsEditId = null; // sheet expanded in the sheet manager

// The phone layout is used on screens 640px wide or less (same breakpoint as styles.css)
const phoneQuery = window.matchMedia("(max-width: 640px)");
const isPhone = () => phoneQuery.matches;

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function freshState() {
  const sheets = DEFAULT_SHEETS.map((s) => ({ id: makeId(), name: s.name, color: s.color }));
  return { sheets, ideas: [], currentSheetId: sheets[0].id };
}

function isValidBoard(data) {
  return data && Array.isArray(data.sheets) && data.sheets.length && Array.isArray(data.ideas);
}

// ---------- Saving to Supabase ----------
// Every change is kept on this device right away, then sent to Supabase a moment later.
// The board row has a version number. A save only goes through if nobody else saved
// since we last loaded it, so two devices can't silently overwrite each other.

let db = null; // Supabase client
let user = null; // signed-in person
let remoteVersion = 0; // version of the board in Supabase that we're editing; 0 = no board there yet

let saveTimer = null;
let retryTimer = null;
let saving = false;
let dirty = false; // changes not yet in Supabase

function cacheLocal() {
  if (!user || !state) return;
  localStorage.setItem(
    LOCAL_KEY,
    JSON.stringify({ userId: user.id, board: state, version: remoteVersion, pending: dirty })
  );
}

function readLocal() {
  try {
    const cached = JSON.parse(localStorage.getItem(LOCAL_KEY));
    return cached && isValidBoard(cached.board) ? cached : null;
  } catch {
    return null;
  }
}

function save() {
  dirty = true;
  cacheLocal();
  setSaveStatus(navigator.onLine ? "saving" : "offline");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}

async function flushSave() {
  if (saving || !user || !db) return; // a running save picks up new changes
  if (!navigator.onLine) return setSaveStatus("offline");
  clearTimeout(retryTimer);
  saving = true;
  while (dirty) {
    dirty = false;
    try {
      let rows;
      if (remoteVersion === 0) {
        const res = await db
          .from("boards")
          .insert({ user_id: user.id, data: state, version: 1 })
          .select("version");
        if (res.error) throw res.error;
        rows = res.data;
      } else {
        const res = await db
          .from("boards")
          .update({ data: state, version: remoteVersion + 1 })
          .eq("user_id", user.id)
          .eq("version", remoteVersion)
          .select("version");
        if (res.error) throw res.error;
        rows = res.data;
      }
      if (!rows.length) throw { conflict: true };
      remoteVersion = rows[0].version;
      cacheLocal();
    } catch (e) {
      saving = false;
      if (e.conflict || e.code === "23505") {
        // Someone else (another device) saved first: their board wins
        await refreshFromRemote(true);
        toast("Your board changed on another device, so it was reloaded. Your last change wasn't saved.");
        return;
      }
      console.error("Save failed", e);
      dirty = true;
      cacheLocal();
      setSaveStatus(navigator.onLine ? "error" : "offline");
      retryTimer = setTimeout(flushSave, 15000); // try again in a bit
      return;
    }
  }
  saving = false;
  setSaveStatus("saved");
}

function setSaveStatus(status) {
  const el = document.getElementById("saveStatus");
  if (!el) return;
  const phone = isPhone();
  const text = {
    saving: "Saving…",
    saved: "Saved",
    offline: phone ? "Offline" : "Offline: saved on this device",
    error: phone ? "Not saved" : "Not saved: will retry",
  };
  el.className = "save-status " + status;
  el.textContent = text[status] || "";
}

// The board as it is in Supabase, or null if there isn't one yet
async function fetchRemote() {
  const { data, error } = await db
    .from("boards")
    .select("data, version")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  return data && isValidBoard(data.data) ? data : null;
}

function applyRemote(remote) {
  state = remote.data;
  if (!state.sheets.some((s) => s.id === state.currentSheetId)) state.currentSheetId = state.sheets[0].id;
  remoteVersion = remote.version;
  dirty = false;
  selectedId = editingId = actionIdeaId = null;
  cacheLocal();
  setSaveStatus("saved");
  render();
}

// Load the latest board, unless you're in the middle of something (force skips that check)
async function refreshFromRemote(force = false) {
  if (!user || !db || !navigator.onLine) return;
  if (!force && (dirty || saving || editingId || renamingSheetId)) return;
  try {
    const remote = await fetchRemote();
    if (remote && (force || remote.version !== remoteVersion)) applyRemote(remote);
  } catch (e) {
    console.error("Refresh failed", e);
  }
}

// First sign-in on this Mac: copy the ideas from the old data/board.json
async function importOldBoard() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return null;
  try {
    const res = await fetch("/api/board", { cache: "no-store" });
    const data = res.ok ? await res.json() : null;
    if (!isValidBoard(data)) return null;
    if (!data.sheets.some((s) => s.id === data.currentSheetId)) data.currentSheetId = data.sheets[0].id;
    return data;
  } catch {
    return null;
  }
}

// Show the board for the signed-in person: this device's copy first, then the latest from Supabase
async function startBoard() {
  showSignIn(false);
  const cached = readLocal();
  const mine = cached && cached.userId === user.id ? cached : null;
  if (mine) {
    state = mine.board;
    remoteVersion = mine.version;
    dirty = mine.pending;
    render();
  } else {
    state = null;
    showMessage("Loading your board…");
  }

  if (!navigator.onLine) {
    setSaveStatus("offline");
    if (!state) showMessage("You're offline. Connect once to load your board on this device.", true);
    return;
  }

  try {
    const remote = await fetchRemote();
    if (!remote) {
      // Nothing in Supabase yet
      let imported = null;
      if (!state) imported = await importOldBoard();
      state = state || imported || freshState();
      remoteVersion = 0;
      render();
      save();
      if (imported) toast(`Copied ${imported.ideas.length} ideas from board.json`);
    } else if (mine && mine.pending && remote.version === mine.version) {
      flushSave(); // changes made offline, on top of the latest board: send them
    } else {
      if (mine && mine.pending) toast("Your board changed on another device, so changes made offline here weren't saved.");
      applyRemote(remote);
    }
  } catch (e) {
    console.error(e);
    if (!state) showMessage("Couldn't load your board. Check your connection and reload the page.", true);
    setSaveStatus("error");
  }
}

function showMessage(text, isError = false) {
  const rows = $("rows");
  rows.innerHTML = "";
  rows.append(el("div", { className: "empty" + (isError ? " error" : ""), textContent: text }));
}

// ---------- Sign-in ----------
// Email and password, for the account you created in Supabase (Authentication → Users).

function showSignIn(show = true) {
  $("signIn").hidden = !show;
  $("signInError").textContent = "";
  $("passwordInput").value = "";
  if (show) requestAnimationFrame(() => ($("emailInput").value ? $("passwordInput") : $("emailInput")).focus());
}

async function signIn(e) {
  e.preventDefault();
  const email = $("emailInput").value.trim();
  const password = $("passwordInput").value;
  if (!email || !password) return ($("signInError").textContent = "Enter your email and password.");
  const btn = $("signInBtn");
  btn.disabled = true;
  btn.textContent = "Signing in…";
  const { error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  btn.textContent = "Sign in";
  if (error) {
    console.error("Sign-in failed", error);
    $("signInError").textContent = !navigator.onLine
      ? "You're offline. Connect to sign in."
      : error.code === "invalid_credentials"
      ? "That email and password didn't match. Try again."
      : "Couldn't sign in: " + (error.message || "unknown error") + (error.status ? ` (${error.status})` : "");
    return;
  }
  // onAuthStateChange takes it from here
}

async function signOut() {
  if (dirty && !confirm("Some changes haven't reached Supabase yet. Sign out anyway and lose them?")) return;
  await db.auth.signOut();
}

// clearDevice: also forget this device's copy of the board (when you sign out on purpose)
function onSignedOut(clearDevice) {
  user = null;
  state = null;
  dirty = false;
  remoteVersion = 0;
  sheetsOpen = false;
  actionIdeaId = null;
  if (clearDevice) localStorage.removeItem(LOCAL_KEY);
  $("rows").innerHTML = "";
  $("tabs").innerHTML = "";
  setSaveStatus("");
  showSignIn(true);
}

// ---------- Helpers ----------

const $ = (id) => document.getElementById(id);

function getSheet(id) {
  return state.sheets.find((s) => s.id === id);
}

function ideasOn(sheetId) {
  return state.ideas.filter((i) => i.sheetId === sheetId);
}

function colorOwner(color, exceptSheetId) {
  return state.sheets.find(
    (s) => s.id !== exceptSheetId && s.color.toLowerCase() === color.toLowerCase()
  );
}

function freeColors() {
  return PALETTE.filter((c) => !colorOwner(c));
}

let hintTimer;
function hint(text) {
  if (isPhone()) return toast(text);
  const el = $("hint");
  el.textContent = text;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    el.textContent = "Click a cell to move it. Double-click to edit.";
  }, 2000);
}

// Phone: short message that pops up above the tabs
let toastTimer;
function toast(text) {
  const box = $("toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 2000);
}

function colorDot(color, className = "tab-color") {
  const dot = el("span", { className });
  dot.style.background = color;
  return dot;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of [].concat(children)) {
    if (child == null) continue;
    node.append(child);
  }
  return node;
}

// ---------- Actions ----------

function addIdea(text) {
  state.ideas.push({ id: makeId(), text, sheetId: state.currentSheetId, wrap: false });
  save();
  render();
  const rows = $("rows");
  rows.scrollTop = rows.scrollHeight; // show the idea you just added
}

function moveIdea(ideaId, toSheetId) {
  const idea = state.ideas.find((i) => i.id === ideaId);
  if (!idea || idea.sheetId === toSheetId) return;
  idea.sheetId = toSheetId;
  selectedId = null;
  save();
  hint("Moved to " + getSheet(toSheetId).name);
  render();
}

function deleteIdea(ideaId) {
  state.ideas = state.ideas.filter((i) => i.id !== ideaId);
  selectedId = null;
  save();
  render();
}

function toggleWrap(ideaId) {
  const idea = state.ideas.find((i) => i.id === ideaId);
  if (!idea) return;
  idea.wrap = !idea.wrap;
  save();
  render();
}

function toggleWrapAll() {
  const list = ideasOn(state.currentSheetId);
  if (!list.length) return;
  const value = !list.every((i) => i.wrap);
  list.forEach((i) => (i.wrap = value));
  save();
  render();
}

function switchSheet(sheetId) {
  state.currentSheetId = sheetId;
  selectedId = null;
  editingId = null;
  save();
  render();
}

function setSheetColor(sheetId, color) {
  const owner = colorOwner(color, sheetId);
  if (owner) {
    hint(`That color is used by "${owner.name}"`);
    return;
  }
  getSheet(sheetId).color = color;
  save();
  hint("Color updated");
  render();
}

function renameSheet(sheetId, name) {
  const trimmed = name.trim();
  if (!trimmed) return;
  getSheet(sheetId).name = trimmed;
  save();
  render();
}

function addSheet() {
  const free = freeColors();
  if (!free.length) {
    hint("No colors left. Add more to PALETTE in app.js.");
    return;
  }
  const sheet = { id: makeId(), name: "Sheet " + (state.sheets.length + 1), color: free[0] };
  state.sheets.push(sheet);
  state.currentSheetId = sheet.id;
  selectedId = null;
  save();
  render();
}

function deleteSheet(sheetId) {
  if (state.sheets.length <= 1) return;
  if (ideasOn(sheetId).length) {
    hint("Move or delete this sheet's ideas first");
    return;
  }
  state.sheets = state.sheets.filter((s) => s.id !== sheetId);
  if (state.currentSheetId === sheetId) state.currentSheetId = state.sheets[0].id;
  closeMenu();
  save();
  render();
}

// Move sheet `dragId` so it sits before or after sheet `targetId`.
function reorderSheet(dragId, targetId, after) {
  if (dragId === targetId) return;
  const sheets = state.sheets;
  const from = sheets.findIndex((s) => s.id === dragId);
  const [moved] = sheets.splice(from, 1);
  let to = sheets.findIndex((s) => s.id === targetId);
  if (after) to += 1;
  sheets.splice(to, 0, moved);
  save();
  render();
}

function closeMenu() {
  menuSheetId = null;
  menuView = "main";
}

// ---------- Rendering ----------

function render() {
  if (!state) return; // board not loaded yet
  renderRows();
  renderToolbar();
  renderTabs();
  renderActionSheet();
  renderSheetsScreen();
}

function renderRows() {
  const rows = $("rows");
  rows.innerHTML = "";
  const list = ideasOn(state.currentSheetId);

  if (!list.length) {
    rows.append(el("div", { className: "empty", textContent: "No ideas on this sheet yet" }));
    return;
  }

  list.forEach((idea, index) => {
    const sheet = getSheet(idea.sheetId);
    const isSelected = idea.id === selectedId;
    const isEditing = idea.id === editingId;

    const cell = el("div", {
      className: "cell " + (idea.wrap || isEditing ? "wrap" : "clip") + (isSelected ? " selected" : ""),
      title: idea.wrap ? "" : idea.text,
    });
    cell.style.borderLeftColor = sheet.color;

    if (isEditing) {
      const area = el("textarea", { value: idea.text, rows: 1 });
      const grow = () => {
        area.style.height = "auto";
        area.style.height = area.scrollHeight + "px";
      };
      let done = false;
      const finish = (keep) => {
        if (done) return;
        done = true;
        const text = area.value.trim();
        if (keep && text) idea.text = text;
        editingId = null;
        save();
        render();
      };
      area.addEventListener("input", grow);
      area.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          finish(false);
        }
      });
      area.addEventListener("blur", () => finish(true));
      cell.append(area);
      requestAnimationFrame(() => {
        grow();
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
      });
    } else {
      cell.textContent = idea.text;
      cell.addEventListener("click", () => {
        if (isPhone()) return openActions(idea.id);
        selectedId = isSelected ? null : idea.id;
        render();
      });
      cell.addEventListener("dblclick", () => {
        if (isPhone()) return;
        selectedId = idea.id;
        editingId = idea.id;
        render();
      });
    }

    const dots = el("div", { className: "move-dots" });
    if (isSelected && !isEditing) {
      state.sheets.forEach((s) => {
        const isHere = s.id === idea.sheetId;
        const dot = el("button", {
          className: "dot" + (isHere ? " current" : ""),
          title: isHere ? "Here now: " + s.name : "Move to " + s.name,
        });
        dot.style.background = s.color;
        if (!isHere) dot.addEventListener("click", () => moveIdea(idea.id, s.id));
        dots.append(dot);
      });
    }

    rows.append(
      el("div", { className: "row" }, [
        el("div", { className: "num", textContent: index + 1 }),
        cell,
        dots,
      ])
    );
  });
}

// One wrap button: acts on the selected cell, or on the whole sheet if nothing is selected.
function renderToolbar() {
  const btn = $("wrapBtn");
  const selected = state.ideas.find((i) => i.id === selectedId);
  let wrapped, label, title;
  if (selected) {
    wrapped = selected.wrap;
    label = wrapped ? "Unwrap text" : "Wrap text";
    title = wrapped ? "Put the selected cell back on one line" : "Wrap the selected cell onto more lines";
  } else {
    const list = ideasOn(state.currentSheetId);
    wrapped = list.length > 0 && list.every((i) => i.wrap);
    label = wrapped ? "Unwrap sheet" : "Wrap sheet";
    title = wrapped ? "Put every cell on this sheet back on one line" : "Wrap every cell on this sheet";
  }
  btn.classList.toggle("active", wrapped);
  btn.title = title;
  $("wrapLabel").textContent = label;

  // Phone: the top bar shows which sheet you're on
  const current = getSheet(state.currentSheetId);
  const sheetTitle = $("sheetTitle");
  sheetTitle.innerHTML = "";
  sheetTitle.append(colorDot(current.color), el("span", { className: "name", textContent: current.name }));
  $("addInput").placeholder = isPhone() ? "Add an idea" : "Type a new idea and press Enter";
}

function renderTabs() {
  const tabs = $("tabs");
  tabs.innerHTML = "";

  state.sheets.forEach((sheet) => {
    const isActive = sheet.id === state.currentSheetId;
    const isRenaming = sheet.id === renamingSheetId;

    const tab = el("div", { className: "tab" + (isActive ? " active" : "") });
    tab.dataset.id = sheet.id;
    if (!isPhone()) tab.style.borderTopColor = isActive ? sheet.color : "transparent";
    tab.append(colorDot(sheet.color));

    // Name: plain text, or an input while renaming
    if (isRenaming) {
      const input = el("input", { className: "tab-rename", value: sheet.name });
      let done = false;
      const finish = (keep) => {
        if (done) return;
        done = true;
        if (keep) renameSheet(sheet.id, input.value);
        renamingSheetId = null;
        render();
      };
      input.addEventListener("click", (e) => e.stopPropagation());
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      });
      input.addEventListener("blur", () => finish(true));
      tab.append(input);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    } else {
      tab.append(el("span", { textContent: sheet.name }));
    }

    tab.append(el("span", { className: "tab-count", textContent: ideasOn(sheet.id).length }));

    // ▾ button that opens the sheet menu
    const caret = el("button", { className: "tab-caret", textContent: "▾", title: "Sheet options" });
    caret.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menuSheetId === sheet.id) closeMenu();
      else {
        menuSheetId = sheet.id;
        menuView = "main";
      }
      render();
    });
    tab.append(caret);

    if (menuSheetId === sheet.id) tab.append(buildMenu(sheet));

    tab.addEventListener("click", () => {
      if (longPressed) {
        longPressed = false; // this click ends a long-press; don't switch sheets
        return;
      }
      if (!isActive) switchSheet(sheet.id);
    });
    tab.addEventListener("dblclick", () => {
      if (isPhone()) return;
      renamingSheetId = sheet.id;
      closeMenu();
      render();
    });

    // Phone: long-press a tab to open the sheet manager
    tab.addEventListener("pointerdown", () => {
      if (!isPhone()) return;
      longPressed = false;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        longPressed = true;
        openSheets(sheet.id);
      }, 500);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((type) =>
      tab.addEventListener(type, () => clearTimeout(pressTimer))
    );
    tab.addEventListener("contextmenu", (e) => {
      if (isPhone()) e.preventDefault();
    });

    // Drag and drop to reorder (desktop; the phone reorders in the sheet manager)
    tab.draggable = !isRenaming && !isPhone();
    tab.addEventListener("dragstart", (e) => {
      dragSheetId = sheet.id;
      closeMenu();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", sheet.id);
      tab.classList.add("dragging");
    });
    tab.addEventListener("dragend", () => {
      dragSheetId = null;
      clearDropMarks();
      tab.classList.remove("dragging");
    });
    tab.addEventListener("dragover", (e) => {
      if (!dragSheetId || dragSheetId === sheet.id) return;
      e.preventDefault();
      const after = isAfter(e, tab);
      clearDropMarks();
      tab.classList.add(after ? "drop-after" : "drop-before");
    });
    tab.addEventListener("dragleave", () => tab.classList.remove("drop-before", "drop-after"));
    tab.addEventListener("drop", (e) => {
      e.preventDefault();
      const id = dragSheetId;
      dragSheetId = null;
      clearDropMarks();
      if (id) reorderSheet(id, sheet.id, isAfter(e, tab));
    });

    tabs.append(tab);
  });

  const hasFree = freeColors().length > 0;
  const add = el("div", {
    className: "tab add" + (hasFree ? "" : " disabled"),
    textContent: "+",
    title: hasFree ? "Add a sheet" : "No colors left for a new sheet",
  });
  add.addEventListener("click", addSheet);
  tabs.append(add);
}

function isAfter(e, tab) {
  const box = tab.getBoundingClientRect();
  return e.clientX > box.left + box.width / 2;
}

function clearDropMarks() {
  document.querySelectorAll(".drop-before, .drop-after").forEach((t) =>
    t.classList.remove("drop-before", "drop-after")
  );
}

// The dropdown that opens from a tab's ▾ button
function buildMenu(sheet) {
  const menu = el("div", { className: "menu" });
  menu.addEventListener("click", (e) => e.stopPropagation());
  menu.addEventListener("dblclick", (e) => e.stopPropagation());
  menu.addEventListener("mousedown", (e) => e.stopPropagation());

  const item = (label, onClick, extra = "") => {
    const b = el("button", { className: "menu-item " + extra, textContent: label });
    b.addEventListener("click", onClick);
    return b;
  };

  if (menuView === "color") {
    menu.append(item("‹ Back", () => { menuView = "main"; render(); }, "muted"));
    menu.append(swatchGrid(sheet, closeMenu));
    return menu;
  }

  menu.append(
    item("Rename", () => {
      closeMenu();
      renamingSheetId = sheet.id;
      render();
    }),
    item("Change color  ›", () => {
      menuView = "color";
      render();
    })
  );

  if (state.sheets.length > 1) {
    const count = ideasOn(sheet.id).length;
    menu.append(
      el("div", { className: "menu-sep" }),
      item(
        "Delete",
        () => {
          if (count) {
            hint(`Move or delete the ${count} idea${count > 1 ? "s" : ""} on this sheet first`);
            closeMenu();
            render();
            return;
          }
          deleteSheet(sheet.id);
        },
        "danger"
      )
    );
  }
  return menu;
}

// Color swatches for a sheet. Colors used by other sheets are crossed out.
function swatchGrid(sheet, beforeChange = () => {}) {
  const grid = el("div", { className: "swatch-grid" });
  PALETTE.forEach((color) => {
    const owner = colorOwner(color, sheet.id);
    const isCurrent = color.toLowerCase() === sheet.color.toLowerCase();
    const sw = el("button", {
      className: "swatch" + (isCurrent ? " current" : "") + (owner ? " used" : ""),
      title: owner ? `Used by ${owner.name}` : isCurrent ? "Current color" : "Use this color",
    });
    sw.style.background = color;
    sw.addEventListener("click", () => {
      if (owner) return hint(`That color is used by "${owner.name}"`);
      if (isCurrent) return;
      beforeChange();
      setSheetColor(sheet.id, color);
    });
    grid.append(sw);
  });
  return grid;
}

// ---------- Phone: slide-up menu for one idea ----------

let pressTimer = null; // long-press timer on a sheet tab
let longPressed = false;

function openActions(ideaId) {
  actionIdeaId = ideaId;
  selectedId = ideaId;
  confirmDelete = false;
  render();
}

function closeActions() {
  actionIdeaId = null;
  selectedId = null;
  confirmDelete = false;
  render();
}

function renderActionSheet() {
  const root = $("actionSheet");
  root.innerHTML = "";
  const idea = isPhone() && state.ideas.find((i) => i.id === actionIdeaId);
  root.hidden = !idea;
  if (!idea) return;

  const panel = el("div", { className: "as-panel" });
  panel.addEventListener("click", (e) => e.stopPropagation());
  panel.append(el("div", { className: "as-grip" }), el("div", { className: "as-text", textContent: idea.text }));

  const others = state.sheets.filter((s) => s.id !== idea.sheetId);
  if (others.length) {
    const chips = el("div", { className: "as-chips" });
    others.forEach((s) => {
      const chip = el("button", { className: "chip" }, [colorDot(s.color, "chip-dot"), s.name]);
      chip.addEventListener("click", () => {
        actionIdeaId = null;
        confirmDelete = false;
        moveIdea(idea.id, s.id);
      });
      chips.append(chip);
    });
    panel.append(el("div", { className: "as-label", textContent: "Move to" }), chips);
  }

  const action = (icon, label, onClick, extra = "") => {
    const b = el("button", { className: "as-item " + extra }, [
      el("span", { className: "as-icon", textContent: icon }),
      label,
    ]);
    b.addEventListener("click", onClick);
    return b;
  };

  panel.append(
    action("✎", "Edit", () => {
      actionIdeaId = null;
      selectedId = idea.id;
      editingId = idea.id;
      render();
      // Focus right away, inside the tap, so the phone keyboard opens
      const area = document.querySelector(".cell textarea");
      if (area) area.focus();
    }),
    action("↵", idea.wrap ? "Unwrap text" : "Wrap text", () => toggleWrap(idea.id)),
    action(
      "🗑",
      confirmDelete ? "Tap again to delete" : "Delete",
      () => {
        if (!confirmDelete) {
          confirmDelete = true;
          return render();
        }
        actionIdeaId = null;
        confirmDelete = false;
        deleteIdea(idea.id);
      },
      "danger" + (confirmDelete ? " confirm" : "")
    )
  );

  root.append(panel);
}

// ---------- Phone: full-screen sheet manager ----------

function openSheets(sheetId = null) {
  sheetsOpen = true;
  sheetsEditId = sheetId;
  actionIdeaId = null;
  render();
}

function closeSheets() {
  sheetsOpen = false;
  sheetsEditId = null;
  render();
}

function renderSheetsScreen() {
  const root = $("sheetsScreen");
  root.innerHTML = "";
  root.hidden = !(sheetsOpen && isPhone());
  if (root.hidden) return;

  const back = el("button", { className: "icon-btn", textContent: "‹", title: "Back to ideas" });
  back.setAttribute("aria-label", "Back to ideas");
  back.addEventListener("click", closeSheets);
  const hasFree = freeColors().length > 0;
  const add = el("button", {
    className: "icon-btn" + (hasFree ? "" : " disabled"),
    textContent: "+",
    title: "Add a sheet",
  });
  add.setAttribute("aria-label", "Add a sheet");
  add.addEventListener("click", () => {
    if (!hasFree) return hint("No colors left. Add more to PALETTE in app.js.");
    addSheet();
    sheetsEditId = state.currentSheetId; // the new sheet: open it for renaming
    render();
  });
  root.append(el("div", { className: "ss-bar" }, [back, el("span", { className: "ss-title", textContent: "Sheets" }), add]));

  const list = el("div", { className: "ss-list" });
  state.sheets.forEach((sheet) => {
    const isOpen = sheet.id === sheetsEditId;
    const row = el("div", {
      className: "ss-row" + (sheet.id === state.currentSheetId ? " current" : ""),
    });
    row.dataset.id = sheet.id;

    const grip = el("span", { className: "ss-grip", textContent: "⠿", title: "Drag to reorder" });
    grip.addEventListener("pointerdown", (e) => startRowDrag(e, row, list));
    grip.addEventListener("click", (e) => e.stopPropagation());

    const name = el("span", { className: "ss-name", textContent: sheet.name });
    const main = el("div", { className: "ss-main" }, [
      grip,
      colorDot(sheet.color),
      name,
      el("span", { className: "ss-count", textContent: ideasOn(sheet.id).length }),
      el("span", { className: "ss-chevron", textContent: isOpen ? "▴" : "▾" }),
    ]);
    main.addEventListener("click", () => {
      sheetsEditId = isOpen ? null : sheet.id;
      render();
    });
    row.append(main);

    if (isOpen) row.append(sheetEditor(sheet, name));
    list.append(row);
  });
  root.append(list);

  const signOutLink = el("button", { className: "link-btn", textContent: "Sign out" });
  signOutLink.addEventListener("click", signOut);
  root.append(
    el("div", { className: "ss-note" }, [
      "Tap a sheet to rename, recolor or delete it. Drag ⠿ to reorder.",
      el("div", { className: "ss-account" }, [
        el("span", { textContent: user ? "Signed in as " + user.email : "" }),
        signOutLink,
      ]),
    ])
  );
}

// Rename, color and delete controls under an expanded sheet
function sheetEditor(sheet, nameLabel) {
  const input = el("input", { className: "ss-input", value: sheet.name, enterKeyHint: "done" });
  input.setAttribute("aria-label", "Sheet name");
  // Save the name as you type, without redrawing this screen (that would close the keyboard)
  input.addEventListener("input", () => {
    const trimmed = input.value.trim();
    if (!trimmed) return;
    sheet.name = trimmed;
    nameLabel.textContent = trimmed;
    save();
    renderTabs();
    renderToolbar();
  });
  input.addEventListener("blur", () => (input.value = sheet.name));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
  });

  const open = el("button", { className: "tool-btn", textContent: "Open sheet" });
  open.addEventListener("click", () => {
    switchSheet(sheet.id);
    closeSheets();
  });
  const buttons = [open];

  if (state.sheets.length > 1) {
    const del = el("button", { className: "tool-btn danger", textContent: "Delete sheet" });
    del.addEventListener("click", () => {
      const count = ideasOn(sheet.id).length;
      if (count) return hint(`Move or delete the ${count} idea${count > 1 ? "s" : ""} on this sheet first`);
      sheetsEditId = null;
      deleteSheet(sheet.id);
    });
    buttons.push(del);
  }

  return el("div", { className: "ss-editor" }, [
    input,
    swatchGrid(sheet),
    el("div", { className: "ss-actions" }, buttons),
  ]);
}

// Drag a sheet row by its ⠿ handle; the new order is saved when you let go
function startRowDrag(e, row, list) {
  e.preventDefault();
  row.classList.add("dragging");

  const move = (ev) => {
    const others = [...list.querySelectorAll(".ss-row")].filter((r) => r !== row);
    const before = others.find((r) => {
      const box = r.getBoundingClientRect();
      return ev.clientY < box.top + box.height / 2;
    });
    if (before) {
      if (row.nextElementSibling !== before) list.insertBefore(row, before);
    } else if (list.lastElementChild !== row) {
      list.append(row);
    }
  };
  // Listen on the whole window: moving the row in the page would otherwise lose the finger
  const end = (ev) => {
    if (ev.type === "pointerup") move(ev); // place it where the finger lifted
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    row.classList.remove("dragging");
    const order = [...list.querySelectorAll(".ss-row")].map((r) => r.dataset.id);
    const changed = order.some((id, i) => state.sheets[i].id !== id);
    if (changed) {
      state.sheets.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      save();
    }
    render();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

// ---------- Wiring ----------

$("actionSheet").addEventListener("click", closeActions); // tap outside the menu to close it
$("sheetsBtn").addEventListener("click", () => state && openSheets());

// Switching between phone and desktop layout (rotating, resizing the window)
phoneQuery.addEventListener("change", () => {
  actionIdeaId = null;
  sheetsOpen = false;
  selectedId = null;
  closeMenu();
  render();
});

$("addInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && state) {
    const text = e.target.value.trim();
    if (!text) return;
    addIdea(text);
    e.target.value = "";
  }
});

$("wrapBtn").addEventListener("click", () => {
  if (!state) return;
  if (selectedId) toggleWrap(selectedId);
  else if (ideasOn(state.currentSheetId).length) toggleWrapAll();
  else hint("Add an idea first");
});

$("deleteBtn").addEventListener("click", () => {
  if (!selectedId) return hint("Select a cell first");
  deleteIdea(selectedId);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !editingId && !renamingSheetId) {
    selectedId = null;
    actionIdeaId = null;
    sheetsOpen = false;
    closeMenu();
    render();
  }
});

// Clicking anywhere outside an open menu closes it
document.addEventListener("click", () => {
  if (menuSheetId) {
    closeMenu();
    render();
  }
});

// Sign-in and account
$("signInForm").addEventListener("submit", signIn);
$("signOutBtn").addEventListener("click", signOut);

// Back online: send waiting changes, or pick up changes from your other devices
window.addEventListener("online", () => (dirty ? flushSave() : refreshFromRemote()));
window.addEventListener("offline", () => setSaveStatus("offline"));
// Coming back to the app (switching tabs or apps): load what your other devices saved
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshFromRemote();
  else if (dirty) flushSave();
});

// ---------- Start ----------

function init() {
  // Lets the app open without signal and be added to the home screen
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Offline support unavailable", e));
  }

  if (!window.supabase) {
    // Supabase's code didn't load: offline before the app was ever opened online
    const cached = readLocal();
    if (cached) {
      state = cached.board;
      render();
      setSaveStatus("offline");
    } else {
      showMessage("You're offline. Connect once to load your board on this device.", true);
    }
    return;
  }

  db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  db.auth.onAuthStateChange((event, session) => {
    const next = session ? session.user : null;
    // setTimeout: Supabase asks not to make other Supabase calls inside this callback
    if (next && (!user || user.id !== next.id)) {
      user = next;
      $("signOutBtn").title = "Signed in as " + user.email;
      setTimeout(startBoard, 0);
    } else if (!next && event === "SIGNED_OUT") {
      setTimeout(() => onSignedOut(true), 0);
    } else if (!next && event === "INITIAL_SESSION") {
      const cached = readLocal();
      if (!navigator.onLine && cached) {
        // Can't check your sign-in without signal: show this device's copy until you're back online
        state = cached.board;
        render();
        setSaveStatus("offline");
      } else {
        setTimeout(() => onSignedOut(false), 0); // not signed in on this device yet
      }
    }
  });
}

init();
