import { catalog, state, uiState, calculateGlobalStats, calculateCourseStats } from "../state.js";
import { escapeHtml, formatMinutes, getCourseIconSvg } from "../utils.js";

function countMatchingTopicsInCourse(course, query) {
  if (!query) return 0;
  let hits = 0;
  for (const mod of Object.values(course.modules || {})) {
    const modMatches = (mod.title || "").toLowerCase().includes(query);
    let unitHits = 0;
    for (const u of mod.units || []) {
      if ((u.title || "").toLowerCase().includes(query)) {
        unitHits++;
      }
    }
    if (unitHits > 0) hits += unitHits;
    else if (modMatches) hits += 1;
  }
  return hits;
}

function getCourseStatus(cStats) {
  if (cStats.totalUnits > 0 && cStats.doneUnits === cStats.totalUnits) return "completed";
  if (cStats.doneUnits > 0) return "in_progress";
  return "not_started";
}

function renderStatusBadge(status) {
  if (status === "completed") {
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-pine-800 text-white">✓ Completed</span>`;
  }
  if (status === "in_progress") {
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-pine-100 text-pine-900">In Progress</span>`;
  }
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-pill text-surface-muted">Not Started</span>`;
}

function renderCourseCard(course, cStats, completedSet, topicMatchCount = 0) {
  const status = getCourseStatus(cStats);
  const isDone = status === "completed";
  const href = `/courses/${encodeURIComponent(course.slug || course.id)}`;

  let trackMiniHtml = "";
  if (course.features && course.features.hasTracks && Array.isArray(course.tracks)) {
    const subTracks = course.tracks.filter(t => t.id !== "combined");
    if (subTracks.length > 0) {
      const pills = subTracks.map(t => {
        const tStats = calculateCourseStats(course, completedSet, t.id);
        const shortLabel = t.id.toUpperCase();
        return `
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-pine-50 text-pine-900 border border-[#D4E0D9] tabular-nums">
            <span>${escapeHtml(shortLabel)}</span>
            <span class="text-pine-700">${tStats.pct}%</span>
          </span>`;
      }).join("");
      trackMiniHtml = `<div class="flex flex-wrap items-center gap-1.5 mt-2.5">${pills}</div>`;
    }
  }

  const timeMeta = cStats.totalMinutes > 0
    ? `<span>•</span><span>${formatMinutes(cStats.remainingMinutes)} left</span>`
    : "";

  return `
    <article class="group bg-white border ${isDone ? "border-pine-500" : "border-surface-border"} hover:border-pine-600 rounded-2xl p-4 sm:p-5 flex flex-col justify-between transition-all hover:shadow-md">
      <div>
        <div class="flex items-start justify-between gap-3 mb-3">
          <div class="w-10 h-10 rounded-xl ${isDone ? "bg-pine-700" : "bg-pine-800"} flex items-center justify-center shrink-0 border border-pine-900">
            ${getCourseIconSvg(course.icon, "w-5 h-5")}
          </div>
          <div class="flex flex-wrap items-center justify-end gap-1.5">
            ${renderStatusBadge(status)}
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 mb-1.5">
          <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide bg-surface-pill text-[#3B4440]">
            ${escapeHtml(course.provider || course.category)}
          </span>
          ${course.badge && course.badge !== course.provider
            ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-pine-50 text-pine-900 border border-[#DCE6DF]">${escapeHtml(course.badge)}</span>`
            : ""}
          ${topicMatchCount > 0
            ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-pine-800 text-white">${topicMatchCount} matching topic${topicMatchCount === 1 ? "" : "s"}</span>`
            : ""}
        </div>

        <h3 class="text-base font-extrabold text-pine-950 leading-snug group-hover:text-pine-800 transition-colors">
          <a href="${href}" data-route class="hover:underline">${escapeHtml(course.title)}</a>
        </h3>
        ${course.subtitle
          ? `<p class="text-xs text-surface-muted mt-1 leading-relaxed line-clamp-2">${escapeHtml(course.subtitle)}</p>`
          : ""}
        ${trackMiniHtml}
      </div>

      <div class="mt-4 pt-3.5 border-t border-surface-border">
        <div class="flex items-center justify-between text-xs mb-1.5">
          <span class="text-surface-muted tabular-nums flex flex-wrap items-center gap-1.5">
            <span><strong class="text-pine-950">${cStats.doneUnits}</strong>/${cStats.totalUnits} units</span>
            <span>•</span>
            <span><strong class="text-pine-950">${cStats.doneModules}</strong>/${cStats.totalModules} modules</span>
            ${timeMeta}
          </span>
          <span class="font-extrabold text-pine-900 tabular-nums ml-2">${cStats.pct}%</span>
        </div>
        <div class="w-full h-2 bg-surface-track rounded-full overflow-hidden mb-3.5">
          <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${cStats.pct}%"></div>
        </div>

        <div class="flex items-center justify-between gap-2">
          <a href="${href}" data-route
            class="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-white bg-pine-800 hover:bg-pine-900 transition-colors">
            <span>${status === "in_progress" ? "Continue Tracker" : status === "completed" ? "Review Course" : "Open Course Tracker"}</span>
            <span aria-hidden="true">→</span>
          </a>
          ${course.externalLinks && course.externalLinks[0]
            ? `<a href="${escapeHtml(course.externalLinks[0].url)}" target="_blank" rel="noopener noreferrer"
                title="Open official course page"
                aria-label="Open ${escapeHtml(course.shortTitle || course.title)} on ${escapeHtml(course.provider || "external site")}"
                class="inline-flex items-center justify-center px-2.5 py-2 rounded-lg text-xs font-semibold text-pine-900 bg-surface-btn hover:bg-pine-100/70 border border-[#D4E0D9] transition-colors shrink-0">
                <span aria-hidden="true">↗</span>
              </a>`
            : ""}
        </div>
      </div>
    </article>
  `;
}

function pickContinueCourse(globalStats) {
  if (state.lastCourseId) {
    const last = catalog.courses.find(c => c.id === state.lastCourseId || c.slug === state.lastCourseId);
    if (last) {
      const st = globalStats.courseStatsMap.get(last.id);
      if (st && st.pct < 100) return { course: last, stats: st };
    }
  }
  for (const c of catalog.courses) {
    const st = globalStats.courseStatsMap.get(c.id);
    if (st && st.doneUnits > 0 && st.doneUnits < st.totalUnits) {
      return { course: c, stats: st };
    }
  }
  const fallback = catalog.courses[0];
  return fallback ? { course: fallback, stats: globalStats.courseStatsMap.get(fallback.id) } : null;
}

export function renderDashboardView(container, { onSavePrefs, onOpenResetAll }) {
  const completedSet = new Set(state.completedUnitIds);
  const globalStats = calculateGlobalStats(completedSet);
  const continueEntry = pickContinueCourse(globalStats);

  const rawSearch = uiState.dashboardSearch.trim();
  const q = rawSearch.toLowerCase();

  // Filter courses
  const filteredEntries = catalog.courses
    .map(course => {
      const cStats = globalStats.courseStatsMap.get(course.id);
      const status = getCourseStatus(cStats);
      const topicHits = q ? countMatchingTopicsInCourse(course, q) : 0;
      const metaHaystack = `${course.title} ${course.shortTitle} ${course.subtitle} ${course.description} ${course.category} ${course.provider} ${course.badge}`.toLowerCase();
      const matchesQuery = !q || metaHaystack.includes(q) || topicHits > 0;
      const matchesStatus = uiState.dashboardStatus === "all" || status === uiState.dashboardStatus;
      const matchesCategory = uiState.dashboardCategory === "all" || course.category === uiState.dashboardCategory;
      return { course, cStats, status, topicHits, visible: matchesQuery && matchesStatus && matchesCategory };
    })
    .filter(item => item.visible);

  // Build Continue Learning Banner
  let continueBannerHtml = "";
  if (continueEntry && continueEntry.course && continueEntry.stats) {
    const { course, stats: cStats } = continueEntry;
    const href = `/courses/${encodeURIComponent(course.slug || course.id)}`;
    const nextLabel = cStats.nextUp
      ? `${cStats.nextUp.mod.title} → ${cStats.nextUp.unit.title}`
      : "All units completed!";
    continueBannerHtml = `
      <section aria-label="Continue learning" class="mb-6 bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div class="flex items-start gap-3.5 min-w-0 flex-1">
          <div class="w-11 h-11 rounded-xl bg-pine-800 flex items-center justify-center shrink-0 border border-pine-900">
            ${getCourseIconSvg(course.icon, "w-6 h-6")}
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2 mb-1">
              <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wider bg-pine-100 text-pine-900">
                ${cStats.doneUnits > 0 ? "Continue Learning" : "Recommended Start"}
              </span>
              <span class="text-xs font-medium text-surface-muted">${escapeHtml(course.category)}</span>
            </div>
            <h2 class="text-base sm:text-lg font-extrabold text-pine-950 truncate">${escapeHtml(course.title)}</h2>
            <p class="text-xs text-surface-muted mt-0.5 truncate">
              <strong class="text-pine-900">Next up:</strong> ${escapeHtml(nextLabel)}
            </p>
            <div class="flex items-center gap-3 mt-2 max-w-md">
              <div class="flex-1 h-2 bg-surface-track rounded-full overflow-hidden">
                <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${cStats.pct}%"></div>
              </div>
              <span class="text-xs font-bold text-pine-950 tabular-nums shrink-0">${cStats.pct}% (${cStats.doneUnits}/${cStats.totalUnits})</span>
            </div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <a href="${href}" data-route
            class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-pine-800 hover:bg-pine-900 transition-colors">
            <span>${cStats.doneUnits > 0 ? "Resume Course" : "Start Course"}</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </section>
    `;
  }

  // Category Breakdown Strip
  const categoryCardsHtml = globalStats.categoryBreakdown.map(cat => {
    const isSelected = uiState.dashboardCategory === cat.category;
    return `
      <button type="button" data-dash-category="${escapeHtml(cat.category)}"
        class="text-left rounded-xl p-3 border transition-all ${
          isSelected
            ? "bg-pine-800 text-white border-pine-900 shadow-xs"
            : "bg-white hover:bg-pine-50/70 text-pine-950 border-surface-border hover:border-pine-400"
        }">
        <div class="flex items-center justify-between gap-2 mb-1">
          <span class="text-xs font-bold truncate">${escapeHtml(cat.category)}</span>
          <span class="text-xs font-extrabold tabular-nums ${isSelected ? "text-pine-100" : "text-pine-800"}">${cat.pct}%</span>
        </div>
        <div class="w-full h-1.5 ${isSelected ? "bg-pine-950/40" : "bg-surface-track"} rounded-full overflow-hidden mb-1.5">
          <div class="h-full ${isSelected ? "bg-white" : "bg-pine-800"} rounded-full progress-fill" style="width: ${cat.pct}%"></div>
        </div>
        <div class="text-[11px] tabular-nums ${isSelected ? "text-pine-100" : "text-surface-muted"}">
          ${cat.coursesCount} course${cat.coursesCount === 1 ? "" : "s"} • ${cat.doneUnits}/${cat.totalUnits} units
        </div>
      </button>
    `;
  }).join("");

  // Course listing (Grouped vs Grid)
  let coursesListingHtml = "";
  if (filteredEntries.length === 0) {
    coursesListingHtml = `
      <div class="bg-white border border-surface-border rounded-2xl p-10 text-center">
        <div class="w-12 h-12 rounded-full bg-pine-100 text-pine-800 flex items-center justify-center mx-auto mb-3">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 103.5 10.5a7.5 7.5 0 0013.15 6.15z" />
          </svg>
        </div>
        <h3 class="text-base font-bold text-pine-950">No matching courses found</h3>
        <p class="text-sm text-surface-muted mt-1 max-w-md mx-auto">
          No courses match your active search or filter criteria. Clear your filters to restore all ${catalog.courses.length} courses.
        </p>
        <button type="button" id="dash-clear-filters-btn"
          class="mt-4 inline-flex items-center px-4 py-2 rounded-lg text-sm font-semibold text-white bg-pine-800 hover:bg-pine-900 transition-colors">
          Clear Search &amp; Filters
        </button>
      </div>
    `;
  } else if (state.dashboardLayout === "grouped") {
    const orderedCategories = [...new Set([...catalog.categories, ...filteredEntries.map(e => e.course.category)])];
    const sections = orderedCategories.map(catName => {
      const items = filteredEntries.filter(e => e.course.category === catName);
      if (items.length === 0) return "";
      const catDone = items.reduce((a, x) => a + x.cStats.doneUnits, 0);
      const catTotal = items.reduce((a, x) => a + x.cStats.totalUnits, 0);
      const catPct = catTotal > 0 ? Math.round((catDone / catTotal) * 100) : 0;

      return `
        <section class="space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-border pb-2.5">
            <div class="flex items-center gap-2.5">
              <h2 class="text-base sm:text-lg font-extrabold text-pine-950">${escapeHtml(catName)}</h2>
              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-surface-pill text-[#3B4440] tabular-nums">
                ${items.length} course${items.length === 1 ? "" : "s"}
              </span>
            </div>
            <div class="flex items-center gap-2.5 min-w-[180px]">
              <div class="flex-1 h-2 bg-surface-track rounded-full overflow-hidden">
                <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${catPct}%"></div>
              </div>
              <span class="text-xs font-bold text-pine-900 tabular-nums shrink-0">${catPct}% (${catDone}/${catTotal})</span>
            </div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${items.map(item => renderCourseCard(item.course, item.cStats, completedSet, item.topicHits)).join("")}
          </div>
        </section>
      `;
    }).filter(Boolean).join("");
    coursesListingHtml = `<div class="space-y-8">${sections}</div>`;
  } else {
    coursesListingHtml = `
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        ${filteredEntries.map(item => renderCourseCard(item.course, item.cStats, completedSet, item.topicHits)).join("")}
      </div>
    `;
  }

  const isGrouped = state.dashboardLayout === "grouped";

  // Global Collapsible KPI Strip (rendered inside main view so header stays compact & shared)
  const kpiBlockHtml = state.headerCollapsed
    ? `
      <div class="mb-5 flex flex-wrap items-center justify-between gap-2 bg-pine-50 border border-[#DCE6DF] rounded-xl px-3.5 py-2 text-xs">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-bold text-pine-950 tabular-nums inline-flex items-center gap-1.5">
            Overall Progress: <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-pine-800 text-white text-[11px] font-bold">${globalStats.pct}%</span>
          </span>
          <span class="text-surface-muted tabular-nums"><strong class="text-pine-950">${globalStats.coursesCompleted}/${globalStats.totalCourses}</strong> courses</span>
          <span class="text-surface-muted tabular-nums"><strong class="text-pine-950">${globalStats.doneUnits}/${globalStats.totalUnits}</strong> units</span>
          <span class="text-surface-muted tabular-nums hidden sm:inline"><strong class="text-pine-950">${globalStats.doneModules}/${globalStats.totalModules}</strong> modules</span>
          <span class="text-surface-muted tabular-nums">Remaining: <strong class="text-pine-950">${formatMinutes(globalStats.remainingMinutes)}</strong></span>
        </div>
        <div class="flex items-center gap-2 flex-1 max-w-[160px] min-w-[90px]">
          <div class="w-full h-2 bg-pine-200 rounded-full overflow-hidden">
            <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${globalStats.pct}%"></div>
          </div>
        </div>
      </div>
    `
    : `
      <section aria-label="Overall progress KPIs" class="bg-pine-50 border border-[#DCE6DF] rounded-2xl p-4 mb-6">
        <div class="grid grid-cols-2 lg:grid-cols-5 gap-2.5 mb-3.5">
          <div class="bg-white border border-surface-border rounded-xl px-3.5 py-2.5">
            <div class="flex items-center justify-between gap-1">
              <span class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Overall</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-pine-100 text-pine-900">All Courses</span>
            </div>
            <div class="mt-1">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-sm sm:text-base font-bold bg-pine-800 text-white tabular-nums">${globalStats.pct}%</span>
            </div>
          </div>

          <div class="bg-white border border-surface-border rounded-xl px-3.5 py-2.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Courses Done</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${globalStats.coursesCompleted} <span class="text-surface-muted font-normal text-sm">/ ${globalStats.totalCourses}</span>
            </div>
            <div class="text-[11px] text-pine-800 font-medium">${globalStats.coursesInProgress} in progress</div>
          </div>

          <div class="bg-white border border-surface-border rounded-xl px-3.5 py-2.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Total Units</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${globalStats.doneUnits} <span class="text-surface-muted font-normal text-sm">/ ${globalStats.totalUnits}</span>
            </div>
          </div>

          <div class="bg-white border border-surface-border rounded-xl px-3.5 py-2.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Total Modules</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${globalStats.doneModules} <span class="text-surface-muted font-normal text-sm">/ ${globalStats.totalModules}</span>
            </div>
          </div>

          <div class="col-span-2 lg:col-span-1 bg-white border border-surface-border rounded-xl px-3.5 py-2.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Remaining Time</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${formatMinutes(globalStats.remainingMinutes)}
              <span class="text-surface-muted font-normal text-xs">/ ${formatMinutes(globalStats.totalMinutes)}</span>
            </div>
          </div>
        </div>

        <div role="progressbar" aria-label="Overall progress across all courses" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${globalStats.pct}"
          class="w-full h-2.5 bg-pine-200 rounded-full overflow-hidden">
          <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${globalStats.pct}%"></div>
        </div>
      </section>
    `;

  container.innerHTML = `
    ${kpiBlockHtml}
    ${continueBannerHtml}

    <!-- Category Breakdown Strip -->
    <section aria-label="Progress by category" class="mb-6">
      <div class="flex items-center justify-between mb-2.5">
        <h2 class="text-xs font-bold uppercase tracking-wider text-surface-muted">Progress by Category (Click to filter)</h2>
        ${uiState.dashboardCategory !== "all"
          ? `<button type="button" data-dash-category="all" class="text-xs font-semibold text-pine-800 hover:underline">Show all categories</button>`
          : ""}
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        ${categoryCardsHtml}
      </div>
    </section>

    <!-- Controls: Global Search, Status Filter, Layout Toggle & Global Reset -->
    <section aria-label="Course filters and layout controls" class="bg-white border border-surface-border rounded-2xl p-3.5 mb-6 space-y-3">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div class="relative flex-1 min-w-0">
          <label for="dash-search-input" class="sr-only">Search courses, modules, or topics</label>
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
            <svg class="h-4 w-4 text-[#767C7A]" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 103.5 10.5a7.5 7.5 0 0013.15 6.15z" />
            </svg>
          </div>
          <input type="search" id="dash-search-input" value="${escapeHtml(uiState.dashboardSearch)}"
            placeholder="Search courses, SQL, Python, Power BI, PyTorch, interview topics..."
            class="block w-full rounded-lg border border-[#D8DEDB] bg-white pl-9 pr-8 py-2 text-xs sm:text-sm text-pine-950 placeholder-[#8C9490] focus:border-pine-800" />
          <button type="button" id="dash-clear-search-btn" aria-label="Clear search"
            class="${uiState.dashboardSearch ? "" : "hidden"} absolute inset-y-0 right-0 flex items-center pr-2.5 text-[#8C9490] hover:text-pine-950">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <!-- Layout Toggle (Grouped vs Grid) -->
          <div class="inline-flex items-center bg-surface-pill p-1 rounded-lg border border-surface-border" role="group" aria-label="Dashboard layout">
            <button type="button" data-dash-layout="grouped" aria-pressed="${isGrouped}"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                isGrouped ? "bg-pine-800 text-white" : "text-[#3B4440] hover:text-pine-950"
              }">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" />
              </svg>
              <span>Grouped</span>
            </button>
            <button type="button" data-dash-layout="grid" aria-pressed="${!isGrouped}"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                !isGrouped ? "bg-pine-800 text-white" : "text-[#3B4440] hover:text-pine-950"
              }">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
              </svg>
              <span>Grid</span>
            </button>
          </div>

          <button type="button" id="dash-reset-all-btn"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold text-rosebtn-text bg-rosebtn-bg border border-rosebtn-border hover:bg-rosebtn-hover transition-colors">
            Reset All
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-border/70">
        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by completion status">
          ${[
            { id: "all", label: `All (${catalog.courses.length})` },
            { id: "in_progress", label: `In Progress (${globalStats.coursesInProgress})` },
            { id: "not_started", label: `Not Started (${globalStats.coursesNotStarted})` },
            { id: "completed", label: `Completed (${globalStats.coursesCompleted})` }
          ].map(pill => {
            const active = uiState.dashboardStatus === pill.id;
            return `
              <button type="button" data-dash-status="${pill.id}"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active ? "bg-pine-800 text-white" : "bg-surface-pill text-[#3B4440] hover:bg-[#E6EAE8]"
                }">
                ${pill.label}
              </button>
            `;
          }).join("")}
        </div>
        <span class="text-xs text-surface-muted tabular-nums">
          Showing <strong class="text-pine-950">${filteredEntries.length}</strong> of ${catalog.courses.length} courses
        </span>
      </div>
    </section>

    <!-- Courses Directory -->
    ${coursesListingHtml}
  `;

  // Bind Dashboard Events
  const searchEl = container.querySelector("#dash-search-input");
  const clearSearchEl = container.querySelector("#dash-clear-search-btn");
  if (searchEl) {
    searchEl.addEventListener("input", e => {
      const caret = e.target.selectionStart;
      uiState.dashboardSearch = e.target.value;
      renderDashboardView(container, { onSavePrefs, onOpenResetAll });
      const nextInput = container.querySelector("#dash-search-input");
      if (nextInput) {
        nextInput.focus();
        if (typeof caret === "number") nextInput.setSelectionRange(caret, caret);
      }
    });
  }
  clearSearchEl?.addEventListener("click", () => {
    uiState.dashboardSearch = "";
    renderDashboardView(container, { onSavePrefs, onOpenResetAll });
    container.querySelector("#dash-search-input")?.focus();
  });

  container.querySelectorAll("[data-dash-status]").forEach(btn => {
    btn.addEventListener("click", () => {
      uiState.dashboardStatus = btn.getAttribute("data-dash-status");
      renderDashboardView(container, { onSavePrefs, onOpenResetAll });
    });
  });

  container.querySelectorAll("[data-dash-category]").forEach(btn => {
    btn.addEventListener("click", () => {
      const cat = btn.getAttribute("data-dash-category");
      uiState.dashboardCategory = uiState.dashboardCategory === cat ? "all" : cat;
      renderDashboardView(container, { onSavePrefs, onOpenResetAll });
    });
  });

  container.querySelectorAll("[data-dash-layout]").forEach(btn => {
    btn.addEventListener("click", () => {
      const nextLayout = btn.getAttribute("data-dash-layout");
      if (nextLayout === "grouped" || nextLayout === "grid") {
        state.dashboardLayout = nextLayout;
        onSavePrefs();
        renderDashboardView(container, { onSavePrefs, onOpenResetAll });
      }
    });
  });

  container.querySelector("#dash-clear-filters-btn")?.addEventListener("click", () => {
    uiState.dashboardSearch = "";
    uiState.dashboardStatus = "all";
    uiState.dashboardCategory = "all";
    renderDashboardView(container, { onSavePrefs, onOpenResetAll });
  });

  container.querySelector("#dash-reset-all-btn")?.addEventListener("click", () => {
    onOpenResetAll();
  });
}
