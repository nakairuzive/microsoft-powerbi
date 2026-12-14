-- Data Analysis & Science Preparation Hub - Multi-Course SQLite Schema (v2)
-- Normalized schema for courses, learning paths, modules, units, users, sessions, and progress tracking.

PRAGMA foreign_keys = ON;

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

CREATE TABLE IF NOT EXISTS learning_paths (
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

CREATE TABLE IF NOT EXISTS modules (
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

CREATE TABLE IF NOT EXISTS path_modules (
  path_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (path_id, module_id),
  FOREIGN KEY (path_id) REFERENCES learning_paths(id) ON DELETE CASCADE,
  FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL,
  unit_num INTEGER NOT NULL,
  title TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  unit_type TEXT NOT NULL DEFAULT 'lesson',
  is_lab INTEGER NOT NULL DEFAULT 0 CHECK (is_lab IN (0, 1)),
  is_assessment INTEGER NOT NULL DEFAULT 0 CHECK (is_assessment IN (0, 1)),
  url TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_unit_progress (
  user_id INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, unit_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_preferences (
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

-- Indexes for fast lookups and analytics queries
CREATE INDEX IF NOT EXISTS idx_courses_sort_order ON courses(sort_order);
CREATE INDEX IF NOT EXISTS idx_learning_paths_course_id ON learning_paths(course_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_modules_course_id ON modules(course_id);
CREATE INDEX IF NOT EXISTS idx_units_module_id ON units(module_id, unit_num);
CREATE INDEX IF NOT EXISTS idx_path_modules_module_id ON path_modules(module_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_user_unit_progress_unit_id ON user_unit_progress(unit_id);

-- Analytics Views (ready for SQL querying or Power BI Desktop reporting)
DROP VIEW IF EXISTS v_user_course_progress;
CREATE VIEW v_user_course_progress AS
SELECT
  u.id AS user_id,
  u.email,
  u.display_name,
  c.id AS course_id,
  c.slug,
  c.title AS course_title,
  c.category,
  c.provider,
  COUNT(DISTINCT un.id) AS total_units,
  COUNT(DISTINCT p.unit_id) AS completed_units,
  CASE
    WHEN COUNT(DISTINCT un.id) > 0 THEN ROUND(100.0 * COUNT(DISTINCT p.unit_id) / COUNT(DISTINCT un.id), 1)
    ELSE 0.0
  END AS completion_pct
FROM users u
CROSS JOIN courses c
JOIN modules m ON m.course_id = c.id
JOIN units un ON un.module_id = m.id
LEFT JOIN user_unit_progress p ON p.user_id = u.id AND p.unit_id = un.id
GROUP BY u.id, c.id;

DROP VIEW IF EXISTS v_user_module_progress;
CREATE VIEW v_user_module_progress AS
SELECT
  u.id AS user_id,
  u.email,
  u.display_name,
  m.course_id,
  m.id AS module_id,
  m.title AS module_title,
  m.is_shared,
  m.minutes AS total_minutes,
  COUNT(un.id) AS total_units,
  COUNT(p.unit_id) AS completed_units,
  COALESCE(SUM(CASE WHEN p.unit_id IS NOT NULL THEN un.minutes ELSE 0 END), 0) AS completed_minutes,
  CASE
    WHEN COUNT(un.id) > 0 THEN ROUND(100.0 * COUNT(p.unit_id) / COUNT(un.id), 1)
    ELSE 0.0
  END AS completion_pct
FROM users u
CROSS JOIN modules m
JOIN units un ON un.module_id = m.id
LEFT JOIN user_unit_progress p ON p.user_id = u.id AND p.unit_id = un.id
GROUP BY u.id, m.id;

DROP VIEW IF EXISTS v_user_path_progress;
CREATE VIEW v_user_path_progress AS
SELECT
  u.id AS user_id,
  u.email,
  u.display_name,
  lp.course_id,
  lp.id AS path_id,
  lp.track,
  lp.badge,
  lp.title AS path_title,
  COUNT(un.id) AS total_units,
  COUNT(p.unit_id) AS completed_units,
  CASE
    WHEN COUNT(un.id) > 0 THEN ROUND(100.0 * COUNT(p.unit_id) / COUNT(un.id), 1)
    ELSE 0.0
  END AS completion_pct
FROM users u
CROSS JOIN learning_paths lp
JOIN path_modules pm ON pm.path_id = lp.id
JOIN units un ON un.module_id = pm.module_id
LEFT JOIN user_unit_progress p ON p.user_id = u.id AND p.unit_id = un.id
GROUP BY u.id, lp.id;
