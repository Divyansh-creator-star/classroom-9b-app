import { DEFAULT_HOLIDAYS } from "./seed";

export const CONFIG_KEY = "class9b-config";
export const PROFILE_KEY = "class9b-profile";

const DEFAULT_CONFIG = {
  className: "Class 9B",
  totalStudents: 40,
  turnOverride: null,
  holidays: DEFAULT_HOLIDAYS,
  students: [],
};

export function getClassConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
    if (!saved || typeof saved !== "object") {
      return { ...DEFAULT_CONFIG, holidays: [...DEFAULT_HOLIDAYS], students: [] };
    }

    const parsedTotal = Number(saved.totalStudents);
    const parsedTurn =
      saved.turnOverride !== null &&
      saved.turnOverride !== undefined &&
      saved.turnOverride !== "" &&
      Number.isFinite(Number(saved.turnOverride))
        ? Number(saved.turnOverride)
        : null;

    return {
      className:
        typeof saved.className === "string" && saved.className.trim()
          ? saved.className.trim()
          : DEFAULT_CONFIG.className,
      totalStudents:
        Number.isFinite(parsedTotal) && parsedTotal > 0
          ? parsedTotal
          : DEFAULT_CONFIG.totalStudents,
      turnOverride: parsedTurn,
      holidays: Array.isArray(saved.holidays)
        ? saved.holidays
        : [...DEFAULT_HOLIDAYS],
      students: Array.isArray(saved.students) ? saved.students : [],
    };
  } catch {
    return { ...DEFAULT_CONFIG, holidays: [...DEFAULT_HOLIDAYS], students: [] };
  }
}

export function setClassConfig(nextConfig) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
    window.dispatchEvent(new StorageEvent("storage", { key: CONFIG_KEY }));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}
