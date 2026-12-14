import { isLabUnit, isAssessmentUnit } from "./utils.js";

export const catalog = {
  hubTitle: "Data Analysis & Science Preparation Hub",
  hubSubtitle: "Multi-Course Curriculum Tracker & Progress Dashboard",
  categories: [],
  courses: [],
  coursesBySlug: new Map(),
  modulesById: {},
  allPathIds: [],
  loaded: false
};

export const state = {
  activeTab: "combined", // backward-compatible alias for courseTabs["power-bi"]
  courseTabs: { "power-bi": "combined" },
  lastCourseId: null,
  dashboardLayout: "grouped", // 'grouped' | 'grid'
  completedUnitIds: [],
  expandedPathIds: [],
  expandedModuleKeys: [],
  headerCollapsed: false
};

export const uiState = {
  dashboardSearch: "",
  dashboardStatus: "all", // 'all' | 'in_progress' | 'not_started' | 'completed'
  dashboardCategory: "all",
  courseSearch: "",
  courseFilter: "all" // 'all' | 'incomplete' | 'completed' | 'labs' | 'quizzes' | 'shared'
};

export function hydrateCatalogObject(data) {
  if (!data || !Array.isArray(data.courses)) return false;

  catalog.hubTitle = data.hubTitle || "Data Analysis & Science Preparation Hub";
  catalog.hubSubtitle = data.hubSubtitle || "Multi-Course Curriculum Tracker & Progress Dashboard";
  catalog.courses = data.courses;
  catalog.coursesBySlug = new Map();
  catalog.modulesById = {};
  catalog.allPathIds = [];

  for (const course of data.courses) {
    catalog.coursesBySlug.set(course.slug || course.id, course);
    catalog.coursesBySlug.set(course.id, course);
    for (const lp of course.paths || []) {
      catalog.allPathIds.push(lp.id);
    }
    for (const [modId, mod] of Object.entries(course.modules || {})) {
      catalog.modulesById[modId] = mod;
    }
  }

  catalog.categories = Array.isArray(data.categories) && data.categories.length > 0
    ? data.categories
    : [...new Set(data.courses.map(c => c.category || "General"))];
  catalog.loaded = true;

  // Default expanded paths when user has no saved preference yet
  if (state.expandedPathIds.length === 0 && catalog.allPathIds.length > 0) {
    state.expandedPathIds = [...catalog.allPathIds];
  }
  return true;
}

export async function loadStaticCatalog() {
  const indexRes = await fetch("/catalog/index.json", { cache: "no-cache" });
  if (!indexRes.ok) {
    throw new Error(`Failed to load catalog manifest (${indexRes.status})`);
  }
  const indexData = await indexRes.json();
  const courseIds = Array.isArray(indexData.courses) ? indexData.courses : [];

  const courses = await Promise.all(
    courseIds.map(async id => {
      const res = await fetch(`/catalog/courses/${encodeURIComponent(id)}.json`, { cache: "no-cache" });
      if (!res.ok) {
        throw new Error(`Failed to load course '${id}' (${res.status})`);
      }
      return res.json();
    })
  );

  courses.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));

  return hydrateCatalogObject({
    hubTitle: indexData.hubTitle,
    hubSubtitle: indexData.hubSubtitle,
    categories: indexData.categories,
    courses
  });
}

export function getCourse(slugOrId) {
  return catalog.coursesBySlug.get(slugOrId) || null;
}

export function getCourseActiveTab(course) {
  if (!course || !course.features || !course.features.hasTracks) return "combined";
  const validIds = (course.tracks || []).map(t => t.id);
  const current = state.courseTabs[course.id];
  if (current && validIds.includes(current)) return current;
  return validIds[0] || "combined";
}

export function setCourseActiveTab(courseId, tabId) {
  state.courseTabs = { ...state.courseTabs, [courseId]: tabId };
  if (courseId === "power-bi") {
    state.activeTab = tabId;
  }
}

export function getCourseUnitIds(course) {
  if (!course) return [];
  const ids = new Set();
  for (const mod of Object.values(course.modules || {})) {
    for (const unit of mod.units || []) {
      ids.add(unit.id);
    }
  }
  return [...ids];
}

