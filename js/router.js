export function parseRoute(pathname = window.location.pathname) {
  const clean = String(pathname || "/").replace(/\/+$/, "") || "/";
  if (clean === "/" || clean === "/index.html") {
    return { view: "dashboard", slug: null };
  }
  const match = clean.match(/^\/courses\/([^/]+)$/);
  if (match) {
    return { view: "course", slug: decodeURIComponent(match[1]) };
  }
  return { view: "dashboard", slug: null };
}

export function createRouter(onRouteChange) {
  let currentRoute = parseRoute(window.location.pathname);

  function navigate(targetPath, options = {}) {
    const normalized = String(targetPath || "/");
    const nextRoute = parseRoute(normalized);
    const sameUrl = window.location.pathname === normalized;

    if (!sameUrl) {
      if (options.replace) {
        window.history.replaceState({}, "", normalized);
      } else {
        window.history.pushState({}, "", normalized);
      }
    }

    currentRoute = nextRoute;
    if (!options.preserveScroll) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    onRouteChange(currentRoute);
  }

  window.addEventListener("popstate", () => {
    currentRoute = parseRoute(window.location.pathname);
    onRouteChange(currentRoute);
  });

  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const anchor = e.target.closest("a[data-route]");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href || !href.startsWith("/")) return;
    e.preventDefault();
    navigate(href);
  });

  return {
    getCurrentRoute: () => currentRoute,
    navigate
  };
}
