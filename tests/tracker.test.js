"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const dbModule = require("../db");
const { createAppServer } = require("../server");
const { parseMarkdownCourses, importMarkdownFile } = require("../scripts/import-markdown");

describe("Multi-Course Tracker: Migration, API, Scoped Reset & Importer", () => {
  let tmpDir;
  let server;
  let baseUrl;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "curriculum-hub-test-"));
  });

  after(async () => {
    if (server) {
      await new Promise(resolve => server.close(resolve));
      server = null;
    }
    dbModule.closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("migrates an existing v1 SQLite database to v2 with zero data loss", () => {
    const v1DbPath = path.join(tmpDir, "v1_legacy.db");
    const rawDb = new DatabaseSync(v1DbPath);
    rawDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE learning_paths (
        id TEXT PRIMARY KEY,
        track TEXT NOT NULL CHECK (track IN ('dp605', 'pl300')),
        badge TEXT NOT NULL,
        title TEXT NOT NULL,
        duration_text TEXT NOT NULL,
        xp INTEGER,
        url TEXT NOT NULL,
        sort_order INTEGER NOT NULL
      );
      CREATE TABLE modules (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        duration_text TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        xp INTEGER,
        is_shared INTEGER NOT NULL DEFAULT 0,
        url TEXT NOT NULL
      );
      CREATE TABLE path_modules (
        path_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        PRIMARY KEY (path_id, module_id)
      );
      CREATE TABLE units (
        id TEXT PRIMARY KEY,
        module_id TEXT NOT NULL,
        unit_num INTEGER NOT NULL,
        title TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        is_lab INTEGER NOT NULL DEFAULT 0,
        is_assessment INTEGER NOT NULL DEFAULT 0,
        url TEXT NOT NULL
      );
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL DEFAULT '',
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
      );
      CREATE TABLE sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        expires_at TEXT NOT NULL
      );
      CREATE TABLE user_unit_progress (
        user_id INTEGER NOT NULL,
        unit_id TEXT NOT NULL,
        completed_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        PRIMARY KEY (user_id, unit_id)
      );
      CREATE TABLE user_preferences (
        user_id INTEGER PRIMARY KEY,
        active_tab TEXT NOT NULL DEFAULT 'combined' CHECK (active_tab IN ('combined', 'dp605', 'pl300')),
        expanded_path_ids TEXT NOT NULL DEFAULT '[]',
        expanded_module_keys TEXT NOT NULL DEFAULT '[]',
        header_collapsed INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
      );
      INSERT INTO learning_paths VALUES ('path-dp605', 'dp605', 'Beginner', 'Prepare', '8h', 6900, 'https://example.com', 1);
      INSERT INTO modules VALUES ('mod-get-started-pbi', 'Get started', '21 min', 21, 700, 1, 'https://example.com');
      INSERT INTO path_modules VALUES ('path-dp605', 'mod-get-started-pbi', 1);
      INSERT INTO units VALUES ('u-gs-1', 'mod-get-started-pbi', 1, 'Introduction', 1, 0, 0, 'https://example.com');
      INSERT INTO users (id, email, display_name, password_salt, password_hash) VALUES (1, 'legacy@example.com', 'Legacy Learner', 'salt', 'hash');
      INSERT INTO user_unit_progress (user_id, unit_id) VALUES (1, 'u-gs-1');
      INSERT INTO user_preferences (user_id, active_tab, expanded_path_ids, expanded_module_keys, header_collapsed) VALUES (1, 'dp605', '["path-dp605"]', '[]', 1);
    `);
    rawDb.close();

    dbModule.closeDatabase();
    dbModule.initDatabase(v1DbPath);

    const stats = dbModule.getDatabaseStats();
    assert.equal(stats.courses, 17);
    assert.equal(stats.users, 1);
    assert.ok(stats.units >= 400);

    const progress = dbModule.getUserProgress(1);
    assert.deepEqual(progress.completedUnitIds, ["u-gs-1"]);
    assert.equal(progress.activeTab, "dp605");
    assert.equal(progress.courseTabs["power-bi"], "dp605");
    assert.equal(progress.dashboardLayout, "grouped");
    assert.equal(progress.headerCollapsed, true);

    dbModule.closeDatabase();
  });

  it("serves multi-course API, SPA routes, auth, preferences, and course-scoped resets", async () => {
    const testDbPath = path.join(tmpDir, "api_test.db");
    dbModule.closeDatabase();
    server = createAppServer({ dbPath: testDbPath });

    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.stats.courses, 17);

    // Multi-course curriculum endpoint
    const currRes = await fetch(`${baseUrl}/api/curriculum`);
    assert.equal(currRes.status, 200);
    const curr = await currRes.json();
    assert.equal(curr.courses.length, 17);
    assert.ok(curr.courses.some(c => c.slug === "power-bi"));
    assert.ok(curr.courses.some(c => c.slug === "wqu-data-science-lab"));
    assert.ok(curr.courses.some(c => c.slug === "interview-four-week-coding-python"));

    // Single-course API
    const singleRes = await fetch(`${baseUrl}/api/courses/wqu-data-science-lab`);
    assert.equal(singleRes.status, 200);
    const singleData = await singleRes.json();
    assert.equal(singleData.course.id, "wqu-data-science-lab");

    // SPA route fallback for per-course URLs
    const spaRes = await fetch(`${baseUrl}/courses/wqu-data-science-lab`);
    assert.equal(spaRes.status, 200);
    const spaHtml = await spaRes.text();
    assert.match(spaHtml, /id="app-root"/);

    // Static catalog & JS allowed; server/scripts blocked
    assert.equal((await fetch(`${baseUrl}/catalog/index.json`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/js/app.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/server.js`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/scripts/import-markdown.js`)).status, 403);

    // Register & persist multi-course progress
    const wquCourse = singleData.course;
    const wquFirstUnitId = Object.values(wquCourse.modules)[0].units[0].id;
    const pbiUnitId = "u-gs-1";

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "learner@example.com",
        password: "password123",
        displayName: "Test Learner",
        mergeCompletedUnitIds: [pbiUnitId]
      })
    });
    assert.equal(regRes.status, 201);
    const cookieHeader = regRes.headers.get("set-cookie").split(";")[0];

    const putRes = await fetch(`${baseUrl}/api/progress`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader
      },
      body: JSON.stringify({
        completedUnitIds: [pbiUnitId, wquFirstUnitId],
        courseTabs: { "power-bi": "pl300" },
        lastCourseId: "wqu-data-science-lab",
        dashboardLayout: "grid"
      })
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.progress.dashboardLayout, "grid");
    assert.equal(putData.progress.lastCourseId, "wqu-data-science-lab");
    assert.equal(putData.progress.courseTabs["power-bi"], "pl300");
    assert.equal(putData.progress.completedUnitIds.length, 2);

    // Course-scoped reset: reset only WQU Data Science Lab, verify Power BI stays checked!
    const delScopedRes = await fetch(`${baseUrl}/api/progress?courseId=wqu-data-science-lab`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader }
    });
    assert.equal(delScopedRes.status, 200);
    const delScopedData = await delScopedRes.json();
    assert.deepEqual(delScopedData.progress.completedUnitIds, [pbiUnitId]);
  });

  it("parses Markdown course lists deterministically and skips existing courses on re-import", () => {
    const sampleMd = `
## Data Prep

## Coursera

Sample Stats Course:

- [https://www.coursera.org/learn/sample-stats](https://www.coursera.org/learn/sample-stats)

## CodeSignal

Sample SQL Path:

- [https://codesignal.com/learn/paths/sample-sql](https://codesignal.com/learn/paths/sample-sql)
`;
    const first = parseMarkdownCourses(sampleMd);
    const second = parseMarkdownCourses(sampleMd);
    assert.deepEqual(first, second);
    assert.equal(first.courses.length, 2);

    const mdFile = path.join(tmpDir, "sample.md");
    const catDir = path.join(tmpDir, "catalog_out");
    fs.writeFileSync(mdFile, sampleMd, "utf8");

    const run1 = importMarkdownFile(mdFile, { catalogDir: catDir });
    assert.equal(run1.created.length, 2);
    assert.equal(run1.skipped.length, 0);

    const run2 = importMarkdownFile(mdFile, { catalogDir: catDir });
    assert.equal(run2.created.length, 0);
    assert.equal(run2.skipped.length, 2);
  });

  it("includes exact, self-consistent time requirements for every course, path, module, and unit", () => {
    const catalogDir = path.resolve(__dirname, "..", "catalog");
    const indexData = JSON.parse(fs.readFileSync(path.join(catalogDir, "index.json"), "utf8"));
    assert.equal(indexData.courses.length, 17);

    let grandTotalMinutes = 0;

    for (const courseId of indexData.courses) {
      const course = JSON.parse(
        fs.readFileSync(path.join(catalogDir, "courses", `${courseId}.json`), "utf8")
      );
      assert.equal(course.features.hasDurations, true, `Course ${courseId} must have hasDurations=true`);
      assert.ok(course.paths.length > 0, `Course ${courseId} must have paths`);

      for (const lp of course.paths) {
        assert.ok(lp.durationText && lp.durationText.trim().length > 0, `Path ${lp.id} missing durationText`);
      }

      const modules = Object.values(course.modules);
      assert.ok(modules.length > 0, `Course ${courseId} must have modules`);

      let courseMinutes = 0;
      for (const mod of modules) {
        assert.ok(mod.minutes > 0, `Module ${mod.id} must have minutes > 0`);
        assert.ok(mod.durationText && mod.durationText.trim().length > 0, `Module ${mod.id} missing durationText`);
        const unitSum = mod.units.reduce((acc, u) => {
          assert.ok(u.minutes > 0, `Unit ${u.id} in ${courseId} must have minutes > 0`);
          return acc + u.minutes;
        }, 0);
        assert.equal(
          mod.minutes,
          unitSum,
          `Module ${mod.id} minutes (${mod.minutes}) must equal sum of unit minutes (${unitSum})`
        );
        courseMinutes += mod.minutes;
      }

      assert.ok(courseMinutes > 0, `Course ${courseId} total minutes must be > 0`);
      grandTotalMinutes += courseMinutes;
    }

    // 19h 52m (Power BI) + 652h 15m (16 added courses: 220h + 51h + 360h + 21h 15m) = 672h 7m = 40,327 min
    assert.equal(grandTotalMinutes, 40327);
  });
});
