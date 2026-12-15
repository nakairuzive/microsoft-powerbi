"use strict";

/**
 * Generates catalog/index.json and all 17 curated course JSON files under catalog/courses/:
 * - power-bi.json (migrated directly from curriculum-data.json preserving 100% of existing IDs)
 * - 16 courses/labs/guides from "Data Analysis/Science Preparation.md" enriched with official syllabi & durations
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");
const LEGACY_CURRICULUM_PATH = path.join(ROOT_DIR, "curriculum-data.json");
const CATALOG_DIR = path.join(ROOT_DIR, "catalog");
const COURSES_DIR = path.join(CATALOG_DIR, "courses");

function formatDurationText(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  if (mins === 0) return "";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} hr`;
  return `${h} hr ${m} min`;
}

function buildCourse({
  id,
  title,
  shortTitle,
  subtitle,
  description,
  category,
  provider,
  level,
  badge,
  icon,
  sortOrder,
  url,
  externalLinks,
  hasDurations = false,
  pathsSpec
}) {
  const modules = {};
  const paths = [];

  pathsSpec.forEach((pSpec, pIdx) => {
    const pathId = `p-${id}-${pSpec.idSuffix || (pIdx + 1)}`;
    const moduleIds = [];
    let pathMinutes = 0;

    pSpec.modules.forEach((mSpec, mIdx) => {
      const modId = `m-${id}-${mSpec.idSuffix || `p${pIdx + 1}-m${mIdx + 1}`}`;
      const modUrl = mSpec.url || pSpec.url || url;
      let modMinutes = 0;

      const units = mSpec.units.map((uSpec, uIdx) => {
        const uObj = typeof uSpec === "string" ? { title: uSpec } : uSpec;
        const mins = Number(uObj.minutes) || 0;
        modMinutes += mins;
        return {
          id: `u-${id}-${mSpec.idSuffix || `p${pIdx + 1}m${mIdx + 1}`}-${uIdx + 1}`,
          num: uIdx + 1,
          title: uObj.title,
          minutes: mins,
          unitType: uObj.unitType || "lesson",
          url: uObj.url || modUrl
        };
      });

      const finalModMinutes = modMinutes > 0 ? modMinutes : (Number(mSpec.minutes) || 0);
      pathMinutes += finalModMinutes;

      modules[modId] = {
        id: modId,
        title: mSpec.title,
        durationText: mSpec.durationText || formatDurationText(finalModMinutes),
        minutes: finalModMinutes,
        xp: null,
        isShared: false,
        url: modUrl,
        units
      };
      moduleIds.push(modId);
    });

    paths.push({
      id: pathId,
      track: pSpec.track || "default",
      badge: pSpec.badge || `${provider} • Part ${pIdx + 1}`,
      title: pSpec.title,
      durationText: pSpec.durationText || formatDurationText(pathMinutes),
      xp: null,
      url: pSpec.url || url,
      moduleIds
    });
  });

  const computedHasDurations =
    hasDurations || Object.values(modules).some(m => m.minutes > 0);

  return {
    id,
    slug: id,
    title,
    shortTitle: shortTitle || title,
    subtitle,
    description,
    category,
    provider,
    level,
    badge: badge || provider,
    icon,
    sortOrder,
    features: {
      hasTracks: false,
      hasXp: false,
      hasDurations: computedHasDurations,
      hasSharedModules: false
    },
    externalLinks: externalLinks || [
      { label: `Open on ${provider}`, url, primary: true }
    ],
    tracks: [],
    syncBanner: null,
    paths,
    modules
  };
}

function buildPowerBiCourse() {
  const legacy = JSON.parse(fs.readFileSync(LEGACY_CURRICULUM_PATH, "utf8"));
  const paths = [legacy.dp605Path, ...legacy.pl300Paths];
  const modules = {};

  for (const [modId, mod] of Object.entries(legacy.modules)) {
    modules[modId] = {
      ...mod,
      units: mod.units.map(u => {
        const lower = String(u.title || "").trim().toLowerCase();
        let unitType = "lesson";
        if (lower.startsWith("exercise -") || lower.startsWith("case study -")) {
          unitType = "lab";
        } else if (
          lower === "knowledge check" ||
          lower === "check your knowledge" ||
          lower === "module assessment"
        ) {
          unitType = "quiz";
        }
        return { ...u, unitType };
      })
    };
  }

  return {
    id: "power-bi",
    slug: "power-bi",
    title: "Microsoft Power BI Curriculum Hub",
    shortTitle: "Microsoft Power BI",
    subtitle: "DP-605T00 Beginner Path + PL-300 Data Analyst Associate",
    description:
      "Official Microsoft Learn Power BI curriculum covering data preparation, DAX modeling, report design, Copilot, Microsoft Fabric, and workspace governance with smart cross-track sync.",
    category: "Microsoft Learn",
    provider: "Microsoft Learn",
    level: "Beginner to Associate",
    badge: "DP-605T00 + PL-300",
    icon: "bar-chart",
    sortOrder: 1,
    features: {
      hasTracks: true,
      hasXp: true,
      hasDurations: true,
      hasSharedModules: true
    },
    externalLinks: [
      {
        label: "DP-605T00 Beginner Path",
        url: "https://learn.microsoft.com/en-us/training/paths/prepare-visualize-data-power-bi/",
        primary: false
      },
      {
        label: "Power BI Learn Hub (PL-300)",
        url: "https://learn.microsoft.com/en-us/training/powerplatform/power-bi",
        primary: true
      }
    ],
    tracks: [
      { id: "combined", label: "All Tracks (Combined)" },
      { id: "dp605", label: "Beginner: DP-605T00 (7 Modules)" },
      { id: "pl300", label: "Full Track: PL-300 (22 Modules)" }
    ],
    syncBanner: {
      title: "Smart Cross-Track Sync:",
      text: "All 7 modules (62 units, 8h 12m) in the Beginner DP-605T00 path also count directly toward the PL-300 Data Analyst certification curriculum. Checking a unit in either track updates both automatically.",
      sharedTrackId: "dp605"
    },
    paths,
    modules
  };
}

function buildAllNewCourses() {
  const courses = [];

  // =========================================================================
  // COURSERA
  // =========================================================================
  // 188h total (C1: 19h, C2: 15h, C3: 20h, C4: 24h, C5: 28h, C6: 20h, C7: 24h, C8: 38h)
  courses.push(
    buildCourse({
      id: "coursera-power-bi-analyst",
      title: "Microsoft Power BI Data Analyst Professional Certificate",
      shortTitle: "Power BI Data Analyst (Coursera)",
      subtitle: "8-Course Professional Certificate • ~188 Hours • Excel, Power Query, DAX & PL-300 Prep",
      description:
        "Comprehensive 8-course Coursera certificate by Microsoft (~188 hours / 5 months at 10h/wk) guiding learners from Excel data preparation through Power BI ETL, star-schema modeling, DAX, visual storytelling, deployment, capstone, and PL-300 exam preparation.",
      category: "Coursera",
      provider: "Coursera",
      level: "Beginner to Professional",
      badge: "8 Courses • 188h",
      icon: "bar-chart",
      sortOrder: 2,
      url: "https://www.coursera.org/professional-certificates/microsoft-power-bi-data-analyst",
      externalLinks: [
        {
          label: "Open Coursera Certificate",
          url: "https://www.coursera.org/professional-certificates/microsoft-power-bi-data-analyst",
          primary: true
        }
      ],
      pathsSpec: [
        {
          idSuffix: "part1",
          badge: "Courses 1–4 • Data Prep & Modeling",
          title: "Data Preparation, ETL & Semantic Modeling",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Preparing Data for Analysis with Microsoft Excel",
              units: [
                { title: "Excel fundamentals for data analysts & data organization", minutes: 240, unitType: "lesson" },
                { title: "Cleaning, formatting, and structuring raw datasets in Excel", minutes: 360, unitType: "lab" },
                { title: "Formulas, PivotTables, and exploratory analysis", minutes: 360, unitType: "lab" },
                { title: "Course 1 Graded Assessment", minutes: 180, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Harnessing the Power of Data with Power BI",
              units: [
                { title: "Role of the data analyst & BI ecosystem overview", minutes: 210, unitType: "lesson" },
                { title: "Power BI Desktop, Service, and Mobile architecture", minutes: 210, unitType: "lesson" },
                { title: "Connecting to your first dataset and building initial visuals", minutes: 330, unitType: "lab" },
                { title: "Course 2 Graded Assessment", minutes: 150, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Extract, Transform and Load Data in Power BI",
              units: [
                { title: "Connecting to flat files, relational databases, and web sources", minutes: 240, unitType: "lesson" },
                { title: "Profiling data quality and resolving column anomalies", minutes: 360, unitType: "lab" },
                { title: "Shaping, merging, and appending tables in Power Query", minutes: 420, unitType: "lab" },
                { title: "Course 3 Graded Assessment", minutes: 180, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Data Modeling in Power BI",
              units: [
                { title: "Star schema design, fact tables, and dimension tables", minutes: 300, unitType: "lesson" },
                { title: "Configuring table relationships, cardinality, and cross-filter direction", minutes: 450, unitType: "lab" },
                { title: "Optimizing model size and query performance", minutes: 450, unitType: "lab" },
                { title: "Course 4 Graded Assessment", minutes: 240, unitType: "quiz" }
              ]
            }
          ]
        },
        {
          idSuffix: "part2",
          badge: "Courses 5–8 • DAX, Design, Deployment & PL-300",
          title: "DAX Analytics, Visual Design, Capstone & Exam Prep",
          modules: [
            {
              idSuffix: "c5",
              title: "Course 5: Data Analysis and Visualization with Power BI",
              units: [
                { title: "Writing DAX calculated columns and core aggregation measures", minutes: 480, unitType: "lab" },
                { title: "Filter context, CALCULATE, and time intelligence functions", minutes: 480, unitType: "lab" },
                { title: "Building interactive analytical reports and drill-through views", minutes: 480, unitType: "lab" },
                { title: "Course 5 Graded Assessment", minutes: 240, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c6",
              title: "Course 6: Creative Designing in Power BI",
              units: [
                { title: "Report layout hierarchy, visual selection, and UI/UX best practices", minutes: 270, unitType: "lesson" },
                { title: "Accessibility standards, color contrast, and keyboard navigation", minutes: 360, unitType: "lab" },
                { title: "Data storytelling with bookmarks, tooltips, and navigation", minutes: 390, unitType: "lab" },
                { title: "Course 6 Graded Assessment", minutes: 180, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c7",
              title: "Course 7: Deploy and Maintain Power BI Assets and Capstone Project",
              units: [
                { title: "Managing workspaces, apps, and scheduled dataset refreshes", minutes: 270, unitType: "lesson" },
                { title: "Configuring Row-Level Security (RLS) and asset governance", minutes: 330, unitType: "lab" },
                { title: "End-to-End Power BI Capstone Project", minutes: 600, unitType: "project" },
                { title: "Course 7 Graded Assessment", minutes: 240, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c8",
              title: "Course 8: Microsoft PL-300 Exam Preparation and Practice",
              units: [
                { title: "Reviewing PL-300 exam domains and skill weights", minutes: 480, unitType: "reading" },
                { title: "Practice exam simulation & weak-area review", minutes: 1080, unitType: "quiz" },
                { title: "Final PL-300 readiness assessment", minutes: 720, unitType: "quiz" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 20h total (4 weeks @ 5h/wk)
  courses.push(
    buildCourse({
      id: "coursera-statistics-ds-essentials",
      title: "Statistics for Data Science Essentials",
      shortTitle: "Statistics for Data Science",
      subtitle: "University of Pennsylvania • ~20 Hours (4 Weeks @ 5h/wk)",
      description:
        "Four-module statistical foundation for data science (~20 hours total) covering discrete math basics, random sampling, probability theory, statistical estimation, Central Limit Theorem, confidence intervals, and maximum likelihood.",
      category: "Coursera",
      provider: "Coursera",
      level: "Beginner to Intermediate",
      badge: "4 Modules • 20h",
      icon: "sigma",
      sortOrder: 3,
      url: "https://www.coursera.org/learn/statistics-for-data-science-essentials",
      pathsSpec: [
        {
          idSuffix: "core",
          badge: "Core Syllabus • 4 Weeks",
          title: "Statistical Foundations & Inference",
          modules: [
            {
              idSuffix: "m1",
              title: "Module 1: Getting Started with Statistics for Data Science",
              units: [
                { title: "Defining data science and statistical workflows", minutes: 60, unitType: "lesson" },
                { title: "Discrete math fundamentals refresher", minutes: 75, unitType: "lesson" },
                { title: "Solving introductory data science tasks with random sampling", minutes: 105, unitType: "lab" },
                { title: "Module 1 Practice Quiz", minutes: 60, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m2",
              title: "Module 2: Probability",
              units: [
                { title: "Probability spaces, events, and conditional probability", minutes: 75, unitType: "lesson" },
                { title: "Random variables and probability distributions", minutes: 75, unitType: "lesson" },
                { title: "Expected value, variance, and probability toolkit exercises", minutes: 90, unitType: "lab" },
                { title: "Module 2 Practice Quiz", minutes: 60, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m3",
              title: "Module 3: Statistical Estimation",
              units: [
                { title: "From populations to samples: sampling distributions", minutes: 75, unitType: "lesson" },
                { title: "Analyzing data distributions and parameter estimation", minutes: 75, unitType: "lesson" },
                { title: "Evaluating estimator bias and variance", minutes: 90, unitType: "lab" },
                { title: "Module 3 Practice Quiz", minutes: 60, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m4",
              title: "Module 4: Confidence Intervals & Point Estimation",
              units: [
                { title: "Applying the Central Limit Theorem (CLT)", minutes: 75, unitType: "lesson" },
                { title: "Constructing and interpreting confidence intervals", minutes: 90, unitType: "lab" },
                { title: "Point estimation and Method of Maximum Likelihood (MLE)", minutes: 75, unitType: "lesson" },
                { title: "Module 4 Final Assessment", minutes: 60, unitType: "quiz" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 4h total (1 core module)
  courses.push(
    buildCourse({
      id: "coursera-first-steps-python-jupyter",
      title: "First Steps in Python with Jupyter Notebooks",
      shortTitle: "Python with Jupyter Notebooks",
      subtitle: "Python for Real-World Data Analysis • ~4 Hours • Setup, Syntax & Git Workflows",
      description:
        "Hands-on 4-hour introduction to Python inside Jupyter Notebooks, covering core programming syntax, interactive data notebooks, and foundational Git/GitHub version control workflows.",
      category: "Coursera",
      provider: "Coursera",
      level: "Beginner",
      badge: "Python & Jupyter • 4h",
      icon: "code",
      sortOrder: 4,
      url: "https://www.coursera.org/learn/first-steps-in-python-with-jupyter-notebooks",
      pathsSpec: [
        {
          idSuffix: "core",
          badge: "Core Module • Foundations",
          title: "Python Environment, Syntax & Git",
          modules: [
            {
              idSuffix: "m1",
              title: "Module 1: Introduction to Python and Environment Setup",
              units: [
                { title: "Python's role in modern data science workflows", minutes: 30, unitType: "lesson" },
                { title: "Setting up and navigating Jupyter Notebooks", minutes: 45, unitType: "lab" },
                { title: "Essential Python syntax: data types, control structures, and functions", minutes: 60, unitType: "lab" },
                { title: "Version control basics with Git & GitHub (commits, branches, collaboration)", minutes: 45, unitType: "lab" },
                { title: "Hands-On Practice & Challenge Lab", minutes: 60, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 8h total (2 weeks @ 4h/wk: M1 4h 30m, M2 3h 30m)
  courses.push(
    buildCourse({
      id: "coursera-step-into-sql-jupyter",
      title: "Step Into SQL with Jupyter Notebooks",
      shortTitle: "SQL with Jupyter Notebooks",
      subtitle: "2 Modules • ~8 Hours • Relational Databases, MySQL Queries & Git Version Control",
      description:
        "Introductory 8-hour SQL course using MySQL inside Jupyter Notebooks to query relational tables, filter data with logical operators, and version control analytical SQL workflows with Git.",
      category: "Coursera",
      provider: "Coursera",
      level: "Beginner",
      badge: "2 Modules • 8h",
      icon: "database",
      sortOrder: 5,
      url: "https://www.coursera.org/learn/step-into-sql-with-jupyter-notebooks",
      pathsSpec: [
        {
          idSuffix: "core",
          badge: "Core Syllabus • 2 Modules",
          title: "SQL Querying & Version Control",
          modules: [
            {
              idSuffix: "m1",
              title: "Module 1: Introduction to SQL and Environment Setup",
              units: [
                { title: "Relational database concepts: tables, schemas, and relationships", minutes: 45, unitType: "lesson" },
                { title: "Running MySQL queries inside Jupyter Notebooks", minutes: 60, unitType: "lab" },
                { title: "Retrieving records with SELECT statements", minutes: 60, unitType: "lab" },
                { title: "Filtering with WHERE and logical operators (AND, OR, NOT, IN)", minutes: 60, unitType: "lab" },
                { title: "Module 1 Assessment", minutes: 45, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m2",
              title: "Module 2: Version Control Basics with Git",
              units: [
                { title: "Why version control matters for collaborative SQL projects", minutes: 30, unitType: "lesson" },
                { title: "Integrating Git commands: init, stage, commit, and status", minutes: 60, unitType: "lab" },
                { title: "Branching and collaborating via GitHub", minutes: 60, unitType: "lab" },
                { title: "Documentation best practices & Module 2 Assessment", minutes: 60, unitType: "quiz" }
              ]
            }
          ]
        }
      ]
    })
  );

  // =========================================================================
  // CODESIGNAL
  // =========================================================================
  // 9h total (6 courses × 1h 30m)
  courses.push(
    buildCourse({
      id: "codesignal-intro-data-analysis-python",
      title: "Intro to Data Analysis with Python",
      shortTitle: "Intro to Data Analysis (Python)",
      subtitle: "6 Interactive Courses • 9 Hours • NumPy, Pandas, Statistics, Hypothesis Testing & Viz",
      description:
        "Beginner-friendly 9-hour CodeSignal Learn path spanning 6 hands-on courses (131 practices) covering NumPy/Pandas fundamentals, statistics, data cleaning, merging/grouping, hypothesis testing, and Matplotlib/Seaborn visualization.",
      category: "CodeSignal",
      provider: "CodeSignal",
      level: "Beginner",
      badge: "6 Courses • 9h",
      icon: "code",
      sortOrder: 6,
      url: "https://codesignal.com/learn/paths/intro-to-data-analysis-with-python",
      pathsSpec: [
        {
          idSuffix: "path",
          badge: "CodeSignal Learn Path • 6 Courses",
          title: "Python Data Analysis Track",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Python Libraries for Data Analysis",
              units: [
                { title: "Setting up core Python data libraries", minutes: 15, unitType: "lesson" },
                { title: "Creating and manipulating NumPy numerical arrays", minutes: 30, unitType: "lab" },
                { title: "Building and indexing Pandas Series and DataFrames", minutes: 30, unitType: "lab" },
                { title: "Course 1 Interactive Practice Check", minutes: 15, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Descriptive and Inferential Statistics with Python",
              units: [
                { title: "Computing mean, median, mode, variance, and standard deviation", minutes: 35, unitType: "lab" },
                { title: "Exploring population parameters vs. sample metrics", minutes: 25, unitType: "lesson" },
                { title: "Foundational inferential statistics with SciPy & NumPy", minutes: 30, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Data Cleaning and Preprocessing Techniques",
              units: [
                { title: "Detecting and handling missing / null values", minutes: 25, unitType: "lab" },
                { title: "Data normalization and feature scaling techniques", minutes: 25, unitType: "lab" },
                { title: "Binning continuous features into categorical intervals", minutes: 20, unitType: "lab" },
                { title: "Encoding categorical variables for analysis", minutes: 20, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Advanced Preprocessing and Collecting Techniques",
              units: [
                { title: "Merging, joining, and concatenating multiple DataFrames", minutes: 30, unitType: "lab" },
                { title: "Grouping and aggregating datasets with groupby & agg", minutes: 30, unitType: "lab" },
                { title: "Sorting, filtering, and reshaping complex datasets", minutes: 30, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c5",
              title: "Course 5: Hypothesis Testing with Python",
              units: [
                { title: "Formulating null and alternative hypotheses", minutes: 25, unitType: "lesson" },
                { title: "Running statistical tests using SciPy", minutes: 35, unitType: "lab" },
                { title: "Interpreting p-values and empirical conclusions", minutes: 30, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c6",
              title: "Course 6: Reporting and Visualization for Data Analysts",
              units: [
                { title: "Building charts and plots with Matplotlib", minutes: 30, unitType: "lab" },
                { title: "Designing statistical visualizations with Seaborn", minutes: 30, unitType: "lab" },
                { title: "Communicating insights cleanly to stakeholders", minutes: 30, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 28h total (C1: 3h, C2: 6h, C3: 4h, C4: 3h, C5: 3h, C6: 5h, C7: 4h)
  courses.push(
    buildCourse({
      id: "codesignal-journey-data-science-python",
      title: "Journey into Data Science with Python",
      shortTitle: "Journey into Data Science",
      subtitle: "7 Courses • 28 Hours • Titanic EDA, Time Series, Hypothesis Testing & Scikit-Learn ML",
      description:
        "Intermediate CodeSignal Learn path (28 hours, 217 interactive practices) progressing from NumPy/Pandas and Titanic visualization through Airline time-series analysis, hypothesis testing, and supervised/unsupervised machine learning.",
      category: "CodeSignal",
      provider: "CodeSignal",
      level: "Intermediate",
      badge: "7 Courses • 28h",
      icon: "code",
      sortOrder: 7,
      url: "https://codesignal.com/learn/paths/journey-into-data-science-with-python",
      pathsSpec: [
        {
          idSuffix: "eda",
          badge: "Courses 1–5 • Analytics & Statistics",
          title: "Data Wrangling, Visualization, Time Series & Inference",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Basics of NumPy and Pandas with Titanic Dataset",
              units: [
                { title: "Python lambda functions and dictionaries refresher", minutes: 30, unitType: "lesson" },
                { title: "NumPy array creation, reshaping, slicing, and math ops", minutes: 50, unitType: "lab" },
                { title: "Titanic DataFrame exploration and conditional filtering", minutes: 55, unitType: "lab" },
                { title: "Descriptive statistics on Titanic passenger data", minutes: 45, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Intro to Data Visualization with Titanic",
              units: [
                { title: "Principles of effective data visualization", minutes: 60, unitType: "lesson" },
                { title: "Plotting distributions and categorical survival breakdowns", minutes: 150, unitType: "lab" },
                { title: "Visualizing passenger class, age, and feature correlations", minutes: 150, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Intro to Time Series Analysis with Airline Data",
              units: [
                { title: "Handling datetime objects and time-indexed Pandas data", minutes: 70, unitType: "lab" },
                { title: "Analyzing air travel growth trends and seasonality", minutes: 85, unitType: "lab" },
                { title: "Time-series visualization and trajectory forecasting", minutes: 85, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Advanced Preprocessing and Collecting Techniques",
              units: [
                { title: "Merging, joining, and concatenating multi-table DataFrames", minutes: 60, unitType: "lab" },
                { title: "Advanced groupby aggregations and missing-value imputation", minutes: 60, unitType: "lab" },
                { title: "Feature transformations for downstream ML modeling", minutes: 60, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c5",
              title: "Course 5: Hypothesis Testing with Python",
              units: [
                { title: "Executing statistical hypothesis tests in Python", minutes: 90, unitType: "lab" },
                { title: "Evaluating p-values, confidence intervals, and significance", minutes: 90, unitType: "lab" }
              ]
            }
          ]
        },
        {
          idSuffix: "ml",
          badge: "Courses 6–7 • Machine Learning",
          title: "Supervised & Unsupervised Machine Learning",
          modules: [
            {
              idSuffix: "c6",
              title: "Course 6: Introduction to Supervised Machine Learning",
              units: [
                { title: "End-to-end scikit-learn machine learning workflow", minutes: 45, unitType: "lesson" },
                { title: "Linear Regression for continuous target prediction", minutes: 85, unitType: "lab" },
                { title: "Logistic Regression for binary classification", minutes: 85, unitType: "lab" },
                { title: "Model evaluation metrics and feature importance analysis", minutes: 85, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c7",
              title: "Course 7: Intro to Unsupervised Machine Learning",
              units: [
                { title: "Unsupervised learning paradigms and pattern discovery", minutes: 50, unitType: "lesson" },
                { title: "Clustering methods on unlabeled datasets", minutes: 95, unitType: "lab" },
                { title: "Dimensionality reduction and cluster interpretation (Iris dataset)", minutes: 95, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 8h total (C1: 1h 30m, C2: 1h 30m, C3: 1h 30m, C4: 1h 45m, C5: 1h 45m)
  courses.push(
    buildCourse({
      id: "codesignal-diamonds-data-science",
      title: "Practice Essential Data Science Skills With Diamonds Dataset",
      shortTitle: "Data Science with Diamonds Dataset",
      subtitle: "5 Courses • 8 Hours • 25 Hands-On Topics from EDA to Random Forest Regression",
      description:
        "Project-focused 8-hour CodeSignal Learn path (125 practices) building complete EDA, cleaning, visualization, feature engineering, correlation analysis, and price regression models on the classic Diamonds dataset.",
      category: "CodeSignal",
      provider: "CodeSignal",
      level: "Beginner to Intermediate",
      badge: "5 Courses • 8h",
      icon: "code",
      sortOrder: 8,
      url: "https://codesignal.com/learn/paths/practice-essential-data-science-skills-with-diamonds-dataset",
      pathsSpec: [
        {
          idSuffix: "path",
          badge: "CodeSignal Project Path • 5 Courses",
          title: "End-to-End Diamonds Dataset Workflow",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Basic Exploratory Data Analysis with Diamonds",
              units: [
                { title: "Basic data loading with Seaborn & Pandas", minutes: 15, unitType: "lab" },
                { title: "Inspecting dataset structure with head(), info(), and describe()", minutes: 20, unitType: "lab" },
                { title: "Efficient column inspection and subsetting", minutes: 20, unitType: "lab" },
                { title: "Debugging data loading issues", minutes: 15, unitType: "lab" },
                { title: "Identifying missing or null values across columns", minutes: 20, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Intro to Data Cleaning and Preprocessing with Diamonds",
              units: [
                { title: "Fixing structural inconsistencies and missing records", minutes: 20, unitType: "lab" },
                { title: "Handling categorical features (cut, color, clarity)", minutes: 20, unitType: "lab" },
                { title: "Visualizing feature distributions to spot anomalies", minutes: 15, unitType: "lab" },
                { title: "Outlier detection and removal", minutes: 20, unitType: "lab" },
                { title: "Data scaling and preparation for modeling", minutes: 15, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Go Deeper into Exploratory Data Analysis (EDA)",
              units: [
                { title: "Analyzing diamond prices with box plots", minutes: 15, unitType: "lab" },
                { title: "Customizing box plots across multi-variable categories", minutes: 20, unitType: "lab" },
                { title: "Uncovering intricate multi-variable patterns", minutes: 20, unitType: "lab" },
                { title: "Debugging Matplotlib and Seaborn visualization code", minutes: 15, unitType: "lab" },
                { title: "Building custom visualizations from scratch", minutes: 20, unitType: "project" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Feature Engineering and Correlation Analysis in Pandas",
              units: [
                { title: "Engineering physical features (volume and density)", minutes: 20, unitType: "lab" },
                { title: "Custom Pandas feature transformations from scratch", minutes: 25, unitType: "lab" },
                { title: "Computing numerical correlation matrices (diamonds.corr())", minutes: 20, unitType: "lab" },
                { title: "Visualizing correlation heatmaps with Seaborn", minutes: 20, unitType: "lab" },
                { title: "Advanced scatter plot customization with hue", minutes: 20, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c5",
              title: "Course 5: Regression Analysis to Model Diamond Prices",
              units: [
                { title: "Preparing X/y features and train_test_split in scikit-learn", minutes: 15, unitType: "lab" },
                { title: "Training a baseline Linear Regression model", minutes: 20, unitType: "lab" },
                { title: "Advanced regression with Random Forest Regressor", minutes: 25, unitType: "lab" },
                { title: "Evaluating models with MAE, MSE, and R² score", minutes: 25, unitType: "lab" },
                { title: "Visualizing Actual vs. Predicted diamond prices", minutes: 20, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 6h total (weighted by practice count: C1 1h 45m, C2 1h 15m, C3 1h 40m, C4 1h 20m)
  courses.push(
    buildCourse({
      id: "codesignal-sql-online-shop",
      title: "Introduction to SQL with an Online Shop",
      shortTitle: "SQL with an Online Shop",
      subtitle: "4 Courses • 6 Hours • MySQL Queries, Joins, Aggregations & Conditional Logic",
      description:
        "Interactive 6-hour MySQL learning path (91 practices) built around an e-commerce database covering foundational queries, multi-table joins, aggregate functions, and conditional SQL logic.",
      category: "CodeSignal",
      provider: "CodeSignal",
      level: "Beginner",
      badge: "4 Courses • 6h",
      icon: "database",
      sortOrder: 9,
      url: "https://codesignal.com/learn/paths/introduction-to-sql-with-online-shop",
      pathsSpec: [
        {
          idSuffix: "path",
          badge: "CodeSignal SQL Path • 4 Courses",
          title: "E-Commerce MySQL Curriculum",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Getting Started with SQL",
              units: [
                { title: "Exploring relational schemas (Categories, Products, Orders)", minutes: 20, unitType: "lesson" },
                { title: "Writing your first SELECT queries", minutes: 25, unitType: "lab" },
                { title: "Filtering rows with WHERE and logical operators (AND, OR)", minutes: 35, unitType: "lab" },
                { title: "Sorting query outputs with ORDER BY (ASC / DESC)", minutes: 25, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Learning SQL Joins",
              units: [
                { title: "Primary keys, foreign keys, and table relationships", minutes: 15, unitType: "lesson" },
                { title: "Joining customer, product, and order tables", minutes: 20, unitType: "lab" },
                { title: "Tracking delivered vs. processed orders across joins", minutes: 20, unitType: "lab" },
                { title: "Debugging join errors and multi-table filter conditions", minutes: 20, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Mastering SQL Functions and Clauses",
              units: [
                { title: "Counting records and conditional counts with COUNT", minutes: 30, unitType: "lab" },
                { title: "Summarizing e-commerce metrics with SUM, AVG, MIN, MAX", minutes: 35, unitType: "lab" },
                { title: "Grouping and filtering aggregated logs with GROUP BY & HAVING", minutes: 35, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Advanced Query Techniques and Conditional Logic in SQL",
              units: [
                { title: "Conditional logic with IF and CASE expressions", minutes: 25, unitType: "lab" },
                { title: "Cross-referencing prices, categories, and order statuses", minutes: 25, unitType: "lab" },
                { title: "Capstone e-commerce analytical SQL challenges", minutes: 30, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // =========================================================================
  // WORLDQUANT UNIVERSITY
  // =========================================================================
  // 80h total (8 projects × 10h; 10–16 wks @ 6–8h/wk)
  courses.push(
    buildCourse({
      id: "wqu-data-foundations-lab",
      title: "Data Foundations Lab",
      shortTitle: "WQU Data Foundations Lab",
      subtitle: "WorldQuant University • ~80 Hours • 2 Sequential Units & 8 Hands-On Data Projects",
      description:
        "Tuition-free, self-paced WorldQuant University lab (10–16 weeks at 6–8h/wk, ~80h total) bridging foundational Python/statistics to messy real-world data wrangling, data quality judgment, validation rules, and reproducible pipelines.",
      category: "WorldQuant University",
      provider: "WorldQuant University",
      level: "Beginner to Intermediate",
      badge: "8 Projects • 80h",
      icon: "database",
      sortOrder: 10,
      url: "https://www.wqu.edu/data-foundations-lab",
      pathsSpec: [
        {
          idSuffix: "u1",
          badge: "Unit 1 • Core Wrangling & Exploration",
          title: "Unit 1: Core Data Wrangling & Exploration (Projects 1–4)",
          modules: [
            {
              idSuffix: "p1",
              title: "Project 1: Raw Data Ingestion & File Formatting",
              units: [
                { title: "Loading raw real-world data files in Jupyter", minutes: 180, unitType: "lab" },
                { title: "Inspecting structural inconsistencies & data types", minutes: 180, unitType: "lab" },
                { title: "Project 1 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p2",
              title: "Project 2: Cleaning Missing Values & Corrupt Records",
              units: [
                { title: "Diagnosing missingness patterns and impossible sensor metrics", minutes: 180, unitType: "lab" },
                { title: "Applying reproducible data cleaning transformations", minutes: 180, unitType: "lab" },
                { title: "Project 2 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p3",
              title: "Project 3: Combining Multi-Source Tabular Datasets",
              units: [
                { title: "Aligning schemas and merging heterogeneous data tables", minutes: 180, unitType: "lab" },
                { title: "Resolving duplicate keys and join integrity issues", minutes: 180, unitType: "lab" },
                { title: "Project 3 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p4",
              title: "Project 4: Foundational Exploratory Data Analysis & Visualization",
              units: [
                { title: "Summary statistics and distribution profiling", minutes: 180, unitType: "lab" },
                { title: "Visualizing cleaned datasets to uncover patterns", minutes: 180, unitType: "lab" },
                { title: "Project 4 Graded Assignment & Unit 1 Credly Badge", minutes: 240, unitType: "project" }
              ]
            }
          ]
        },
        {
          idSuffix: "u2",
          badge: "Unit 2 • Quality & Pipeline Reproducibility",
          title: "Unit 2: Data Quality Judgment & Reproducible Pipelines (Projects 5–8)",
          modules: [
            {
              idSuffix: "p5",
              title: "Project 5: Automated Data Quality & Validation Rules",
              units: [
                { title: "Defining schema checks and programmatic assertions", minutes: 180, unitType: "lab" },
                { title: "Flagging anomalies in operational data feeds", minutes: 180, unitType: "lab" },
                { title: "Project 5 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p6",
              title: "Project 6: Transforming Messy Inputs into Analysis-Ready Features",
              units: [
                { title: "Standardizing text, dates, and numeric scales", minutes: 180, unitType: "lab" },
                { title: "Structuring modular feature transformation functions", minutes: 180, unitType: "lab" },
                { title: "Project 6 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p7",
              title: "Project 7: Testing & Debugging Data Pipelines",
              units: [
                { title: "Handling edge cases and verifying pipeline idempotency", minutes: 180, unitType: "lab" },
                { title: "Documenting data lineage and quality assumptions", minutes: 180, unitType: "lab" },
                { title: "Project 7 Graded Assignment", minutes: 240, unitType: "project" }
              ]
            },
            {
              idSuffix: "p8",
              title: "Project 8: End-to-End Reproducible Data Pipeline Capstone",
              units: [
                { title: "Building a tested, reproducible preparation workflow", minutes: 420, unitType: "project" },
                { title: "Final verification & Data Foundations Lab Certificate", minutes: 180, unitType: "quiz" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 160h total (8 projects × 20h; 16 wks @ 10–15h/wk)
  courses.push(
    buildCourse({
      id: "wqu-data-science-lab",
      title: "Applied Data Science Lab",
      shortTitle: "WQU Applied Data Science Lab",
      subtitle: "WorldQuant University • ~160 Hours • 8 End-to-End Global Data Science Projects",
      description:
        "Tuition-free project-based program (16 weeks at 10–15h/wk, ~160h total) spanning 8 authentic international datasets covering CSV/SQL/NoSQL ETL, linear & logistic regression, decision trees, ensembles, clustering, A/B testing, and GARCH volatility APIs.",
      category: "WorldQuant University",
      provider: "WorldQuant University",
      level: "Intermediate",
      badge: "8 Projects • 160h",
      icon: "sigma",
      sortOrder: 11,
      url: "https://www.wqu.edu/data-science-lab",
      pathsSpec: [
        {
          idSuffix: "u1",
          badge: "Unit 1 • Projects 1–4",
          title: "Unit 1: Foundational Data Science Workflow",
          modules: [
            {
              idSuffix: "p1",
              title: "Project 1: Housing in Mexico",
              units: [
                { title: "Importing and cleaning 21,000+ real estate CSV records", minutes: 360, unitType: "lab" },
                { title: "Exploratory visualization, summary statistics & correlation", minutes: 360, unitType: "lab" },
                { title: "Evaluating property size vs. location price drivers (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p2",
              title: "Project 2: Apartment Sales in Buenos Aires",
              units: [
                { title: "Building preprocessing pipelines (imputation & one-hot encoding)", minutes: 360, unitType: "lab" },
                { title: "Multiple linear regression & Ridge regularization", minutes: 360, unitType: "lab" },
                { title: "Out-of-sample apartment price prediction (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p3",
              title: "Project 3: Air Quality in Nairobi",
              units: [
                { title: "Extracting sensor records from MongoDB using pymongo", minutes: 360, unitType: "lab" },
                { title: "Time-indexed resampling, lag analysis & ARMA modeling", minutes: 360, unitType: "lab" },
                { title: "Hyperparameter tuning for PM2.5 forecasting (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p4",
              title: "Project 4: Earthquake Damage in Nepal",
              units: [
                { title: "Querying relational tables from SQLite databases", minutes: 360, unitType: "lab" },
                { title: "Logistic Regression and Decision Tree classification", minutes: 360, unitType: "lab" },
                { title: "Auditing classification models for algorithmic bias (Assignment)", minutes: 480, unitType: "project" }
              ]
            }
          ]
        },
        {
          idSuffix: "u2",
          badge: "Unit 2 • Projects 5–8",
          title: "Unit 2: Applied Machine Learning & Deployment",
          modules: [
            {
              idSuffix: "p5",
              title: "Project 5: Bankruptcy in Poland",
              units: [
                { title: "Linux CLI navigation & handling imbalanced financial data", minutes: 360, unitType: "lab" },
                { title: "Resampling (SMOTE) with Random Forest & Gradient Boosting", minutes: 360, unitType: "lab" },
                { title: "Evaluating Precision, Recall, and F1-Score (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p6",
              title: "Project 6: Consumer Finances in the US",
              units: [
                { title: "Standardizing Survey of Consumer Finances (SCF) features", minutes: 360, unitType: "lab" },
                { title: "K-Means clustering, inertia, and silhouette score tuning", minutes: 360, unitType: "lab" },
                { title: "PCA dimensionality reduction & cluster visualization (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p7",
              title: "Project 7: A/B Testing at WorldQuant University",
              units: [
                { title: "Building custom Python ETL classes and experiment design", minutes: 360, unitType: "lab" },
                { title: "Statistical hypothesis testing (Chi-Square test)", minutes: 360, unitType: "lab" },
                { title: "Multi-layered interactive analytics application (Assignment)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "p8",
              title: "Project 8: Volatility Forecasting in India",
              units: [
                { title: "Fetching live stock data via APIs and storing in SQLite", minutes: 360, unitType: "lab" },
                { title: "Fitting GARCH econometric volatility models", minutes: 360, unitType: "lab" },
                { title: "Packaging and serving model predictions via web API (Assignment)", minutes: 480, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 120h total (Part 1: 40h, Part 2: 80h; 10–16 wks @ 10–15h/wk)
  courses.push(
    buildCourse({
      id: "wqu-deep-learning-lab",
      title: "Deep Learning Lab",
      shortTitle: "WQU Deep Learning Lab",
      subtitle: "WorldQuant University • ~120 Hours • PyTorch Neural Networks, CNNs & Computer Vision",
      description:
        "Hands-on PyTorch deep learning curriculum (10–16 weeks at 10–15h/wk, ~120h total) covering neural network fundamentals, backpropagation, CNNs, transfer learning, sequence/generative models, and 6 real-world computer vision & generative AI deployments.",
      category: "WorldQuant University",
      provider: "WorldQuant University",
      level: "Intermediate to Advanced",
      badge: "PyTorch • 120h",
      icon: "cpu",
      sortOrder: 12,
      url: "https://www.wqu.edu/deep-learning-lab",
      pathsSpec: [
        {
          idSuffix: "fundamentals",
          badge: "Part 1 • Deep Learning Foundations",
          title: "Core Neural Networks & PyTorch Architectures",
          modules: [
            {
              idSuffix: "nn",
              title: "Neural Network Fundamentals & PyTorch",
              units: [
                { title: "Tensors, autograd, backpropagation, and gradient descent", minutes: 360, unitType: "lab" },
                { title: "Tabular neural network projects (heart disease & concrete strength)", minutes: 480, unitType: "project" },
                { title: "Convolutional Neural Networks (CNNs) & foundational image classification", minutes: 360, unitType: "lab" }
              ]
            },
            {
              idSuffix: "adv",
              title: "Sequence Models, Generative Architectures & Responsible AI",
              units: [
                { title: "Recurrent Neural Networks (RNNs) and LSTMs", minutes: 420, unitType: "lab" },
                { title: "Autoencoders, GANs, and Transfer Learning", minutes: 480, unitType: "lab" },
                { title: "Responsible & ethical AI evaluation practices", minutes: 300, unitType: "reading" }
              ]
            }
          ]
        },
        {
          idSuffix: "cv",
          badge: "Part 2 • Applied Computer Vision & GenAI Projects",
          title: "6 Real-World PyTorch Vision & Deployment Projects",
          modules: [
            {
              idSuffix: "cv1",
              title: "Project 1: Wildlife Conservation in Côte d'Ivoire",
              units: [
                { title: "Processing camera-trap image datasets with torchvision", minutes: 360, unitType: "lab" },
                { title: "Multi-class transfer learning (ResNet / EfficientNet)", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "cv2",
              title: "Project 2: Crop Disease Classification in Uganda",
              units: [
                { title: "Data augmentation and custom CNN fine-tuning (MobileNetV2)", minutes: 360, unitType: "lab" },
                { title: "Cassava leaf disease classifier with EarlyStopping", minutes: 480, unitType: "project" }
              ]
            },
            {
              idSuffix: "cv3",
              title: "Project 3: Traffic Flow Monitoring in Dhaka",
              units: [
                { title: "Object detection pipelines on urban traffic imagery", minutes: 840, unitType: "project" }
              ]
            },
            {
              idSuffix: "cv4",
              title: "Project 4: Face Detection and Recognition",
              units: [
                { title: "Bounding-box localization and recognition on video frames", minutes: 840, unitType: "project" }
              ]
            },
            {
              idSuffix: "cv5",
              title: "Project 5: Medical Image Generation",
              units: [
                { title: "Synthesizing and enhancing medical imagery with generative models", minutes: 720, unitType: "project" }
              ]
            },
            {
              idSuffix: "cv6",
              title: "Project 6: AI-Powered Meme Generator (Diffusion + Streamlit)",
              units: [
                { title: "Integrating a diffusion model into an interactive Streamlit web app", minutes: 720, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // =========================================================================
  // INTERVIEW PREPARATION
  // =========================================================================
  // 2h total active study/practice (35m + 40m + 45m)
  courses.push(
    buildCourse({
      id: "interview-sql-28-questions",
      title: "SQL Interview Preparation",
      shortTitle: "SQL Interview Prep (28 Qs)",
      subtitle: "CodeSignal Guide • ~2 Hours • 28 SQL Questions from Beginner to Senior Level",
      description:
        "Structured walkthrough (~2 hours active study & query practice) of CodeSignal's 28 SQL interview questions spanning beginner fundamentals, intermediate joins/aggregations, advanced window functions, performance tuning, role-based queries, and scenario challenges.",
      category: "Interview Preparation",
      provider: "CodeSignal",
      level: "Beginner to Senior",
      badge: "28 Qs • 2h",
      icon: "database",
      sortOrder: 13,
      url: "https://codesignal.com/blog/28-sql-interview-questions-and-answers-from-beginner-to-senior-level/",
      pathsSpec: [
        {
          idSuffix: "guide",
          badge: "Interview Study Guide • 3 Modules",
          title: "28 SQL Interview Questions & Practice Topics",
          modules: [
            {
              idSuffix: "m1",
              title: "Basic & Intermediate SQL Questions (0–5 Years)",
              units: [
                { title: "Overview: What to expect in an SQL technical screen", minutes: 5, unitType: "reading" },
                { title: "Basic SQL Interview Questions (0–2 years level)", minutes: 15, unitType: "quiz" },
                { title: "Intermediate SQL Interview Questions (2–5 years level)", minutes: 15, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m2",
              title: "Advanced & Senior SQL Server Questions (5+ Years)",
              units: [
                { title: "Advanced SQL Interview Questions (5+ years level)", minutes: 20, unitType: "quiz" },
                { title: "Hard SQL Server Interview Questions (10+ years level)", minutes: 20, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m3",
              title: "Performance Tuning, Role-Based & Scenario Questions",
              units: [
                { title: "SQL Performance Tuning, query plans & indexing strategies", minutes: 15, unitType: "lab" },
                { title: "Role-Based SQL Interview Questions (Data Analyst vs. Backend)", minutes: 15, unitType: "quiz" },
                { title: "Scenario-Based Database Design & Problem-Solving Tasks", minutes: 15, unitType: "lab" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 2h 30m total active study/practice (35m + 45m + 55m + 15m)
  courses.push(
    buildCourse({
      id: "interview-data-science-30-questions",
      title: "Data Science Interview Preparation",
      shortTitle: "Data Science Interview Prep (30 Qs)",
      subtitle: "CodeSignal Guide • ~2h 30m • 30 Questions across Python, SQL, ML, Stats & A/B Testing",
      description:
        "Comprehensive Data Science interview checklist (~2h 30m active study) covering basic and senior concepts, Python/Pandas/SQL/Big Data, machine learning & AI, statistics/probability, A/B testing, and non-technical communication.",
      category: "Interview Preparation",
      provider: "CodeSignal",
      level: "Basic to Senior",
      badge: "30 Qs • 2h 30m",
      icon: "briefcase",
      sortOrder: 14,
      url: "https://codesignal.com/blog/30-data-science-interview-questions-basic-to-senior-level/",
      pathsSpec: [
        {
          idSuffix: "guide",
          badge: "Interview Study Guide • 4 Modules",
          title: "30 Data Science Interview Questions Breakdown",
          modules: [
            {
              idSuffix: "m1",
              title: "Core Conceptual Questions (Basic & Advanced)",
              units: [
                { title: "Role expectations & interview overview", minutes: 5, unitType: "reading" },
                { title: "Basic-level Data Science questions", minutes: 15, unitType: "quiz" },
                { title: "Advanced / Senior-level Data Science questions", minutes: 15, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m2",
              title: "Technical Tools: Python, Pandas, R, SQL & Big Data",
              units: [
                { title: "Python & Pandas data science interview questions", minutes: 15, unitType: "lab" },
                { title: "SQL questions tailored for data science interviews", minutes: 15, unitType: "lab" },
                { title: "R and Big Data engineering interview questions", minutes: 15, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m3",
              title: "Modeling, Statistics & Experimentation",
              units: [
                { title: "Machine Learning, AI & automation questions", minutes: 15, unitType: "quiz" },
                { title: "Data collection & data processing pipeline questions", minutes: 10, unitType: "quiz" },
                { title: "Statistics & probability interview questions", minutes: 15, unitType: "quiz" },
                { title: "A/B testing and experimentation questions", minutes: 15, unitType: "quiz" }
              ]
            },
            {
              idSuffix: "m4",
              title: "Non-Technical & Stakeholder Communication",
              units: [
                { title: "Non-technical behavioral & business-impact storytelling", minutes: 15, unitType: "reading" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 45m total (20m + 25m)
  courses.push(
    buildCourse({
      id: "interview-technical-guide",
      title: "Technical Interview Preparation",
      shortTitle: "Technical Interviews Guide",
      subtitle: "CodeSignal Guide • ~45 Min • Stages, Formats, Tips & Handling Tricky Scenarios",
      description:
        "Complete candidate & interviewer playbook (~45 min active review & checklist prep) breaking down technical interview stages, formats (live coding, take-home, system design), communication strategies, do's & don'ts, and recovery tactics.",
      category: "Interview Preparation",
      provider: "CodeSignal",
      level: "All Levels",
      badge: "Guide • 45m",
      icon: "briefcase",
      sortOrder: 15,
      url: "https://codesignal.com/blog/technical-interviews-a-guide-for-interviewers-candidates/",
      pathsSpec: [
        {
          idSuffix: "guide",
          badge: "Interview Playbook • 2 Modules",
          title: "Navigating Technical Interviews End-to-End",
          modules: [
            {
              idSuffix: "m1",
              title: "Understanding Technical Interview Stages & Formats",
              units: [
                { title: "What is a technical interview & what hiring teams evaluate", minutes: 5, unitType: "reading" },
                { title: "Stages of the funnel (recruiter screen, assessment, phone, onsite)", minutes: 5, unitType: "reading" },
                { title: "Interview formats: live coding, take-home projects & system design", minutes: 5, unitType: "reading" },
                { title: "Perspectives: candidate vs. interviewer mindset", minutes: 5, unitType: "reading" }
              ]
            },
            {
              idSuffix: "m2",
              title: "Candidate Strategy, Do's/Don'ts & Common Scenarios",
              units: [
                { title: "How interviewers design rubrics & structured evaluations", minutes: 5, unitType: "reading" },
                { title: "Actionable tips for communicating thought process while coding", minutes: 5, unitType: "reading" },
                { title: "Technical interview do's and don'ts checklist", minutes: 5, unitType: "quiz" },
                { title: "Handling tricky scenarios (getting stuck, time pressure, knowledge gaps)", minutes: 10, unitType: "lab" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 4h total (4 modules × 1h)
  courses.push(
    buildCourse({
      id: "interview-behavioral-cs",
      title: "Behavioural Interview Practice for Computer Science Students",
      shortTitle: "Behavioural Interview Practice",
      subtitle: "CodeSignal Learn • 4 Hours • Recruiter Screens, Panels & STAR Stories",
      description:
        "Interactive 4-hour CodeSignal Learn path (12 lessons, 36 practices) helping technical candidates ace recruiter screens, panel interviews, STAR-method storytelling, and high-stakes behavioral scenarios with AI role-play.",
      category: "Interview Preparation",
      provider: "CodeSignal",
      level: "All Levels",
      badge: "4 Modules • 4h",
      icon: "briefcase",
      sortOrder: 16,
      url: "https://codesignal.com/learn/paths/behavioral-interview-practice-for-computer-science-students",
      pathsSpec: [
        {
          idSuffix: "path",
          badge: "CodeSignal Learn Path • 4 Modules",
          title: "Behavioral Communication & Storytelling",
          modules: [
            {
              idSuffix: "c1",
              title: "Course 1: Recruiter Screens in Practice",
              units: [
                { title: "Understanding job qualifications and role alignment", minutes: 15, unitType: "lesson" },
                { title: "Presenting your background and technical projects clearly", minutes: 20, unitType: "lab" },
                { title: "Phone & video recruiter screen practice", minutes: 25, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c2",
              title: "Course 2: Interview Panels and Behavioral Questions",
              units: [
                { title: "Understanding the structure and dynamics of panel interviews", minutes: 20, unitType: "lesson" },
                { title: "Answering standard technical-field behavioral questions", minutes: 25, unitType: "lab" },
                { title: "Managing interview stress and maintaining composure", minutes: 15, unitType: "lesson" }
              ]
            },
            {
              idSuffix: "c3",
              title: "Course 3: Effective Storytelling in Interviews",
              units: [
                { title: "Mastering the STAR method (Situation, Task, Action, Result)", minutes: 20, unitType: "lesson" },
                { title: "Crafting concise stories about projects, roadblocks, and wins", minutes: 20, unitType: "lab" },
                { title: "Translating technical achievements for cross-functional audiences", minutes: 20, unitType: "lab" }
              ]
            },
            {
              idSuffix: "c4",
              title: "Course 4: Advanced Behavioral Scenarios & AI Role-Play",
              units: [
                { title: "Handling conflict resolution, feedback, and missed deadlines", minutes: 20, unitType: "lab" },
                { title: "Aligning personal values with engineering culture", minutes: 15, unitType: "lesson" },
                { title: "Live AI role-play mock behavioral interview", minutes: 25, unitType: "project" }
              ]
            }
          ]
        }
      ]
    })
  );

  // 12h total (4 weeks × 3h)
  courses.push(
    buildCourse({
      id: "interview-four-week-coding-python",
      title: "Four-Week Coding Interview Prep in Python",
      shortTitle: "4-Week Coding Prep (Python)",
      subtitle: "CodeSignal Learn • 12 Hours (4 Weeks @ 3h/wk) • Strings & Matrices to Graphs & DP",
      description:
        "Structured 4-week, 12-hour Python algorithmic coding interview roadmap (98 practices) progressing from strings and matrices through linked lists, binary trees, recursion, dynamic programming, hash maps, heaps, graphs, and bit manipulation.",
      category: "Interview Preparation",
      provider: "CodeSignal",
      level: "Intermediate",
      badge: "4 Weeks • 12h",
      icon: "code",
      sortOrder: 17,
      url: "https://codesignal.com/learn/paths/four-week-coding-interview-prep-in-python",
      pathsSpec: [
        {
          idSuffix: "roadmap",
          badge: "4-Week Python DSA Plan",
          title: "Weekly Coding Interview Progression",
          modules: [
            {
              idSuffix: "w1",
              title: "Week 1: Easy Interview Coding Practice in Python",
              units: [
                { title: "String manipulation without built-ins (case transforms, vowels, palindromes)", minutes: 60, unitType: "lab" },
                { title: "Core list and array traversal patterns", minutes: 60, unitType: "lab" },
                { title: "Standard math algorithms (prime checks & number ops)", minutes: 60, unitType: "lab" }
              ]
            },
            {
              idSuffix: "w2",
              title: "Week 2: Interview Practice with Classic Coding Questions in Python",
              units: [
                { title: "2D Matrix problems (Toeplitz matrices & sorted matrix search)", minutes: 60, unitType: "lab" },
                { title: "Advanced array manipulation and array rotations", minutes: 60, unitType: "lab" },
                { title: "Prefix matching & longest common prefix algorithms", minutes: 60, unitType: "lab" }
              ]
            },
            {
              idSuffix: "w3",
              title: "Week 3: Getting Deep into Complex Algorithms for Interviews with Python",
              units: [
                { title: "Linked lists (palindromes, node swaps, cycle detection, rotations)", minutes: 50, unitType: "lab" },
                { title: "Binary tree traversals and tree algorithms", minutes: 45, unitType: "lab" },
                { title: "Advanced recursion patterns", minutes: 40, unitType: "lab" },
                { title: "Dynamic programming foundations", minutes: 45, unitType: "lab" }
              ]
            },
            {
              idSuffix: "w4",
              title: "Week 4: Interview Prep — The Last Mile in Python",
              units: [
                { title: "Hash tables and hash maps in interview practice", minutes: 35, unitType: "lab" },
                { title: "Heaps and priority queues (heapq)", minutes: 35, unitType: "lab" },
                { title: "Graph algorithms & shortest paths (Dijkstra's algorithm)", minutes: 45, unitType: "lab" },
                { title: "String-searching algorithms", minutes: 35, unitType: "lab" },
                { title: "Bit manipulation (masking, setting/clearing, counting set bits)", minutes: 30, unitType: "lab" }
              ]
            }
          ]
        }
      ]
    })
  );

  return courses;
}

function main() {
  fs.mkdirSync(COURSES_DIR, { recursive: true });

  const powerBi = buildPowerBiCourse();
  const others = buildAllNewCourses();
  const allCourses = [powerBi, ...others];

  const courseIds = [];
  let totalPaths = 0;
  let totalModules = 0;
  let totalUnits = 0;
  let totalMinutes = 0;

  for (const course of allCourses) {
    const filePath = path.join(COURSES_DIR, `${course.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(course, null, 2) + "\n", "utf8");
    courseIds.push(course.id);
    totalPaths += course.paths.length;
    const mods = Object.values(course.modules);
    totalModules += mods.length;
    totalUnits += mods.reduce((acc, m) => acc + m.units.length, 0);
    totalMinutes += mods.reduce((acc, m) => acc + (Number(m.minutes) || 0), 0);
  }

  const indexPayload = {
    hubTitle: "Data Analysis & Science Preparation Hub",
    hubSubtitle: "Multi-Course Curriculum Tracker & Progress Dashboard",
    version: 2,
    categories: [
      "Microsoft Learn",
      "Coursera",
      "CodeSignal",
      "WorldQuant University",
      "Interview Preparation"
    ],
    courses: courseIds
  };

  fs.writeFileSync(
    path.join(CATALOG_DIR, "index.json"),
    JSON.stringify(indexPayload, null, 2) + "\n",
    "utf8"
  );

  console.log(
    `Generated multi-course catalog: ${allCourses.length} courses, ${totalPaths} paths, ${totalModules} modules, ${totalUnits} units, ${formatDurationText(totalMinutes)} (${totalMinutes} min).`
  );
}

if (require.main === module) {
  main();
}
