import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  subscribeCollection,
  getSettingsDoc,
  saveSettingsDoc,
  createItem,
  removeItem,
} from "../lib/cloudDb";
import { uploadToCloudinary } from "../lib/cloudinary";

const CONFIG_KEY = "class9b-config";
const PROFILE_KEY = "class9b-profile";
const STUDENT_SESSION_KEY = "class9b-student-session";
export const TEACHER_AUTH_KEY = "class9b-teacher-auth";
export const TEACHER_SESSION_KEY = "class9b-teacher-unlocked";
export const TEACHER_LAST_ACTIVE_KEY = "class9b-teacher-last-active";
export const AUTO_LOCK_MS = 5 * 60 * 1000;
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_FILES_BYTES = 35 * 1024 * 1024;

let sharedCloudPasscodeHash = "";

const DEFAULT_SUBJECTS = [
  "Mathematics",
  "Science",
  "English",
  "Social Studies",
  "Hindi",
  "Computer",
];

const DEFAULT_HOLIDAYS = [
  { month: 0, day: 26, title: "Republic Day", note: "National holiday" },
  { month: 7, day: 15, title: "Independence Day", note: "National holiday" },
  { month: 9, day: 2, title: "Gandhi Jayanti", note: "National holiday" },
  { month: 11, day: 25, title: "Christmas Day", note: "Holiday" },
];

const WIPE_TARGETS = [
  {
    key: "chat",
    label: "Group Chat Messages",
    description:
      "Deletes all messages and attachments in the group chat from cloud.",
    phrase: "DELETE ALL MESSAGES",
  },
  {
    key: "posts",
    label: "Board Posts (Work & Doubts)",
    description:
      "Deletes all classwork posts, questions, and replies from cloud.",
    phrase: "DELETE ALL POSTS",
  },
  {
    key: "accounts",
    label: "Student Accounts",
    description:
      "Removes all registered student accounts and password hashes from cloud.",
    phrase: "DELETE ALL ACCOUNTS",
  },
  {
    key: "teachers",
    label: "Teacher Corner Contacts",
    description:
      "Removes all teacher directory entries from Teacher Corner in cloud.",
    phrase: "DELETE ALL TEACHER CONTACTS",
  },
  {
    key: "holidays",
    label: "Holidays Schedule",
    description: "Clears all saved holidays from the calendar in cloud.",
    phrase: "DELETE ALL HOLIDAYS",
  },
  {
    key: "subjects",
    label: "Subjects List",
    description: "Empties all subjects from class settings in cloud.",
    phrase: "DELETE ALL SUBJECTS",
  },
];

const TODAY = new Date();
const TERM_START = new Date(TODAY.getFullYear(), 0, 1);

function sanitizeText(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLen);
}

function sanitizeSubjectName(raw) {
  return sanitizeText(raw, 40).replace(/\s+/g, " ").trim();
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(input) {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function createSecretHash(plainSecret) {
  const clean = String(plainSecret || "").trim();
  const saltBytes = crypto.getRandomValues(new Uint8Array(12));
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const hash = await sha256Hex(`${salt}:${clean}`);
  return `sha256$${salt}$${hash}`;
}

async function verifySecret(secretInput, storedValue) {
  const candidate = String(secretInput || "");
  const stored = String(storedValue || "");
  if (!candidate || !stored) return false;

  if (stored.startsWith("sha256$")) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHash] = parts;
    const actualHash = await sha256Hex(`${salt}:${candidate}`);
    return constantTimeEqual(actualHash, expectedHash);
  }

  return constantTimeEqual(candidate, stored);
}

function extractPasscodeSecret(data) {
  if (!data || typeof data !== "object") return "";
  if (
    typeof data.teacherPasscodeHash === "string" &&
    data.teacherPasscodeHash.trim()
  ) {
    return data.teacherPasscodeHash.trim();
  }
  if (
    typeof data.teacherPasscode === "string" &&
    data.teacherPasscode.trim()
  ) {
    return data.teacherPasscode.trim();
  }
  return "";
}

function validateMediaFiles(files = []) {
  let totalBytes = 0;
  for (const file of files) {
    const isMedia =
      file?.type?.startsWith("image/") || file?.type?.startsWith("video/");
    if (!isMedia) {
      return "Only image and video files are supported.";
    }
    const size = Number(file?.size || 0);
    if (size <= 0) {
      return `File "${sanitizeText(file?.name, 60)}" appears to be empty.`;
    }
    if (size > MAX_SINGLE_FILE_BYTES) {
      return `Each file must be 10 MB or smaller ("${sanitizeText(file?.name, 60)}" is too large).`;
    }
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_FILES_BYTES) {
      return "Total attachments must be 35 MB or smaller.";
    }
  }
  return "";
}

function normalizeConfig(parsed) {
  const subjects = Array.isArray(parsed?.subjects)
    ? Array.from(
        new Set(
          parsed.subjects.map((s) => sanitizeSubjectName(s)).filter(Boolean),
        ),
      )
    : DEFAULT_SUBJECTS;

  const total = Number(parsed?.totalStudents);
  const cleanStudents = Array.isArray(parsed?.students)
    ? parsed.students
        .map((st) => ({
          id: sanitizeText(st?.id, 40) || `stu-${Number(st?.roll) || 0}`,
          roll: Number(st?.roll) || 0,
          class: sanitizeText(st?.class, 40),
          name: sanitizeText(st?.name, 60).trim(),
          passwordHash:
            typeof st?.passwordHash === "string"
              ? st.passwordHash
              : typeof st?.password === "string"
                ? st.password
                : "",
          alternateMobile: sanitizeText(st?.alternateMobile, 15),
        }))
        .filter((st) => st.roll >= 1 && st.name.length > 0)
    : [];

  return {
    className: sanitizeText(parsed?.className, 40) || "Class 9",
    sectionName: sanitizeText(parsed?.sectionName, 20) || "B",
    totalStudents:
      Number.isInteger(total) && total >= 1 && total <= 200 ? total : 40,
    turnAnchor: parsed?.turnAnchor || null,
    subjects,
    holidays: Array.isArray(parsed?.holidays)
      ? parsed.holidays
      : DEFAULT_HOLIDAYS,
    students: cleanStudents,
    teachers: Array.isArray(parsed?.teachers) ? parsed.teachers : [],
    teacherPasscodeHash: extractPasscodeSecret(parsed),
  };
}

function formatClassLabel(cfg) {
  const cls = sanitizeText(cfg?.className, 40).trim() || "Class 9";
  const sec = sanitizeText(cfg?.sectionName, 20).trim();
  if (!sec) return cls;
  if (cls.toLowerCase().endsWith(` ${sec.toLowerCase()}`)) return cls;
  return `${cls} ${sec}`;
}

function getClassConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return normalizeConfig({});
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return normalizeConfig({});
  }
}

function writeLocalConfig(nextConfig) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  } catch {}
}

async function fetchSharedCloudPasscodeHash() {
  const docSnap = await getSettingsDoc("class9b");
  const secret = extractPasscodeSecret(docSnap);
  if (secret) {
    sharedCloudPasscodeHash = secret;
    const localCfg = getClassConfig();
    if (localCfg.teacherPasscodeHash !== secret) {
      writeLocalConfig({ ...localCfg, teacherPasscodeHash: secret });
    }
    return secret;
  }
  return "";
}

async function prepareFilesForCloud(rawFiles = []) {
  const uploaded = [];
  for (const f of rawFiles) {
    if (f?.url && typeof f.url === "string" && f.url.startsWith("https://")) {
      uploaded.push({
        name: sanitizeText(f.name, 120),
        type: sanitizeText(f.type, 80),
        url: f.url,
        publicId: sanitizeText(f.publicId, 160),
        resourceType: f.resourceType === "video" ? "video" : "image",
      });
      continue;
    }
    const blobOrFile = f?.blob || f;
    if (!blobOrFile) continue;
    const res = await uploadToCloudinary(blobOrFile);
    uploaded.push({
      name: sanitizeText(f.name || blobOrFile.name || "attachment", 120),
      type: sanitizeText(f.type || blobOrFile.type || "", 80),
      url: res.url,
      publicId: sanitizeText(res.publicId, 160),
      resourceType: res.resourceType === "video" ? "video" : "image",
    });
  }
  return uploaded;
}

export function getTeacherAuth() {
  const localHash = String(getClassConfig()?.teacherPasscodeHash || "").trim();
  const activeHash = localHash || sharedCloudPasscodeHash;
  if (activeHash) {
    return {
      passwordHash: activeHash,
      updatedAt: Date.now(),
    };
  }
  return null;
}

export function touchTeacherActivity() {
  try {
    if (sessionStorage.getItem(TEACHER_SESSION_KEY) === "1") {
      sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
    }
  } catch {}
}

export async function saveTeacherPassword(password) {
  const cleanCode = String(password || "").trim();
  const passwordHash = await createSecretHash(cleanCode);
  await saveSettingsDoc(
    {
      teacherPasscodeHash: passwordHash,
      teacherPasscode: passwordHash,
    },
    "class9b",
  );
  sharedCloudPasscodeHash = passwordHash;
  const nextLocal = {
    ...getClassConfig(),
    teacherPasscodeHash: passwordHash,
  };
  writeLocalConfig(nextLocal);
  try {
    localStorage.removeItem(TEACHER_AUTH_KEY);
    sessionStorage.setItem(TEACHER_SESSION_KEY, "1");
    sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
  } catch {}
}

