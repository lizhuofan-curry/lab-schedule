// The board is a standalone, CSP-hashed page. Keep navigation and appearance local.
Object.assign(paths, {
  panel: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M9 3v18",
  close: "M6 6l12 12M6 18 18 6",
  arrow: "M9 6l6 6-6 6",
  database: "M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0M3 6v12c0 4 18 4 18 0V6M3 12c0 4 18 4 18 0",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5M12 8h.01",
  lock: "M4 10h16v11H4zM7 10V7a5 5 0 1 1 10 0v3M12 15v2",
  settings: "M10 2h4l.6 2.6 2.2 1.3 2.6-.8 2 3.5-2 1.8v3.2l2 1.8-2 3.5-2.6-.8-2.2 1.3L14 22h-4l-.6-2.6-2.2-1.3-2.6.8-2-3.5 2-1.8v-3.2l-2-1.8 2-3.5 2.6.8 2.2-1.3zM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0",
  palette: "M12 22a10 10 0 1 1 10-10c0 2.4-1.8 4-4 4h-2a2 2 0 0 0-1.6 3.2c1 1.4-.6 2.8-2.4 2.8ZM7 11a.6.6 0 1 1-1.2 0 .6.6 0 1 1 1.2 0M10 7a.6.6 0 1 1-1.2 0 .6.6 0 1 1 1.2 0M15 7a.6.6 0 1 1-1.2 0 .6.6 0 1 1 1.2 0M18 11a.6.6 0 1 1-1.2 0 .6.6 0 1 1 1.2 0",
});
for (const control of document.querySelectorAll("[data-icon]"))
  control.insertAdjacentHTML("afterbegin", icon(control.dataset.icon));
for (const row of $("sections").querySelectorAll("button"))
  row.insertAdjacentHTML("beforeend", icon("arrow"));

const narrowBoard = matchMedia("(max-width: 960px)");
const rail = $("rail"), toggleRail = $("railToggle");
let collapsed = false;
function showRail(open, focus = false) {
  const modal = open && narrowBoard.matches;
  if (!narrowBoard.matches) collapsed = !open;
  rail.hidden = !open;
  $("board").classList.toggle("railVisible", open);
  $("stage").inert = modal;
  $("shade").hidden = !modal;
  document.body.classList.toggle("drawerOpen", modal);
  if (modal) {
    rail.setAttribute("role", "dialog");
    rail.setAttribute("aria-modal", "true");
  } else {
    rail.removeAttribute("role");
    rail.removeAttribute("aria-modal");
  }
  toggleRail.setAttribute("aria-expanded", String(open));
  toggleRail.setAttribute("aria-label", open ? "折叠侧栏" : "展开侧栏");
  if (focus) (open ? $("closeRail") : toggleRail).focus({ preventScroll: true });
}
function restoreRail() {
  showRail(!narrowBoard.matches && !collapsed, rail.contains(document.activeElement));
}
restoreRail();
narrowBoard.addEventListener("change", restoreRail);
toggleRail.onclick = () => showRail(rail.hidden, true);
$("closeRail").onclick = $("shade").onclick = () => showRail(false, true);
function switchRail(sources) {
  $("sections").hidden = sources;
  $("sourceList").hidden = !sources;
  $("sourceTab").setAttribute("aria-pressed", String(sources));
  $("directory").setAttribute("aria-pressed", String(!sources));
}
$("directory").onclick = () => switchRail(false);
$("sourceTab").onclick = () => switchRail(true);
function visit(target) {
  switchRail(false);
  if (narrowBoard.matches) showRail(false);
  if (page !== target) showPage(target);
  render();
  window.scrollTo(0, 0);
  $("pageTitle").focus({ preventScroll: true });
}
for (const button of $("nav").querySelectorAll("[data-page]"))
  button.onclick = () => visit(button.dataset.page);
$("quickAI").onclick = () => visit("ai");
$("home").onclick = () => {
  days = 7;
  trafficMode = "today";
  customRange = null;
  switchScope("all");
  visit("all");
};

const themeColors = {warm: "#fffaf1", ink: "#18171b", night: "#0d1629", white: "#f6f8fc"};
const themeButtons = [...document.querySelectorAll("[data-theme-choice]")];
function setTheme(value) {
  const theme = Object.hasOwn(themeColors, value) ? value : "warm";
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme === "night" || theme === "ink");
  document.querySelector('meta[name="theme-color"]').content = themeColors[theme];
  for (const button of themeButtons)
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
}
let panelButton = null;
function closePanel(returnFocus = false) {
  if (!panelButton) return;
  $(panelButton.getAttribute("aria-controls")).hidden = true;
  panelButton.setAttribute("aria-expanded", "false");
  if (returnFocus) panelButton.focus({ preventScroll: true });
  panelButton = null;
}
for (const button of [$("palette"), $("settings")]) {
  button.onclick = () => {
    const same = button === panelButton;
    closePanel();
    if (same) return;
    panelButton = button;
    button.setAttribute("aria-expanded", "true");
    const panel = $(button.getAttribute("aria-controls"));
    panel.hidden = false;
    (panel.querySelector('[aria-pressed="true"]') || $("auto")).focus({ preventScroll: true });
  };
}
for (const button of themeButtons) {
  button.onclick = () => {
    const choice = button.dataset.themeChoice;
    setTheme(choice);
    try { localStorage.setItem("board.theme", choice); } catch {}
    closePanel(true);
  };
}
try { setTheme(localStorage.getItem("board.theme")); } catch { setTheme("warm"); }
addEventListener("storage", (event) => {
  if (event.key === "board.theme") setTheme(event.newValue);
});
function dismissPanel(event) {
  if (panelButton && !panelButton.parentElement.contains(event.target)) closePanel();
}
document.addEventListener("pointerdown", dismissPanel);
document.addEventListener("focusin", dismissPanel);
document.addEventListener("keydown", (event) => {
  if ($("board").hidden || $("dialog").open) return;
  if (event.key === "Escape") {
    if (panelButton) closePanel(true);
    else if (!$("shade").hidden) showRail(false, true);
  }
  if (event.key === "Tab" && !$("shade").hidden) {
    const first = $("closeRail"), last = rail.querySelector("a");
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
$("manage").onclick = $("sourceHelp").onclick = () => {
  closePanel(true);
  $("dialog").showModal();
};
function resetFrame() {
  closePanel();
  switchRail(false);
  restoreRail();
}
