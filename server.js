"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {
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
} = require("./db");

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const SESSION_COOKIE = "pbi_session";
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".sql": "text/plain; charset=utf-8"
};

const BLOCKED_EXACT_FILES = new Set([
  "db.js",
  "server.js",
  "schema.sql",
  "package.json",
  "package-lock.json",
  "render.yaml",
  "firebase.json",
  "firestore.rules",
  "firestore.indexes.json",
  ".firebaserc",
  ".gitignore"
]);

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
}

function getSessionToken(req) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE] || null;
}

function buildSessionCookie(token) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}`;
}

function buildClearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error("Request body too large.");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        const err = new Error("Invalid JSON request body.");
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on("error", reject);
  });
}

function isSpaRoute(pathname) {
  if (pathname === "/" || pathname === "/index.html") return true;
  if (/^\/courses\/[a-zA-Z0-9_-]+\/?$/.test(pathname)) return true;
  return false;
}

function serveStaticFile(req, res, pathname) {
  const relPath = isSpaRoute(pathname)
    ? "index.html"
    : pathname.replace(/^\/+/, "");

  // Block direct HTTP access to server code, DB files, scripts, tests, and config
  if (
    relPath.startsWith("data/") ||
    relPath.startsWith("scripts/") ||
    relPath.startsWith("tests/") ||
    relPath.startsWith(".") ||
    relPath.endsWith(".db") ||
    relPath.endsWith(".db-wal") ||
    relPath.endsWith(".db-shm") ||
    BLOCKED_EXACT_FILES.has(relPath)
  ) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  const rootDir = path.resolve(__dirname);
  const targetPath = path.resolve(rootDir, relPath);
  if (!targetPath.startsWith(rootDir + path.sep) && targetPath !== rootDir) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  fs.readFile(targetPath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(targetPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(content);
  });
}

async function handleApiRequest(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  if (method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      backend: "sqlite",
      stats: getDatabaseStats()
    });
    return;
  }

  if (method === "GET" && pathname === "/api/curriculum") {
    sendJson(res, 200, getCurriculum());
    return;
  }

  if (method === "GET" && pathname.startsWith("/api/courses/")) {
    const slug = decodeURIComponent(pathname.slice("/api/courses/".length)).replace(/\/+$/, "");
    const course = getCourseBySlug(slug);
    if (!course) {
      sendJson(res, 404, { error: "Course not found." });
      return;
    }
    sendJson(res, 200, { course });
    return;
  }

  if (method === "GET" && pathname === "/api/auth/me") {
    const token = getSessionToken(req);
    const user = getUserBySessionToken(token);
    if (!user) {
      sendJson(res, 200, { backend: "sqlite", user: null });
      return;
    }
    sendJson(res, 200, {
      backend: "sqlite",
      user,
      progress: getUserProgress(user.id)
    });
    return;
  }

  if (method === "POST" && pathname === "/api/auth/register") {
    const body = await readJsonBody(req);
    const { user, progress } = registerUser({
      email: body.email,
      password: body.password,
      displayName: body.displayName,
      mergeCompletedUnitIds: body.mergeCompletedUnitIds
    });
    const session = createSession(user.id);
    sendJson(
      res,
      201,
      { user, progress },
      { "Set-Cookie": buildSessionCookie(session.token) }
    );
    return;
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    const body = await readJsonBody(req);
    const { user, progress } = authenticateUser({
      email: body.email,
      password: body.password,
      mergeCompletedUnitIds: body.mergeCompletedUnitIds
    });
    const session = createSession(user.id);
    sendJson(
      res,
      200,
      { user, progress },
      { "Set-Cookie": buildSessionCookie(session.token) }
    );
    return;
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const token = getSessionToken(req);
    if (token) {
      deleteSession(token);
    }
    sendJson(res, 200, { ok: true }, { "Set-Cookie": buildClearSessionCookie() });
    return;
  }

  if (pathname === "/api/progress") {
    const token = getSessionToken(req);
    const user = getUserBySessionToken(token);
    if (!user) {
      sendJson(res, 401, { error: "Sign in required to access SQLite progress." });
      return;
    }

    if (method === "GET") {
      sendJson(res, 200, { progress: getUserProgress(user.id) });
      return;
    }

    if (method === "PUT" || method === "POST") {
      const body = await readJsonBody(req);
      const progress = saveUserProgress(user.id, body);
      sendJson(res, 200, { progress });
      return;
    }

    if (method === "DELETE") {
      const courseId = parsedUrl.searchParams.get("courseId") || null;
      const progress = resetUserProgress(user.id, courseId);
      sendJson(res, 200, { progress });
      return;
    }
  }

  sendJson(res, 404, { error: "API route not found." });
}

function createAppServer(options = {}) {
  initDatabase(options.dbPath);

  return http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
      const pathname = parsedUrl.pathname;

      if (pathname.startsWith("/api/")) {
        await handleApiRequest(req, res, parsedUrl);
        return;
      }

      if (req.method.toUpperCase() === "GET" || req.method.toUpperCase() === "HEAD") {
        serveStaticFile(req, res, pathname);
        return;
      }

      sendJson(res, 405, { error: "Method not allowed." });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) {
        console.error("Server error:", err);
      }
      sendJson(res, status, { error: err.message || "Internal server error." });
    }
  });
}

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    const stats = getDatabaseStats();
    console.log(`Data Analysis & Science Curriculum Hub running at http://${HOST}:${PORT}`);
    console.log(
      `SQLite DB: ${stats.dbPath} (${stats.courses} courses, ${stats.paths} paths, ${stats.modules} modules, ${stats.units} units, ${stats.users} users)`
    );
  });

  const shutdown = () => {
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { createAppServer };