export function isTeacherUnlocked() {
  try {
    if (sessionStorage.getItem(TEACHER_SESSION_KEY) !== "1") return false;
    const lastActive = Number(
      sessionStorage.getItem(TEACHER_LAST_ACTIVE_KEY) || "0",
    );
    if (!lastActive || Date.now() - lastActive > AUTO_LOCK_MS) {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_SESSION_KEY, "1");
      sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
    } else {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
    }
  } catch {}
}

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isWeekend(date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

function matchesHolidayItem(date, item) {
  const targetIso = toIsoDate(date);
  if (item?.startDate) {
    const start = item.startDate;
    const end = item.endDate || item.startDate;
    return targetIso >= start && targetIso <= end;
  }
  if (typeof item?.month === "number" && typeof item?.day === "number") {
    return (
      Number(item.month) === date.getMonth() &&
      Number(item.day) === date.getDate()
    );
  }
  return false;
}

export function isHolidayDate(date, holidays = []) {
  if (isWeekend(date)) return true;
  return (holidays || []).some((item) => matchesHolidayItem(date, item));
}

function countSchoolDays(startDate, endDate, holidays = []) {
  const start = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
  );
  const end = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
  );
  if (end < start) return 0;

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (!isHolidayDate(cursor, holidays)) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function computeTurnInfo(config, date = TODAY) {
  const totalStudents = Math.max(1, Number(config.totalStudents) || 40);
  const holidays = Array.isArray(config.holidays) ? config.holidays : [];
  const weekendToday = isWeekend(date);
  const holidayToday = isHolidayDate(date, holidays);
  const schoolDayNum = Math.max(1, countSchoolDays(TERM_START, date, holidays));

  if (holidayToday) {
    return {
      isHoliday: true,
      isWeekend: weekendToday,
      turnRoll: null,
      schoolDayNum,
    };
  }

  const anchor = config.turnAnchor;
  if (anchor && anchor.anchorRoll) {
    const baseRoll = Math.min(
      totalStudents,
      Math.max(1, Number(anchor.anchorRoll)),
    );
    const baseDay = Math.max(1, Number(anchor.anchorSchoolDay) || schoolDayNum);
    const elapsed = Math.max(0, schoolDayNum - baseDay);
    const turnRoll = ((baseRoll - 1 + elapsed) % totalStudents) + 1;
    return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
  }

  const turnRoll = ((schoolDayNum - 1) % totalStudents) + 1;
  return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
}

