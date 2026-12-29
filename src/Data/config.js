import { DEFAULT_HOLIDAYS } from "./seed";

export const CONFIG_KEY = "class9b-config";
export const PROFILE_KEY = "class9b-profile";

export function getClassConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
    return {
      className: saved?.className || "Class 9B",
      totalStudents: Number(saved?.totalStudents) || 40,
      turnOverride: saved?.turnOverride ? Number(saved.turnOverride) : null,
      holidays: Array.isArray(saved?.holidays)
        ? saved.holidays
        : DEFAULT_HOLIDAYS,
      students: Array.isArray(saved?.students) ? saved.students : [],
    };
  } catch {
    return {
      className: "Class 9B",
      totalStudents: 40,
      turnOverride: null,
      holidays: DEFAULT_HOLIDAYS,
      students: [],
    };
  }
}

export function setClassConfig(nextConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  window.dispatchEvent(new StorageEvent("storage", { key: CONFIG_KEY }));
}
