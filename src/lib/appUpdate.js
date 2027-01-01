const CURRENT_BUILD_KEY = "class9b-active-build-version";

function getBuildCandidateUrls() {
  const urls = new Set();
  const bust = `t=${Date.now()}&r=${Math.random().toString(36).slice(2, 8)}`;

  const envBase = import.meta.env?.BASE_URL || "/";
  const normalizedBase = envBase.startsWith("/")
    ? envBase.endsWith("/")
      ? envBase
      : `${envBase}/`
    : `/${envBase.replace(/^\/+/, "").replace(/\/?$/, "/")}`;

  urls.add(`${normalizedBase}version.json?${bust}`);
  urls.add(`./version.json?${bust}`);
  urls.add(`/version.json?${bust}`);

  try {
    const pathname = window.location.pathname || "/";
    const dirPath = pathname.endsWith("/")
      ? pathname
      : pathname.slice(0, pathname.lastIndexOf("/") + 1) || "/";
    urls.add(`${dirPath}version.json?${bust}`);
  } catch {
    // Ignore window location errors
  }

  return Array.from(urls);
}

function normalizeBuildInfo(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const version = String(
    raw.version ?? raw.sha ?? raw.commit ?? raw.buildId ?? "",
  ).trim();

  if (!version) {
    return null;
  }

  const shortSha = String(
    raw.shortSha ?? raw.short_sha ?? version.slice(0, 7),
  ).trim();

  return {
    ...raw,
    version,
    shortSha,
  };
}

export async function fetchLatestBuildInfo() {
  const candidates = getBuildCandidateUrls();
  let lastError = new Error("Version check failed");

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      });

      if (!res.ok) {
        lastError = new Error(`Version check failed (${res.status}) for ${url}`);
        continue;
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const text = await res.text();

      if (contentType.includes("text/html") || text.trim().startsWith("<")) {
        lastError = new Error(`Received HTML instead of JSON from ${url}`);
        continue;
      }

      const parsed = JSON.parse(text);
      const normalized = normalizeBuildInfo(parsed);

      if (!normalized) {
        lastError = new Error(`Invalid version payload from ${url}`);
        continue;
      }

      return normalized;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("Version check failed");
    }
  }

  throw lastError;
}

export function getStoredBuildVersion() {
  try {
    return String(localStorage.getItem(CURRENT_BUILD_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setStoredBuildVersion(version) {
  try {
    const clean = String(version || "").trim();
    if (clean) {
      localStorage.setItem(CURRENT_BUILD_KEY, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function applyAppUpdate(nextVersion) {
  const cleanVersion = String(nextVersion || "").trim();

  if (cleanVersion) {
    setStoredBuildVersion(cleanVersion);
  }

  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    } catch {
      // Ignore service worker unregister errors
    }
  }

  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      // Ignore cache delete errors
    }
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set("v", cleanVersion || String(Date.now()));
    url.searchParams.set("_t", String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}