export function getCoursePathIds(course) {
  if (!course) return [];
  return (course.paths || []).map(p => p.id);
}

export function getCourseModuleKeys(course) {
  if (!course) return [];
  const keys = [];
  for (const lp of course.paths || []) {
    for (const modId of lp.moduleIds || []) {
      keys.push(`${lp.id}::${modId}`);
    }
  }
  return keys;
}

export function calculateCourseStats(course, completedSet, trackId = "combined") {
  if (!course) {
    return {
      pct: 0,
      doneUnits: 0,
      totalUnits: 0,
      doneModules: 0,
      totalModules: 0,
      donePaths: 0,
      totalPaths: 0,
      xpEarned: 0,
      totalXp: 0,
      labsDone: 0,
      labsTotal: 0,
      quizzesDone: 0,
      quizzesTotal: 0,
      sharedUnitsDone: 0,
      sharedUnitsTotal: 0,
      remainingMinutes: 0,
      totalMinutes: 0,
      nextUp: null
    };
  }

  const allPaths = course.paths || [];
  const selectedPaths =
    course.features && course.features.hasTracks && trackId && trackId !== "combined"
      ? allPaths.filter(p => p.track === trackId)
      : allPaths;

  const uniqueModIds = [];
  const seenModIds = new Set();
  for (const lp of selectedPaths) {
    for (const modId of lp.moduleIds || []) {
      if (!seenModIds.has(modId) && course.modules && course.modules[modId]) {
        seenModIds.add(modId);
        uniqueModIds.push(modId);
      }
    }
  }

  let totalUnits = 0;
  let doneUnits = 0;
  let doneModules = 0;
  let totalMinutes = 0;
  let doneMinutes = 0;
  let labsTotal = 0;
  let labsDone = 0;
  let quizzesTotal = 0;
  let quizzesDone = 0;
  let nextUp = null;

  for (const lp of selectedPaths) {
    for (const modId of lp.moduleIds || []) {
      const mod = course.modules && course.modules[modId];
      if (!mod || nextUp) continue;
      for (const unit of mod.units || []) {
        if (!completedSet.has(unit.id)) {
          nextUp = { path: lp, mod, unit };
          break;
        }
      }
    }
    if (nextUp) break;
  }

  let donePaths = 0;
  for (const lp of selectedPaths) {
    let pTotal = 0;
    let pDone = 0;
    for (const modId of lp.moduleIds || []) {
      const mod = course.modules && course.modules[modId];
      if (!mod) continue;
      pTotal += mod.units.length;
      pDone += mod.units.filter(u => completedSet.has(u.id)).length;
    }
    if (pTotal > 0 && pDone === pTotal) donePaths++;
  }

  for (const modId of uniqueModIds) {
    const mod = course.modules[modId];
    totalMinutes += Number(mod.minutes) || 0;
    totalUnits += mod.units.length;

    let modDoneCount = 0;
    for (const u of mod.units) {
      const done = completedSet.has(u.id);
      if (done) {
        modDoneCount++;
        doneMinutes += Number(u.minutes) || 0;
      }
      if (isLabUnit(u)) {
        labsTotal++;
        if (done) labsDone++;
      }
      if (isAssessmentUnit(u)) {
        quizzesTotal++;
        if (done) quizzesDone++;
      }
    }
    doneUnits += modDoneCount;
    if (mod.units.length > 0 && modDoneCount === mod.units.length) {
      doneModules++;
    }
  }

  // XP & Shared track metrics (for courses like Microsoft Power BI)
  let xpEarned = 0;
  let totalXp = 0;
  let sharedUnitsDone = 0;
  let sharedUnitsTotal = 0;

  const sharedTrackId = course.syncBanner && course.syncBanner.sharedTrackId;
  const xpModIds = sharedTrackId
    ? [...new Set(allPaths.filter(p => p.track === sharedTrackId).flatMap(p => p.moduleIds || []))]
    : uniqueModIds;

  for (const modId of xpModIds) {
    const mod = course.modules && course.modules[modId];
    if (!mod) continue;
    const modXp = Number(mod.xp) || 0;
    totalXp += modXp;
    const doneInMod = mod.units.filter(u => completedSet.has(u.id));
    if (sharedTrackId || mod.isShared) {
      sharedUnitsTotal += mod.units.length;
      sharedUnitsDone += doneInMod.length;
    }
    if (modXp > 0 && mod.units.length > 0) {
      if (doneInMod.length === mod.units.length) {
        xpEarned += modXp;
      } else if (doneInMod.length > 0) {
        if (mod.minutes > 0) {
          const minsInMod = doneInMod.reduce((acc, u) => acc + (Number(u.minutes) || 0), 0);
          xpEarned += Math.round((minsInMod / mod.minutes) * modXp);
        } else {
          xpEarned += Math.round((doneInMod.length / mod.units.length) * modXp);
        }
      }
    }
  }

  const pct = totalUnits > 0 ? Math.round((doneUnits / totalUnits) * 100) : 0;
  const remainingMinutes = Math.max(0, totalMinutes - doneMinutes);

  return {
    pct,
    doneUnits,
    totalUnits,
    doneModules,
    totalModules: uniqueModIds.length,
    donePaths,
    totalPaths: selectedPaths.length,
    xpEarned,
    totalXp,
    labsDone,
    labsTotal,
    quizzesDone,
    quizzesTotal,
    sharedUnitsDone,
    sharedUnitsTotal,
    remainingMinutes,
    totalMinutes,
    nextUp
  };
}