function formatHolidayRange(item) {
  if (item?.startDate) {
    if (!item.endDate || item.endDate === item.startDate) {
      return item.startDate;
    }
    return `${item.startDate} to ${item.endDate}`;
  }
  return `Month ${Number(item.month) + 1}, Day ${item.day}`;
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [cloudHash, setCloudHash] = useState(() =>
    String(
      getClassConfig()?.teacherPasscodeHash || sharedCloudPasscodeHash || "",
    ).trim(),
  );
  const [checkingCloud, setCheckingCloud] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCloudPasscode = useCallback(async (isMountedRef) => {
    setCheckingCloud(true);
    setCheckFailed(false);
    setError("");

    try {
      const secret = await fetchSharedCloudPasscodeHash();
      if (isMountedRef && !isMountedRef.current) return;
      if (secret) {
        setCloudHash(secret);
      }
    } catch (err) {
      if (isMountedRef && !isMountedRef.current) return;
      setCheckFailed(true);
      setError(
        err?.message ||
          "Could not check cloud passcode. Check your connection and try again.",
      );
    } finally {
      if (!isMountedRef || isMountedRef.current) {
        setCheckingCloud(false);
      }
    }
  }, []);

  useEffect(() => {
    const mountedRef = { current: true };
    loadCloudPasscode(mountedRef);
    return () => {
      mountedRef.current = false;
    };
  }, [loadCloudPasscode]);

  const isSetup = !cloudHash && !checkFailed;

  async function handleSubmit(e) {
    e.preventDefault();
    if (checkingCloud || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      let latestHash = cloudHash;
      try {
        const fetched = await fetchSharedCloudPasscodeHash();
        if (fetched) {
          latestHash = fetched;
          setCloudHash(fetched);
          setCheckFailed(false);
        }
      } catch (err) {
        if (!latestHash) {
          setCheckFailed(true);
          setError(
            err?.message ||
              "Network check timed out. Tap Retry to check cloud settings again.",
          );
          return;
        }
      }

      if (latestHash) {
        const valid = await verifySecret(password, latestHash);
        if (!valid) {
          setError("Incorrect teacher passcode.");
          return;
        }
        setTeacherUnlocked(true);
        onUnlocked();
        return;
      }

      if (checkFailed) {
        setError(
          "Could not verify whether a password already exists. Tap Retry first.",
        );
        return;
      }

      if (password.trim().length < 4) {
        setError("Choose a teacher password of at least 4 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      await saveTeacherPassword(password.trim());
      setCloudHash(sharedCloudPasscodeHash);
      onUnlocked();
    } catch (err) {
      setError(err?.message || "Could not save teacher password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="profile-modal" onSubmit={handleSubmit}>
        <span className="eyebrow">TEACHER SECURITY · CLOUD SYNCED</span>
        <h2>
          {checkingCloud
            ? "Checking teacher passcode..."
            : checkFailed && !cloudHash
              ? "Connection check failed"
              : isSetup
                ? "Create shared teacher password"
                : "Enter teacher password"}
        </h2>
        <p>
          {checkingCloud
            ? "Checking cloud class settings..."
            : checkFailed && !cloudHash
              ? "We could not reach cloud settings in time. Retry before creating a new password."
              : isSetup
                ? "Set one teacher password for this class. Other phones will use this same password."
                : "Enter your teacher password to open the Teacher Dashboard."}
        </p>

        {!checkFailed || cloudHash ? (
          <>
            <label>
              {isSetup ? "New teacher password" : "Teacher password"}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                disabled={checkingCloud || submitting}
                required
              />
            </label>

            {!checkingCloud && isSetup && (
              <label>
                Confirm password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  disabled={submitting}
                  required
                />
              </label>
            )}
          </>
        ) : null}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: 10,
            marginTop: 14,
            marginBottom: 12,
            flexWrap: "wrap",
          }}
        >
          {checkFailed && !cloudHash ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => loadCloudPasscode(null)}
              disabled={checkingCloud || submitting}
            >
              Retry
            </button>
          ) : (
            <button
              type="submit"
              className="primary-button"
              disabled={checkingCloud || submitting}
            >
              {submitting ? "Saving..." : isSetup ? "Save & Open" : "Unlock"}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onCancel}
              disabled={submitting}
            >
              Back to Student Board
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export default function TeacherDashboard({
  onOpenStudentBoard,
  onLockTeacherMode,
}) {
  const [config, setConfig] = useState(getClassConfig);
  const classLabel = useMemo(() => formatClassLabel(config), [config]);

  const [entries, setEntries] = useState([]);
  const [charage.getItem(TEACHER_SESSION_KEY) !== "1") return false;
    const lastActive = Number(
      sessionStorage.getItem(TEACHER_LAST_ACTIVE_KEY) || "0",
    );
    if (!lastActive || Date.now() - lastActive > AUTO_LOCK_MS) {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_SESSION_KEY, "1");
      sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
    } else {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
    }
  } catch {}
}

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isWeekend(date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

function matchesHolidayItem(date, item) {
  const targetIso = toIsoDate(date);
  if (item?.startDate) {
    const start = item.startDate;
    const end = item.endDate || item.startDate;
    return targetIso >= start && targetIso <= end;
  }
  if (typeof item?.month === "number" && typeof item?.day === "number") {
    return (
      Number(item.month) === date.getMonth() &&
      Number(item.day) === date.getDate()
    );
  }
  return false;
}

export function isHolidayDate(date, holidays = []) {
  if (isWeekend(date)) return true;
  return (holidays || []).some((item) => matchesHolidayItem(date, item));
}

function countSchoolDays(startDate, endDate, holidays = []) {
  const start = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
  );
  const end = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
  );
  if (end < start) return 0;

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (!isHolidayDate(cursor, holidays)) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function computeTurnInfo(config, date = TODAY) {
  const totalStudents = Math.max(1, Number(config.totalStudents) || 40);
  const holidays = Array.isArray(config.holidays) ? config.holidays : [];
  const weekendToday = isWeekend(date);
  const holidayToday = isHolidayDate(date, holidays);
  const schoolDayNum = Math.max(1, countSchoolDays(TERM_START, date, holidays));

  if (holidayToday) {
    return {
      isHoliday: true,
      isWeekend: weekendToday,
      turnRoll: null,
      schoolDayNum,
    };
  }

  const anchor = config.turnAnchor;
  if (anchor && anchor.anchorRoll) {
    const baseRoll = Math.min(
      totalStudents,
      Math.max(1, Number(anchor.anchorRoll)),
    );
    const baseDay = Math.max(1, Number(anchor.anchorSchoolDay) || schoolDayNum);
    const elapsed = Math.max(0, schoolDayNum - baseDay);
    const turnRoll = ((baseRoll - 1 + elapsed) % totalStudents) + 1;
    return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
  }

  const turnRoll = ((schoolDayNum - 1) % totalStudents) + 1;
  return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
}

function formatHolidayRange(item) {
  if (item?.startDate) {
    if (!item.endDate || item.endDate === item.startDate) {
      return item.startDate;
    }
    return `${item.startDate} to ${item.endDate}`;
  }
  return `Month ${Number(item.month) + 1}, Day ${item.day}`;
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [cloudHash, setCloudHash] = useState(() =>
    String(
      getClassConfig()?.teacherPasscodeHash || sharedCloudPasscodeHash || "",
    ).trim(),
  );
  const [checkingCloud, setCheckingCloud] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCloudPasscode = useCallback(async (isMountedRef) => {
    setCheckingCloud(true);
    setCheckFailed(false);
    setError("");

    try {
      const secret = await fetchSharedCloudPasscodeHash();
      if (isMountedRef && !isMountedRef.current) return;
      if (secret) {
        setCloudHash(secret);
      }
    } catch (err) {
      if (isMountedRef && !isMountedRef.current) return;
      setCheckFailed(true);
      setError(
        err?.message ||
          "Could not check cloud passcode. Check your connection and try again.",
      );
    } finally {
      if (!isMountedRef || isMountedRef.current) {
        setCheckingCloud(false);
      }
    }
  }, []);

  useEffect(() => {
    const mountedRef = { current: true };
    loadCloudPasscode(mountedRef);
    return () => {
      mountedRef.current = false;
    };
  }, [loadCloudPasscode]);

  const isSetup = !cloudHash && !checkFailed;

  async function handleSubmit(e) {
    e.preventDefault();
    if (checkingCloud || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      let latestHash = cloudHash;
      try {
        const fetched = await fetchSharedCloudPasscodeHash();
        if (fetched) {
          latestHash = fetched;
          setCloudHash(fetched);
          setCheckFailed(false);
        }
      } catch (err) {
        if (!latestHash) {
          setCheckFailed(true);
          setError(
            err?.message ||
              "Network check timed out. Tap Retry to check cloud settings again.",
          );
          return;
        }
      }

      if (latestHash) {
        const valid = await verifySecret(password, latestHash);
        if (!valid) {
          setError("Incorrect teacher passcode.");
          return;
        }
        setTeacherUnlocked(true);
        onUnlocked();
        return;
      }

      if (checkFailed) {
        setError(
          "Could not verify whether a password already exists. Tap Retry first.",
        );
        return;
      }

      if (password.trim().length < 4) {
        setError("Choose a teacher password of at least 4 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      await saveTeacherPassword(password.trim());
      setCloudHash(sharedCloudPasscodeHash);
      onUnlocked();
    } catch (err) {
      setError(err?.message || "Could not save teacher password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="profile-modal" onSubmit={handleSubmit}>
        <span className="eyebrow">TEACHER SECURITY · CLOUD SYNCED</span>
        <h2>
          {checkingCloud
            ? "Checking teacher passcode..."
            : checkFailed && !cloudHash
              ? "Connection check failed"
              : isSetup
                ? "Create shared teacher password"
                : "Enter teacher password"}
        </h2>
        <p>
          {checkingCloud
            ? "Checking cloud class settings..."
            : checkFailed && !cloudHash
              ? "We could not reach cloud settings in time. Retry before creating a new password."
              : isSetup
                ? "Set one teacher password for this class. Other phones will use this same password."
                : "Enter your teacher password to open the Teacher Dashboard."}
        </p>

        {!checkFailed || cloudHash ? (
          <>
            <label>
              {isSetup ? "New teacher password" : "Teacher password"}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                disabled={checkingCloud || submitting}
                required
              />
            </label>

            {!checkingCloud && isSetup && (
              <label>
                Confirm password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  disabled={submitting}
                  required
                />
              </label>
            )}
          </>
        ) : null}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: 10,
            marginTop: 14,
            marginBottom: 12,
            flexWrap: "wrap",
          }}
        >
          {checkFailed && !cloudHash ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => loadCloudPasscode(null)}
              disabled={checkingCloud || submitting}
            >
              Retry
            </button>
          ) : (
            <button
              type="submit"
              className="primary-button"
              disabled={checkingCloud || submitting}
            >
              {submitting ? "Saving..." : isSetup ? "Save & Open" : "Unlock"}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onCancel}
              disabled={submitting}
            >
              Back to Student Board
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export default function TeacherDashboard({
  onOpenStudentBoard,
  onLockTeacherMode,
}) {
  const [config, setConfig] = useState(getClassConfig);
  const classLabel = useMemo(() => formatClassLabel(config), [config]);

  const [entries, setEntries] = useState([]);
  const [charage.getItem(TEACHER_SESSION_KEY) !== "1") return false;
    const lastActive = Number(
      sessionStorage.getItem(TEACHER_LAST_ACTIVE_KEY) || "0",
    );
    if (!lastActive || Date.now() - lastActive > AUTO_LOCK_MS) {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_SESSION_KEY, "1");
      sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
    } else {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
    }
  } catch {}
}

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isWeekend(date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

function matchesHolidayItem(date, item) {
  const targetIso = toIsoDate(date);
  if (item?.startDate) {
    const start = item.startDate;
    const end = item.endDate || item.startDate;
    return targetIso >= start && targetIso <= end;
  }
  if (typeof item?.month === "number" && typeof item?.day === "number") {
    return (
      Number(item.month) === date.getMonth() &&
      Number(item.day) === date.getDate()
    );
  }
  return false;
}

export function isHolidayDate(date, holidays = []) {
  if (isWeekend(date)) return true;
  return (holidays || []).some((item) => matchesHolidayItem(date, item));
}

function countSchoolDays(startDate, endDate, holidays = []) {
  const start = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
  );
  const end = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
  );
  if (end < start) return 0;

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (!isHolidayDate(cursor, holidays)) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function computeTurnInfo(config, date = TODAY) {
  const totalStudents = Math.max(1, Number(config.totalStudents) || 40);
  const holidays = Array.isArray(config.holidays) ? config.holidays : [];
  const weekendToday = isWeekend(date);
  const holidayToday = isHolidayDate(date, holidays);
  const schoolDayNum = Math.max(1, countSchoolDays(TERM_START, date, holidays));

  if (holidayToday) {
    return {
      isHoliday: true,
      isWeekend: weekendToday,
      turnRoll: null,
      schoolDayNum,
    };
  }

  const anchor = config.turnAnchor;
  if (anchor && anchor.anchorRoll) {
    const baseRoll = Math.min(
      totalStudents,
      Math.max(1, Number(anchor.anchorRoll)),
    );
    const baseDay = Math.max(1, Number(anchor.anchorSchoolDay) || schoolDayNum);
    const elapsed = Math.max(0, schoolDayNum - baseDay);
    const turnRoll = ((baseRoll - 1 + elapsed) % totalStudents) + 1;
    return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
  }

  const turnRoll = ((schoolDayNum - 1) % totalStudents) + 1;
  return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
}

function formatHolidayRange(item) {
  if (item?.startDate) {
    if (!item.endDate || item.endDate === item.startDate) {
      return item.startDate;
    }
    return `${item.startDate} to ${item.endDate}`;
  }
  return `Month ${Number(item.month) + 1}, Day ${item.day}`;
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [cloudHash, setCloudHash] = useState(() =>
    String(
      getClassConfig()?.teacherPasscodeHash || sharedCloudPasscodeHash || "",
    ).trim(),
  );
  const [checkingCloud, setCheckingCloud] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCloudPasscode = useCallback(async (isMountedRef) => {
    setCheckingCloud(true);
    setCheckFailed(false);
    setError("");

    try {
      const secret = await fetchSharedCloudPasscodeHash();
      if (isMountedRef && !isMountedRef.current) return;
      if (secret) {
        setCloudHash(secret);
      }
    } catch (err) {
      if (isMountedRef && !isMountedRef.current) return;
      setCheckFailed(true);
      setError(
        err?.message ||
          "Could not check cloud passcode. Check your connection and try again.",
      );
    } finally {
      if (!isMountedRef || isMountedRef.current) {
        setCheckingCloud(false);
      }
    }
  }, []);

  useEffect(() => {
    const mountedRef = { current: true };
    loadCloudPasscode(mountedRef);
    return () => {
      mountedRef.current = false;
    };
  }, [loadCloudPasscode]);

  const isSetup = !cloudHash && !checkFailed;

  async function handleSubmit(e) {
    e.preventDefault();
    if (checkingCloud || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      let latestHash = cloudHash;
      try {
        const fetched = await fetchSharedCloudPasscodeHash();
        if (fetched) {
          latestHash = fetched;
          setCloudHash(fetched);
          setCheckFailed(false);
        }
      } catch (err) {
        if (!latestHash) {
          setCheckFailed(true);
          setError(
            err?.message ||
              "Network check timed out. Tap Retry to check cloud settings again.",
          );
          return;
        }
      }

      if (latestHash) {
        const valid = await verifySecret(password, latestHash);
        if (!valid) {
          setError("Incorrect teacher passcode.");
          return;
        }
        setTeacherUnlocked(true);
        onUnlocked();
        return;
      }

      if (checkFailed) {
        setError(
          "Could not verify whether a password already exists. Tap Retry first.",
        );
        return;
      }

      if (password.trim().length < 4) {
        setError("Choose a teacher password of at least 4 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      await saveTeacherPassword(password.trim());
      setCloudHash(sharedCloudPasscodeHash);
      onUnlocked();
    } catch (err) {
      setError(err?.message || "Could not save teacher password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="profile-modal" onSubmit={handleSubmit}>
        <span className="eyebrow">TEACHER SECURITY · CLOUD SYNCED</span>
        <h2>
          {checkingCloud
            ? "Checking teacher passcode..."
            : checkFailed && !cloudHash
              ? "Connection check failed"
              : isSetup
                ? "Create shared teacher password"
                : "Enter teacher password"}
        </h2>
        <p>
          {checkingCloud
            ? "Checking cloud class settings..."
            : checkFailed && !cloudHash
              ? "We could not reach cloud settings in time. Retry before creating a new password."
              : isSetup
                ? "Set one teacher password for this class. Other phones will use this same password."
                : "Enter your teacher password to open the Teacher Dashboard."}
        </p>

        {!checkFailed || cloudHash ? (
          <>
            <label>
              {isSetup ? "New teacher password" : "Teacher password"}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                disabled={checkingCloud || submitting}
                required
              />
            </label>

            {!checkingCloud && isSetup && (
              <label>
                Confirm password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  disabled={submitting}
                  required
                />
              </label>
            )}
          </>
        ) : null}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: 10,
            marginTop: 14,
            marginBottom: 8,
            flexWrap: "wrap",
          }}
        >
          {checkFailed && !cloudHash ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => loadCloudPasscode(null)}
              disabled={checkingCloud || submitting}
            >
              Retry
            </button>
          ) : (
            <button
              type="submit"
              className="primary-button"
              disabled={checkingCloud || submitting}
            >
              {submitting ? "Saving..." : isSetup ? "Save & Open" : "Unlock"}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onCancel}
              disabled={submitting}
            >
              Back to Student Board
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export default function TeacherDashboard({
  onOpenStudentBoard,
  onLockTeacherMode,
}) {
  const [config, setConfig] = useState(getClassConfig);
  const classLabel = useMemo(() => formatClassLabel(config), [config]);

  const [entries, setEntries] = useState([]);
  const [chatrage.getItem(TEACHER_SESSION_KEY) !== "1") return false;
    const lastActive = Number(
      sessionStorage.getItem(TEACHER_LAST_ACTIVE_KEY) || "0",
    );
    if (!lastActive || Date.now() - lastActive > AUTO_LOCK_MS) {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_SESSION_KEY, "1");
      sessionStorage.setItem(TEACHER_LAST_ACTIVE_KEY, String(Date.now()));
    } else {
      sessionStorage.removeItem(TEACHER_SESSION_KEY);
      sessionStorage.removeItem(TEACHER_LAST_ACTIVE_KEY);
    }
  } catch {}
}

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isWeekend(date) {
  const day = date.getDay();
  return day === 0 || day === 6;
}

function matchesHolidayItem(date, item) {
  const targetIso = toIsoDate(date);
  if (item?.startDate) {
    const start = item.startDate;
    const end = item.endDate || item.startDate;
    return targetIso >= start && targetIso <= end;
  }
  if (typeof item?.month === "number" && typeof item?.day === "number") {
    return (
      Number(item.month) === date.getMonth() &&
      Number(item.day) === date.getDate()
    );
  }
  return false;
}

export function isHolidayDate(date, holidays = []) {
  if (isWeekend(date)) return true;
  return (holidays || []).some((item) => matchesHolidayItem(date, item));
}

function countSchoolDays(startDate, endDate, holidays = []) {
  const start = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
  );
  const end = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
  );
  if (end < start) return 0;

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (!isHolidayDate(cursor, holidays)) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function computeTurnInfo(config, date = TODAY) {
  const totalStudents = Math.max(1, Number(config.totalStudents) || 40);
  const holidays = Array.isArray(config.holidays) ? config.holidays : [];
  const weekendToday = isWeekend(date);
  const holidayToday = isHolidayDate(date, holidays);
  const schoolDayNum = Math.max(1, countSchoolDays(TERM_START, date, holidays));

  if (holidayToday) {
    return {
      isHoliday: true,
      isWeekend: weekendToday,
      turnRoll: null,
      schoolDayNum,
    };
  }

  const anchor = config.turnAnchor;
  if (anchor && anchor.anchorRoll) {
    const baseRoll = Math.min(
      totalStudents,
      Math.max(1, Number(anchor.anchorRoll)),
    );
    const baseDay = Math.max(1, Number(anchor.anchorSchoolDay) || schoolDayNum);
    const elapsed = Math.max(0, schoolDayNum - baseDay);
    const turnRoll = ((baseRoll - 1 + elapsed) % totalStudents) + 1;
    return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
  }

  const turnRoll = ((schoolDayNum - 1) % totalStudents) + 1;
  return { isHoliday: false, isWeekend: false, turnRoll, schoolDayNum };
}

function formatHolidayRange(item) {
  if (item?.startDate) {
    if (!item.endDate || item.endDate === item.startDate) {
      return item.startDate;
    }
    return `${item.startDate} to ${item.endDate}`;
  }
  return `Month ${Number(item.month) + 1}, Day ${item.day}`;
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [cloudHash, setCloudHash] = useState(() =>
    String(
      getClassConfig()?.teacherPasscodeHash || sharedCloudPasscodeHash || "",
    ).trim(),
  );
  const [checkingCloud, setCheckingCloud] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCloudPasscode = useCallback(async (isMountedRef) => {
    setCheckingCloud(true);
    setCheckFailed(false);
    setError("");

    try {
      const secret = await fetchSharedCloudPasscodeHash();
      if (isMountedRef && !isMountedRef.current) return;
      if (secret) {
        setCloudHash(secret);
      }
    } catch (err) {
      if (isMountedRef && !isMountedRef.current) return;
      setCheckFailed(true);
      setError(
        err?.message ||
          "Could not check cloud passcode. Check your connection and try again.",
      );
    } finally {
      if (!isMountedRef || isMountedRef.current) {
        setCheckingCloud(false);
      }
    }
  }, []);

  useEffect(() => {
    const mountedRef = { current: true };
    loadCloudPasscode(mountedRef);
    return () => {
      mountedRef.current = false;
    };
  }, [loadCloudPasscode]);

  const isSetup = !cloudHash && !checkFailed;

  async function handleSubmit(e) {
    e.preventDefault();
    if (checkingCloud || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      let latestHash = cloudHash;
      try {
        const fetched = await fetchSharedCloudPasscodeHash();
        if (fetched) {
          latestHash = fetched;
          setCloudHash(fetched);
          setCheckFailed(false);
        }
      } catch (err) {
        if (!latestHash) {
          setCheckFailed(true);
          setError(
            err?.message ||
              "Network check timed out. Tap Retry to check cloud settings again.",
          );
          return;
        }
      }

      if (latestHash) {
        const valid = await verifySecret(password, latestHash);
        if (!valid) {
          setError("Incorrect teacher passcode.");
          return;
        }
        setTeacherUnlocked(true);
        onUnlocked();
        return;
      }

      if (checkFailed) {
        setError(
          "Could not verify whether a password already exists. Tap Retry first.",
        );
        return;
      }

      if (password.trim().length < 4) {
        setError("Choose a teacher password of at least 4 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      await saveTeacherPassword(password.trim());
      setCloudHash(sharedCloudPasscodeHash);
      onUnlocked();
    } catch (err) {
      setError(err?.message || "Could not save teacher password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="profile-modal" onSubmit={handleSubmit}>
        <span className="eyebrow">TEACHER SECURITY · CLOUD SYNCED</span>
        <h2>
          {checkingCloud
            ? "Checking teacher passcode..."
            : checkFailed && !cloudHash
              ? "Connection check failed"
              : isSetup
                ? "Create shared teacher password"
                : "Enter teacher password"}
        </h2>
        <p>
          {checkingCloud
            ? "Checking cloud class settings..."
            : checkFailed && !cloudHash
              ? "We could not reach cloud settings in time. Retry before creating a new password."
              : isSetup
                ? "Set one teacher password for this class. Other phones will use this same password."
                : "Enter your teacher password to open the Teacher Dashboard."}
        </p>

        {!checkFailed || cloudHash ? (
          <>
            <label>
              {isSetup ? "New teacher password" : "Teacher password"}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                disabled={checkingCloud || submitting}
                required
              />
            </label>

            {!checkingCloud && isSetup && (
              <label>
                Confirm password
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  disabled={submitting}
                  required
                />
              </label>
            )}
          </>
        ) : null}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
          {checkFailed && !cloudHash ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => loadCloudPasscode(null)}
              disabled={checkingCloud || submitting}
            >
              Retry
            </button>
          ) : (
            <button
              type="submit"
              className="primary-button"
              disabled={checkingCloud || submitting}
            >
              {submitting ? "Saving..." : isSetup ? "Save & Open" : "Unlock"}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onCancel}
              disabled={submitting}
            >
              Back to Student Board
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export default function TeacherDashboard({
  onOpenStudentBoard,
  onLockTeacherMode,
}) {
  const [config, setConfig] = useState(getClassConfig);
  const classLabel = useMemo(() => formatClassLabel(config), [config]);

  const [entries, setEntries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [activeTab, setActiveTab] = useState("subjects");
  const [toast, setToast] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [classNameInput, setClassNameInput] = useState(config.className);
  const [sectionNameInput, setSectionNameInput] = useState(config.sectionName);

  const teacherSubjects = useMemo(
    () => (Array.isArray(config.subjects) ? config.subjects : []),
    [config.subjects],
  );

  const [newSubjectName, setNewSubjectName] = useState("");

  const [teacherName, setTeacherName] = useState("Class Teacher");
  const [subject, setSubject] = useState(teacherSubjects[0] || "General");
  const [postType, setPostType] = useState("work");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [postFiles, setPostFiles] = useState([]);
  const postFileRef = useRef(null);

  const [customTurn, setCustomTurn] = useState("");
  const [totalStudentsInput, setTotalStudentsInput] = useState(
    String(config.totalStudents),
  );

  const todayIso = toIsoDate(TODAY);
  const [holidayTitle, setHolidayTitle] = useState("");
  const [holidayNote, setHolidayNote] = useState("School holiday");
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);

  const [studentRoll, setStudentRoll] = useState("1");
  const [studentName, setStudentName] = useState("");
  const [studentPassword, setStudentPassword] = useState("");
  const [studentAltMobile, setStudentAltMobile] = useState("");

  const [pendingDeleteStudent, setPendingDeleteStudent] = useState(null);
  const [deletePhraseInput, setDeletePhraseInput] = useState("");
  const [deletePasscodeInput, setDeletePasscodeInput] = useState("");
  const [deleteError, setDeleteError] = useState("");

  const [teacherContactName, setTeacherContactName] = useState("");
  const [teacherContactSubject, setTeacherContactSubject] = useState(
    teacherSubjects[0] || "General",
  );
  const [teacherContactMobile, setTeacherContactMobile] = useState("");
  const [teacherContactNote, setTeacherContactNote] = useState("");

  const [chatText, setChatText] = useState("");
  const [chatFiles, setChatFiles] = useState([]);
  const chatFileRef = useRef(null);

  const [newPassword, setNewPassword] = useState("");

  const [selectedWipeKeys, setSelectedWipeKeys] = useState([]);
  const [wipePhraseInputs, setWipePhraseInputs] = useState({});
  const [wipePasswordOne, setWipePasswordOne] = useState("");
  const [wipePasswordTwo, setWipePasswordTwo] = useState("");
  const [wipeFormError, setWipeFormError] = useState("");
  const [showFinalWipeWarning, setShowFinalWipeWarning] = useState(false);
  const [finalDeleteWord, setFinalDeleteWord] = useState("");
  const [finalWipeError, setFinalWipeError] = useState("");
  const [wipingNow, setWipingNow] = useState(false);

  const turnInfo = useMemo(() => computeTurnInfo(config, TODAY), [config]);

  function notify(msg) {
    setToast(msg);
  }

  useEffect(() => {
    if (!isTeacherUnlocked()) {
      onLockTeacherMode?.();
      return;
    }

    touchTeacherActivity();

    const handleActivity = () => {
      touchTeacherActivity();
    };

    const lockNow = () => {
      setTeacherUnlocked(false);
      onLockTeacherMode?.();
    };

    const handleVisibility = () => {
      if (document.hidden) {
        lockNow();
      }
    };

    const events = ["pointerdown", "keydown", "scroll", "touchstart"];
    events.forEach((evt) => window.addEventListener(evt, handleActivity));
    document.addEventListener("visibilitychange", handleVisibility);

    const intervalId = window.setInterval(() => {
      if (!isTeacherUnlocked()) {
        lockNow();
      }
    }, 5000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, handleActivity));
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [onLockTeacherMode]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (teacherSubjects.length > 0 && !teacherSubjects.includes(subject)) {
      setSubject(teacherSubjects[0]);
    }
    if (
      teacherSubjects.length > 0 &&
      !teacherSubjects.includes(teacherContactSubject)
    ) {
      setTeacherContactSubject(teacherSubjects[0]);
    }
  }, [teacherSubjects, subject, teacherContactSubject]);

  useEffect(() => {
    let active = true;

    function applyCloudSettings(cloudCfg) {
      if (!active || !cloudCfg) return;
      const merged = normalizeConfig({ ...getClassConfig(), ...cloudCfg });
      if (merged.teacherPasscodeHash) {
        sharedCloudPasscodeHash = merged.teacherPasscodeHash;
      }
      writeLocalConfig(merged);
      setConfig(merged);
      setClassNameInput(merged.className);
      setSectionNameInput(merged.sectionName);
      setTotalStudentsInput(String(merged.totalStudents));
    }

    getSettingsDoc("class9b")
      .then(applyCloudSettings)
      .catch(() => {});

    const unsubSettings = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        if (snap.exists()) {
          applyCloudSettings(snap.data());
        }
      },
      () => {},
    );

    const unsubEntries = subscribeCollection(
      "entries",
      (items) => {
        if (!active) return;
        setEntries([...items].sort((a, b) => (b.time || 0) - (a.time || 0)));
      },
      null,
    );

    const unsubChat = subscribeCollection(
      "chat",
      (msgs) => {
        if (!active) return;
        setChatMessages(
          [...msgs].sort((a, b) => (a.time || 0) - (b.time || 0)),
        );
      },
      "time",
    );

    return () => {
      active = false;
      unsubSettings?.();
      unsubEntries?.();
      unsubChat?.();
    };
  }, []);

  useEffect(() => {
    const rollNum = Number(studentRoll) || 1;
    const match = (config.students || []).find(
      (s) => Number(s.roll) === rollNum,
    );
    setStudentName(match?.name || "");
    setStudentPassword("");
    setStudentAltMobile(match?.alternateMobile || "");
  }, [studentRoll, config.students]);

  function ensureUnlocked() {
    if (!isTeacherUnlocked()) {
      onLockTeacherMode?.();
      notify("Teacher session locked due to inactivity.");
      return false;
    }
    touchTeacherActivity();
    return true;
  }

  function updateConfig(updater, patchKeys = null) {
    if (!ensureUnlocked()) return;
    setConfig((prev) => {
      const next = normalizeConfig(
        typeof updater === "function" ? updater(prev) : updater,
      );
      writeLocalConfig(next);
      const payload = Array.isArray(patchKeys)
        ? patchKeys.reduce((acc, k) => {
            acc[k] = next[k];
            return acc;
          }, {})
        : next;
      saveSettingsDoc(payload, "class9b").catch(() => {
        notify("Saved locally; cloud sync will retry.");
      });
      return next;
    });
  }

  function handleSaveClassAndSection(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    const cleanClass = sanitizeText(classNameInput, 40).trim();
    const cleanSection = sanitizeText(sectionNameInput, 20).trim();
    if (!cleanClass) {
      return notify("Enter a class name.");
    }
    updateConfig(
      (prev) => ({
        ...prev,
        className: cleanClass,
        sectionName: cleanSection,
      }),
      ["className", "sectionName"],
    );
    notify(
      `Updated to ${formatClassLabel({ className: cleanClass, sectionName: cleanSection })}.`,
    );
  }

  function handleAddSubject(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    const cleaned = sanitizeSubjectName(newSubjectName);
    if (cleaned.length < 2) {
      return notify("Enter a subject name of at least 2 characters.");
    }
    if (
      teacherSubjects.some((s) => s.toLowerCase() === cleaned.toLowerCase())
    ) {
      return notify(`"${cleaned}" already exists.`);
    }
    const nextSubjects = [...teacherSubjects, cleaned];
    updateConfig((prev) => ({ ...prev, subjects: nextSubjects }), ["subjects"]);
    setSubject(cleaned);
    setTeacherContactSubject(cleaned);
    setNewSubjectName("");
    notify(`Added subject "${cleaned}".`);
  }

  function handleRemoveSubject(targetSubject) {
    if (!ensureUnlocked()) return;
    const nextSubjects = teacherSubjects.filter((s) => s !== targetSubject);
    updateConfig((prev) => ({ ...prev, subjects: nextSubjects }), ["subjects"]);
    notify(`Removed subject "${targetSubject}".`);
  }

  async function handleSendWork(e) {
    e.preventDefault();
    if (submitting || !ensureUnlocked()) return;
    const cleanTitle = sanitizeText(title, 100).trim();
    const cleanBody = sanitizeText(body, 2000).trim();

    if (!cleanTitle) {
      return notify("Please enter a title.");
    }
    if (!cleanBody) {
      return notify("Please enter details or a message.");
    }

    const mediaErr = validateMediaFiles(postFiles);
    if (mediaErr) {
      return notify(mediaErr);
    }

    setSubmitting(true);
    try {
      const chosenSubject = teacherSubjects.includes(subject)
        ? subject
        : teacherSubjects[0] || "General";
      const cloudFiles = await prepareFilesForCloud(postFiles);
      const newEntry = {
        type: postType,
        subject: chosenSubject,
        title: cleanTitle,
        body: cleanBody,
        name: `${sanitizeText(teacherName, 50).trim() || "Teacher"} (Teacher)`,
        roll: "T",
        class: classLabel,
        time: Date.now(),
        files: cloudFiles,
        replies: [],
      };
      await createItem("entries", newEntry);
      setTitle("");
      setBody("");
      setPostFiles([]);
      notify(`Sent to ${classLabel}.`);
    } catch {
      notify("Could not publish post. Check internet or upload preset.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteEntry(id) {
    if (!ensureUnlocked()) return;
    try {
      await removeItem("entries", id);
      notify("Post deleted from cloud.");
    } catch {
      notify("Could not delete post.");
    }
  }

  function handleSetTurnFromNow() {
    if (!ensureUnlocked()) return;
    const parsed = Number(customTurn);
    if (!parsed || parsed < 1 || parsed > config.totalStudents) {
      return notify(`Enter a roll number from 1 to ${config.totalStudents}.`);
    }
    updateConfig(
      (prev) => ({
        ...prev,
        turnAnchor: {
          anchorRoll: parsed,
          anchorSchoolDay: turnInfo.schoolDayNum,
        },
      }),
      ["turnAnchor"],
    );
    notify(
      `Turn set to Roll ${parsed}; future school days will continue from here.`,
    );
  }

  function handleClearTurnAnchor() {
    if (!ensureUnlocked()) return;
    setCustomTurn("");
    updateConfig((prev) => ({ ...prev, turnAnchor: null }), ["turnAnchor"]);
    notify("Returned to default roll rotation.");
  }

  function handleSaveClassSize(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    const count = Number(totalStudentsInput);
    if (!count || count < 1 || count > 200) {
      return notify("Enter a class size from 1 to 200.");
    }
    updateConfig(
      (prev) => ({ ...prev, totalStudents: count }),
      ["totalStudents"],
    );
    notify(`Class size updated to ${count}.`);
  }

  function handleAddHolidayRange(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    if (!holidayTitle.trim() || !startDate) {
      return notify("Enter a holiday title and start date.");
    }
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    const holiday = {
      startDate,
      endDate: effectiveEnd,
      title: sanitizeText(holidayTitle, 80).trim(),
      note: sanitizeText(holidayNote, 120).trim() || "School holiday",
    };
    updateConfig(
      (prev) => ({
        ...prev,
        holidays: [...(prev.holidays || []), holiday],
      }),
      ["holidays"],
    );
    setHolidayTitle("");
    notify(
      `Holiday "${holiday.title}" (${formatHolidayRange(holiday)}) added.`,
    );
  }

  async function handleSaveStudentAccount(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    const rollNum = Number(studentRoll);
    if (!rollNum || rollNum < 1 || rollNum > config.totalStudents) {
      return notify(`Roll number must be from 1 to ${config.totalStudents}.`);
    }
    if (studentName.trim().length < 2) {
      return notify("Enter the student's full name.");
    }

    const existing = (config.students || []).find(
      (s) => Number(s.roll) === rollNum,
    );
    let nextPasswordHash = existing?.passwordHash || "";
    if (studentPassword.trim().length > 0) {
      if (studentPassword.trim().length < 4) {
        return notify("Set a student password of at least 4 characters.");
      }
      nextPasswordHash = await createSecretHash(studentPassword.trim());
    } else if (!nextPasswordHash) {
      return notify("Set a student password of at least 4 characters.");
    }

    const record = {
      id: `stu-${rollNum}`,
      roll: rollNum,
      class: classLabel,
      name: sanitizeText(studentName, 60).trim(),
      passwordHash: nextPasswordHash,
      alternateMobile: studentAltMobile.replace(/[^\d\s]/g, "").slice(0, 12),
    };
    updateConfig(
      (prev) => ({
        ...prev,
        students: [
          ...(prev.students || []).filter((s) => Number(s.roll) !== rollNum),
          record,
        ].sort((a, b) => a.roll - b.roll),
      }),
      ["students"],
    );
    setStudentPassword("");
    notify(`Student account saved for Roll ${rollNum}.`);
  }

  function handleDeleteStudentAccount(rollNum) {
    if (!ensureUnlocked()) return;
    updateConfig(
      (prev) => ({
        ...prev,
        students: (prev.students || []).filter(
          (s) => Number(s.roll) !== Number(rollNum),
        ),
      }),
      ["students"],
    );
    try {
      const currentProfile = JSON.parse(
        localStorage.getItem(PROFILE_KEY) || "null",
      );
      if (currentProfile && Number(currentProfile.roll) === Number(rollNum)) {
        localStorage.removeItem(PROFILE_KEY);
      }
    } catch {}
    notify(`Removed student account for Roll ${rollNum} from cloud.`);
  }

  function handleRequestDeleteStudent(student) {
    if (!ensureUnlocked()) return;
    setPendingDeleteStudent(student);
    setDeletePhraseInput("");
    setDeletePasscodeInput("");
    setDeleteError("");
  }

  async function handleConfirmDeleteStudent(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    if (!pendingDeleteStudent) return;

    const latestHash = await fetchSharedCloudPasscodeHash().catch(() => "");
    const auth = getTeacherAuth();
    const activeHash = latestHash || auth?.passwordHash;
    if (!activeHash) {
      return setDeleteError("No teacher password is set yet.");
    }
    if (deletePhraseInput.trim() !== "DELETE THIS ACCOUNT") {
      return setDeleteError(
        'Type "DELETE THIS ACCOUNT" in all caps to confirm.',
      );
    }
    const validPass = await verifySecret(deletePasscodeInput, activeHash);
    if (!validPass) {
      return setDeleteError("Incorrect teacher passcode.");
    }

    const rollNum = pendingDeleteStudent.roll;
    handleDeleteStudentAccount(rollNum);
    setPendingDeleteStudent(null);
    setDeletePhraseInput("");
    setDeletePasscodeInput("");
    setDeleteError("");
  }

  function handleAddTeacherContact(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    const cleanName = sanitizeText(teacherContactName, 60).trim();
    const cleanMobile = teacherContactMobile.replace(/[^\d+\s-]/g, "").trim();

    if (cleanName.length < 2) {
      return notify("Enter the teacher's name.");
    }
    if (cleanMobile.replace(/\D/g, "").length < 7) {
      return notify("Enter a valid contact mobile number.");
    }

    const record = {
      id: `tch-${Date.now()}`,
      name: cleanName,
      subject: teacherContactSubject,
      mobile: cleanMobile.slice(0, 20),
      note: sanitizeText(teacherContactNote, 120).trim(),
    };

    updateConfig(
      (prev) => ({
        ...prev,
        teachers: [...(prev.teachers || []), record],
      }),
      ["teachers"],
    );

    setTeacherContactName("");
    setTeacherContactMobile("");
    setTeacherContactNote("");
    notify(`Added ${record.name} to Teacher Corner.`);
  }

  function handleDeleteTeacherContact(id) {
    if (!ensureUnlocked()) return;
    updateConfig(
      (prev) => ({
        ...prev,
        teachers: (prev.teachers || []).filter((t) => t.id !== id),
      }),
      ["teachers"],
    );
    notify("Removed teacher contact from cloud.");
  }

  async function handleSendTeacherChat(e) {
    e.preventDefault();
    if (submitting || !ensureUnlocked()) return;
    if (!chatText.trim() && chatFiles.length === 0) return;
    const mediaErr = validateMediaFiles(chatFiles);
    if (mediaErr) {
      return notify(mediaErr);
    }
    setSubmitting(true);
    try {
      const cloudFiles = await prepareFilesForCloud(chatFiles);
      const msg = {
        authorName: `${sanitizeText(teacherName, 50).trim() || "Teacher"} (Teacher)`,
        authorRoll: "T",
        authorClass: classLabel,
        isTeacher: true,
        text: sanitizeText(chatText, 1000).trim(),
        files: cloudFiles,
        time: Date.now(),
      };
      await createItem("chat", msg);
      setChatText("");
      setChatFiles([]);
      notify("Message sent to student chat.");
    } catch {
      notify("Could not send chat message.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteChat(id) {
    if (!ensureUnlocked()) return;
    try {
      await removeItem("chat", id);
      notify("Chat message deleted from cloud.");
    } catch {
      notify("Could not delete chat message.");
    }
  }

  async function handleUpdatePassword(e) {
    e.preventDefault();
    if (!ensureUnlocked()) return;
    if (newPassword.trim().length < 4) {
      return notify("Password must be at least 4 characters.");
    }
    await saveTeacherPassword(newPassword.trim());
    setNewPassword("");
    notify("Teacher password updated and synced to cloud.");
  }

  function toggleWipeTarget(key) {
    setWipeFormError("");
    setSelectedWipeKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  }

  async function handleValidateBulkWipeForm(e) {
    e.preventDefault();
    if (!ensureUnlocked() || wipingNow) return;
    setWipeFormError("");

    if (selectedWipeKeys.length === 0) {
      return setWipeFormError("Select at least one data category to clear.");
    }

    for (const key of selectedWipeKeys) {
      const target = WIPE_TARGETS.find((t) => t.key === key);
      const typed = (wipePhraseInputs[key] || "").trim();
      if (target && typed !== target.phrase) {
        return setWipeFormError(
          `For "${target.label}", write exact text: ${target.phrase}`,
        );
      }
    }

    const latestHash = await fetchSharedCloudPasscodeHash().catch(() => "");
    const auth = getTeacherAuth();
    const activeHash = latestHash || auth?.passwordHash;
    if (!activeHash) {
      return setWipeFormError("No teacher password is set.");
    }

    if (!wipePasswordOne || !wipePasswordTwo) {
      return setWipeFormError("Enter your teacher password in both boxes.");
    }

    if (wipePasswordOne !== wipePasswordTwo) {
      return setWipeFormError("The two teacher password entries do not match.");
    }

    const validPass = await verifySecret(wipePasswordOne, activeHash);
    if (!validPass) {
      return setWipeFormError("Teacher password is incorrect.");
    }

    setFinalDeleteWord("");
    setFinalWipeError("");
    setShowFinalWipeWarning(true);
  }

  async function handleExecuteBulkWipe(e) {
    e.preventDefault();
    if (!ensureUnlocked() || wipingNow) return;

    if (finalDeleteWord.trim() !== "DELETE") {
      return setFinalWipeError('Type "DELETE" in capital letters to proceed.');
    }

    const latestHash = await fetchSharedCloudPasscodeHash().catch(() => "");
    const auth = getTeacherAuth();
    const activeHash = latestHash || auth?.passwordHash;
    const validPass = activeHash
      ? await verifySecret(wipePasswordOne, activeHash)
      : false;
    if (!validPass || wipePasswordOne !== wipePasswordTwo) {
      setShowFinalWipeWarning(false);
      return setWipeFormError("Teacher password verification failed.");
    }

    setWipingNow(true);
    setFinalWipeError("");

    try {
      if (selectedWipeKeys.includes("chat")) {
        for (const msg of chatMessages) {
          if (msg?.id) {
            await removeItem("chat", msg.id);
          }
        }
      }

      if (selectedWipeKeys.includes("posts")) {
        for (const entry of entries) {
          if (entry?.id) {
            await removeItem("entries", entry.id);
          }
        }
      }

      const configPatch = {};
      if (selectedWipeKeys.includes("accounts")) {
        configPatch.students = [];
        try {
          localStorage.removeItem(PROFILE_KEY);
          localStorage.removeItem(STUDENT_SESSION_KEY);
          sessionStorage.removeItem(STUDENT_SESSION_KEY);
        } catch {}
      }
      if (selectedWipeKeys.includes("teachers")) {
        configPatch.teachers = [];
      }
      if (selectedWipeKeys.includes("holidays")) {
        configPatch.holidays = [];
      }
      if (selectedWipeKeys.includes("subjects")) {
        configPatch.subjects = [];
      }

      if (Object.keys(configPatch).length > 0) {
        const nextCfg = normalizeConfig({ ...config, ...configPatch });
        writeLocalConfig(nextCfg);
        setConfig(nextCfg);
        await saveSettingsDoc(configPatch, "class9b");
      }

      setShowFinalWipeWarning(false);
      setSelectedWipeKeys([]);
      setWipePhraseInputs({});
      setWipePasswordOne("");
      setWipePasswordTwo("");
      setFinalDeleteWord("");
      notify("Selected class data has been removed from cloud.");
    } catch {
      setFinalWipeError(
        "Some items could not be removed. Check your network connection and try again.",
      );
    } finally {
      setWipingNow(false);
    }
  }

  return (
    <div className="teacher-shell">
      <header className="teacher-topbar">
        <div>
          <span className="teacher-badge">TEACHER DASHBOARD</span>
          <h1>{classLabel} Controls</h1>
        </div>
        <div className="teacher-header-actions">
          <span className="teacher-turn-pill">
            {turnInfo.isHoliday
              ? turnInfo.isWeekend
                ? "Today: Weekend Holiday (No Turn)"
                : "Today: Holiday (No Turn)"
              : `Today's Turn: Roll ${String(turnInfo.turnRoll).padStart(2, "0")}`}
          </span>
          {onOpenStudentBoard && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onOpenStudentBoard}
            >
              Student Board
            </button>
          )}
          {onLockTeacherMode && (
            <button
              type="button"
              className="teacher-danger-btn"
              onClick={() => {
                setTeacherUnlocked(false);
                onLockTeacherMode();
              }}
            >
              Lock &amp; Exit
            </button>
          )}
        </div>
      </header>

      <nav className="teacher-tabs" aria-label="Teacher sections">
        <button
          type="button"
          className={activeTab === "subjects" ? "active" : ""}
          onClick={() => setActiveTab("subjects")}
        >
          Class &amp; Subjects ({teacherSubjects.length})
        </button>
        <button
          type="button"
          className={activeTab === "posts" ? "active" : ""}
          onClick={() => setActiveTab("posts")}
        >
          Posts ({entries.length})
        </button>
        <button
          type="button"
          className={activeTab === "turns" ? "active" : ""}
          onClick={() => setActiveTab("turns")}
        >
          Turns &amp; Holidays
        </button>
        <button
          type="button"
          className={activeTab === "students" ? "active" : ""}
          onClick={() => setActiveTab("students")}
        >
          Student Accounts ({(config.students || []).length})
        </button>
        <button
          type="button"
          className={activeTab === "corner" ? "active" : ""}
          onClick={() => setActiveTab("corner")}
        >
          Teacher Corner ({(config.teachers || []).length})
        </button>
        <button
          type="button"
          className={activeTab === "chat" ? "active" : ""}
          onClick={() => setActiveTab("chat")}
        >
          Group Chat ({chatMessages.length})
        </button>
        <button
          type="button"
          className={activeTab === "security" ? "active" : ""}
          onClick={() => setActiveTab("security")}
        >
          Password
        </button>
        <button
          type="button"
          className={activeTab === "clear-data" ? "active" : ""}
          onClick={() => setActiveTab("clear-data")}
        >
          Clear Data
        </button>
      </nav>

      <main className="teacher-main">
        {activeTab === "subjects" && (
          <div className="teacher-grid-two">
            <section className="teacher-card">
              <h2>Change Class &amp; Section</h2>
              <p className="teacher-muted">
                Update the active class and section when teacher assignments
                change each year.
              </p>
              <form
                onSubmit={handleSaveClassAndSection}
                className="teacher-form"
                style={{ marginBottom: 20 }}
              >
                <div className="teacher-row-two">
                  <label>
                    Class
                    <input
                      value={classNameInput}
                      onChange={(e) => setClassNameInput(e.target.value)}
                      placeholder="e.g. Class 9, Class 10"
                      maxLength={40}
                      required
                    />
                  </label>
                  <label>
                    Section
                    <input
                      value={sectionNameInput}
                      onChange={(e) => setSectionNameInput(e.target.value)}
                      placeholder="e.g. A, B, C"
                      maxLength={20}
                    />
                  </label>
                </div>
                <button type="submit" className="teacher-primary-btn">
                  Save Class &amp; Section
                </button>
              </form>

              <h2>Add Subject</h2>
              <p className="teacher-muted">
                Only teachers can add or remove subjects. New subjects are saved
                to cloud class settings.
              </p>
              <form onSubmit={handleAddSubject} className="teacher-form">
                <label>
                  Subject name
                  <input
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    placeholder="e.g. Sanskrit, Physical Education"
                    maxLength={40}
                  />
                </label>
                <button type="submit" className="teacher-primary-btn">
                  Add Subject
                </button>
              </form>
            </section>

            <section className="teacher-card">
              <h2>Class Subjects ({teacherSubjects.length})</h2>
              <div className="teacher-post-list">
                {teacherSubjects.map((item) => (
                  <div key={item} className="teacher-post-item">
                    <strong>{item}</strong>
                    <button
                      type="button"
                      className="teacher-danger-btn"
                      onClick={() => handleRemoveSubject(item)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === "posts" && (
          <div className="teacher-grid-two">
            <section className="teacher-card">
              <h2>Send Work or Notice</h2>
              <form onSubmit={handleSendWork} className="teacher-form">
                <div className="teacher-row-two">
                  <label>
                    Teacher name
                    <input
                      value={teacherName}
                      onChange={(e) => setTeacherName(e.target.value)}
                    />
                  </label>
                  <label>
                    Subject
                    <select
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                    >
                      {(teacherSubjects.length > 0
                        ? teacherSubjects
                        : ["General"]
                      ).map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  Category
                  <select
                    value={postType}
                    onChange={(e) => setPostType(e.target.value)}
                  >
                    <option value="work">Classwork</option>
                    <option value="doubt">Question / Doubt</option>
                  </select>
                </label>
                <label>
                  Title
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Title"
                  />
                </label>
                <label>
                  Details
                  <textarea
                    rows="3"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Instructions or notes"
                  />
                </label>
                <input
                  ref={postFileRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = [...(e.target.files || [])];
                    const mediaErr = validateMediaFiles(files);
                    if (mediaErr) notify(mediaErr);
                    const valid = files.filter(
                      (f) =>
                        (f.type.startsWith("image/") ||
                          f.type.startsWith("video/")) &&
                        Number(f.size || 0) <= MAX_SINGLE_FILE_BYTES,
                    );
                    setPostFiles((prev) => [...prev, ...valid].slice(0, 5));
                    e.target.value = "";
                  }}
                />
                <div className="teacher-attach-row">
                  <button
                    type="button"
                    className="teacher-secondary-btn"
                    onClick={() => postFileRef.current?.click()}
                  >
                    Attach files ({postFiles.length}/5)
                  </button>
                  <button
                    type="submit"
                    className="teacher-primary-btn"
                    disabled={submitting}
                  >
                    {submitting ? "Publishing..." : "Publish Post"}
                  </button>
                </div>
              </form>
            </section>

            <section className="teacher-card">
              <h2>Manage Board Posts</h2>
              <div className="teacher-post-list">
                {entries.map((item) => (
                  <div key={item.id} className="teacher-post-item">
                    <div>
                      <strong>{item.title}</strong>
                      <div className="teacher-muted">
                        {item.subject} · {item.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="teacher-danger-btn"
                      onClick={() => handleDeleteEntry(item.id)}
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === "turns" && (
          <div className="teacher-grid-two">
            <section className="teacher-card">
              <h2>Turn Continuation &amp; Class Size</h2>
              <p className="teacher-muted">
                Every Saturday and Sunday is automatically a holiday with no
                turn. When you set a roll number here, future school days
                continue sequentially from that roll after weekends and
                holidays.
              </p>
              <div className="teacher-inline-form">
                <label>
                  Start turn from roll (1–{config.totalStudents})
                  <input
                    type="number"
                    min="1"
                    max={config.totalStudents}
                    value={customTurn}
                    onChange={(e) => setCustomTurn(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="teacher-primary-btn"
                  onClick={handleSetTurnFromNow}
                >
                  Apply Roll
                </button>
                {config.turnAnchor && (
                  <button
                    type="button"
                    className="teacher-secondary-btn"
                    onClick={handleClearTurnAnchor}
                  >
                    Reset
                  </button>
                )}
              </div>

              <form
                onSubmit={handleSaveClassSize}
                className="teacher-inline-form"
                style={{ marginTop: 14 }}
              >
                <label>
                  Total students
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={totalStudentsInput}
                    onChange={(e) => setTotalStudentsInput(e.target.value)}
                  />
                </label>
                <button type="submit" className="teacher-secondary-btn">
                  Save Size
                </button>
              </form>
            </section>

            <section className="teacher-card">
              <h2>Holiday Date Ranges (Sat &amp; Sun Always Holidays)</h2>
              <form onSubmit={handleAddHolidayRange} className="teacher-form">
                <label>
                  Holiday / break name
                  <input
                    value={holidayTitle}
                    onChange={(e) => setHolidayTitle(e.target.value)}
                    placeholder="e.g. Winter Break"
                  />
                </label>
                <div className="teacher-row-two">
                  <label>
                    Start date
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStartDate(val);
                        if (endDate < val) setEndDate(val);
                      }}
                    />
                  </label>
                  <label>
                    End date
                    <input
                      type="date"
                      min={startDate}
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  Note
                  <input
                    value={holidayNote}
                    onChange={(e) => setHolidayNote(e.target.value)}
                  />
                </label>
                <button type="submit" className="teacher-primary-btn">
                  Add Holiday Range
                </button>
              </form>

              <div className="teacher-holiday-list" style={{ marginTop: 14 }}>
                <div className="teacher-holiday-row">
                  <span>
                    <strong>Saturdays &amp; Sundays</strong> (Weekly holiday ·
                    No turn)
                  </span>
                </div>
                {(config.holidays || []).map((h, idx) => (
                  <div
                    key={`${h.title}-${formatHolidayRange(h)}-${idx}`}
                    className="teacher-holiday-row"
                  >
                    <span>
                      <strong>{h.title}</strong> ({formatHolidayRange(h)})
                    </span>
                    <button
                      type="button"
                      className="teacher-danger-btn"
                      onClick={() =>
                        updateConfig(
                          (prev) => ({
                            ...prev,
                            holidays: prev.holidays.filter((_, i) => i !== idx),
                          }),
                          ["holidays"],
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === "students" && (
          <div className="teacher-grid-two">
            <section className="teacher-card">
              <h2>Create / Edit Student Account</h2>
              <p className="teacher-muted">
                Only students registered here with their password can sign in to
                their student profile on a device. Passwords are stored as
                salted SHA-256 hashes.
              </p>
              <form
                onSubmit={handleSaveStudentAccount}
                className="teacher-form"
              >
                <div className="teacher-row-two">
                  <label>
                    Roll number
                    <input
                      type="number"
                      min="1"
                      max={config.totalStudents}
                      value={studentRoll}
                      onChange={(e) => setStudentRoll(e.target.value)}
                    />
                  </label>
                  <label>
                    Student name
                    <input
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="Full name"
                    />
                  </label>
                </div>
                <label>
                  Student password (at least 4 characters; leave blank to keep
                  existing)
                  <input
                    type="password"
                    value={studentPassword}
                    onChange={(e) => setStudentPassword(e.target.value)}
                    placeholder="Set or update student login password"
                  />
                </label>
                <label>
                  Alternate mobile number (optional)
                  <input
                    value={studentAltMobile}
                    onChange={(e) => setStudentAltMobile(e.target.value)}
                    placeholder="Alternate mobile"
                  />
                </label>
                <button type="submit" className="teacher-primary-btn">
                  Save Student Account
                </button>
              </form>
            </section>

            <section className="teacher-card">
              <h2>Registered Students ({(config.students || []).length})</h2>
              <div className="teacher-student-list">
                {(config.students || []).map((st) => (
                  <div key={st.roll} className="teacher-student-row">
                    <div>
                      <strong>
                        Roll {String(st.roll).padStart(2, "0")} · {st.name} (
                        {st.class || classLabel})
                      </strong>
                      <div className="teacher-muted">
                        Password set: {st.passwordHash ? "Yes" : "No"}
                        {st.alternateMobile
                          ? ` · Alt: ${st.alternateMobile}`
                          : ""}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="teacher-secondary-btn"
                        onClick={() => setStudentRoll(String(st.roll))}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="teacher-danger-btn"
                        onClick={() => handleRequestDeleteStudent(st)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === "corner" && (
          <div className="teacher-grid-two">
            <section className="teacher-card">
              <h2>Add Teacher to Teacher Corner</h2>
              <p className="teacher-muted">
                Only the teacher can add or remove teacher contact details here.
                Students can view these contacts after signing in.
              </p>
              <form onSubmit={handleAddTeacherContact} className="teacher-form">
                <label>
                  Teacher name
                  <input
                    value={teacherContactName}
                    onChange={(e) => setTeacherContactName(e.target.value)}
                    placeholder="e.g. Mrs. Kavita Nair"
                    required
                  />
                </label>

                <label>
                  Subject
                  <select
                    value={teacherContactSubject}
                    onChange={(e) => setTeacherContactSubject(e.target.value)}
                  >
                    {(teacherSubjects.length > 0
                      ? teacherSubjects
                      : ["General"]
                    ).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>

                <label>
                  Contact mobile number
                  <input
                    value={teacherContactMobile}
                    onChange={(e) => setTeacherContactMobile(e.target.value)}
                    placeholder="e.g. 9876543210"
                    required
                  />
                </label>

                <label>
                  Office / availability note (optional)
                  <input
                    value={teacherContactNote}
                    onChange={(e) => setTeacherContactNote(e.target.value)}
                    placeholder="e.g. Available 4 PM - 5 PM for doubts"
                  />
                </label>

                <button type="submit" className="teacher-primary-btn">
                  Add to Teacher Corner
                </button>
              </form>
            </section>

            <section className="teacher-card">
              <h2>
                {classLabel} Teacher Directory ({(config.teachers || []).length}
                )
              </h2>
              <div className="teacher-student-list">
                {(config.teachers || []).length === 0 ? (
                  <p className="teacher-muted">No teachers added yet.</p>
                ) : (
                  (config.teachers || []).map((tch) => (
                    <div key={tch.id} className="teacher-student-row">
                      <div>
                        <strong>
                          {tch.name} · {tch.subject}
                        </strong>
                        <div className="teacher-muted">
                          Mobile: {tch.mobile}
                        </div>
                        {tch.note && (
                          <div className="teacher-muted">{tch.note}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="teacher-danger-btn"
                        onClick={() => handleDeleteTeacherContact(tch.id)}
                      >
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === "chat" && (
          <section className="teacher-card">
            <h2>{classLabel} Group Chat (Teacher Moderation)</h2>
            <form
              onSubmit={handleSendTeacherChat}
              className="teacher-form"
              style={{ marginBottom: 16 }}
            >
              <textarea
                rows="2"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="Send a message to the student chat group..."
              />
              <input
                ref={chatFileRef}
                type="file"
                accept="image/*,video/*"
                multiple
                hidden
                onChange={(e) => {
                  const files = [...(e.target.files || [])];
                  const mediaErr = validateMediaFiles(files);
                  if (mediaErr) notify(mediaErr);
                  const valid = files.filter(
                    (f) =>
                      (f.type.startsWith("image/") ||
                        f.type.startsWith("video/")) &&
                      Number(f.size || 0) <= MAX_SINGLE_FILE_BYTES,
                  );
                  setChatFiles((prev) => [...prev, ...valid].slice(0, 5));
                  e.target.value = "";
                }}
              />
              <div className="teacher-attach-row">
                <button
                  type="button"
                  className="teacher-secondary-btn"
                  onClick={() => chatFileRef.current?.click()}
                >
                  Attach files ({chatFiles.length}/5)
                </button>
                <button
                  type="submit"
                  className="teacher-primary-btn"
                  disabled={submitting}
                >
                  {submitting ? "Sending..." : "Send to Chat"}
                </button>
              </div>
            </form>

            <div className="teacher-post-list">
              {chatMessages.map((msg) => (
                <div key={msg.id} className="teacher-post-item">
                  <div>
                    <strong>{msg.authorName}</strong>
                    <div className="teacher-muted">{msg.text}</div>
                  </div>
                  <button
                    type="button"
                    className="teacher-danger-btn"
                    onClick={() => handleDeleteChat(msg.id)}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {activeTab === "security" && (
          <section className="teacher-card" style={{ maxWidth: 480 }}>
            <h2>Change Teacher Password</h2>
            <p className="teacher-muted">
              Update the password required to access the Teacher Dashboard
              across devices.
            </p>
            <form onSubmit={handleUpdatePassword} className="teacher-form">
              <label>
                New password
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 4 characters"
                />
              </label>
              <button type="submit" className="teacher-primary-btn">
                Update Password
              </button>
            </form>
          </section>
        )}

        {activeTab === "clear-data" && (
          <section className="teacher-card" style={{ maxWidth: 760 }}>
            <h2>Multi-Select Clear Class Data</h2>
            <p className="teacher-muted">
              Select the data categories you want to clear. For every selected
              item, type its exact confirmation phrase, then enter your teacher
              password twice. When you click Submit, a final warning will ask
              you to type DELETE.
            </p>

            <form
              onSubmit={handleValidateBulkWipeForm}
              className="teacher-form"
            >
              <div className="teacher-post-list">
                {WIPE_TARGETS.map((item) => {
                  const checked = selectedWipeKeys.includes(item.key);
                  return (
                    <div
                      key={item.key}
                      className="teacher-post-item"
                      style={{ flexDirection: "column", alignItems: "stretch" }}
                    >
                      <label
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 10,
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleWipeTarget(item.key)}
                        />
                        <div>
                          <strong>{item.label}</strong>
                          <div className="teacher-muted">
                            {item.description}
                          </div>
                        </div>
                      </label>

                      {checked && (
                        <label style={{ marginTop: 10 }}>
                          Write exact text: <strong>{item.phrase}</strong>
                          <input
                            value={wipePhraseInputs[item.key] || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWipeFormError("");
                              setWipePhraseInputs((prev) => ({
                                ...prev,
                                [item.key]: val,
                              }));
                            }}
                            placeholder={item.phrase}
                            required
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="teacher-row-two" style={{ marginTop: 14 }}>
                <label>
                  Teacher password (1st entry)
                  <input
                    type="password"
                    value={wipePasswordOne}
                    onChange={(e) => {
                      setWipeFormError("");
                      setWipePasswordOne(e.target.value);
                    }}
                    placeholder="Enter teacher password"
                    required
                  />
                </label>

                <label>
                  Teacher password (2nd entry)
                  <input
                    type="password"
                    value={wipePasswordTwo}
                    onChange={(e) => {
                      setWipeFormError("");
                      setWipePasswordTwo(e.target.value);
                    }}
                    placeholder="Re-enter teacher password"
                    required
                  />
                </label>
              </div>

              {wipeFormError && (
                <div className="form-error" role="alert">
                  {wipeFormError}
                </div>
              )}

              <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                <button
                  type="submit"
                  className="teacher-danger-btn"
                  disabled={wipingNow}
                >
                  Submit &amp; Review Final Warning
                </button>
                <button
                  type="button"
                  className="teacher-secondary-btn"
                  disabled={wipingNow}
                  onClick={() => {
                    setSelectedWipeKeys([]);
                    setWipePhraseInputs({});
                    setWipePasswordOne("");
                    setWipePasswordTwo("");
                    setWipeFormError("");
                  }}
                >
                  Reset Selection
                </button>
              </div>
            </form>
          </section>
        )}
      </main>

      {showFinalWipeWarning && (
        <div className="modal-backdrop">
          <form className="profile-modal" onSubmit={handleExecuteBulkWipe}>
            <span className="eyebrow">FINAL WARNING — CANNOT BE UNDONE</span>
            <h2>Permanently remove selected data?</h2>
            <p>
              You are about to permanently remove:{" "}
              <strong>
                {WIPE_TARGETS.filter((t) => selectedWipeKeys.includes(t.key))
                  .map((t) => t.label)
                  .join(", ")}
              </strong>
              . Type <strong>DELETE</strong> below and click Confirm Removal.
            </p>

            <label>
              Type DELETE to confirm
              <input
                value={finalDeleteWord}
                onChange={(e) => {
                  setFinalWipeError("");
                  setFinalDeleteWord(e.target.value);
                }}
                placeholder="DELETE"
                required
              />
            </label>

            {finalWipeError && (
              <div className="form-error" role="alert">
                {finalWipeError}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
              <button
                type="submit"
                className="teacher-danger-btn"
                disabled={wipingNow}
              >
                {wipingNow ? "Removing..." : "Confirm Removal"}
              </button>
              <button
                type="button"
                className="teacher-secondary-btn"
                disabled={wipingNow}
                onClick={() => {
                  setShowFinalWipeWarning(false);
                  setFinalDeleteWord("");
                  setFinalWipeError("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingDeleteStudent && (
        <div className="modal-backdrop">
          <form className="profile-modal" onSubmit={handleConfirmDeleteStudent}>
            <span className="eyebrow">CONFIRM ACCOUNT REMOVAL</span>
            <h2>
              Delete Roll {String(pendingDeleteStudent.roll).padStart(2, "0")} ·{" "}
              {pendingDeleteStudent.name}?
            </h2>
            <p>
              This removes the student account from the class roster. Type
              DELETE THIS ACCOUNT and enter the teacher passcode to confirm.
            </p>

            <label>
              Type DELETE THIS ACCOUNT
              <input
                value={deletePhraseInput}
                onChange={(e) => setDeletePhraseInput(e.target.value)}
                placeholder="DELETE THIS ACCOUNT"
                required
              />
            </label>

            <label>
              Teacher passcode
              <input
                type="password"
                value={deletePasscodeInput}
                onChange={(e) => setDeletePasscodeInput(e.target.value)}
                placeholder="Enter teacher passcode"
                required
              />
            </label>

            {deleteError && (
              <div className="form-error" role="alert">
                {deleteError}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
              <button type="submit" className="teacher-danger-btn">
                Confirm Delete
              </button>
              <button
                type="button"
                className="teacher-secondary-btn"
                onClick={() => {
                  setPendingDeleteStudent(null);
                  setDeletePhraseInput("");
                  setDeletePasscodeInput("");
                  setDeleteError("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="teacher-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
