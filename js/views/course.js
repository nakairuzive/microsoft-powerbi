import {
  state,
  uiState,
  getCourse,
  getCourseActiveTab,
  setCourseActiveTab,
  getCoursePathIds,
  getCourseModuleKeys,
  calculateCourseStats
} from "../state.js";
import {
  escapeHtml,
  formatMinutes,
  getCourseIconSvg,
  isLabUnit,
  isProjectUnit,
  isAssessmentUnit,
  isReadingUnit
} from "../utils.js";

function unitMatchesCourseFilters(unit, mod, lp, completedSet) {
  const isDone = completedSet.has(unit.id);
  const filter = uiState.courseFilter;

  if (filter === "incomplete" && isDone) return false;
  if (filter === "completed" && !isDone) return false;
  if (filter === "labs" && !isLabUnit(unit)) return false;
  if (filter === "quizzes" && !isAssessmentUnit(unit)) return false;
  if (filter === "shared" && !mod.isShared) return false;

  const q = uiState.courseSearch.trim().toLowerCase();
  if (q !== "") {
    const haystack = `${lp.badge || ""} ${lp.title || ""} ${mod.title || ""} ${unit.num}. ${unit.title || ""}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

function renderPathCard(course, lp, completedSet, expandedPathsSet, expandedModulesSet, isFiltering) {
  let pathTotalUnits = 0;
  let pathDoneUnits = 0;
  let pathDoneModules = 0;

  for (const modId of lp.moduleIds || []) {
    const mod = course.modules && course.modules[modId];
    if (!mod) continue;
    const doneInMod = mod.units.filter(u => completedSet.has(u.id)).length;
    pathTotalUnits += mod.units.length;
    pathDoneUnits += doneInMod;
    if (mod.units.length > 0 && doneInMod === mod.units.length) pathDoneModules++;
  }

  const pathPct = pathTotalUnits > 0 ? Math.round((pathDoneUnits / pathTotalUnits) * 100) : 0;
  const isPathComplete = pathDoneUnits === pathTotalUnits && pathTotalUnits > 0;

  const filteredModules = (lp.moduleIds || [])
    .map(modId => {
      const mod = course.modules && course.modules[modId];
      if (!mod) return { mod: null, matchingUnits: [] };
      const matchingUnits = mod.units.filter(u => unitMatchesCourseFilters(u, mod, lp, completedSet));
      return { mod, matchingUnits };
    })
    .filter(item => item.mod && item.matchingUnits.length > 0);

  if (filteredModules.length === 0) return "";

  const isPathExpanded = isFiltering ? true : expandedPathsSet.has(lp.id);
  const isHighlightTrack = lp.track === "dp605";

  let html = `
    <section aria-labelledby="${escapeHtml(lp.id)}-heading"
      class="bg-white border ${isPathComplete ? "border-pine-500" : "border-surface-border"} rounded-2xl overflow-hidden transition-colors">
      <div class="p-4 sm:p-5 ${isPathComplete ? "bg-pine-50" : "bg-white"} border-b border-surface-border">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div class="flex items-start gap-3">
            <button type="button" data-toggle-path="${escapeHtml(lp.id)}" aria-expanded="${isPathExpanded}"
              aria-controls="${escapeHtml(lp.id)}-body"
              aria-label="${isPathExpanded ? "Collapse" : "Expand"} ${escapeHtml(lp.title)}"
              class="mt-0.5 p-1.5 rounded-lg text-[#4A5450] hover:bg-surface-pill hover:text-pine-950 transition-colors shrink-0">
              <svg class="w-5 h-5 transition-transform duration-200 ${isPathExpanded ? "rotate-90" : ""}" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </button>

            <div>
              <div class="flex flex-wrap items-center gap-2 mb-1">
                ${lp.badge
                  ? `<span class="text-xs font-bold uppercase tracking-wider ${isHighlightTrack ? "px-2 py-0.5 rounded bg-pine-100 text-pine-900" : "text-[#424E48]"}">${escapeHtml(lp.badge)}</span>`
                  : ""}
                ${lp.durationText
                  ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-surface-pill text-[#3B4440]">${escapeHtml(lp.durationText)}</span>`
                  : ""}
                ${lp.xp
                  ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-pine-100 text-pine-900">${Number(lp.xp).toLocaleString()} XP</span>`
                  : ""}
                ${isPathComplete
                  ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-pine-800 text-white">✓ Section Completed</span>`
                  : ""}
              </div>
              <h3 id="${escapeHtml(lp.id)}-heading" class="text-base sm:text-lg font-extrabold text-pine-950 leading-snug">
                <button type="button" data-toggle-path="${escapeHtml(lp.id)}" class="text-left hover:underline">
                  ${escapeHtml(lp.title)}
                </button>
              </h3>
            </div>
          </div>

          ${lp.url
            ? `<div class="pl-10 md:pl-0 shrink-0">
                <a href="${escapeHtml(lp.url)}" target="_blank" rel="noopener noreferrer"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface-btn text-pine-900 hover:bg-pine-100/70 border border-[#D4E0D9] transition-colors">
                  <span>Open Resource</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </div>`
            : ""}
        </div>

        <div class="mt-3.5 pl-10">
          <div class="flex items-center justify-between text-xs font-medium text-surface-muted mb-1.5">
            <span>
              <strong class="text-pine-950 font-semibold">${pathDoneUnits}</strong> / ${pathTotalUnits} units
              (<strong class="text-pine-950 font-semibold">${pathDoneModules}</strong>/${(lp.moduleIds || []).length} modules)
            </span>
            <span class="font-bold text-pine-950 tabular-nums">${pathPct}%</span>
          </div>
          <div class="w-full h-2 bg-surface-track rounded-full overflow-hidden">
            <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${pathPct}%"></div>
          </div>
        </div>
      </div>

      <div id="${escapeHtml(lp.id)}-body" class="${isPathExpanded ? "block" : "hidden"} divide-y divide-surface-border">
  `;

  filteredModules.forEach(({ mod, matchingUnits }, idx) => {
    const modTotalUnits = mod.units.length;
    const modDoneUnits = mod.units.filter(u => completedSet.has(u.id)).length;
    const isModComplete = modTotalUnits > 0 && modDoneUnits === modTotalUnits;
    const isModIndeterminate = modDoneUnits > 0 && modDoneUnits < modTotalUnits;
    const modPct = modTotalUnits > 0 ? Math.round((modDoneUnits / modTotalUnits) * 100) : 0;
    const modKey = `${lp.id}::${mod.id}`;
    const isModExpanded = isFiltering ? true : expandedModulesSet.has(modKey);

    html += `
      <article class="transition-colors ${isModComplete ? "bg-pine-50/60" : "bg-white"}">
        <div class="px-4 sm:px-6 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <input type="checkbox" id="chk-${escapeHtml(modKey)}" data-module-id="${escapeHtml(mod.id)}"
              data-indeterminate="${isModIndeterminate}" ${isModComplete ? "checked" : ""}
              aria-label="Mark entire module '${escapeHtml(mod.title)}' as completed"
              class="pbi-checkbox mt-1" />

            <button type="button" data-toggle-module="${escapeHtml(modKey)}" aria-expanded="${isModExpanded}"
              aria-controls="units-${escapeHtml(modKey)}"
              class="flex items-start gap-2.5 text-left group min-w-0 flex-1">
              <svg class="w-4 h-4 text-[#6B7570] group-hover:text-pine-950 transition-transform duration-200 shrink-0 mt-1.5 ${isModExpanded ? "rotate-90" : ""}" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2 mb-1">
                  <span class="text-xs font-bold text-pine-800">Module ${idx + 1}</span>
                  ${mod.durationText
                    ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-surface-pill text-[#3B4440]">${escapeHtml(mod.durationText)}</span>`
                    : ""}
                  ${mod.xp
                    ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-pine-50 text-pine-900 border border-[#D4E0D9]">${Number(mod.xp).toLocaleString()} XP</span>`
                    : ""}
                  ${mod.isShared
                    ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-pine-100 text-pine-900">⇄ Shared Module</span>`
                    : ""}
                  ${isModComplete
                    ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-pine-800 text-white">Completed</span>`
                    : ""}
                </div>

                <h4 class="text-sm sm:text-base font-bold leading-snug ${isModComplete ? "line-through text-surface-muted" : "text-pine-950 group-hover:text-pine-800"} transition-colors">
                  ${escapeHtml(mod.title)}
                </h4>

                <div class="flex items-center gap-3 mt-1.5 max-w-sm">
                  <div class="flex-1 h-1.5 bg-surface-track rounded-full overflow-hidden">
                    <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${modPct}%"></div>
                  </div>
                  <span class="text-xs font-medium text-surface-muted tabular-nums shrink-0">
                    ${modDoneUnits}/${modTotalUnits} units
                  </span>
                </div>
              </div>
            </button>
          </div>

          ${mod.url
            ? `<div class="pl-8 md:pl-0 shrink-0 self-start md:self-center">
                <a href="${escapeHtml(mod.url)}" target="_blank" rel="noopener noreferrer"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-pine-900 bg-surface-btn hover:bg-pine-100/70 border border-[#D4E0D9] transition-colors">
                  <span>Open Module</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </div>`
            : ""}
        </div>

        <ul id="units-${escapeHtml(modKey)}"
          class="${isModExpanded ? "block" : "hidden"} border-t border-surface-border bg-surface-page/70 px-4 sm:px-6 py-2.5 divide-y divide-surface-border/70">
    `;

    matchingUnits.forEach(unit => {
      const isUnitDone = completedSet.has(unit.id);
      const project = isProjectUnit(unit);
      const lab = !project && isLabUnit(unit);
      const quiz = isAssessmentUnit(unit);
      const reading = isReadingUnit(unit);

      html += `
        <li class="py-2.5 pl-4 sm:pl-8 pr-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg hover:bg-white transition-colors">
          <div class="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <input type="checkbox" id="chk-${escapeHtml(modKey)}-${escapeHtml(unit.id)}"
              data-unit-id="${escapeHtml(unit.id)}" ${isUnitDone ? "checked" : ""}
              aria-label="Mark unit ${unit.num}. ${escapeHtml(unit.title)} as completed"
              class="pbi-checkbox mt-0.5 sm:mt-0" />
            <label for="chk-${escapeHtml(modKey)}-${escapeHtml(unit.id)}"
              class="cursor-pointer text-sm leading-snug ${isUnitDone ? "line-through text-surface-muted" : "text-pine-950 font-medium"}">
              <span class="text-pine-800 font-semibold mr-1 tabular-nums">${unit.num}.</span>${escapeHtml(unit.title)}
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-2 pl-8 sm:pl-0 shrink-0">
            ${project
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide bg-pine-900 text-white">PROJECT</span>`
              : ""}
            ${lab
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide bg-pine-800 text-white">LAB</span>`
              : ""}
            ${quiz
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-pine-100 text-pine-900">Quiz</span>`
              : ""}
            ${reading
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-surface-pill text-[#3B4440]">Guide</span>`
              : ""}
            ${unit.minutes > 0
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-surface-pill text-[#3B4440] tabular-nums">${formatMinutes(unit.minutes)}</span>`
              : ""}
            ${unit.url
              ? `<a href="${escapeHtml(unit.url)}" target="_blank" rel="noopener noreferrer"
                  aria-label="Start unit ${unit.num}. ${escapeHtml(unit.title)}"
                  class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-pine-900 bg-white hover:bg-pine-800 hover:text-white border border-[#D4E0D9] hover:border-pine-800 transition-colors">
                  <span>Open</span>
                  <span aria-hidden="true">↗</span>
                </a>`
              : ""}
          </div>
        </li>
      `;
    });

    html += `
        </ul>
      </article>
    `;
  });

  html += `
      </div>
    </section>
  `;
  return html;
}

export function renderCourseView(container, slug, { onSaveState, onOpenResetCourse, announce }) {
  const course = getCourse(slug);
  if (!course) {
    container.innerHTML = `
      <div class="bg-white border border-surface-border rounded-2xl p-10 text-center max-w-lg mx-auto my-8">
        <h2 class="text-lg font-extrabold text-pine-950">Course Not Found</h2>
        <p class="text-sm text-surface-muted mt-1.5">
          We couldn't find a course matching <code>${escapeHtml(slug)}</code>.
        </p>
        <a href="/" data-route
          class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-pine-800 hover:bg-pine-900 transition-colors">
          ← Back to Overall Dashboard
        </a>
      </div>
    `;
    return;
  }

  const completedSet = new Set(state.completedUnitIds);
  const activeTab = getCourseActiveTab(course);
  const stats = calculateCourseStats(course, completedSet, activeTab);
  const allCourseStats = calculateCourseStats(course, completedSet, "combined");
  const expandedPathsSet = new Set(state.expandedPathIds);
  const expandedModulesSet = new Set(state.expandedModuleKeys);
  const isFiltering = uiState.courseFilter !== "all" || uiState.courseSearch.trim() !== "";

  // External Links
  const extLinksHtml = (course.externalLinks || []).map(link => `
    <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer"
      class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
        link.primary
          ? "text-white bg-pine-800 hover:bg-pine-900"
          : "text-pine-900 bg-surface-btn hover:bg-pine-100/70 border border-[#D4E0D9]"
      }">
      <span>${escapeHtml(link.label)}</span>
      <span aria-hidden="true">↗</span>
    </a>
  `).join("");

  // Dynamic 4th & 5th KPI Cards
  const card4Html = course.features && course.features.hasXp
    ? `
      <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">DP-605 XP</div>
        <div class="text-lg sm:text-xl font-bold text-pine-800 mt-0.5 tabular-nums">
          ${stats.xpEarned.toLocaleString()} <span class="text-surface-muted font-normal text-xs">/ ${stats.totalXp.toLocaleString()}</span>
        </div>
      </div>`
    : allCourseStats.labsTotal > 0
      ? `
        <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Labs &amp; Projects</div>
          <div class="text-lg sm:text-xl font-bold text-pine-800 mt-0.5 tabular-nums">
            ${stats.labsDone} <span class="text-surface-muted font-normal text-sm">/ ${stats.labsTotal}</span>
          </div>
        </div>`
      : `
        <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
          <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Quizzes &amp; Checks</div>
          <div class="text-lg sm:text-xl font-bold text-pine-800 mt-0.5 tabular-nums">
            ${stats.quizzesDone} <span class="text-surface-muted font-normal text-sm">/ ${stats.quizzesTotal}</span>
          </div>
        </div>`;

  const card5Html = course.features && course.features.hasDurations && stats.totalMinutes > 0
    ? `
      <div class="col-span-2 lg:col-span-1 bg-white border border-surface-border rounded-xl px-3 py-2">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Remaining Time</div>
        <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
          ${formatMinutes(stats.remainingMinutes)} <span class="text-surface-muted font-normal text-xs">/ ${formatMinutes(stats.totalMinutes)}</span>
        </div>
      </div>`
    : `
      <div class="col-span-2 lg:col-span-1 bg-white border border-surface-border rounded-xl px-3 py-2">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Sections Done</div>
        <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
          ${stats.donePaths} <span class="text-surface-muted font-normal text-sm">/ ${stats.totalPaths}</span>
        </div>
      </div>`;

  const scopeBadgeText = course.features && course.features.hasTracks
    ? (activeTab === "combined" ? "Deduplicated" : activeTab.toUpperCase())
    : "Course Total";

  // KPI Header Block (Collapsible)
  const kpiBlockHtml = state.headerCollapsed
    ? `
      <div class="mb-5 flex flex-wrap items-center justify-between gap-2 bg-pine-50 border border-[#DCE6DF] rounded-xl px-3.5 py-2 text-xs">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-bold text-pine-950 tabular-nums inline-flex items-center gap-1.5">
            Progress: <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-pine-800 text-white text-[11px] font-bold">${stats.pct}%</span>
          </span>
          <span class="text-surface-muted tabular-nums"><strong class="text-pine-950">${stats.doneUnits}/${stats.totalUnits}</strong> units</span>
          <span class="text-surface-muted tabular-nums hidden sm:inline"><strong class="text-pine-950">${stats.doneModules}/${stats.totalModules}</strong> modules</span>
          ${course.features && course.features.hasDurations && stats.totalMinutes > 0
            ? `<span class="text-surface-muted tabular-nums">Remaining: <strong class="text-pine-950">${formatMinutes(stats.remainingMinutes)}</strong></span>`
            : ""}
        </div>
        <div class="flex items-center gap-2 flex-1 max-w-[160px] min-w-[90px]">
          <div class="w-full h-2 bg-pine-200 rounded-full overflow-hidden">
            <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${stats.pct}%"></div>
          </div>
        </div>
      </div>
    `
    : `
      <section aria-label="Course KPIs" class="bg-pine-50 border border-[#DCE6DF] rounded-2xl p-3.5 mb-5">
        <div class="grid grid-cols-2 lg:grid-cols-5 gap-2.5 mb-3">
          <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
            <div class="flex items-center justify-between gap-1">
              <span class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Completion</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-pine-100 text-pine-900">${escapeHtml(scopeBadgeText)}</span>
            </div>
            <div class="mt-1">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-sm sm:text-base font-bold bg-pine-800 text-white tabular-nums">${stats.pct}%</span>
            </div>
          </div>

          <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Units Done</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${stats.doneUnits} <span class="text-surface-muted font-normal text-sm">/ ${stats.totalUnits}</span>
            </div>
          </div>

          <div class="bg-white border border-surface-border rounded-xl px-3 py-2">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-surface-muted">Modules Done</div>
            <div class="text-lg sm:text-xl font-bold text-pine-950 mt-0.5 tabular-nums">
              ${stats.doneModules} <span class="text-surface-muted font-normal text-sm">/ ${stats.totalModules}</span>
            </div>
          </div>

          ${card4Html}
          ${card5Html}
        </div>

        <div role="progressbar" aria-label="${escapeHtml(course.title)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${stats.pct}"
          class="w-full h-2.5 bg-pine-200 rounded-full overflow-hidden">
          <div class="h-full bg-pine-800 rounded-full progress-fill" style="width: ${stats.pct}%"></div>
        </div>
      </section>
    `;

  // Conditional Multi-Track Switcher Tabs
  const trackTabsHtml = course.features && course.features.hasTracks && Array.isArray(course.tracks) && course.tracks.length > 0
    ? `
      <div class="flex items-center gap-1.5 bg-surface-pill p-1 rounded-xl border border-surface-border mb-4 overflow-x-auto no-scrollbar"
        role="tablist" aria-label="Curriculum track views">
        ${course.tracks.map(t => {
          const isSelected = activeTab === t.id;
          return `
            <button type="button" role="tab" aria-selected="${isSelected}" data-course-tab="${escapeHtml(t.id)}"
              class="flex-1 min-w-fit px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                isSelected ? "bg-pine-800 text-white" : "text-[#3B4440] hover:text-pine-950 hover:bg-white/90"
              }">
              <span>${escapeHtml(t.label)}</span>
            </button>
          `;
        }).join("")}
      </div>
    `
    : "";

  // Conditional Cross-Track Sync Banner
  const syncBannerHtml = course.syncBanner
    ? `
      <div class="mb-5 bg-pine-50 border border-[#DCE6DF] rounded-xl p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm text-pine-950">
        <div class="flex items-start sm:items-center gap-2.5">
          <span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-pine-800 text-white font-bold shrink-0" aria-hidden="true">⇄</span>
          <p class="leading-snug text-[#2E3833]">
            <strong class="text-pine-950">${escapeHtml(course.syncBanner.title)}</strong>
            ${escapeHtml(course.syncBanner.text)}
          </p>
        </div>
        <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-white text-pine-900 border border-[#D4E0D9] shrink-0 self-start sm:self-center tabular-nums">
          Shared Progress: ${stats.sharedUnitsDone} / ${stats.sharedUnitsTotal} units
        </span>
      </div>
    `
    : "";

  // Dynamic Filter Pills
  const filterOptions = [
    { id: "all", label: "All" },
    { id: "incomplete", label: "Incomplete" },
    { id: "completed", label: "Completed" }
  ];
  if (allCourseStats.labsTotal > 0) filterOptions.push({ id: "labs", label: "Labs & Projects" });
  if (allCourseStats.quizzesTotal > 0 && !(course.features && course.features.hasSharedModules)) {
    filterOptions.push({ id: "quizzes", label: "Quizzes" });
  }
  if (course.features && course.features.hasSharedModules) filterOptions.push({ id: "shared", label: "Shared Only" });

  // Reset active filter if it doesn't apply to this course
  if (!filterOptions.some(f => f.id === uiState.courseFilter)) {
    uiState.courseFilter = "all";
  }

  // Render Path Cards
  let curriculumHtml = "";
  if (course.features && course.features.hasTracks) {
    const dp605Paths = course.paths.filter(p => p.track === "dp605");
    const pl300Paths = course.paths.filter(p => p.track === "pl300");

    if (activeTab === "dp605" || activeTab === "combined") {
      const cards = dp605Paths
        .map(p => renderPathCard(course, p, completedSet, expandedPathsSet, expandedModulesSet, isFiltering))
        .filter(Boolean)
        .join("");
      if (cards) {
        curriculumHtml += activeTab === "combined"
          ? `
            <div class="space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-surface-border pb-2">
                <div>
                  <h2 class="text-base sm:text-lg font-extrabold text-pine-950">Track 1: Beginner Foundation — Prepare &amp; Visualize Data (DP-605T00)</h2>
                  <p class="text-xs text-surface-muted">7 Beginner Modules • 62 Units • 8h 12m • 6,900 XP (100% overlaps with PL-300 below)</p>
                </div>
              </div>
              ${cards}
            </div>`
          : cards;
      }
    }

    if (activeTab === "pl300" || activeTab === "combined") {
      const cards = pl300Paths
        .map(p => renderPathCard(course, p, completedSet, expandedPathsSet, expandedModulesSet, isFiltering))
        .filter(Boolean)
        .join("");
      if (cards) {
        curriculumHtml += activeTab === "combined"
          ? `
            <div class="space-y-4 pt-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-surface-border pb-2">
                <div>
                  <h2 class="text-base sm:text-lg font-extrabold text-pine-950">Track 2: Full Role-Based Curriculum — PL-300 Power BI Data Analyst Associate</h2>
                  <p class="text-xs text-surface-muted">5 Learning Paths • 22 Modules • 19h 52m Total</p>
                </div>
              </div>
              <div class="space-y-5">${cards}</div>
            </div>`
          : `<div class="space-y-5">${cards}</div>`;
      }
    }
  } else {
    const cards = (course.paths || [])
      .map(p => renderPathCard(course, p, completedSet, expandedPathsSet, expandedModulesSet, isFiltering))
      .filter(Boolean)
      .join("");
    if (cards) {
      curriculumHtml = `<div class="space-y-5">${cards}</div>`;
    }
  }

  const emptyStateHtml = !curriculumHtml.trim()
    ? `
      <div class="bg-white border border-surface-border rounded-2xl p-10 text-center">
        <div class="w-12 h-12 rounded-full bg-pine-100 text-pine-800 flex items-center justify-center mx-auto mb-3">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 103.5 10.5a7.5 7.5 0 0013.15 6.15z" />
          </svg>
        </div>
        <h3 class="text-base font-bold text-pine-950">No matching modules or units found</h3>
        <p class="text-sm text-surface-muted mt-1 max-w-md mx-auto">
          No items match your active search query or filter pill in this course. Clear your filters to restore the full syllabus.
        </p>
        <button type="button" id="course-empty-reset-btn"
          class="mt-4 inline-flex items-center px-4 py-2 rounded-lg text-sm font-semibold text-white bg-pine-800 hover:bg-pine-900 transition-colors">
          Clear Search &amp; Filters
        </button>
      </div>
    `
    : `<div id="course-curriculum-list" class="space-y-8">${curriculumHtml}</div>`;

  container.innerHTML = `
    <!-- Course Title & Back Navigation Header -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-5">
      <div class="flex items-start gap-3">
        <div class="w-11 h-11 rounded-xl bg-pine-800 flex items-center justify-center shrink-0 border border-pine-900 mt-0.5">
          ${getCourseIconSvg(course.icon, "w-6 h-6")}
        </div>
        <div>
          <div class="flex flex-wrap items-center gap-2 mb-1">
            <a href="/" data-route class="inline-flex items-center gap-1 text-xs font-bold text-pine-800 hover:underline">
              <span>← All Courses Dashboard</span>
            </a>
            <span class="text-[#B8C2BD]" aria-hidden="true">•</span>
            <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wider bg-pine-100 text-pine-900">
              ${escapeHtml(course.category)}
            </span>
            ${course.badge
              ? `<span class="text-xs font-medium text-surface-muted">${escapeHtml(course.badge)}</span>`
              : ""}
          </div>
          <h1 class="text-lg sm:text-2xl font-extrabold text-pine-950 tracking-tight leading-snug">
            ${escapeHtml(course.title)}
          </h1>
          ${course.description
            ? `<p class="text-xs sm:text-sm text-surface-muted mt-1 max-w-3xl leading-relaxed">${escapeHtml(course.description)}</p>`
            : ""}
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 shrink-0">
        ${extLinksHtml}
      </div>
    </div>

    ${kpiBlockHtml}
    ${trackTabsHtml}

    <!-- Course Search, Filter Pills & Scoped Actions -->
    <div class="bg-white border border-surface-border rounded-2xl p-3.5 mb-5 space-y-2.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="relative flex-1 min-w-0">
          <label for="course-search-input" class="sr-only">Search sections, modules, or units in this course</label>
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
            <svg class="h-4 w-4 text-[#767C7A]" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 103.5 10.5a7.5 7.5 0 0013.15 6.15z" />
            </svg>
          </div>
          <input type="search" id="course-search-input" value="${escapeHtml(uiState.courseSearch)}"
            placeholder="Search modules, labs, topics in ${escapeHtml(course.shortTitle || course.title)}..."
            class="block w-full rounded-lg border border-[#D8DEDB] bg-white pl-9 pr-8 py-2 text-xs sm:text-sm text-pine-950 placeholder-[#8C9490] focus:border-pine-800" />
          <button type="button" id="course-clear-search-btn" aria-label="Clear search"
            class="${uiState.courseSearch ? "" : "hidden"} absolute inset-y-0 right-0 flex items-center pr-2.5 text-[#8C9490] hover:text-pine-950">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="inline-flex items-center gap-1.5 shrink-0">
          <button type="button" id="course-expand-all-btn"
            class="px-3 py-2 rounded-lg text-xs font-semibold text-pine-950 bg-white border border-[#DCE1DE] hover:bg-surface-pill transition-colors">
            Expand All
          </button>
          <button type="button" id="course-collapse-all-btn"
            class="px-3 py-2 rounded-lg text-xs font-semibold text-pine-950 bg-white border border-[#DCE1DE] hover:bg-surface-pill transition-colors">
            Collapse All
          </button>
          <button type="button" id="course-reset-btn"
            class="px-3 py-2 rounded-lg text-xs font-semibold text-rosebtn-text bg-rosebtn-bg border border-rosebtn-border hover:bg-rosebtn-hover transition-colors">
            Reset Course
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 pt-1 border-t border-surface-border/70" role="group" aria-label="Filter course items">
        ${filterOptions.map(opt => {
          const active = uiState.courseFilter === opt.id;
          return `
            <button type="button" data-course-filter="${opt.id}"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                active ? "bg-pine-800 text-white" : "bg-surface-pill text-[#3B4440] hover:bg-[#E6EAE8]"
              }">
              ${opt.label}
            </button>
          `;
        }).join("")}
      </div>
    </div>

    ${syncBannerHtml}
    ${emptyStateHtml}
  `;

  // Apply indeterminate checkbox states
  container.querySelectorAll('input[data-indeterminate="true"]').forEach(cb => {
    cb.indeterminate = true;
  });

  const rerender = () => renderCourseView(container, slug, { onSaveState, onOpenResetCourse, announce });

  // Track Tabs
  container.querySelectorAll("[data-course-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      setCourseActiveTab(course.id, btn.getAttribute("data-course-tab"));
      onSaveState({ includeProgress: false });
      rerender();
    });
  });

  // Search
  const searchEl = container.querySelector("#course-search-input");
  searchEl?.addEventListener("input", e => {
    const caret = e.target.selectionStart;
    uiState.courseSearch = e.target.value;
    rerender();
    const nextInput = container.querySelector("#course-search-input");
    if (nextInput) {
      nextInput.focus();
      if (typeof caret === "number") nextInput.setSelectionRange(caret, caret);
    }
  });
  container.querySelector("#course-clear-search-btn")?.addEventListener("click", () => {
    uiState.courseSearch = "";
    rerender();
    container.querySelector("#course-search-input")?.focus();
  });

  // Filter Pills
  container.querySelectorAll("[data-course-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      uiState.courseFilter = btn.getAttribute("data-course-filter");
      rerender();
    });
  });
  container.querySelector("#course-empty-reset-btn")?.addEventListener("click", () => {
    uiState.courseSearch = "";
    uiState.courseFilter = "all";
    rerender();
  });

  // Scoped Expand All / Collapse All
  container.querySelector("#course-expand-all-btn")?.addEventListener("click", () => {
    const pSet = new Set(state.expandedPathIds);
    getCoursePathIds(course).forEach(id => pSet.add(id));
    state.expandedPathIds = [...pSet];

    const mSet = new Set(state.expandedModuleKeys);
    getCourseModuleKeys(course).forEach(k => mSet.add(k));
    state.expandedModuleKeys = [...mSet];

    onSaveState({ includeProgress: false });
    rerender();
  });

  container.querySelector("#course-collapse-all-btn")?.addEventListener("click", () => {
    const removePaths = new Set(getCoursePathIds(course));
    state.expandedPathIds = state.expandedPathIds.filter(id => !removePaths.has(id));
    const removeMods = new Set(getCourseModuleKeys(course));
    state.expandedModuleKeys = state.expandedModuleKeys.filter(k => !removeMods.has(k));

    onSaveState({ includeProgress: false });
    rerender();
  });

  // Scoped Reset
  container.querySelector("#course-reset-btn")?.addEventListener("click", () => {
    onOpenResetCourse(course);
  });

  // Delegated Checkbox & Accordion Toggles
  const listRoot = container.querySelector("#course-curriculum-list");
  if (listRoot) {
    listRoot.addEventListener("change", e => {
      const target = e.target;
      if (target.matches("input[data-unit-id]")) {
        const unitId = target.getAttribute("data-unit-id");
        const set = new Set(state.completedUnitIds);
        if (target.checked) {
          set.add(unitId);
          announce?.("Unit marked completed.");
        } else {
          set.delete(unitId);
          announce?.("Unit marked incomplete.");
        }
        state.completedUnitIds = [...set];
        state.lastCourseId = course.id;
        onSaveState({ includeProgress: true });
        rerender();
        return;
      }

      if (target.matches("input[data-module-id]")) {
        const modId = target.getAttribute("data-module-id");
        const mod = course.modules && course.modules[modId];
        if (!mod) return;
        const set = new Set(state.completedUnitIds);
        if (target.checked) {
          mod.units.forEach(u => set.add(u.id));
          announce?.(`Module '${mod.title}' marked completed.`);
        } else {
          mod.units.forEach(u => set.delete(u.id));
          announce?.(`Module '${mod.title}' marked incomplete.`);
        }
        state.completedUnitIds = [...set];
        state.lastCourseId = course.id;
        onSaveState({ includeProgress: true });
        rerender();
      }
    });

    listRoot.addEventListener("click", e => {
      const pathBtn = e.target.closest("[data-toggle-path]");
      if (pathBtn) {
        const pathId = pathBtn.getAttribute("data-toggle-path");
        const set = new Set(state.expandedPathIds);
        if (set.has(pathId)) set.delete(pathId);
        else set.add(pathId);
        state.expandedPathIds = [...set];
        onSaveState({ includeProgress: false });
        rerender();
        return;
      }

      const modBtn = e.target.closest("[data-toggle-module]");
      if (modBtn) {
        const modKey = modBtn.getAttribute("data-toggle-module");
        const set = new Set(state.expandedModuleKeys);
        if (set.has(modKey)) set.delete(modKey);
        else set.add(modKey);
        state.expandedModuleKeys = [...set];
        onSaveState({ includeProgress: false });
        rerender();
      }
    });
  }
}
