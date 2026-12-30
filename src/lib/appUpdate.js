const CURRENT_BUILD_KEY = "class9b-active-build-version";

export async function fetchLatestBuildInfo() {
  const baseUrl = import.meta.env.BASE_URL || "/";
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const url = `${normalizedBase}version.json?t=${Date.now()}`;

  const res = await fetch(url, {
    cache: "no-store",
    headers: {
      "Cache-Control": "no-cache, no-store, must-revalidate",
      Pragma: "no-cache",
    },
  });

  if (!res.ok) {
    throw new Error(`Version check failed (${res.status})`);
  }

  return res.json();
}

export function getStoredBuildVersion() {
  try {
    return localStorage.getItem(CURRENT_BUILD_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredBuildVersion(version) {
  try {
    if (version) {
      localStorage.setItem(CURRENT_BUILD_KEY, version);
    }
  } catch {}
}

export async function applyAppUpdate(nextVersion) {
  if (nextVersion) {
    setStoredBuildVersion(nextVersion);
  }

  if ("serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    } catch {}
  }

  if ("caches" in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {}
  }

  const url = new URL(window.location.href);
  url.searchParams.set("v", nextVersion || String(Date.now()));
  window.location.replace(url.toString());
}
