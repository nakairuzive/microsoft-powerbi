"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "powerbi_tracker.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");
const CURRICULUM_PATH = path.join(__dirname, "curriculum-data.json");

let db = null;
let activeDbPath = null;
let cachedAllPathIds = null;
let cachedValidUnitIds = null;
let stmts = null;

function isLabUnit(title) {
  const lower = String(title || "").trim().toLowerCase();
  return lower.startsWith("exercise -") || lower.startsWith("case study -");
}

function isAssessmentUnit(title) {
  const lower = String(title || "").trim().toLowerCase();
  return (
    lower === "knowledge check" ||
    lower === "check your knowledge" ||
    lower === "module assessment"
  );
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), String(salt), 64).toString("hex");
}

function verifyPassword(password, salt, expectedHash) {
  const candidateHex = hashPassword(password, salt);
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(String(expectedHash), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function runInTransaction(fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch (_) {
      // Ignore rollback errors if no active transaction
    }
    throw err;
  }
}

function seedCurriculum() {
  const raw = fs.readFileSync(CURRICULUM_PATH, "utf8");
  const data = JSON.parse(raw);

  const upsertPath = db.prepare(`
    INSERT INTO learning_paths (id, track, badge, title, duration_text, xp, url, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      track = excluded.track,
      badge = excluded.badge,
      title = excluded.title,
      duration_text = excluded.duration_text,
      xp = excluded.xp,
      url = excluded.url,
      sort_order = excluded.sort_order
  `);

  const upsertModule = db.prepare(`
    INSERT INTO modules (id, title, duration_text, minutes, xp, is_shared, url)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      duration_text = excluded.duration_text,
      minutes = excluded.minutes,
      xp = excluded.xp,
      is_shared = excluded.is_shared,
      url = excluded.url
  `);

  const upsertPathModule = db.prepare(`
    INSERT INTO path_modules (path_id, module_id, sort_order)
    VALUES (?, ?, ?)
    ON CONFLICT(path_id, module_id) DO UPDATE SET
      sort_order = excluded.sort_order
  `);

  const upsertUnit = db.prepare(`
    INSERT INTO units (id, module_id, unit_num, title, minutes, is_lab, is_assessment, url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      module_id = excluded.module_id,
      unit_num = excluded.unit_num,
      title = excluded.title,
      minutes = excluded.minutes,
      is_lab = excluded.is_lab,
      is_assessment = excluded.is_assessment,
      url = excluded.url
  `);

  const allPaths = [data.dp605Path, ...data.pl300Paths];

  runInTransaction(() => {
    for (const mod of Object.values(data.modules)) {
      upsertModule.run(
        mod.id,
        mod.title,
        mod.durationText,
        Number(mod.minutes) || 0,
        mod.xp != null ? Number(mod.xp) : null,
        mod.isShared ? 1 : 0,
        mod.url
      );

      for (const unit of mod.units) {
        upsertUnit.run(
          unit.id,
          mod.id,
          Number(unit.num),
          unit.title,
          Number(unit.minutes) || 0,
          isLabUnit(unit.title) ? 1 : 0,
          isAssessmentUnit(unit.title) ? 1 : 0,
          unit.url
        );
      }
    }

    allPaths.forEach((lp, pathIdx) => {
      upsertPath.run(
        lp.id,
        lp.track,
        lp.badge,
        lp.title,
        lp.durationText,
        lp.xp != null ? Number(lp.xp) : null,
        lp.url,
        pathIdx + 1
      );

      lp.moduleIds.forEach((modId, modIdx) => {
        upsertPathModule.run(lp.id, modId, modIdx + 1);
      });
    });
  });
}

function initDatabase(customPath = DEFAULT_DB_PATH) {
  if (db) return db;

  activeDbPath = customPath;
  if (customPath !== ":memory:") {
    fs.mkdirSync(path.dirname(customPath), { recursive: true });
  }

  db = new DatabaseSync(customPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schemaSql);

  seedCurriculum();
  cachedAllPathIds = null;
  cachedValidUnitIds = null;
  stmts = {
    getCompletedUnits: db.prepare(
      "SELECT unit_id FROM user_unit_progress WHERE user_id = ? ORDER BY completed_at ASC"
    ),
    getPrefs: db.prepare("SELECT * FROM user_preferences WHERE user_id = ?"),
    insertProgressIgnore: db.prepare(
      "INSERT OR IGNORE INTO user_unit_progress (user_id, unit_id, completed_at) VALUES (?, ?, ?)"
    ),
    deleteProgressUnit: db.prepare(
      "DELETE FROM user_unit_progress WHERE user_id = ? AND unit_id = ?"
    ),
    deleteAllProgressForUser: db.prepare(
      "DELETE FROM user_unit_progress WHERE user_id = ?"
    ),
    upsertPrefs: db.prepare(`
      INSERT INTO user_preferences (user_id, active_tab, expanded_path_ids, expanded_module_keys, header_collapsed, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        active_tab = excluded.active_tab,
        expanded_path_ids = excluded.expanded_path_ids,
        expanded_module_keys = excluded.expanded_module_keys,
        header_collapsed = excluded.header_collapsed,
        updated_at = excluded.updated_at
    `),
    touchPrefsUpdatedAt: db.prepare(`
      INSERT INTO user_preferences (user_id, updated_at)
      VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at
    `),
    getSessionUser: db.prepare(`
      SELECT u.id, u.email, u.display_name, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `),
    deleteSession: db.prepare("DELETE FROM sessions WHERE token = ?")
  };
  return db;
}

function ensureDb() {
  if (!db) {
    initDatabase();
  }
  return db;
}

function getAllPathIds() {
  ensureDb();
  if (!cachedAllPathIds) {
    cachedAllPathIds = db
      .prepare("SELECT id FROM learning_paths ORDER BY sort_order ASC")
      .all()
      .map(row => row.id);
  }
  return [...cachedAllPathIds];
}

function getValidUnitIdsSet() {
  ensureDb();
  if (!cachedValidUnitIds) {
    cachedValidUnitIds = new Set(
      db
        .prepare("SELECT id FROM units")
        .all()
        .map(row => row.id)
    );
  }
  return cachedValidUnitIds;
}

function getDatabaseStats() {
  ensureDb();
  const paths = db.prepare("SELECT COUNT(*) AS count FROM learning_paths").get().count;
  const modules = db.prepare("SELECT COUNT(*) AS count FROM modules").get().count;
  const units = db.prepare("SELECT COUNT(*) AS count FROM units").get().count;
  const users = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  return {
    dbPath: activeDbPath,
    paths,
    modules,
    units,
    users
  };
}

function getCurriculum() {
  ensureDb();

  const pathRows = db
    .prepare("SELECT * FROM learning_paths ORDER BY sort_order ASC")
    .all();
  const moduleRows = db.prepare("SELECT * FROM modules").all();
  const pathModuleRows = db
    .prepare("SELECT path_id, module_id FROM path_modules ORDER BY path_id, sort_order ASC")
    .all();
  const unitRows = db
    .prepare("SELECT * FROM units ORDER BY module_id, unit_num ASC")
    .all();

  const unitsByModule = new Map();
  for (const row of unitRows) {
    if (!unitsByModule.has(row.module_id)) {
      unitsByModule.set(row.module_id, []);
    }
    unitsByModule.get(row.module_id).push({
      id: row.id,
      num: row.unit_num,
      title: row.title,
      minutes: row.minutes,
      url: row.url
    });
  }

  const modules = {};
  for (const row of moduleRows) {
    modules[row.id] = {
      id: row.id,
      title: row.title,
      durationText: row.duration_text,
      minutes: row.minutes,
      xp: row.xp,
      isShared: Boolean(row.is_shared),
      url: row.url,
      units: unitsByModule.get(row.id) || []
    };
  }

  const moduleIdsByPath = new Map();
  for (const row of pathModuleRows) {
    if (!moduleIdsByPath.has(row.path_id)) {
      moduleIdsByPath.set(row.path_id, []);
    }
    moduleIdsByPath.get(row.path_id).push(row.module_id);
  }

  let dp605Path = null;
  const pl300Paths = [];

  for (const row of pathRows) {
    const formatted = {
      id: row.id,
      track: row.track,
      badge: row.badge,
      title: row.title,
      durationText: row.duration_text,
      url: row.url,
      moduleIds: moduleIdsByPath.get(row.id) || []
    };
    if (row.xp != null) {
      formatted.xp = row.xp;
    }
    if (row.track === "dp605") {
      dp605Path = formatted;
    } else {
      pl300Paths.push(formatted);
    }
  }

  return { modules, dp605Path, pl300Paths };
}

function getUserProgress(userId) {
  ensureDb();

  const completedUnitIds = stmts.getCompletedUnits
    .all(userId)
    .map(row => row.unit_id);

  const prefs = stmts.getPrefs.get(userId);

  const defaultPaths = getAllPathIds();
  let expandedPathIds = defaultPaths;
  let expandedModuleKeys = [];

  if (prefs) {
    try {
      const parsedPaths = JSON.parse(prefs.expanded_path_ids);
      if (Array.isArray(parsedPaths)) expandedPathIds = parsedPaths;
    } catch (_) {}
    try {
      const parsedMods = JSON.parse(prefs.expanded_module_keys);
      if (Array.isArray(parsedMods)) expandedModuleKeys = parsedMods;
    } catch (_) {}
  }

  return {
    activeTab: prefs && ["combined", "dp605", "pl300"].includes(prefs.active_tab) ? prefs.active_tab : "combined",
    completedUnitIds,
    expandedPathIds,
    expandedModuleKeys,
    headerCollapsed: prefs ? Boolean(prefs.header_collapsed) : false,
    updatedAt: prefs ? prefs.updated_at : null
  };
}

function mergeCompletedUnitsForUser(userId, unitIds) {
  if (!Array.isArray(unitIds) || unitIds.length === 0) return;
  const validUnits = getValidUnitIdsSet();
  const nowIso = new Date().toISOString();
  let insertedAny = false;
  runInTransaction(() => {
    for (const unitId of unitIds) {
      if (typeof unitId === "string" && validUnits.has(unitId)) {
        const res = stmts.insertProgressIgnore.run(userId, unitId, nowIso);
        if (res && res.changes > 0) {
          insertedAny = true;
        }
      }
    }
    if (insertedAny) {
      stmts.touchPrefsUpdatedAt.run(userId, nowIso);
    }
  });
}

function saveUserProgress(userId, payload) {
  ensureDb();

  const validUnits = getValidUnitIdsSet();
  const nextCompleted = Array.isArray(payload.completedUnitIds)
    ? [...new Set(payload.completedUnitIds.filter(id => typeof id === "string" && validUnits.has(id)))]
    : null;

  const prefs = stmts.getPrefs.get(userId);
  const defaultPaths = getAllPathIds();
  let currentExpandedPaths = defaultPaths;
  let currentExpandedModules = [];
  if (prefs) {
    try {
      const parsedPaths = JSON.parse(prefs.expanded_path_ids);
      if (Array.isArray(parsedPaths)) currentExpandedPaths = parsedPaths;
    } catch (_) {}
    try {
      const parsedMods = JSON.parse(prefs.expanded_module_keys);
      if (Array.isArray(parsedMods)) currentExpandedModules = parsedMods;
    } catch (_) {}
  }

  const activeTab = ["combined", "dp605", "pl300"].includes(payload.activeTab)
    ? payload.activeTab
    : (prefs && ["combined", "dp605", "pl300"].includes(prefs.active_tab) ? prefs.active_tab : "combined");
  const expandedPathIds = Array.isArray(payload.expandedPathIds)
    ? payload.expandedPathIds.filter(id => typeof id === "string")
    : currentExpandedPaths;
  const expandedModuleKeys = Array.isArray(payload.expandedModuleKeys)
    ? payload.expandedModuleKeys.filter(id => typeof id === "string")
    : currentExpandedModules;
  const headerCollapsed = typeof payload.headerCollapsed === "boolean"
    ? (payload.headerCollapsed ? 1 : 0)
    : (prefs ? (prefs.header_collapsed ? 1 : 0) : 0);

  const nowIso = new Date().toISOString();

  runInTransaction(() => {
    if (nextCompleted !== null) {
      const existingRows = stmts.getCompletedUnits.all(userId);
      const existingSet = new Set(existingRows.map(r => r.unit_id));
      const nextSet = new Set(nextCompleted);

      for (const oldId of existingSet) {
        if (!nextSet.has(oldId)) {
          stmts.deleteProgressUnit.run(userId, oldId);
        }
      }
      for (const newId of nextSet) {
        if (!existingSet.has(newId)) {
          stmts.insertProgressIgnore.run(userId, newId, nowIso);
        }
      }
    }

    stmts.upsertPrefs.run(
      userId,
      activeTab,
      JSON.stringify(expandedPathIds),
      JSON.stringify(expandedModuleKeys),
      headerCollapsed,
      nowIso
    );
  });

  const finalCompletedUnitIds = nextCompleted !== null
    ? nextCompleted
    : stmts.getCompletedUnits.all(userId).map(row => row.unit_id);

  return {
    activeTab,
    completedUnitIds: finalCompletedUnitIds,
    expandedPathIds,
    expandedModuleKeys,
    headerCollapsed: Boolean(headerCollapsed),
    updatedAt: nowIso
  };
}

function resetUserProgress(userId) {
  ensureDb();
  const nowIso = new Date().toISOString();
  runInTransaction(() => {
    stmts.deleteAllProgressForUser.run(userId);
    stmts.touchPrefsUpdatedAt.run(userId, nowIso);
  });
  return getUserProgress(userId);
}

function registerUser({ email, password, displayName = "", mergeCompletedUnitIds = [] }) {
  ensureDb();

  const normEmail = normalizeEmail(email);
  if (!normEmail || !normEmail.includes("@")) {
    const err = new Error("Please enter a valid email address.");
    err.statusCode = 400;
    throw err;
  }
  if (typeof password !== "string" || password.length < 6) {
    const err = new Error("Password must be at least 6 characters long.");
    err.statusCode = 400;
    throw err;
  }

  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(normEmail);
  if (existing) {
    const err = new Error("An account with this email already exists. Switch to Sign In instead.");
    err.statusCode = 409;
    throw err;
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = hashPassword(password, salt);
  const cleanName = String(displayName || "").trim().slice(0, 80);
  const nowIso = new Date().toISOString();
  const defaultPaths = JSON.stringify(getAllPathIds());

  const userId = runInTransaction(() => {
    const res = db
      .prepare(`
        INSERT INTO users (email, display_name, password_salt, password_hash, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(normEmail, cleanName, salt, passwordHash, nowIso, nowIso);
    const id = Number(res.lastInsertRowid);

    db.prepare(`
      INSERT INTO user_preferences (user_id, active_tab, expanded_path_ids, expanded_module_keys, header_collapsed, updated_at)
      VALUES (?, 'combined', ?, '[]', 0, ?)
    `).run(id, defaultPaths, nowIso);

    return id;
  });

  mergeCompletedUnitsForUser(userId, mergeCompletedUnitIds);

  return {
    user: { id: userId, email: normEmail, displayName: cleanName },
    progress: getUserProgress(userId)
  };
}

function authenticateUser({ email, password, mergeCompletedUnitIds = [] }) {
  ensureDb();

  const normEmail = normalizeEmail(email);
  const row = db
    .prepare("SELECT id, email, display_name, password_salt, password_hash FROM users WHERE email = ?")
    .get(normEmail);

  if (!row) {
    const err = new Error("No account found for this email. Switch to Create Account to register.");
    err.statusCode = 401;
    throw err;
  }

  if (!verifyPassword(password, row.password_salt, row.password_hash)) {
    const err = new Error("Incorrect password. Please try again.");
    err.statusCode = 401;
    throw err;
  }

  mergeCompletedUnitsForUser(row.id, mergeCompletedUnitIds);

  return {
    user: { id: row.id, email: row.email, displayName: row.display_name || "" },
    progress: getUserProgress(row.id)
  };
}

function createSession(userId, ttlDays = 30) {
  ensureDb();
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

  // Opportunistically clean up expired sessions
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now.toISOString());
  db.prepare("INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(token, userId, now.toISOString(), expiresAt);

  return { token, expiresAt };
}

function getUserBySessionToken(token) {
  ensureDb();
  if (!token || typeof token !== "string") return null;

  const nowIso = new Date().toISOString();
  const row = stmts.getSessionUser.get(token);

  if (!row) return null;
  if (row.expires_at <= nowIso) {
    stmts.deleteSession.run(token);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || ""
  };
}

function deleteSession(token) {
  ensureDb();
  if (!token || typeof token !== "string") return;
  stmts.deleteSession.run(token);
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
    activeDbPath = null;
    cachedAllPathIds = null;
    cachedValidUnitIds = null;
    stmts = null;
  }
}

module.exports = {
  DEFAULT_DB_PATH,
  initDatabase,
  getCurriculum,
  getDatabaseStats,
  registerUser,
  authenticateUser,
  createSession,
  getUserBySessionToken,
  deleteSession,
  getUserProgress,
  saveUserProgress,
  resetUserProgress,
  closeDatabase
};

// Allow running `node db.js` directly to initialize and seed the SQLite database
if (require.main === module) {
  initDatabase();
  const stats = getDatabaseStats();
  console.log("SQLite database initialized & seeded:", stats);
  closeDatabase();
}