export function calculateGlobalStats(completedSet) {
  let totalUnits = 0;
  let doneUnits = 0;
  let totalModules = 0;
  let doneModules = 0;
  let totalMinutes = 0;
  let remainingMinutes = 0;
  let coursesCompleted = 0;
  let coursesInProgress = 0;
  let coursesNotStarted = 0;

  const courseStatsMap = new Map();
  const categoryAcc = new Map();

  for (const cat of catalog.categories) {
    categoryAcc.set(cat, {
      category: cat,
      coursesCount: 0,
      completedCourses: 0,
      inProgressCourses: 0,
      doneUnits: 0,
      totalUnits: 0,
      pct: 0
    });
  }

  for (const course of catalog.courses) {
    const cStats = calculateCourseStats(course, completedSet, "combined");
    courseStatsMap.set(course.id, cStats);

    totalUnits += cStats.totalUnits;
    doneUnits += cStats.doneUnits;
    totalModules += cStats.totalModules;
    doneModules += cStats.doneModules;
    totalMinutes += cStats.totalMinutes;
    remainingMinutes += cStats.remainingMinutes;

    const status =
      cStats.totalUnits > 0 && cStats.doneUnits === cStats.totalUnits
        ? "completed"
        : cStats.doneUnits > 0
          ? "in_progress"
          : "not_started";

    if (status === "completed") coursesCompleted++;
    else if (status === "in_progress") coursesInProgress++;
    else coursesNotStarted++;

    const catKey = course.category || "General";
    if (!categoryAcc.has(catKey)) {
      categoryAcc.set(catKey, {
        category: catKey,
        coursesCount: 0,
        completedCourses: 0,
        inProgressCourses: 0,
        doneUnits: 0,
        totalUnits: 0,
        pct: 0
      });
    }
    const bucket = categoryAcc.get(catKey);
    bucket.coursesCount++;
    if (status === "completed") bucket.completedCourses++;
    if (status === "in_progress") bucket.inProgressCourses++;
    bucket.doneUnits += cStats.doneUnits;
    bucket.totalUnits += cStats.totalUnits;
  }

  const categoryBreakdown = [];
  for (const bucket of categoryAcc.values()) {
    if (bucket.coursesCount === 0) continue;
    bucket.pct = bucket.totalUnits > 0 ? Math.round((bucket.doneUnits / bucket.totalUnits) * 100) : 0;
    categoryBreakdown.push(bucket);
  }

  const pct = totalUnits > 0 ? Math.round((doneUnits / totalUnits) * 100) : 0;

  return {
    pct,
    doneUnits,
    totalUnits,
    doneModules,
    totalModules,
    totalCourses: catalog.courses.length,
    coursesCompleted,
    coursesInProgress,
    coursesNotStarted,
    totalMinutes,
    remainingMinutes,
    courseStatsMap,
    categoryBreakdown
  };
}
