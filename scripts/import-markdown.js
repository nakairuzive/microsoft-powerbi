"use strict";

/**
 * Reusable Markdown -> Course Catalog Importer
 *
 * Usage:
 *   node scripts/import-markdown.js <path-to-courses.md> [--overwrite]
 *
 * Supports two Markdown formats automatically:
 * 1. Compact Course List (like "Data Analysis/Science Preparation.md"):
 *    ## Category / Provider
 *    Course Title:
 *    - [url](url)
 *
 * 2. Detailed Course Outline:
 *    ## Category
 *    ### Course Title
 *    #### Module / Section
 *    - [ ] Unit title (15 min) [optional](url)
 *
 * By default, existing course JSON files with richer curated syllabi are preserved
 * (and only newly discovered courses are added) unless --overwrite is specified.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");
const CATALOG_DIR = path.join(ROOT_DIR, "catalog");
const COURSES_DIR = path.join(CATALOG_DIR, "courses");
const INDEX_PATH = path.join(CATALOG_DIR, "index.json");

const CATEGORY_NORMALIZATION = {
  cousera: "Coursera",
  "world quant university": "WorldQuant University",
  "worldquant university": "WorldQuant University",
  codesignal: "CodeSignal",
  "interview preparation": "Interview Preparation",
  "microsoft learn": "Microsoft Learn"
};

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "item";
}

function normalizeCategory(raw) {
  const cleaned = String(raw || "").trim().replace(/:$/, "");
  const key = cleaned.toLowerCase();
  return CATEGORY_NORMALIZATION[key] || cleaned || "General";
}

function inferProvider(url, category) {
  const lower = String(url || "").toLowerCase();
  if (lower.includes("learn.microsoft.com")) return "Microsoft Learn";
  if (lower.includes("coursera.org")) return "Coursera";
  if (lower.includes("codesignal.com")) return "CodeSignal";
  if (lower.includes("wqu.edu")) return "WorldQuant University";
  if (lower.includes("kaggle.com")) return "Kaggle";
  if (lower.includes("datacamp.com")) return "DataCamp";
  if (lower.includes("edx.org")) return "edX";
  return category || "Self-Paced";
}

function inferIcon(category, title) {
  const text = `${category} ${title}`.toLowerCase();
  if (text.includes("power bi") || text.includes("visual") || text.includes("bi")) return "bar-chart";
  if (text.includes("sql") || text.includes("database")) return "database";
  if (text.includes("interview") || text.includes("behavioral") || text.includes("behavioural")) return "briefcase";
  if (text.includes("deep learning") || text.includes("ai") || text.includes("neural")) return "cpu";
  if (text.includes("stat") || text.includes("math") || text.includes("probability")) return "sigma";
  if (text.includes("python") || text.includes("coding")) return "code";
  return "book";
}

function extractUrlFromLine(line) {
  const mdLink = line.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdLink) return mdLink[1].trim();
  const bare = line.match(/(https?:\/\/[^\s)>]+)/i);
  if (bare) return bare[1].replace(/\\([:._-])/g, "$1").trim();
  return "";
}

function parseDurationMinutes(text) {
  let total = 0;
  const hrMatch = text.match(/(\d+)\s*(?:hr|hrs|hour|hours|h)\b/i);
  const minMatch = text.match(/(\d+)\s*(?:min|mins|minute|minutes|m)\b/i);
  if (hrMatch) total += Number(hrMatch[1]) * 60;
  if (minMatch) total += Number(minMatch[1]);
  return total;
}

function inferUnitType(title) {
  const lower = String(title || "").toLowerCase();
  if (lower.includes("project") || lower.includes("capstone")) return "project";
  if (lower.startsWith("exercise") || lower.startsWith("case study") || lower.includes("lab") || lower.includes("practice")) return "lab";
  if (lower.includes("quiz") || lower.includes("assessment") || lower.includes("knowledge check") || lower.includes("exam")) return "quiz";
  if (lower.includes("video")) return "video";
  if (lower.includes("guide") || lower.includes("reading") || lower.includes("article")) return "reading";
  return "lesson";
}

function cleanLineTitle(raw) {
  return String(raw || "")
    .replace(/^[-*+]\s*(\[[ xX]\]\s*)?/, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
    .replace(/:\s*$/, "")
    .trim();
}

function parseMarkdownCourses(markdownText) {
  const lines = String(markdownText || "").split(/\r?\n/);
  let hubTitle = "Data Analytics & Science Curriculum Hub";
  let currentCategory = "General";
  let pendingCourseTitle = null;
  let activeCourse = null;
  let activeModule = null;
  const parsedCourses = [];

  function finalizeCourse() {
    if (!activeCourse) return;
    if (activeCourse.modules.length === 0) {
      const modId = `m-${activeCourse.slug}-core`;
      activeCourse.modules.push({
        id: modId,
        title: `${activeCourse.title} — Core Study Checklist`,
        durationText: "",
        minutes: 0,
        xp: null,
        isShared: false,
        url: activeCourse.url,
        units: [
          {
            id: `u-${activeCourse.slug}-1`,
            num: 1,
            title: `Complete ${activeCourse.title}`,
            minutes: 0,
            unitType: inferUnitType(activeCourse.title),
            url: activeCourse.url
          }
        ]
      });
    }
    parsedCourses.push(activeCourse);
    activeCourse = null;
    activeModule = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) continue;

    // Heading level 1 or 2
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingText = hMatch[2].trim();

      if (level === 1 || (level === 2 && i === 0)) {
        hubTitle = headingText;
        continue;
      }

      if (level === 2) {
        finalizeCourse();
        pendingCourseTitle = null;
        currentCategory = normalizeCategory(headingText);
        continue;
      }

      if (level === 3) {
        finalizeCourse();
        pendingCourseTitle = null;
        const url = extractUrlFromLine(headingText);
        const title = cleanLineTitle(headingText);
        const slug = slugify(`${currentCategory}-${title}`);
        activeCourse = {
          slug,
          title,
          category: currentCategory,
          url,
          modules: []
        };
        activeModule = null;
        continue;
      }

      if (level === 4 && activeCourse) {
        const modTitle = cleanLineTitle(headingText);
        const modSlug = slugify(modTitle);
        activeModule = {
          id: `m-${activeCourse.slug}-${modSlug}`,
          title: modTitle,
          durationText: "",
          minutes: 0,
          xp: null,
          isShared: false,
          url: extractUrlFromLine(headingText) || activeCourse.url,
          units: []
        };
        activeCourse.modules.push(activeModule);
        continue;
      }
    }

    // Bullet point
    if (/^[-*+]\s+/.test(line)) {
      const url = extractUrlFromLine(line);

      // Compact format: "Course Title:" followed by "- [https://...](https://...)"
      if (pendingCourseTitle && url) {
        finalizeCourse();
        const title = pendingCourseTitle;
        const slug = slugify(`${currentCategory}-${title}`);
        const provider = inferProvider(url, currentCategory);
        const modId = `m-${slug}-overview`;
        parsedCourses.push({
          slug,
          title,
          category: currentCategory,
          provider,
          url,
          modules: [
            {
              id: modId,
              title: "Course Overview & Completion",
              durationText: "",
              minutes: 0,
              xp: null,
              isShared: false,
              url,
              units: [
                {
                  id: `u-${slug}-start`,
                  num: 1,
                  title: `Review syllabus & start ${title}`,
                  minutes: 0,
                  unitType: "reading",
                  url
                },
                {
                  id: `u-${slug}-practice`,
                  num: 2,
                  title: "Complete hands-on exercises & core material",
                  minutes: 0,
                  unitType: "lab",
                  url
                },
                {
                  id: `u-${slug}-wrapup`,
                  num: 3,
                  title: "Finish assessment / recap key takeaways",
                  minutes: 0,
                  unitType: "quiz",
                  url
                }
              ]
            }
          ]
        });
        pendingCourseTitle = null;
        continue;
      }

      // Detailed format unit inside activeCourse
      if (activeCourse) {
        if (!activeModule) {
          activeModule = {
            id: `m-${activeCourse.slug}-module-1`,
            title: "Core Modules",
            durationText: "",
            minutes: 0,
            xp: null,
            isShared: false,
            url: activeCourse.url,
            units: []
          };
          activeCourse.modules.push(activeModule);
        }
        const unitTitle = cleanLineTitle(line);
        const mins = parseDurationMinutes(line);
        const unitNum = activeModule.units.length + 1;
        activeModule.units.push({
          id: `u-${activeCourse.slug}-${slugify(activeModule.title)}-${unitNum}`,
          num: unitNum,
          title: unitTitle,
          minutes: mins,
          unitType: inferUnitType(unitTitle),
          url: url || activeModule.url || activeCourse.url
        });
        activeModule.minutes += mins;
        continue;
      }
    }

    // Plain text line: treat as pending course title in compact format
    pendingCourseTitle = cleanLineTitle(line);
  }

  finalizeCourse();

  return {
    hubTitle,
    courses: parsedCourses.map((c, idx) => {
      const provider = c.provider || inferProvider(c.url, c.category);
      const pathId = `p-${c.slug}-main`;
      const modulesMap = {};
      const moduleIds = [];
      let totalMinutes = 0;

      c.modules.forEach(mod => {
        modulesMap[mod.id] = {
          id: mod.id,
          title: mod.title,
          durationText: mod.minutes > 0 ? `${mod.minutes} min` : (mod.durationText || ""),
          minutes: mod.minutes || 0,
          xp: null,
          isShared: false,
          url: mod.url || c.url || "",
          units: mod.units
        };
        moduleIds.push(mod.id);
        totalMinutes += mod.minutes || 0;
      });

      const hasDurations = totalMinutes > 0;
      return {
        id: c.slug,
        slug: c.slug,
        title: c.title,
        shortTitle: c.title,
        subtitle: `${provider} • ${c.category}`,
        description: `Structured tracker for ${c.title} (${provider}).`,
        category: c.category,
        provider,
        level: "Self-Paced",
        badge: provider,
        icon: inferIcon(c.category, c.title),
        sortOrder: idx + 10,
        features: {
          hasTracks: false,
          hasXp: false,
          hasDurations,
          hasSharedModules: false
        },
        externalLinks: c.url
          ? [{ label: `Open on ${provider}`, url: c.url, primary: true }]
          : [],
        tracks: [],
        syncBanner: null,
        paths: [
          {
            id: pathId,
            track: "default",
            badge: c.category,
            title: c.title,
            durationText: hasDurations ? `${totalMinutes} min` : "",
            xp: null,
            url: c.url || "",
            moduleIds
          }
        ],
        modules: modulesMap
      };
    })
  };
}

function importMarkdownFile(mdFilePath, options = {}) {
  const { overwrite = false, catalogDir = CATALOG_DIR } = options;
  const coursesDir = path.join(catalogDir, "courses");
  const indexPath = path.join(catalogDir, "index.json");

  fs.mkdirSync(coursesDir, { recursive: true });

  const rawMd = fs.readFileSync(mdFilePath, "utf8");
  const parsed = parseMarkdownCourses(rawMd);

  let indexData = {
    hubTitle: "Data Analytics & Science Curriculum Hub",
    version: 2,
    courses: []
  };
  if (fs.existsSync(indexPath)) {
    try {
      indexData = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      if (!Array.isArray(indexData.courses)) indexData.courses = [];
    } catch (_) {}
  }

  const existingByUrl = new Map();
  for (const id of indexData.courses) {
    const filePath = path.join(coursesDir, `${id}.json`);
    if (fs.existsSync(filePath)) {
      try {
        const course = JSON.parse(fs.readFileSync(filePath, "utf8"));
        const primaryUrl = course.externalLinks && course.externalLinks[0] ? course.externalLinks[0].url : "";
        if (primaryUrl) existingByUrl.set(primaryUrl.replace(/\/+$/, ""), id);
      } catch (_) {}
    }
  }

  const created = [];
  const skipped = [];

  for (const course of parsed.courses) {
    const primaryUrl = course.externalLinks && course.externalLinks[0] ? course.externalLinks[0].url.replace(/\/+$/, "") : "";
    const matchedId = primaryUrl && existingByUrl.has(primaryUrl) ? existingByUrl.get(primaryUrl) : course.id;
    const outPath = path.join(coursesDir, `${matchedId}.json`);

    if (fs.existsSync(outPath) && !overwrite) {
      skipped.push(matchedId);
      if (!indexData.courses.includes(matchedId)) {
        indexData.courses.push(matchedId);
      }
      continue;
    }

    course.id = matchedId;
    course.slug = matchedId;
    fs.writeFileSync(outPath, JSON.stringify(course, null, 2) + "\n", "utf8");
    created.push(matchedId);
    if (!indexData.courses.includes(matchedId)) {
      indexData.courses.push(matchedId);
    }
  }

  fs.writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + "\n", "utf8");
  return { hubTitle: parsed.hubTitle, created, skipped, totalInIndex: indexData.courses.length };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const mdArg = args.find(a => !a.startsWith("--"));
  const overwrite = args.includes("--overwrite");

  if (!mdArg) {
    console.error("Usage: node scripts/import-markdown.js <path-to-markdown.md> [--overwrite]");
    process.exit(1);
  }

  const resolvedPath = path.resolve(process.cwd(), mdArg);
  if (!fs.existsSync(resolvedPath)) {
    console.error(`Markdown file not found: ${resolvedPath}`);
    process.exit(1);
  }

  const result = importMarkdownFile(resolvedPath, { overwrite });
  console.log("Markdown import complete:", result);
}

module.exports = {
  slugify,
  normalizeCategory,
  parseMarkdownCourses,
  importMarkdownFile
};
