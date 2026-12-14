import { catalog, state, uiState, loadStaticCatalog, getCourse } from "./state.js";
import { createRouter } from "./router.js";
import { createSyncEngine } from "./sync.js";
import { renderDashboardView } from "./views/dashboard.js";
import { renderCourseView } from "./views/course.js";
import { setupModals } from "./components/modals.js";
import { escapeHtml } from "./utils.js";

const appRoot = document.getElementById("app-root");
const srLive = document.getElementById("sr-live");
const courseSwitcher = document.getElementById("course-switcher");
const navDashboardLink = document.getElementById("nav-dashboard-link");
const toggleHeaderBtn = document.getElementById("toggle-header-btn");
const headerToggleChevron = document.getElementById("header-toggle-chevron");
const headerToggleLabel = document.getElementById("header-toggle-label");
const authStatusContainer = document.getElementById("auth-status-container");

const forceSyncBtn = document.getElementById("force-sync-btn");
const cloudConfigOpenBtn = document.getElementById("cloud-config-open-btn");
const googleSignInBtn = document.getElementById("google-signin-btn");
const emailAuthOpenBtn = document.getElementById("email-auth-open-btn");
const signOutBtn = document.getElementById("signout-btn");

function announce(msg) {
  if (srLive) srLive.textContent = msg;
}

let router = null;
let modals = null;

const syncEngine = createSyncEngine({
  onStateChange: () => renderCurrentRoute(),
  onAuthChange: () => {},
  announce
});

modals = setupModals({ syncEngine, announce });

function populateCourseSwitcher() {
  if (!courseSwitcher) return;
  const route = router ? router.getCurrentRoute() : { view: "dashboard", slug: null };
  const currentValue = route.view === "course" && route.slug ? `/courses/${route.slug}` : "/";

  const groups = catalog.categories.map(cat => {
    const courses = catalog.courses.filter(c => c.category === cat);
    if (courses.length === 0) return "";
    return `
      <optgroup label="${escapeHtml(cat)}">
        ${courses.map(c => `<option value="/courses/${escapeHtml(c.slug || c.id)}">${escapeHtml(c.shortTitle || c.title)}</option>`).join("")}
      </optgroup>
    `;
  }).join("");

  courseSwitcher.innerHTML = `
    <option value="/">Overall Progress Dashboard (${catalog.courses.length} Courses)</option>
    ${groups}
  `;
  courseSwitcher.value = currentValue;
}

function updateShellChrome(route) {
  // Highlight Dashboard link when active
  if (navDashboardLink) {
    const isDash = route.view === "dashboard";
    navDashboardLink.className = isDash
      ? "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-pine-800 text-white transition-colors"
      : "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-pine-950 bg-surface-pill hover:bg-[#E6EAE8] transition-colors";
  }

  // Update Course Switcher selection
  if (courseSwitcher) {
    const targetVal = route.view === "course" && route.slug ? `/courses/${route.slug}` : "/";
    if (courseSwitcher.value !== targetVal) {
      courseSwitcher.value = targetVal;
    }
  }

  // Update KPI Collapse Button & Auth Bar visibility
  if (toggleHeaderBtn) {
    toggleHeaderBtn.setAttribute("aria-expanded", String(!state.headerCollapsed));
    headerToggleChevron?.classList.toggle("rotate-180", state.headerCollapsed);
    if (headerToggleLabel) {
      headerToggleLabel.textContent = state.headerCollapsed ? "Show KPIs" : "Hide KPIs";
    }
  }
  if (authStatusContainer) {
    authStatusContainer.classList.toggle("hidden", state.headerCollapsed);
  }

  // Update Document Title
  if (route.view === "course" && route.slug) {
    const course = getCourse(route.slug);
    document.title = course
      ? `${course.shortTitle || course.title} — ${catalog.hubTitle}`
      : `Course Not Found — ${catalog.hubTitle}`;
  } else {
    document.title = `${catalog.hubTitle} — Dashboard`;
  }
}

function renderCurrentRoute() {
  if (!catalog.loaded || !router) return;
  const route = router.getCurrentRoute();
  updateShellChrome(route);

  if (route.view === "course" && route.slug) {
    renderCourseView(appRoot, route.slug, {
      onSaveState: opts => syncEngine.saveState(opts),
      onOpenResetCourse: course => modals.openResetModal(course),
      announce
    });
  } else {
    renderDashboardView(appRoot, {
      onSavePrefs: () => syncEngine.saveState({ includeProgress: false }),
      onOpenResetAll: () => modals.openResetModal(null)
    });
  }
}

router = createRouter(route => {
  // Reset per-course transient search/filter when switching courses
  uiState.courseSearch = "";
  uiState.courseFilter = "all";

  if (route.view === "course" && route.slug) {
    const course = getCourse(route.slug);
    if (course && state.lastCourseId !== course.id) {
      state.lastCourseId = course.id;
      syncEngine.saveState({ includeProgress: false });
    }
  }
  renderCurrentRoute();
});

// Wire Shell Header Controls
courseSwitcher?.addEventListener("change", e => {
  const target = e.target.value;
  if (target) router.navigate(target);
});

toggleHeaderBtn?.addEventListener("click", () => {
  state.headerCollapsed = !state.headerCollapsed;
  syncEngine.saveState({ includeProgress: false });
  renderCurrentRoute();
});

forceSyncBtn?.addEventListener("click", () => syncEngine.forceSync());
cloudConfigOpenBtn?.addEventListener("click", () => {
  modals.openCloudConfigModal(
    syncEngine.isFirebaseReady()
      ? "Firebase Cloud Sync is currently connected. You can update the config below or disconnect."
      : ""
  );
});
googleSignInBtn?.addEventListener("click", async () => {
  const res = await syncEngine.signInWithGoogle();
  if (res && res.needsCloudConfig) {
    modals.openCloudConfigModal(
      "Google Sign-In requires connecting a Firebase project config. Paste your config below, or click 'Use Email Account Instead'."
    );
  }
});
emailAuthOpenBtn?.addEventListener("click", () => modals.openEmailAuthModal("signin"));
signOutBtn?.addEventListener("click", () => syncEngine.signOut());

// Boot Sequence
async function boot() {
  try {
    await loadStaticCatalog();
    populateCourseSwitcher();
    await syncEngine.initAuthAndStorage();
    populateCourseSwitcher();
    renderCurrentRoute();
  } catch (err) {
    console.error("Failed to boot curriculum hub:", err);
    appRoot.innerHTML = `
      <div class="bg-white border border-rosebtn-border rounded-2xl p-8 text-center max-w-lg mx-auto my-10">
        <h2 class="text-lg font-extrabold text-pine-950">Unable to Load Course Catalog</h2>
        <p class="text-sm text-surface-muted mt-2">${escapeHtml(err.message || "Please refresh the page.")}</p>
      </div>
    `;
  }
}

boot();
