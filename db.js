"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "powerbi_tracker.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");
const CATALOG_DIR = path.join(__dirname, "catalog");
const CATALOG_INDEX_PATH = path.join(CATALOG_DIR, "index.json");
const SCHEMA_VERSION = 2;

let db = null;
let activeDbPath = null;
let cachedAllPathIds = null;
let cachedValidUnitIds = null;
let cachedHubMeta = null;
let stmts = null;

function isLabUnit(title, unitType) {
  if (unitType === "lab" || unitType === "project") return true;
  const lower = String(title || "").trim().toLowerCase();
  return lower.startsWith("exercise -") || lower.startsWith("case study -");
}

function isAssessmentUnit(title, unitType) {
  if (unitType === "quiz") return true;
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

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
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

function tableExists(tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row);
}

function tableHasColumn(tableName, columnName) {
  if (!tableExists(tableName)) return false;
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return cols.some(c => c.name === columnName);
}

function migrateLegacyV1ToV2IfNeeded() {
  const versionRow = db.prepare("PRAGMA user_version").get();
  const currentVersion = versionRow ? Number(versionRow.user_version) : 0;
  if (currentVersion >= SCHEMA_VERSION) return;

  const hasLegacyPaths = tableExists("learning_paths") && !tableHasColumn("learning_paths", "course_id");
  const hasLegacyPrefs = tableExists("user_preferences") && !tableHasColumn("user_preferences", "course_tabs_json");

  if (!hasLegacyPaths && !hasLegacyPrefs) {
    return;
  }

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    runInTransaction(() => {
      db.exec("DROP VIEW IF EXISTS v_user_course_progress;");
      db.exec("DROP VIEW IF EXISTS v_user_module_progress;");
      db.exec("DROP VIEW IF EXISTS v_user_path_progress;");

      db.exec(`
        CREATE TABLE IF NOT EXISTS courses (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          short_title TEXT NOT NULL,
          subtitle TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'General',
          provider TEXT NOT NULL DEFAULT '',
          level TEXT NOT NULL DEFAULT '',
          badge TEXT NOT NULL DEFAULT '',
          icon TEXT NOT NULL DEFAULT 'book',
          features_json TEXT NOT NULL DEFAULT '{}',
          external_links_json TEXT NOT NULL DEFAULT '[]',
          tracks_json TEXT NOT NULL DEFAULT '[]',
          sync_banner_json TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
      `);

      db.prepare(`
        INSERT OR IGNORE INTO courses (id, slug, title, short_title, category, provider, sort_order)
        VALUES ('power-bi', 'power-bi', 'Microsoft Power BI Curriculum Hub', 'Microsoft Power BI', 'Microsoft Learn', 'Microsoft Learn', 1)
      `).run();

      if (hasLegacyPaths) {
        db.exec(`
          CREATE TABLE learning_paths_v2 (
            id TEXT PRIMARY KEY,
            course_id TEXT NOT NULL DEFAULT 'power-bi',
            track TEXT NOT NULL DEFAULT 'default',
            badge TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            duration_text TEXT NOT NULL DEFAULT '',
            xp INTEGER,
            url TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL,
            FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
          );
          INSERT INTO learning_paths_v2 (id, course_id, track, badge, title, duration_text, xp, url, sort_order)
          SELECT id, 'power-bi', track, badge, title, duration_text, xp, url, sort_order FROM learning_paths;
          DROP TABLE learning_paths;
          ALTER TABLE learning_paths_v2 RENAME TO learning_paths;
        `);
      }

      if (tableExists("modules") && !tableHasColumn("modules", "course_id")) {
        db.exec(`
          CREATE TABLE modules_v2 (
            id TEXT PRIMARY KEY,
            course_id TEXT NOT NULL DEFAULT 'power-bi',
            title TEXT NOT NULL,
            duration_text TEXT NOT NULL DEFAULT '',
            minutes INTEGER NOT NULL DEFAULT 0,
            xp INTEGER,
            is_shared INTEGER NOT NULL DEFAULT 0 CHECK (is_shared IN (0, 1)),
            url TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
          );
          INSERT INTO modules_v2 (id, course_id, title, duration_text, minutes, xp, is_shared, url)
          SELECT id, 'power-bi', title, duration_text, minutes, xp, is_shared, url FROM modules;
          DROP TABLE modules;
          ALTER TABLE modules_v2 RENAME TO modules;
        `);
      }

      if (tableExists("units") && !tableHasColumn("units", "unit_type")) {
        db.exec(`
          ALTER TABLE units ADD COLUMN unit_type TEXT NOT NULL DEFAULT 'lesson';
          UPDATE units SET unit_type = CASE
            WHEN is_lab = 1 THEN 'lab'
            WHEN is_assessment = 1 THEN 'quiz'
            ELSE 'lesson'
          END;
        `);
      }

      if (hasLegacyPrefs) {
        db.exec(`
          CREATE TABLE user_preferences_v2 (
            user_id INTEGER PRIMARY KEY,
            active_tab TEXT NOT NULL DEFAULT 'combined',
            course_tabs_json TEXT NOT NULL DEFAULT '{}',
            last_course_id TEXT,
            dashboard_layout TEXT NOT NULL DEFAULT 'grouped' CHECK (dashboard_layout IN ('grouped', 'grid')),
            expanded_path_ids TEXT NOT NULL DEFAULT '[]',
            expanded_module_keys TEXT NOT NULL DEFAULT '[]',
            header_collapsed INTEGER NOT NULL DEFAULT 0 CHECK (header_collapsed IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
          INSERT INTO user_preferences_v2 (
            user_id, active_tab, course_tabs_json, last_course_id, dashboard_layout,
            expanded_path_ids, expanded_module_keys, header_collapsed, updated_at
          )
          SELECT
            user_id,
            active_tab,
            json_object('power-bi', active_tab),
            'power-bi',
            'grouped',
            expanded_path_ids,
            expanded_module_keys,
            header_collapsed,
            updated_at
          FROM user_preferences;
          DROP TABLE user_preferences;
          ALTER TABLE user_preferences_v2 RENAME TO user_preferences;
        `);
      }
    });
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key integrity check failed after v1->v2 migration: ${JSON.stringify(fkIssues)}`);
  }
}

function loadCatalogFiles() {
  const indexRaw = fs.readFileSync(CATALOG_INDEX_PATH, "utf8");
  const indexData = JSON.parse(indexRaw);
  const courses = [];

  for (const courseId of indexData.courses || []) {
    const coursePath = path.join(CATALOG_DIR, "courses", `${courseId}.json`);
    if (!fs.existsSync(coursePath)) {
      throw new Error(`Catalog course file missing: ${coursePath}`);
    }
    const courseData = JSON.parse(fs.readFileSync(coursePath, "utf8"));
    courses.push(courseData);
  }

  cachedHubMeta = {
    hubTitle: indexData.hubTitle || "Data Analysis & Science Preparation Hub",
    hubSubtitle: indexData.hubSubtitle || "Multi-Course Curriculum Tracker & Progress Dashboard",
    categories: Array.isArray(indexData.categories) ? indexData.categories : []
  };

  return { indexData, courses };
}

function seedCurriculum() {
  const { courses } = loadCatalogFiles();

  const upsertCourse = db.prepare(`
    INSERT INTO courses (
      id, slug, title, short_title, subtitle, description, category, provider,
      level, badge, icon, features_json, external_links_json, tracks_json,
      sync_banner_json, sort_order
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      slug = excluded.slug,
      title = excluded.title,
      short_title = excluded.short_title,
      subtitle = excluded.subtitle,
      description = excluded.description,
      category = excluded.category,
      provider = excluded.provider,
      level = excluded.level,
      badge = excluded.badge,
      icon = excluded.icon,
      features_json = excluded.features_json,
      external_links_json = excluded.external_links_json,
      tracks_json = excluded.tracks_json,
      sync_banner_json = excluded.sync_banner_json,
      sort_order = excluded.sort_order
  `);

  const upsertPath = db.prepare(`
    INSERT INTO learning_paths (id, course_id, track, badge, title, duration_text, xp, url, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      course_id = excluded.course_id,
      track = excluded.track,
      badge = excluded.badge,
      title = excluded.title,
      duration_text = excluded.duration_text,
      xp = excluded.xp,
      url = excluded.url,
      sort_order = excluded.sort_order
  `);

  const upsertModule = db.prepare(`
    INSERT INTO modules (id, course_id, title, duration_text, minutes, xp, is_shared, url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      course_id = excluded.course_id,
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
    INSERT INTO units (id, module_id, unit_num, title, minutes, unit_type, is_lab, is_assessment, url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      module_id = excluded.module_id,
      unit_num = excluded.unit_num,
      title = excluded.title,
      minutes = excluded.minutes,
      unit_type = excluded.unit_type,
      is_lab = excluded.is_lab,
      is_assessment = excluded.is_assessment,
      url = excluded.url
  `);

  runInTransaction(() => {
    courses.forEach((course, cIdx) => {
      upsertCourse.run(
        course.id,
        course.slug || course.id,
        course.title,
        course.shortTitle || course.title,
        course.subtitle || "",
        course.description || "",
        course.category || "General",
        course.provider || "",
        course.level || "",
        course.badge || "",
        course.icon || "book",
        JSON.stringify(course.features || {}),
        JSON.stringify(course.externalLinks || []),
        JSON.stringify(course.tracks || []),
        course.syncBanner ? JSON.stringify(course.syncBanner) : null,
        course.sortOrder != null ? Number(course.sortOrder) : cIdx + 1
      );

      for (const mod of Object.values(course.modules || {})) {
        upsertModule.run(
          mod.id,
          course.id,
          mod.title,
          mod.durationText || "",
          Number(mod.minutes) || 0,
          mod.xp != null ? Number(mod.xp) : null,
          mod.isShared ? 1 : 0,
          mod.url || ""
        );

        for (const unit of mod.units || []) {
          const unitType = unit.unitType || (
            isLabUnit(unit.title) ? "lab" : (isAssessmentUnit(unit.title) ? "quiz" : "lesson")
          );
          upsertUnit.run(
            unit.id,
            mod.id,
            Number(unit.num),
            unit.title,
            Number(unit.minutes) || 0,
            unitType,
            isLabUnit(unit.title, unitType) ? 1 : 0,
            isAssessmentUnit(unit.title, unitType) ? 1 : 0,
            unit.url || ""
          );
        }
      }

      (course.paths || []).forEach((lp, pathIdx) => {
        upsertPath.run(
          lp.id,
          course.id,
          lp.track || "default",
          lp.badge || "",
          lp.title,
          lp.durationText || "",
          lp.xp != null ? Number(lp.xp) : null,
          lp.url || "",
          pathIdx + 1
        );

        (lp.moduleIds || []).forEach((modId, modIdx) => {
          upsertPathModule.run(lp.id, modId, modIdx + 1);
        });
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

  migrateLegacyV1ToV2IfNeeded();

  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schemaSql);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);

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
    deleteCourseProgressForUser: db.prepare(`
      DELETE FROM user_unit_progress
      WHERE user_id = ?
        AND unit_id IN (
          SELECT un.id
          FROM units un
          JOIN modules m ON m.id = un.module_id
          WHERE m.course_id = ?
        )
    `),
    upsertPrefs: db.prepare(`
      INSERT INTO user_preferences (
        user_id, active_tab, course_tabs_json, last_course_id, dashboard_layout,
        expanded_path_ids, expanded_module_keys, header_collapsed, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        active_tab = excluded.active_tab,
        course_tabs_json = excluded.course_tabs_json,
        last_course_id = excluded.last_course_id,
        dashboard_layout = excluded.dashboard_layout,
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
      .prepare("SELECT id FROM learning_paths ORDER BY course_id ASC, sort_order ASC")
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
  const courses = db.prepare("SELECT COUNT(*) AS count FROM courses").get().count;
  const paths = db.prepare("SELECT COUNT(*) AS count FROM learning_paths").get().count;
  const modules = db.prepare("SELECT COUNT(*) AS count FROM modules").get().count;
  const units = db.prepare("SELECT COUNT(*) AS count FROM units").get().count;
  const users = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  return {
    dbPath: activeDbPath,
    courses,
    paths,
    modules,
    units,
    users
  };
}

function getCurriculum() {
  ensureDb();
  if (!cachedHubMeta) {
    loadCatalogFiles();
  }

  const courseRows = db
    .prepare("SELECT * FROM courses ORDER BY sort_order ASC, title ASC")
    .all();
  const pathRows = db
    .prepare("SELECT * FROM learning_paths ORDER BY course_id ASC, sort_order ASC")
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
      unitType: row.unit_type || "lesson",
      url: row.url
    });
  }

  const modules = {};
  const modulesByCourse = new Map();
  for (const row of moduleRows) {
    const formattedMod = {
      id: row.id,
      courseId: row.course_id,
      title: row.title,
      durationText: row.duration_text,
      minutes: row.minutes,
      xp: row.xp,
      isShared: Boolean(row.is_shared),
      url: row.url,
      units: unitsByModule.get(row.id) || []
    };
    modules[row.id] = formattedMod;
    if (!modulesByCourse.has(row.course_id)) {
      modulesByCourse.set(row.course_id, {});
    }
    modulesByCourse.get(row.course_id)[row.id] = formattedMod;
  }

  const moduleIdsByPath = new Map();
  for (const row of pathModuleRows) {
    if (!moduleIdsByPath.has(row.path_id)) {
      moduleIdsByPath.set(row.path_id, []);
    }
    moduleIdsByPath.get(row.path_id).push(row.module_id);
  }

  const pathsByCourse = new Map();
  let dp605Path = null;
  const pl300Paths = [];

  for (const row of pathRows) {
    const formatted = {
      id: row.id,
      courseId: row.course_id,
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
    if (!pathsByCourse.has(row.course_id)) {
      pathsByCourse.set(row.course_id, []);
    }
    pathsByCourse.get(row.course_id).push(formatted);

    if (row.course_id === "power-bi") {
      if (row.track === "dp605") {
        dp605Path = formatted;
      } else if (row.track === "pl300") {
        pl300Paths.push(formatted);
      }
    }
  }

  const courses = courseRows.map(row => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    shortTitle: row.short_title,
    subtitle: row.subtitle,
    description: row.description,
    category: row.category,
    provider: row.provider,
    level: row.level,
    badge: row.badge,
    icon: row.icon,
    sortOrder: row.sort_order,
    features: safeJsonParse(row.features_json, {}),
    externalLinks: safeJsonParse(row.external_links_json, []),
    tracks: safeJsonParse(row.tracks_json, []),
    syncBanner: safeJsonParse(row.sync_banner_json, null),
    paths: pathsByCourse.get(row.id) || [],
    modules: modulesByCourse.get(row.id) || {}
  }));

  const categories = cachedHubMeta.categories.length > 0
    ? cachedHubMeta.categories
    : [...new Set(courses.map(c => c.category))];

  return {
    hubTitle: cachedHubMeta.hubTitle,
    hubSubtitle: cachedHubMeta.hubSubtitle,
    categories,
    courses,
    modules,
    dp605Path,
    pl300Paths
  };
}

function getCourseBySlug(slug) {
  const curriculum = getCurriculum();
  return curriculum.courses.find(c => c.slug === slug || c.id === slug) || null;
}

function sanitizeCourseTabs(input, fallback = {}) {
  const out = {};
  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input)) {
      if (typeof k === "string" && k.length > 0 && k.length <= 80 && typeof v === "string" && v.length <= 64) {
        out[k] = v;
      }
    }
    return out;
  }
  return { ...fallback };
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
  let courseTabs = { "power-bi": "combined" };
  let lastCourseId = null;
  let dashboardLayout = "grouped";

  if (prefs) {
    const parsedPaths = safeJsonParse(prefs.expanded_path_ids, null);
    if (Array.isArray(parsedPaths)) expandedPathIds = parsedPaths;

    const parsedMods = safeJsonParse(prefs.expanded_module_keys, null);
    if (Array.isArray(parsedMods)) expandedModuleKeys = parsedMods;

    const parsedTabs = safeJsonParse(prefs.course_tabs_json, null);
    if (parsedTabs && typeof parsedTabs === "object") {
      courseTabs = sanitizeCourseTabs(parsedTabs, courseTabs);
    } else if (prefs.active_tab) {
      courseTabs["power-bi"] = prefs.active_tab;
    }

    if (typeof prefs.last_course_id === "string" && prefs.last_course_id.trim()) {
      lastCourseId = prefs.last_course_id.trim();
    }
    if (prefs.dashboard_layout === "grid" || prefs.dashboard_layout === "grouped") {
      dashboardLayout = prefs.dashboard_layout;
    }
  }

  return {
    activeTab: courseTabs["power-bi"] || (prefs && prefs.active_tab) || "combined",
    courseTabs,
    lastCourseId,
    dashboardLayout,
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

  const existing = getUserProgress(userId);
  const courseTabs = payload.courseTabs
    ? sanitizeCourseTabs(payload.courseTabs, existing.courseTabs)
    : { ...existing.courseTabs };

  if (typeof payload.activeTab === "string" && payload.activeTab.length <= 64 && !payload.courseTabs) {
    courseTabs["power-bi"] = payload.activeTab;
  }

  const activeTab = courseTabs["power-bi"] || existing.activeTab || "combined";
  const lastCourseId = payload.lastCourseId !== undefined
    ? (typeof payload.lastCourseId === "string" && payload.lastCourseId.trim() ? payload.lastCourseId.trim().slice(0, 100) : null)
    : existing.lastCourseId;
  const dashboardLayout = payload.dashboardLayout === "grid" || payload.dashboardLayout === "grouped"
    ? payload.dashboardLayout
    : existing.dashboardLayout;
  const expandedPathIds = Array.isArray(payload.expandedPathIds)
    ? payload.expandedPathIds.filter(id => typeof id === "string")
    : existing.expandedPathIds;
  const expandedModuleKeys = Array.isArray(payload.expandedModuleKeys)
    ? payload.expandedModuleKeys.filter(id => typeof id === "string")
    : existing.expandedModuleKeys;
  const headerCollapsed = typeof payload.headerCollapsed === "boolean"
    ? (payload.headerCollapsed ? 1 : 0)
    : (existing.headerCollapsed ? 1 : 0);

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
      JSON.stringify(courseTabs),
      lastCourseId,
      dashboardLayout,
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
    courseTabs,
    lastCourseId,
    dashboardLayout,
    completedUnitIds: finalCompletedUnitIds,
    expandedPathIds,
    expandedModuleKeys,
    headerCollapsed: Boolean(headerCollapsed),
    updatedAt: nowIso
  };
}

function resetUserProgress(userId, courseId = null) {
  ensureDb();
  const nowIso = new Date().toISOString();
  runInTransaction(() => {
    if (courseId && typeof courseId === "string") {
      stmts.deleteCourseProgressForUser.run(userId, courseId);
    } else {
      stmts.deleteAllProgressForUser.run(userId);
    }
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
      INSERT INTO user_preferences (
        user_id, active_tab, course_tabs_json, last_course_id, dashboard_layout,
        expanded_path_ids, expanded_module_keys, header_collapsed, updated_at
      )
      VALUES (?, 'combined', '{"power-bi":"combined"}', NULL, 'grouped', ?, '[]', 0, ?)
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
    cachedHubMeta = null;
    stmts = null;
  }
}

module.exports = {
  DEFAULT_DB_PATH,
  initDatabase,
  getCurriculum,
  getCourseBySlug,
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

if (require.main === module) {
  initDatabase();
  const stats = getDatabaseStats();
  console.log("SQLite database initialized & seeded:", stats);
  closeDatabase();
}
