import { catalog, state, hydrateCatalogObject, getCourse, getCourseUnitIds } from "./state.js";
import { escapeHtml, normalizeEmail, generateSalt, hashPassword, parseIsoMs } from "./utils.js";

/**
 * Optional Inline Firebase Configuration:
 * When deployed to Firebase Hosting (datatracker-78308), Firebase auto-initializes via
 * `/__/firebase/init.json`. When served via `node server.js`, the app connects to SQLite.
 */
const INLINE_FIREBASE_CONFIG = null;

const STORAGE_KEY = "powerbi_combined_tracker_v1";
const LOCAL_ACCOUNTS_KEY = "powerbi_accounts_v1";
const LOCAL_SESSION_KEY = "powerbi_session_v1";
const FIREBASE_CONFIG_STORAGE_KEY = "powerbi_firebase_config_v1";

let fbSdk = null;
async function loadFirebaseSdk() {
  if (fbSdk) return fbSdk;
  const [appMod, authMod, fsMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js")
  ]);
  fbSdk = { ...appMod, ...authMod, ...fsMod };
  return fbSdk;
}

export function createSyncEngine({ onStateChange, onAuthChange, announce }) {
  let sqliteAvailable = false;
  let sqliteStaticHost = false;
  let sqliteUser = null;
  let app = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let localUser = null;
  let firebaseConfigSource = null;
  let unsubscribeAuth = null;
  let unsubscribeSnapshot = null;
  let isApplyingRemoteSnapshot = false;
  let lastSyncedTime = null;
  const appId = typeof window.__app_id !== "undefined" ? window.__app_id : "default-app-id";

  // Serialized Sync Queue & Reconciliation State
  let syncLocalRev = 0;
  let syncConfirmedRev = 0;
  let syncDirty = false;
  let syncHasProgressChanges = false;
  let syncLastAction = "update"; // 'update' | 'reset' | 'reset-course'
  let syncResetCourseId = null;
  let syncSyncedUnitIds = [];
  let syncLastServerUpdatedAt = null;
  let syncDebounceTimer = null;
  let syncRetryTimer = null;
  let syncRetryAttempt = 0;
  let syncInFlightPromise = null;
  let syncQueuedAgain = false;
  let syncSessionExpired = false;
  let isSigningOut = false;

  // Header status DOM refs (resolved lazily)
  const el = id => document.getElementById(id);

  async function apiRequest(url, options = {}) {
    const { timeoutMs = 25000, ...fetchOptions } = options;
    const controller = typeof AbortController !== "undefined" && timeoutMs > 0 ? new AbortController() : null;
    const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(url, {
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(fetchOptions.headers || {})
        },
        ...(controller && !fetchOptions.signal ? { signal: controller.signal } : {}),
        ...fetchOptions
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const err = new Error(data.error || `Request failed (${response.status})`);
        err.statusCode = response.status;
        throw err;
      }
      return data;
    } catch (err) {
      if (err && err.name === "AbortError") {
        const timeoutErr = new Error("Sync request timed out. Changes are cached locally.");
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  function hydrateCurriculumFromApiInBackground() {
    if (window.location.protocol === "file:" || sqliteStaticHost) return;
    apiRequest("/api/curriculum", { method: "GET", timeoutMs: 15000 })
      .then(dbCurriculum => {
        if (dbCurriculum && Array.isArray(dbCurriculum.courses) && dbCurriculum.courses.length > 0) {
          hydrateCatalogObject(dbCurriculum);
          onStateChange();
        }
      })
      .catch(() => {
        // Static catalog is already active
      });
  }

  async function probeSqliteSession(timeoutMs = 30000) {
    if (window.location.protocol === "file:" || sqliteStaticHost) return null;
    try {
      const me = await apiRequest("/api/auth/me", { method: "GET", timeoutMs });
      if (me && (me.backend === "sqlite" || Object.prototype.hasOwnProperty.call(me, "user"))) {
        sqliteAvailable = true;
        return me;
      }
      sqliteStaticHost = true;
    } catch (err) {
      if (err && err.statusCode === 404) {
        sqliteStaticHost = true;
      }
    }
    sqliteAvailable = false;
    return null;
  }

  function getLocalAccounts() {
    try {
      const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveLocalAccounts(accounts) {
    try {
      localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
    } catch (err) {
      console.warn("Unable to save local accounts:", err);
    }
  }

  function loadLocalSession() {
    try {
      const raw = localStorage.getItem(LOCAL_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.email) {
        const accounts = getLocalAccounts();
        const acct = accounts[normalizeEmail(parsed.email)];
        if (acct) {
          return { email: acct.email, displayName: acct.displayName || "" };
        }
      }
    } catch (_) {}
    return null;
  }

  function saveLocalSession(user) {
    try {
      if (user) {
        localStorage.setItem(
          LOCAL_SESSION_KEY,
          JSON.stringify({
            email: user.email,
            displayName: user.displayName || "",
            signedInAt: new Date().toISOString()
          })
        );
      } else {
        localStorage.removeItem(LOCAL_SESSION_KEY);
      }
    } catch (err) {
      console.warn("Unable to persist local session:", err);
    }
  }

  function getStorageKeyForAccount(kind, id) {
    if (kind === "firebase" && id) return `powerbi_progress_firebase_${id}`;
    if (kind === "sqlite" && id) return `powerbi_progress_sqlite_${normalizeEmail(id)}`;
    if (kind === "local" && id) return `powerbi_progress_user_${normalizeEmail(id)}`;
    return STORAGE_KEY;
  }

  function getActiveStorageKey() {
    if (currentUser && currentUser.uid) return getStorageKeyForAccount("firebase", currentUser.uid);
    if (sqliteUser && sqliteUser.email) return getStorageKeyForAccount("sqlite", sqliteUser.email);
    if (localUser && localUser.email) return getStorageKeyForAccount("local", localUser.email);
    return STORAGE_KEY;
  }

  function hasRemoteBackend() {
    return Boolean((db && currentUser && fbSdk) || (sqliteAvailable && sqliteUser));
  }

  function isFirebaseReady() {
    return Boolean(auth && db && fbSdk);
  }

  function resetSyncTracking() {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
    syncLocalRev = 0;
    syncConfirmedRev = 0;
    syncDirty = false;
    syncHasProgressChanges = false;
    syncLastAction = "update";
    syncResetCourseId = null;
    syncSyncedUnitIds = [];
    syncLastServerUpdatedAt = null;
    syncRetryAttempt = 0;
    syncQueuedAgain = false;
    syncSessionExpired = false;
  }

  function formatAuthError(err) {
    const code = err && err.code ? err.code : "";
    const map = {
      "auth/invalid-credential": "Incorrect email or password. Please try again.",
      "auth/wrong-password": "Incorrect password. Please try again.",
      "auth/user-not-found": "No account found with that email. Switch to Create Account to register.",
      "auth/email-already-in-use": "An account with this email already exists. Try signing in instead.",
      "auth/invalid-email": "Please enter a valid email address.",
      "auth/weak-password": "Password must be at least 6 characters long.",
      "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
      "auth/popup-closed-by-user": "Google sign-in popup was closed before finishing.",
      "auth/popup-blocked": "Popup was blocked by your browser. Please allow popups for this page.",
      "auth/unauthorized-domain": "This domain is not authorized in your Firebase Console (Authentication → Settings → Authorized domains).",
      "auth/operation-not-allowed": "This sign-in provider is not enabled yet in Firebase Console → Authentication → Sign-in method.",
      "auth/network-request-failed": "Network error contacting Firebase. Check your connection."
    };
    return map[code] || (err && err.message) || "Authentication failed. Please try again.";
  }

  function parseFirebaseConfigInput(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) {
      throw new Error("Please paste your Firebase web config JSON or snippet.");
    }
    let configObj = null;
    try {
      configObj = JSON.parse(trimmed);
    } catch (_) {
      const braceStart = trimmed.indexOf("{");
      const braceEnd = trimmed.lastIndexOf("}");
      const body = braceStart !== -1 && braceEnd > braceStart ? trimmed.slice(braceStart + 1, braceEnd) : trimmed;
      const extracted = {};
      const regex = /["']?([a-zA-Z0-9_]+)["']?\s*:\s*["']([^"']+)["']/g;
      let match;
      while ((match = regex.exec(body)) !== null) {
        extracted[match[1]] = match[2];
      }
      if (Object.keys(extracted).length > 0) configObj = extracted;
    }
    if (!configObj || typeof configObj !== "object") {
      throw new Error("Could not parse Firebase config. Paste the JSON or firebaseConfig object from Firebase Console.");
    }
    const requiredKeys = ["apiKey", "authDomain", "projectId"];
    const missing = requiredKeys.filter(k => !configObj[k] || typeof configObj[k] !== "string");
    if (missing.length > 0) {
      throw new Error(`Missing required Firebase config field(s): ${missing.join(", ")}.`);
    }
    const cleanConfig = {};
    ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId", "measurementId"].forEach(k => {
      if (typeof configObj[k] === "string" && configObj[k].trim()) {
        cleanConfig[k] = configObj[k].trim();
      }
    });
    return cleanConfig;
  }

  function getStoredFirebaseConfig() {
    try {
      const raw = localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.apiKey && parsed.authDomain && parsed.projectId) {
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function resolveFirebaseConfig() {
    if (typeof window.__firebase_config !== "undefined" && window.__firebase_config) {
      try {
        const parsed = typeof window.__firebase_config === "string"
          ? JSON.parse(window.__firebase_config)
          : window.__firebase_config;
        if (parsed && parsed.apiKey) return { config: parsed, source: "env" };
      } catch (_) {}
    }
    if (INLINE_FIREBASE_CONFIG && INLINE_FIREBASE_CONFIG.apiKey && INLINE_FIREBASE_CONFIG.projectId) {
      return { config: INLINE_FIREBASE_CONFIG, source: "inline" };
    }
    const stored = getStoredFirebaseConfig();
    if (stored) return { config: stored, source: "stored" };
    return { config: null, source: null };
  }

  async function fetchFirebaseHostingConfig() {
    const host = window.location.hostname || "";
    if (
      window.location.protocol === "file:" ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1"
    ) {
      return { config: null, source: null };
    }
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timerId = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const res = await fetch("/__/firebase/init.json", {
          method: "GET",
          cache: "no-cache",
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!res.ok) return { config: null, source: null };
        const parsed = await res.json();
        if (parsed && parsed.apiKey && parsed.projectId) {
          return { config: parsed, source: "hosting" };
        }
      } finally {
        if (timerId) clearTimeout(timerId);
      }
    } catch (_) {}
    return { config: null, source: null };
  }

  function setCloudStatus(status, message) {
    const badge = el("cloud-status-badge");
    const lastLabel = el("last-synced-label");
    if (!badge) return;

    if (status === "synced") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-pine-100 text-pine-900";
      badge.innerHTML = `
        <svg class="w-3.5 h-3.5 text-pine-800" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
        </svg>
        <span>${escapeHtml(message || "Cloud Synced")}</span>
      `;
      lastSyncedTime = new Date();
      if (lastLabel) lastLabel.textContent = `Last synced ${lastSyncedTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    } else if (status === "sqlite-synced") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-pine-800 text-white";
      badge.innerHTML = `
        <svg class="w-3.5 h-3.5 text-pine-200" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
        </svg>
        <span>${escapeHtml(message || "SQLite Synced")}</span>
      `;
      lastSyncedTime = new Date();
      if (lastLabel) lastLabel.textContent = `Saved to SQLite ${lastSyncedTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    } else if (status === "syncing") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-pine-50 text-pine-800 border border-pine-200";
      badge.innerHTML = `
        <svg class="w-3.5 h-3.5 text-pine-700 animate-spin" fill="none" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
        </svg>
        <span>${escapeHtml(message || "Syncing...")}</span>
      `;
    } else if (status === "local-account") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-pine-800 text-white";
      badge.innerHTML = `
        <svg class="w-3.5 h-3.5 text-pine-200" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
        </svg>
        <span>${escapeHtml(message || "Local Account")}</span>
      `;
      lastSyncedTime = new Date();
      if (lastLabel) lastLabel.textContent = `Saved locally ${lastSyncedTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    } else if (status === "local") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-pine-100 text-pine-900";
      badge.innerHTML = `
        <span class="w-2 h-2 rounded-full bg-pine-700"></span>
        <span>${escapeHtml(message || "Local Guest Mode")}</span>
      `;
    } else if (status === "error") {
      badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rosebtn-bg text-rosebtn-text border border-rosebtn-border";
      badge.innerHTML = `
        <span class="w-2 h-2 rounded-full bg-rosebtn-text"></span>
        <span>${escapeHtml(message || "Offline / Sync Error")}</span>
      `;
    }
  }

  function updateAuthUI() {
    const cloudConfigBtnLabel = el("cloud-config-btn-label");
    const userDisplayLabel = el("user-display-label");
    const googleSignInBtn = el("google-signin-btn");
    const emailAuthOpenBtn = el("email-auth-open-btn");
    const signOutBtn = el("signout-btn");
    const footerStorageNote = el("footer-storage-note");

    if (cloudConfigBtnLabel) {
      cloudConfigBtnLabel.textContent = isFirebaseReady() ? "Cloud Connected" : "Cloud Setup";
    }
    if (!userDisplayLabel) return;

    if (currentUser && !currentUser.isAnonymous) {
      const label = currentUser.displayName
        ? `${currentUser.displayName} (${currentUser.email})`
        : currentUser.email || currentUser.uid;
      userDisplayLabel.textContent = label;
      googleSignInBtn?.classList.add("hidden");
      emailAuthOpenBtn?.classList.add("hidden");
      signOutBtn?.classList.remove("hidden");
      if (footerStorageNote) footerStorageNote.textContent = "Firebase Cloud Sync active across devices with local offline cache.";
      onAuthChange?.();
      return;
    }

    if (currentUser && currentUser.isAnonymous) {
      userDisplayLabel.textContent = `Cloud Session ID: ${currentUser.uid.slice(0, 10)}…`;
      googleSignInBtn?.classList.remove("hidden");
      emailAuthOpenBtn?.classList.remove("hidden");
      signOutBtn?.classList.add("hidden");
      if (footerStorageNote) footerStorageNote.textContent = "Firebase Cloud Sync connected. Sign in with Google or Email to sync across devices.";
      onAuthChange?.();
      return;
    }

    if (sqliteAvailable && sqliteUser) {
      const label = sqliteUser.displayName
        ? `${sqliteUser.displayName} (${sqliteUser.email})`
        : sqliteUser.email;
      userDisplayLabel.textContent = label;
      googleSignInBtn?.classList.add("hidden");
      emailAuthOpenBtn?.classList.toggle("hidden", !syncSessionExpired);
      signOutBtn?.classList.remove("hidden");
      if (syncSessionExpired) {
        setCloudStatus("error", "Session Expired — Sign In to Sync");
        if (footerStorageNote) footerStorageNote.textContent = `SQLite session expired. Changes are cached locally — sign in again as ${sqliteUser.email} to sync.`;
      } else if (syncDirty || syncInFlightPromise || syncDebounceTimer) {
        setCloudStatus("syncing", "Saving to SQLite...");
        if (footerStorageNote) footerStorageNote.textContent = `Connected to SQLite database (data/powerbi_tracker.db) as ${sqliteUser.email}.`;
      } else {
        setCloudStatus("sqlite-synced", "SQLite Synced");
        if (footerStorageNote) footerStorageNote.textContent = `Connected to SQLite database (data/powerbi_tracker.db) as ${sqliteUser.email}.`;
      }
      onAuthChange?.();
      return;
    }

    if (localUser && localUser.email) {
      const label = localUser.displayName
        ? `${localUser.displayName} (${localUser.email})`
        : localUser.email;
      userDisplayLabel.textContent = label;
      googleSignInBtn?.classList.add("hidden");
      emailAuthOpenBtn?.classList.add("hidden");
      signOutBtn?.classList.remove("hidden");
      setCloudStatus("local-account", "Local Account");
      if (footerStorageNote) footerStorageNote.textContent = `Signed in locally as ${localUser.email}. Connect Firebase via Cloud Setup for cross-device sync.`;
      onAuthChange?.();
      return;
    }

    if (isFirebaseReady()) {
      userDisplayLabel.textContent = "Firebase ready — sign in to sync";
      setCloudStatus("local", "Cloud Ready (Sign In)");
      if (footerStorageNote) footerStorageNote.textContent = "Firebase connected. Sign in with Google or Email to sync progress across devices.";
    } else if (sqliteAvailable) {
      userDisplayLabel.textContent = "Guest — sign in to save to SQLite";
      setCloudStatus("local", "SQLite Ready");
      if (footerStorageNote) footerStorageNote.textContent = "SQLite database connected. Sign in or create an account to persist progress in SQLite.";
    } else {
      userDisplayLabel.textContent = "Guest (Local Browser Storage)";
      setCloudStatus("local", "Local Guest Mode");
      if (footerStorageNote) footerStorageNote.textContent = "Local browser storage active. Sign in with Google or Email when hosted on Firebase.";
    }
    googleSignInBtn?.classList.remove("hidden");
    emailAuthOpenBtn?.classList.remove("hidden");
    signOutBtn?.classList.add("hidden");
    onAuthChange?.();
  }

  function getUserProgressDocRef(uid) {
    return fbSdk.doc(db, "artifacts", appId, "users", uid, "progress", "powerbi_hub");
  }

  function readStateFromStorageKey(key) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (err) {
      console.warn("Unable to read LocalStorage:", err);
      return null;
    }
  }

  function applyParsedState(parsed, resetDefaults = false) {
    if (resetDefaults) {
      state.activeTab = "combined";
      state.courseTabs = { "power-bi": "combined" };
      state.lastCourseId = null;
      state.dashboardLayout = "grouped";
      state.completedUnitIds = [];
      state.expandedPathIds = [...catalog.allPathIds];
      state.expandedModuleKeys = [];
      state.headerCollapsed = false;
    }
    if (!parsed || typeof parsed !== "object") return;

    if (parsed.courseTabs && typeof parsed.courseTabs === "object" && !Array.isArray(parsed.courseTabs)) {
      state.courseTabs = { ...state.courseTabs, ...parsed.courseTabs };
    }
    if (typeof parsed.activeTab === "string" && parsed.activeTab.length <= 64) {
      state.activeTab = parsed.activeTab;
      if (!parsed.courseTabs || !parsed.courseTabs["power-bi"]) {
        state.courseTabs["power-bi"] = parsed.activeTab;
      }
    } else if (state.courseTabs["power-bi"]) {
      state.activeTab = state.courseTabs["power-bi"];
    }

    if (typeof parsed.lastCourseId === "string" && parsed.lastCourseId.trim()) {
      state.lastCourseId = parsed.lastCourseId.trim();
    } else if (parsed.lastCourseId === null) {
      state.lastCourseId = null;
    }

    if (parsed.dashboardLayout === "grid" || parsed.dashboardLayout === "grouped") {
      state.dashboardLayout = parsed.dashboardLayout;
    }
    if (Array.isArray(parsed.completedUnitIds)) {
      state.completedUnitIds = [...new Set(parsed.completedUnitIds.filter(id => typeof id === "string"))];
    }
    if (Array.isArray(parsed.expandedPathIds)) {
      state.expandedPathIds = parsed.expandedPathIds.filter(id => typeof id === "string");
    }
    if (Array.isArray(parsed.expandedModuleKeys)) {
      state.expandedModuleKeys = parsed.expandedModuleKeys.filter(id => typeof id === "string");
    }
    if (typeof parsed.headerCollapsed === "boolean") {
      state.headerCollapsed = parsed.headerCollapsed;
    }
  }

  function loadLocalState() {
    const parsed = readStateFromStorageKey(getActiveStorageKey());
    applyParsedState(parsed, true);
    if (parsed && parsed._syncMeta && typeof parsed._syncMeta === "object") {
      syncDirty = Boolean(parsed._syncMeta.dirty);
      syncLastAction = parsed._syncMeta.lastAction || "update";
      syncResetCourseId = parsed._syncMeta.resetCourseId || null;
      syncSyncedUnitIds = Array.isArray(parsed._syncMeta.syncedUnitIds) ? [...parsed._syncMeta.syncedUnitIds] : [];
      syncLastServerUpdatedAt = typeof parsed._syncMeta.lastServerUpdatedAt === "string"
        ? parsed._syncMeta.lastServerUpdatedAt
        : null;
    }
  }

  function saveLocalState(metaOverrides = null) {
    try {
      const payload = {
        activeTab: state.courseTabs["power-bi"] || state.activeTab || "combined",
        courseTabs: state.courseTabs,
        lastCourseId: state.lastCourseId,
        dashboardLayout: state.dashboardLayout,
        completedUnitIds: state.completedUnitIds,
        expandedPathIds: state.expandedPathIds,
        expandedModuleKeys: state.expandedModuleKeys,
        headerCollapsed: state.headerCollapsed,
        _syncMeta: {
          dirty: syncDirty,
          lastAction: syncLastAction,
          resetCourseId: syncResetCourseId,
          syncedUnitIds: syncSyncedUnitIds,
          lastServerUpdatedAt: syncLastServerUpdatedAt,
          updatedAt: new Date().toISOString(),
          ...(metaOverrides || {})
        }
      };
      localStorage.setItem(getActiveStorageKey(), JSON.stringify(payload));
      if (!currentUser && !sqliteUser) {
        lastSyncedTime = new Date();
        const lastLabel = el("last-synced-label");
        if (lastLabel) {
          lastLabel.textContent = `Saved locally ${lastSyncedTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
        }
      }
    } catch (err) {
      console.warn("Unable to write LocalStorage:", err);
    }
  }

  function clearGuestCompletedProgress() {
    try {
      const guest = readStateFromStorageKey(STORAGE_KEY);
      if (guest && Array.isArray(guest.completedUnitIds) && guest.completedUnitIds.length > 0) {
        guest.completedUnitIds = [];
        localStorage.setItem(STORAGE_KEY, JSON.stringify(guest));
      }
    } catch (err) {
      console.warn("Unable to clear merged guest progress:", err);
    }
  }

  function reconcileRemoteWithLocalCache(remoteProgress, cachedEntry, guestCompleted = []) {
    const serverUnits = Array.isArray(remoteProgress && remoteProgress.completedUnitIds)
      ? [...new Set(remoteProgress.completedUnitIds)]
      : [];
    const serverUpdatedAt = remoteProgress && typeof remoteProgress.updatedAt === "string"
      ? remoteProgress.updatedAt
      : null;
    const guestUnits = Array.isArray(guestCompleted) ? [...new Set(guestCompleted)] : [];
    const meta = cachedEntry && cachedEntry._syncMeta && typeof cachedEntry._syncMeta === "object"
      ? cachedEntry._syncMeta
      : null;
    const cachedUnits = cachedEntry && Array.isArray(cachedEntry.completedUnitIds)
      ? [...new Set(cachedEntry.completedUnitIds)]
      : null;

    const serverMs = parseIsoMs(serverUpdatedAt);
    const lastKnownServerMs = parseIsoMs(meta && meta.lastServerUpdatedAt);
    const serverRolledBack = Number.isFinite(lastKnownServerMs) &&
      (!Number.isFinite(serverMs) || serverMs < lastKnownServerMs);

    if (meta && meta.dirty === true && cachedUnits !== null) {
      if (meta.lastAction === "reset" && cachedUnits.length === 0) {
        const finalUnits = [...guestUnits];
        return {
          resolvedState: { ...(remoteProgress || {}), ...(cachedEntry || {}), completedUnitIds: finalUnits },
          needsPush: true,
          pendingAction: finalUnits.length === 0 ? "reset" : "update",
          syncedUnitIds: serverUnits,
          serverUpdatedAt
        };
      }

      let mergedUnits;
      if (serverRolledBack) {
        mergedUnits = [...new Set([...cachedUnits, ...guestUnits])];
      } else {
        const baseSet = new Set(Array.isArray(meta.syncedUnitIds) ? meta.syncedUnitIds : []);
        const localSet = new Set(cachedUnits);
        const addedLocally = [...localSet].filter(id => !baseSet.has(id));
        const removedLocally = new Set([...baseSet].filter(id => !localSet.has(id)));
        const mergedSet = new Set(serverUnits);
        removedLocally.forEach(id => mergedSet.delete(id));
        addedLocally.forEach(id => mergedSet.add(id));
        guestUnits.forEach(id => mergedSet.add(id));
        mergedUnits = [...mergedSet];
      }

      return {
        resolvedState: { ...(remoteProgress || {}), ...(cachedEntry || {}), completedUnitIds: mergedUnits },
        needsPush: true,
        pendingAction: "update",
        syncedUnitIds: serverUnits,
        serverUpdatedAt
      };
    }

    if (meta && serverRolledBack && cachedUnits !== null) {
      const recoveredUnits = [...new Set([...cachedUnits, ...guestUnits])];
      return {
        resolvedState: { ...(remoteProgress || {}), ...(cachedEntry || {}), completedUnitIds: recoveredUnits },
        needsPush: true,
        pendingAction: recoveredUnits.length === 0 ? "reset" : "update",
        syncedUnitIds: serverUnits,
        serverUpdatedAt: meta.lastServerUpdatedAt || serverUpdatedAt
      };
    }

    const serverSet = new Set(serverUnits);
    const mergedUnits = [...new Set([...serverUnits, ...guestUnits])];
    const hasGuestAdditions = mergedUnits.length > serverSet.size;
    return {
      resolvedState: { ...(remoteProgress || {}), completedUnitIds: mergedUnits },
      needsPush: hasGuestAdditions,
      pendingAction: "update",
      syncedUnitIds: serverUnits,
      serverUpdatedAt
    };
  }

  function scheduleSyncRetry() {
    if (syncRetryTimer || !hasRemoteBackend() || syncSessionExpired || isSigningOut) return;
    if (syncRetryAttempt >= 4) return;
    const delayMs = Math.min(12000, 1500 * Math.pow(2, syncRetryAttempt));
    syncRetryAttempt += 1;
    syncRetryTimer = setTimeout(() => {
      syncRetryTimer = null;
      if (syncDirty && hasRemoteBackend() && !syncSessionExpired && !isSigningOut) {
        runSyncLoop();
      }
    }, delayMs);
  }

  async function executeSingleRemoteSync() {
    const targetRev = syncLocalRev;
    const sendProgress = syncHasProgressChanges || syncLastAction === "reset" || syncLastAction === "reset-course";
    const action = syncLastAction;
    const resetCourseId = syncResetCourseId;

    const snapshot = {
      activeTab: state.courseTabs["power-bi"] || state.activeTab || "combined",
      courseTabs: { ...state.courseTabs },
      lastCourseId: state.lastCourseId || null,
      dashboardLayout: state.dashboardLayout === "grid" ? "grid" : "grouped",
      completedUnitIds: [...state.completedUnitIds],
      expandedPathIds: [...state.expandedPathIds],
      expandedModuleKeys: [...state.expandedModuleKeys],
      headerCollapsed: Boolean(state.headerCollapsed)
    };

    // 1. Firebase Cloud Sync
    if (db && currentUser && fbSdk) {
      try {
        setCloudStatus("syncing", "Syncing...");
        const docRef = getUserProgressDocRef(currentUser.uid);
        const docPayload = {
          activeTab: snapshot.activeTab,
          courseTabs: snapshot.courseTabs,
          lastCourseId: snapshot.lastCourseId,
          dashboardLayout: snapshot.dashboardLayout,
          expandedPathIds: snapshot.expandedPathIds,
          expandedModuleKeys: snapshot.expandedModuleKeys,
          headerCollapsed: snapshot.headerCollapsed,
          updatedAt: fbSdk.serverTimestamp()
        };
        if (sendProgress) {
          docPayload.completedUnitIds = snapshot.completedUnitIds;
        }
        await fbSdk.setDoc(docRef, docPayload, { merge: true });
        syncRetryAttempt = 0;
        syncConfirmedRev = Math.max(syncConfirmedRev, targetRev);
        if (sendProgress) {
          syncSyncedUnitIds = [...snapshot.completedUnitIds];
        }
        syncLastServerUpdatedAt = new Date().toISOString();
        if (syncLocalRev === targetRev) {
          syncDirty = false;
          syncHasProgressChanges = false;
          syncLastAction = "update";
          syncResetCourseId = null;
          setCloudStatus("synced", "Cloud Synced");
        } else {
          syncQueuedAgain = true;
        }
        saveLocalState();
      } catch (err) {
        console.error("Firestore sync error:", err);
        syncDirty = true;
        saveLocalState();
        setCloudStatus("error", "Sync Error (Saved Locally)");
        scheduleSyncRetry();
      }
      return;
    }

    // 2. SQLite Database Persistence
    if (sqliteAvailable && sqliteUser) {
      try {
        setCloudStatus("syncing", "Saving to SQLite...");
        let res;
        if (action === "reset" && snapshot.completedUnitIds.length === 0) {
          res = await apiRequest("/api/progress", { method: "DELETE" });
        } else if (action === "reset-course" && resetCourseId) {
          res = await apiRequest(`/api/progress?courseId=${encodeURIComponent(resetCourseId)}`, { method: "DELETE" });
        } else {
          const body = {
            activeTab: snapshot.activeTab,
            courseTabs: snapshot.courseTabs,
            lastCourseId: snapshot.lastCourseId,
            dashboardLayout: snapshot.dashboardLayout,
            expandedPathIds: snapshot.expandedPathIds,
            expandedModuleKeys: snapshot.expandedModuleKeys,
            headerCollapsed: snapshot.headerCollapsed
          };
          if (sendProgress) {
            body.completedUnitIds = snapshot.completedUnitIds;
          }
          res = await apiRequest("/api/progress", {
            method: "PUT",
            body: JSON.stringify(body)
          });
        }

        syncRetryAttempt = 0;
        syncSessionExpired = false;
        syncConfirmedRev = Math.max(syncConfirmedRev, targetRev);
        if (sendProgress) {
          syncSyncedUnitIds = [...snapshot.completedUnitIds];
        }
        if (res && res.progress && typeof res.progress.updatedAt === "string") {
          syncLastServerUpdatedAt = res.progress.updatedAt;
        }
        if (syncLocalRev === targetRev) {
          syncDirty = false;
          syncHasProgressChanges = false;
          syncLastAction = "update";
          syncResetCourseId = null;
          setCloudStatus("sqlite-synced", "SQLite Synced");
        } else {
          syncQueuedAgain = true;
        }
        saveLocalState();
      } catch (err) {
        console.error("SQLite save error:", err);
        syncDirty = true;
        if (err && err.statusCode === 401) {
          syncSessionExpired = true;
          saveLocalState();
          updateAuthUI();
        } else {
          saveLocalState();
          setCloudStatus("error", navigator.onLine === false ? "Offline (Saved Locally)" : "Sync Retrying (Saved Locally)");
          scheduleSyncRetry();
        }
      }
    }
  }

  async function runSyncLoop() {
    if (!hasRemoteBackend() || syncSessionExpired) return;
    if (syncInFlightPromise) {
      syncQueuedAgain = true;
      return syncInFlightPromise;
    }
    syncInFlightPromise = (async () => {
      do {
        syncQueuedAgain = false;
        await executeSingleRemoteSync();
      } while (syncQueuedAgain && hasRemoteBackend() && !syncSessionExpired);
    })().finally(() => {
      syncInFlightPromise = null;
    });
    return syncInFlightPromise;
  }

  async function flushPendingSync() {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
    if (hasRemoteBackend() && !syncSessionExpired && (syncDirty || syncInFlightPromise)) {
      await runSyncLoop();
    }
    return !syncDirty;
  }

  function sendKeepaliveProgressFlush() {
    if (!sqliteAvailable || !sqliteUser || syncSessionExpired) return;
    if (!syncDirty && !syncDebounceTimer) return;
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    saveLocalState();
    const sendProgress = syncHasProgressChanges || syncLastAction === "reset" || syncLastAction === "reset-course";
    const body = {
      activeTab: state.courseTabs["power-bi"] || state.activeTab || "combined",
      courseTabs: state.courseTabs,
      lastCourseId: state.lastCourseId,
      dashboardLayout: state.dashboardLayout,
      expandedPathIds: state.expandedPathIds,
      expandedModuleKeys: state.expandedModuleKeys,
      headerCollapsed: state.headerCollapsed
    };
    if (sendProgress) {
      body.completedUnitIds = state.completedUnitIds;
    }
    try {
      fetch("/api/progress", {
        method: "PUT",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).catch(() => {});
    } catch (_) {}
  }

  async function saveState(options = {}) {
    const opts = typeof options === "boolean"
      ? { immediate: options, includeProgress: true }
      : (options || {});
    const immediate = Boolean(opts.immediate);
    const includeProgress = opts.includeProgress !== false;
    const action = opts.action || "update";

    if (isApplyingRemoteSnapshot && !immediate) {
      saveLocalState();
      return;
    }

    syncLocalRev += 1;
    if (includeProgress) {
      syncHasProgressChanges = true;
    }
    if (action === "reset") {
      syncLastAction = "reset";
      syncResetCourseId = null;
    } else if (action === "reset-course" && opts.courseId) {
      syncLastAction = "reset-course";
      syncResetCourseId = opts.courseId;
    } else if (includeProgress) {
      syncLastAction = "update";
      syncResetCourseId = null;
    }

    if (hasRemoteBackend()) {
      syncDirty = true;
    }
    saveLocalState();

    if (hasRemoteBackend()) {
      if (syncRetryTimer) {
        clearTimeout(syncRetryTimer);
        syncRetryTimer = null;
      }
      syncRetryAttempt = 0;

      if (syncSessionExpired && !immediate) {
        updateAuthUI();
        return;
      }
      if (immediate) {
        syncSessionExpired = false;
        if (syncDebounceTimer) {
          clearTimeout(syncDebounceTimer);
          syncDebounceTimer = null;
        }
        await runSyncLoop();
        return;
      }

      const delayMs = syncHasProgressChanges ? 180 : 450;
      if (!syncInFlightPromise) {
        setCloudStatus("syncing", db && currentUser && fbSdk ? "Syncing..." : "Saving to SQLite...");
      }
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      syncDebounceTimer = setTimeout(() => {
        syncDebounceTimer = null;
        runSyncLoop();
      }, delayMs);
      return;
    }

    if (localUser) {
      setCloudStatus("local-account", "Local Account");
    } else if (sqliteAvailable) {
      setCloudStatus("local", "SQLite Ready");
    } else {
      setCloudStatus("local", isFirebaseReady() ? "Cloud Ready (Sign In)" : "Local Guest Mode");
    }
  }

  async function resetProgress(courseId = null) {
    if (courseId) {
      const course = getCourse(courseId);
      const removeSet = new Set(getCourseUnitIds(course));
      state.completedUnitIds = state.completedUnitIds.filter(id => !removeSet.has(id));
      onStateChange();
      announce?.(`Reset all progress for ${course ? course.title : courseId}.`);
      await saveState({ immediate: true, includeProgress: true, action: "reset-course", courseId });
    } else {
      state.completedUnitIds = [];
      onStateChange();
      announce?.("All curriculum progress across all courses has been reset.");
      await saveState({ immediate: true, includeProgress: true, action: "reset" });
    }
  }

  async function forceSync() {
    if ((isFirebaseReady() && currentUser) || (sqliteAvailable && sqliteUser)) {
      await saveState({ immediate: true, includeProgress: true });
      announce?.("Progress synced with database.");
      return;
    }
    saveLocalState();
    if (localUser) setCloudStatus("local-account", "Saved Locally");
    else if (sqliteAvailable) setCloudStatus("local", "Saved Locally (Sign in for SQLite)");
    else setCloudStatus("local", "Saved Locally");
    announce?.("Progress saved locally.");
  }

  async function registerLocalAccount(email, password, displayName) {
    const normEmail = normalizeEmail(email);
    const accounts = getLocalAccounts();
    if (accounts[normEmail]) {
      throw new Error("An account with this email already exists. Switch to Sign In instead.");
    }
    const salt = generateSalt();
    const passwordHash = await hashPassword(password, salt);
    const cleanName = String(displayName || "").trim();

    accounts[normEmail] = {
      email: normEmail,
      displayName: cleanName,
      salt,
      passwordHash,
      createdAt: new Date().toISOString()
    };
    saveLocalAccounts(accounts);

    const guestCompleted = !localUser && !sqliteUser && !currentUser ? [...state.completedUnitIds] : [];
    localUser = { email: normEmail, displayName: cleanName };
    saveLocalSession(localUser);
    resetSyncTracking();

    state.completedUnitIds = [...new Set(guestCompleted)];
    saveLocalState();
    if (guestCompleted.length > 0) clearGuestCompletedProgress();
    updateAuthUI();
    onStateChange();
    announce?.(`Created local account and signed in as ${cleanName || normEmail}.`);
  }

  async function signInLocalAccount(email, password) {
    const normEmail = normalizeEmail(email);
    const accounts = getLocalAccounts();
    const acct = accounts[normEmail];
    if (!acct) {
      throw new Error("No local account found for this email. Switch to Create Account to register.");
    }
    const candidateHash = await hashPassword(password, acct.salt);
    if (candidateHash !== acct.passwordHash) {
      throw new Error("Incorrect password. Please try again.");
    }

    const guestCompleted = !localUser && !sqliteUser && !currentUser ? [...state.completedUnitIds] : [];
    localUser = { email: acct.email, displayName: acct.displayName || "" };
    saveLocalSession(localUser);
    resetSyncTracking();

    const savedAccountState = readStateFromStorageKey(getActiveStorageKey());
    applyParsedState(savedAccountState, true);
    state.completedUnitIds = [...new Set([...state.completedUnitIds, ...guestCompleted])];

    saveLocalState();
    if (guestCompleted.length > 0) clearGuestCompletedProgress();
    updateAuthUI();
    onStateChange();
    announce?.(`Signed in locally as ${localUser.displayName || localUser.email}.`);
  }

  async function attachCloudSyncForUser(user, guestCompleted = []) {
    if (unsubscribeSnapshot) {
      unsubscribeSnapshot();
      unsubscribeSnapshot = null;
    }
    if (!db || !user || !fbSdk) return;

    const docRef = getUserProgressDocRef(user.uid);
    const cachedAccount = readStateFromStorageKey(getStorageKeyForAccount("firebase", user.uid));
    setCloudStatus("syncing", "Merging & Syncing...");

    try {
      const initialSnap = await fbSdk.getDoc(docRef);

      if (initialSnap.exists()) {
        const cloudData = initialSnap.data();
        const cloudUpdatedAt = cloudData.updatedAt && typeof cloudData.updatedAt.toDate === "function"
          ? cloudData.updatedAt.toDate().toISOString()
          : null;
        const reconciled = reconcileRemoteWithLocalCache(
          { ...cloudData, updatedAt: cloudUpdatedAt },
          cachedAccount,
          guestCompleted
        );

        isApplyingRemoteSnapshot = true;
        applyParsedState(reconciled.resolvedState, true);
        syncSyncedUnitIds = [...reconciled.syncedUnitIds];
        syncLastServerUpdatedAt = reconciled.serverUpdatedAt;
        syncDirty = reconciled.needsPush;
        syncLastAction = reconciled.pendingAction;
        saveLocalState();
        onStateChange();
        isApplyingRemoteSnapshot = false;

        if (guestCompleted.length > 0) clearGuestCompletedProgress();
        if (reconciled.needsPush) {
          await saveState({ immediate: true, includeProgress: true, action: reconciled.pendingAction });
        } else {
          setCloudStatus("synced", "Cloud Synced");
        }
      } else {
        const initialUnits = [
          ...new Set([
            ...((cachedAccount && Array.isArray(cachedAccount.completedUnitIds)) ? cachedAccount.completedUnitIds : []),
            ...guestCompleted
          ])
        ];
        isApplyingRemoteSnapshot = true;
        applyParsedState(cachedAccount, true);
        state.completedUnitIds = initialUnits;
        syncSyncedUnitIds = [];
        syncLastServerUpdatedAt = null;
        saveLocalState();
        onStateChange();
        isApplyingRemoteSnapshot = false;
        if (guestCompleted.length > 0) clearGuestCompletedProgress();
        await saveState({ immediate: true, includeProgress: true });
      }

      unsubscribeSnapshot = fbSdk.onSnapshot(
        docRef,
        snapshot => {
          if (!snapshot.exists() || snapshot.metadata.hasPendingWrites) return;
          if (syncDirty || syncInFlightPromise || syncDebounceTimer) return;
          const data = snapshot.data();
          isApplyingRemoteSnapshot = true;
          applyParsedState(data, false);
          if (Array.isArray(data.completedUnitIds)) {
            syncSyncedUnitIds = [...data.completedUnitIds];
          }
          if (data.updatedAt && typeof data.updatedAt.toDate === "function") {
            syncLastServerUpdatedAt = data.updatedAt.toDate().toISOString();
          }
          saveLocalState();
          onStateChange();
          isApplyingRemoteSnapshot = false;
          setCloudStatus("synced", "Cloud Synced");
        },
        error => {
          console.error("Real-time snapshot listener error:", error);
          setCloudStatus("error", "Live Sync Interrupted");
        }
      );
    } catch (err) {
      console.error("Failed to initialize cloud document:", err);
      setCloudStatus("error", "Cloud Unavailable (Local Mode)");
    }
  }

  async function teardownFirebase() {
    if (unsubscribeSnapshot) {
      unsubscribeSnapshot();
      unsubscribeSnapshot = null;
    }
    if (unsubscribeAuth) {
      unsubscribeAuth();
      unsubscribeAuth = null;
    }
    if (app && fbSdk && typeof fbSdk.deleteApp === "function") {
      try {
        await fbSdk.deleteApp(app);
      } catch (_) {}
    }
    app = null;
    auth = null;
    db = null;
    currentUser = null;
    firebaseConfigSource = null;
  }

  async function connectFirebaseWithConfig(firebaseConfig, source) {
    await teardownFirebase();
    setCloudStatus("syncing", "Connecting Firebase...");

    const sdk = await loadFirebaseSdk();
    app = sdk.initializeApp(firebaseConfig, `hub-tracker-${Date.now()}`);
    auth = sdk.getAuth(app);
    db = sdk.getFirestore(app);
    firebaseConfigSource = source;

    if (source === "env" && typeof window.__initial_auth_token !== "undefined" && window.__initial_auth_token) {
      await sdk.signInWithCustomToken(auth, window.__initial_auth_token);
    } else if (source === "env" && !auth.currentUser) {
      try {
        await sdk.signInAnonymously(auth);
      } catch (_) {}
    }

    unsubscribeAuth = sdk.onAuthStateChanged(auth, async user => {
      const wasGuest = !currentUser && !sqliteUser && !localUser;
      const guestCompleted = wasGuest ? [...state.completedUnitIds] : [];
      currentUser = user;
      if (user) {
        if (!user.isAnonymous) {
          localUser = null;
          saveLocalSession(null);
        }
        resetSyncTracking();
        updateAuthUI();
        await attachCloudSyncForUser(user, guestCompleted);
      } else {
        if (unsubscribeSnapshot) {
          unsubscribeSnapshot();
          unsubscribeSnapshot = null;
        }
        resetSyncTracking();
        loadLocalState();
        onStateChange();
        updateAuthUI();
      }
    });

    updateAuthUI();
  }

  async function initAuthAndStorage() {
    localUser = loadLocalSession();
    loadLocalState();
    onStateChange();
    updateAuthUI();

    let fbResolved = resolveFirebaseConfig();
    const isFirebaseHost = /(?:^|\.)(web\.app|firebaseapp\.com)$/i.test(window.location.hostname || "");
    if (!fbResolved.config && isFirebaseHost) {
      fbResolved = await fetchFirebaseHostingConfig();
    }

    if (fbResolved.config) {
      sqliteStaticHost = true;
      try {
        await connectFirebaseWithConfig(fbResolved.config, fbResolved.source);
      } catch (err) {
        console.error("Firebase initialization failed:", err);
        await teardownFirebase();
        updateAuthUI();
        setCloudStatus("error", "Cloud Unavailable (Local Mode)");
      }
      return;
    }

    const [hostingFb, me] = await Promise.all([
      fetchFirebaseHostingConfig(),
      probeSqliteSession()
    ]);

    if (hostingFb.config) {
      sqliteAvailable = false;
      sqliteStaticHost = true;
      try {
        await connectFirebaseWithConfig(hostingFb.config, hostingFb.source);
      } catch (err) {
        console.error("Firebase initialization failed:", err);
        await teardownFirebase();
        updateAuthUI();
        setCloudStatus("error", "Cloud Unavailable (Local Mode)");
      }
      return;
    }

    if (sqliteAvailable) {
      hydrateCurriculumFromApiInBackground();
      if (me && me.user) {
        const cachedAccount = readStateFromStorageKey(getStorageKeyForAccount("sqlite", me.user.email));
        sqliteUser = me.user;
        localUser = null;
        saveLocalSession(null);
        resetSyncTracking();

        const reconciled = reconcileRemoteWithLocalCache(me.progress, cachedAccount, []);
        applyParsedState(reconciled.resolvedState, true);
        syncSyncedUnitIds = [...reconciled.syncedUnitIds];
        syncLastServerUpdatedAt = reconciled.serverUpdatedAt;
        syncDirty = reconciled.needsPush;
        syncLastAction = reconciled.pendingAction;
        saveLocalState();
        onStateChange();
        updateAuthUI();

        if (reconciled.needsPush) {
          await saveState({ immediate: true, includeProgress: true, action: reconciled.pendingAction });
        }
      } else {
        sqliteUser = null;
        localUser = null;
        resetSyncTracking();
        loadLocalState();
        onStateChange();
        updateAuthUI();
      }
    } else {
      updateAuthUI();
    }
  }

  async function signInWithGoogle() {
    if (!isFirebaseReady()) {
      return { needsCloudConfig: true };
    }
    try {
      setCloudStatus("syncing", "Signing in...");
      const provider = new fbSdk.GoogleAuthProvider();
      await fbSdk.signInWithPopup(auth, provider);
      return { ok: true };
    } catch (err) {
      console.error("Google sign-in error:", err);
      setCloudStatus("error", formatAuthError(err));
      return { ok: false, error: formatAuthError(err) };
    }
  }

  async function submitEmailAuth({ mode, email, password, displayName }) {
    if (!isFirebaseReady() && !sqliteAvailable && !sqliteStaticHost) {
      await probeSqliteSession(15000);
    }

    if (isFirebaseReady()) {
      setCloudStatus("syncing", mode === "register" ? "Creating account..." : "Signing in...");
      if (mode === "register") {
        const cred = await fbSdk.createUserWithEmailAndPassword(auth, email, password);
        if (displayName && typeof fbSdk.updateProfile === "function") {
          await fbSdk.updateProfile(cred.user, { displayName });
          updateAuthUI();
        }
      } else {
        await fbSdk.signInWithEmailAndPassword(auth, email, password);
      }
      return;
    }

    if (sqliteAvailable) {
      setCloudStatus("syncing", mode === "register" ? "Creating SQLite account..." : "Signing in...");
      const wasGuest = !sqliteUser && !localUser && !currentUser;
      const guestCompleted = wasGuest ? [...state.completedUnitIds] : [];
      const cachedAccount = readStateFromStorageKey(getStorageKeyForAccount("sqlite", email));

      const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const res = await apiRequest(endpoint, {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({
          email,
          password,
          displayName,
          mergeCompletedUnitIds: guestCompleted
        })
      });

      sqliteUser = res.user;
      localUser = null;
      saveLocalSession(null);
      resetSyncTracking();

      const reconciled = reconcileRemoteWithLocalCache(res.progress, cachedAccount, guestCompleted);
      applyParsedState(reconciled.resolvedState, true);
      syncSyncedUnitIds = [...reconciled.syncedUnitIds];
      syncLastServerUpdatedAt = reconciled.serverUpdatedAt;
      syncDirty = reconciled.needsPush;
      syncLastAction = reconciled.pendingAction;
      saveLocalState();
      if (guestCompleted.length > 0) clearGuestCompletedProgress();
      updateAuthUI();
      onStateChange();

      if (reconciled.needsPush) {
        await saveState({ immediate: true, includeProgress: true, action: reconciled.pendingAction });
      }
      announce?.(`Signed in to SQLite database as ${sqliteUser.displayName || sqliteUser.email}.`);
      return;
    }

    if (mode === "register") {
      await registerLocalAccount(email, password, displayName);
    } else {
      await signInLocalAccount(email, password);
    }
  }

  async function connectStoredFirebaseConfig(rawInput) {
    const parsedConfig = parseFirebaseConfigInput(rawInput);
    localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(parsedConfig));
    try {
      await connectFirebaseWithConfig(parsedConfig, "stored");
      announce?.("Firebase Cloud Sync connected. You can now sign in with Google or Email.");
    } catch (err) {
      localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
      await teardownFirebase();
      updateAuthUI();
      throw new Error(`Could not connect Firebase: ${formatAuthError(err)}`);
    }
  }

  async function disconnectStoredFirebaseConfig() {
    localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
    await teardownFirebase();
    if (!sqliteAvailable) {
      localUser = loadLocalSession();
    }
    loadLocalState();
    onStateChange();
    updateAuthUI();
    announce?.("Disconnected Firebase Cloud Sync.");
  }

  async function signOut() {
    if (isSigningOut) return;
    isSigningOut = true;
    const signOutBtn = el("signout-btn");
    if (signOutBtn) signOutBtn.disabled = true;

    try {
      if (isFirebaseReady() && currentUser) {
        if (syncDirty || syncDebounceTimer || syncInFlightPromise) {
          setCloudStatus("syncing", "Saving before sign out...");
          await flushPendingSync();
        }
        if (unsubscribeSnapshot) {
          unsubscribeSnapshot();
          unsubscribeSnapshot = null;
        }
        await fbSdk.signOut(auth);
        if (firebaseConfigSource === "env") {
          try {
            await fbSdk.signInAnonymously(auth);
          } catch (_) {}
        }
        announce?.("Signed out of cloud account.");
        return;
      }

      if (sqliteAvailable && sqliteUser) {
        if (!syncSessionExpired && (syncDirty || syncDebounceTimer || syncInFlightPromise)) {
          setCloudStatus("syncing", "Saving before sign out...");
          await flushPendingSync();
        }
        try {
          await apiRequest("/api/auth/logout", { method: "POST" });
        } catch (err) {
          console.warn("SQLite logout error:", err);
        }
        sqliteUser = null;
        resetSyncTracking();
        loadLocalState();
        onStateChange();
        updateAuthUI();
        const lastLabel = el("last-synced-label");
        if (lastLabel) lastLabel.textContent = "Signed out";
        announce?.("Signed out of SQLite account.");
        return;
      }

      if (localUser) {
        localUser = null;
        saveLocalSession(null);
        resetSyncTracking();
        loadLocalState();
        onStateChange();
        updateAuthUI();
        const lastLabel = el("last-synced-label");
        if (lastLabel) lastLabel.textContent = "Signed out";
        announce?.("Signed out of local account.");
      }
    } finally {
      isSigningOut = false;
      if (signOutBtn) signOutBtn.disabled = false;
    }
  }

  // Background lifecycle flushes
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") sendKeepaliveProgressFlush();
  });
  window.addEventListener("pagehide", sendKeepaliveProgressFlush);
  window.addEventListener("online", () => {
    if (syncDirty && hasRemoteBackend() && !syncSessionExpired && !isSigningOut) {
      syncRetryAttempt = 0;
      runSyncLoop();
    }
  });

  return {
    initAuthAndStorage,
    saveState,
    resetProgress,
    forceSync,
    signInWithGoogle,
    submitEmailAuth,
    connectStoredFirebaseConfig,
    disconnectStoredFirebaseConfig,
    signOut,
    updateAuthUI,
    formatAuthError,
    getStoredFirebaseConfig,
    isFirebaseReady,
    isSqliteAvailable: () => sqliteAvailable,
    getFirebaseConfigSource: () => firebaseConfigSource
  };
}
