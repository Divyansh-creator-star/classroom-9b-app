import React, { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useTheme } from "../hooks/useTheme";
import {
  subscribeCollection,
  saveSettingsDoc,
  createItem,
  deleteItem,
} from "../lib/cloudDb";
import "../styles/teacher-dashboard.css";

const CONFIG_KEY = "class9b-config";
const TEACHER_UNLOCK_KEY = "class9b-teacher-unlocked";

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

export function lockTeacherAccess() {
  try {
    sessionStorage.removeItem(TEACHER_UNLOCK_KEY);
    localStorage.removeItem(TEACHER_UNLOCK_KEY);
  } catch {}
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_UNLOCK_KEY, "1");
    } else {
      lockTeacherAccess();
    }
  } catch {}
}

export function isTeacherUnlocked() {
  try {
    return sessionStorage.getItem(TEACHER_UNLOCK_KEY) === "1";
  } catch {
    return false;
  }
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

async function hashSecretWithSalt(secret) {
  const clean = String(secret || "").trim();
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const salt = Array.from(bytes)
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

function sanitizeText(value, maxLen = 400) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLen);
}

function sanitizeSubjectName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

function toIsoDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIsoDate(isoStr) {
  if (!isoStr || typeof isoStr !== "string") return null;
  const parts = isoStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function isHolidayDate(dateObj, holidays = []) {
  const dayOfWeek = dateObj.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) return true;

  const iso = toIsoDate(dateObj);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth();
  const day = dateObj.getDate();

  return (holidays || []).some((h) => {
    if (h?.startDate) {
      const start = sanitizeText(h.startDate, 10);
      const end = sanitizeText(h.endDate || h.startDate, 10);
      return iso >= start && iso <= end;
    }
    if (h?.date) {
      return sanitizeText(h.date, 10) === iso;
    }
    const hMonth = Number(h?.month);
    const hDay = Number(h?.day);
    const hYear = h?.year ? Number(h.year) : year;
    return hYear === year && hMonth === month && hDay === day;
  });
}

export function computeTurnInfo(config, targetDate = new Date()) {
  const totalStudents = Math.max(1, Number(config?.totalStudents) || 40);
  const holidays = Array.isArray(config?.holidays) ? config.holidays : [];
  const cleanTarget = new Date(
    targetDate.getFullYear(),
    targetDate.getMonth(),
    targetDate.getDate(),
  );

  if (isHolidayDate(cleanTarget, holidays)) {
    return {
      isHoliday: true,
      turnRoll: null,
      schoolDayIndex: null,
    };
  }

  const anchorRoll = Math.min(
    totalStudents,
    Math.max(1, Number(config?.turnAnchor?.roll) || 1),
  );
  const anchorDate =
    parseIsoDate(config?.turnAnchor?.date) ||
    new Date(cleanTarget.getFullYear(), 0, 1);

  let deltaSchoolDays = 0;
  if (cleanTarget.getTime() !== anchorDate.getTime()) {
    const forward = cleanTarget.getTime() > anchorDate.getTime();
    const cursor = new Date(anchorDate);
    while (
      forward
        ? cursor.getTime() < cleanTarget.getTime()
        : cursor.getTime() > cleanTarget.getTime()
    ) {
      cursor.setDate(cursor.getDate() + (forward ? 1 : -1));
      if (!isHolidayDate(cursor, holidays)) {
        deltaSchoolDays += forward ? 1 : -1;
      }
    }
  }

  const zeroBased =
    ((((anchorRoll - 1 + deltaSchoolDays) % totalStudents) + totalStudents) %
      totalStudents);
  return {
    isHoliday: false,
    turnRoll: zeroBased + 1,
    schoolDayIndex: deltaSchoolDays + 1,
  };
}

function normalizeConfig(saved) {
  const hasSubjectsArray = Array.isArray(saved?.subjects);
  const parsedSubjects = hasSubjectsArray
    ? Array.from(
        new Set(
          saved.subjects.map((s) => sanitizeSubjectName(s)).filter(Boolean),
        ),
      )
    : DEFAULT_SUBJECTS;

  const total = Number(saved?.totalStudents);
  const safeTotal =
    Number.isFinite(total) && total >= 1 && total <= 200
      ? Math.floor(total)
      : 40;

  const rawClass = sanitizeText(saved?.className, 40).trim() || "Class 9";
  const rawSection = sanitizeText(saved?.sectionName, 20).trim();
  const cleanClass =
    rawSection &&
    rawClass.toLowerCase().endsWith(` ${rawSection.toLowerCase()}`)
      ? rawClass.slice(0, -rawSection.length).trim() || "Class 9"
      : rawClass;

  const cleanStudents = Array.isArray(saved?.students)
    ? saved.students
        .map((st) => ({
          id: sanitizeText(st?.id, 40) || `stu-${Number(st?.roll) || 0}`,
          roll: Number(st?.roll) || 0,
          class: sanitizeText(st?.class, 40) || cleanClass,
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
    className: cleanClass,
    sectionName: rawSection,
    totalStudents: safeTotal,
    turnAnchor: saved?.turnAnchor || null,
    subjects: parsedSubjects,
    holidays: Array.isArray(saved?.holidays)
      ? saved.holidays
      : DEFAULT_HOLIDAYS,
    students: cleanStudents,
    teachers: Array.isArray(saved?.teachers) ? saved.teachers : [],
    teacherPasscodeHash:
      typeof saved?.teacherPasscodeHash === "string"
        ? saved.teacherPasscodeHash
        : typeof saved?.teacherPasscode === "string"
          ? saved.teacherPasscode
          : "",
  };
}

function formatClassLabel(cfg) {
  const cls = sanitizeText(cfg?.className, 40).trim() || "Class 9";
  const sec = sanitizeText(cfg?.sectionName, 20).trim();
  if (!sec) return cls;
  if (cls.toLowerCase().endsWith(` ${sec.toLowerCase()}`)) return cls;
  return `${cls} ${sec}`;
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return normalizeConfig({});
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return normalizeConfig({});
  }
}

function saveConfigLocal(cfg) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

function ConfirmActionButton({
  label = "Remove",
  confirmLabel = "Confirm?",
  onConfirm,
  className = "teacher-danger-btn",
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  if (!armed) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => setArmed(true)}
      >
        {label}
      </button>
    );
  }

  return (
    <span className="confirm-action-group">
      <button
        type="button"
        className={className}
        onClick={() => {
          setArmed(false);
          onConfirm?.();
        }}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        className="text-button"
        onClick={() => setArmed(false)}
      >
        Cancel
      </button>
    </span>
  );
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (verifying) return;
    setVerifying(true);
    setError("");

    try {
      const cfg = loadConfig();
      const storedHash = cfg.teacherPasscodeHash || "";
      if (!storedHash) {
        setError(
          "Teacher access is not configured yet. Contact your teacher.",
        );
        return;
      }

      const ok = await verifySecret(passcode, storedHash);
      if (!ok) {
        setError("Incorrect teacher passcode.");
        return;
      }

      setTeacherUnlocked(true);
      onUnlocked?.();
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="teacher-gate-wrap">
      <form className="teacher-gate-card rgb-border" onSubmit={handleSubmit}>
        <span className="eyebrow">TEACHER ACCESS</span>
        <h2 className="rgb-text">Unlock Teacher Dashboard</h2>
        <p>Enter your teacher passcode to manage the class.</p>

        <label className="teacher-field">
          <span>Teacher passcode</span>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Enter teacher passcode"
            autoFocus
            required
          />
        </label>

        {error && (
          <div className="teacher-error" role="alert">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="primary-button rgb-pill teacher-submit"
          disabled={verifying}
        >
          {verifying ? "Verifying..." : "Unlock dashboard"}
        </button>

        {onCancel && (
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={() => {
              lockTeacherAccess();
              onCancel();
            }}
          >
            Go to student dashboard
          </button>
        )}
      </form>
    </div>
  );
}

export default function TeacherDashboard({ onOpenStudentBoard }) {
  const { theme, toggleTheme } = useTheme();
  const [config, setConfig] = useState(loadConfig);
  const [entries, setEntries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [tab, setTab] = useState("overview");
  const [statusMsg, setStatusMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const [classNameInput, setClassNameInput] = useState(config.className);
  const [sectionNameInput, setSectionNameInput] = useState(config.sectionName);
  const [totalStudentsInput, setTotalStudentsInput] = useState(
    String(config.totalStudents),
  );
  const [turnRollInput, setTurnRollInput] = useState(() => {
    const info = computeTurnInfo(config, new Date());
    return String(info.turnRoll || 1);
  });

  const [studentRoll, setStudentRoll] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentPassword, setStudentPassword] = useState("");
  const [studentAltMobile, setStudentAltMobile] = useState("");

  const [teacherName, setTeacherName] = useState("");
  const [teacherSubject, setTeacherSubject] = useState("");
  const [teacherMobile, setTeacherMobile] = useState("");
  const [teacherNote, setTeacherNote] = useState("");

  const [holidayTitle, setHolidayTitle] = useState("");
  const [holidayStart, setHolidayStart] = useState("");
  const [holidayEnd, setHolidayEnd] = useState("");
  const [holidayNote, setHolidayNote] = useState("");

  const [newSubject, setNewSubject] = useState("");
  const [newPasscode, setNewPasscode] = useState("");
  const [confirmPasscode, setConfirmPasscode] = useState("");

  const [noticeSubject, setNoticeSubject] = useState(
    config.subjects[0] || "General",
  );
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeBody, setNoticeBody] = useState("");
  const [chatText, setChatText] = useState("");

  useEffect(() => {
    if (!(config.subjects || []).includes(noticeSubject)) {
      setNoticeSubject(config.subjects?.[0] || "General");
    }
  }, [config.subjects, noticeSubject]);

  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        if (!snap.exists()) return;
        const merged = normalizeConfig({ ...loadConfig(), ...snap.data() });
        saveConfigLocal(merged);
        setConfig(merged);
        setClassNameInput(merged.className);
        setSectionNameInput(merged.sectionName);
        setTotalStudentsInput(String(merged.totalStudents));
      },
      () => {},
    );

    const unsubEntries = subscribeCollection(
      "entries",
      (items) => {
        setEntries([...items].sort((a, b) => (b.time || 0) - (a.time || 0)));
      },
      null,
    );

    const unsubChat = subscribeCollection(
      "chat",
      (msgs) => {
        setChatMessages(
          [...msgs].sort((a, b) => (a.time || 0) - (b.time || 0)),
        );
      },
      "time",
    );

    return () => {
      unsubSettings?.();
      unsubEntries?.();
      unsubChat?.();
    };
  }, []);

  function notify(msg) {
    setStatusMsg(msg);
    setTimeout(() => {
      setStatusMsg((curr) => (curr === msg ? "" : curr));
    }, 3200);
  }

  async function persistConfig(nextRaw) {
    const normalized = normalizeConfig(nextRaw);
    setSaving(true);
    try {
      saveConfigLocal(normalized);
      setConfig(normalized);
      await saveSettingsDoc(normalized, "class9b");
      notify("Saved changes to cloud.");
    } catch {
      notify("Saved locally, check connection for cloud sync.");
    } finally {
      setSaving(false);
    }
  }

  const classLabel = useMemo(() => formatClassLabel(config), [config]);
  const todayTurn = useMemo(() => computeTurnInfo(config, new Date()), [config]);

  async function handleSaveClassSettings(e) {
    e.preventDefault();
    const totalNum = Math.min(
      200,
      Math.max(1, Number(totalStudentsInput) || config.totalStudents),
    );
    const chosenRoll = Math.min(
      totalNum,
      Math.max(1, Number(turnRollInput) || 1),
    );

    await persistConfig({
      ...config,
      className: sanitizeText(classNameInput, 40).trim() || "Class 9",
      sectionName: sanitizeText(sectionNameInput, 20).trim(),
      totalStudents: totalNum,
      turnAnchor: {
        roll: chosenRoll,
        date: toIsoDate(new Date()),
      },
    });
  }

  async function handleAddOrUpdateStudent(e) {
    e.preventDefault();
    const rollNum = Number(studentRoll);
    const cleanName = sanitizeText(studentName, 60).trim();
    if (!rollNum || rollNum < 1 || rollNum > config.totalStudents) {
      return notify(`Roll must be between 1 and ${config.totalStudents}.`);
    }
    if (cleanName.length < 2) {
      return notify("Enter student name.");
    }

    const existing = (config.students || []).find(
      (s) => Number(s.roll) === rollNum,
    );

    let nextPasswordHash = existing?.passwordHash || "";
    if (studentPassword.trim()) {
      if (studentPassword.trim().length < 4) {
        return notify("Student password must be at least 4 characters.");
      }
      nextPasswordHash = await hashSecretWithSalt(studentPassword.trim());
    } else if (!nextPasswordHash) {
      return notify("Enter a password for this new student account.");
    }

    const updatedStudent = {
      id: existing?.id || `stu-${rollNum}`,
      roll: rollNum,
      class: classLabel,
      name: cleanName,
      passwordHash: nextPasswordHash,
      alternateMobile: sanitizeText(studentAltMobile, 15).trim(),
    };

    const nextStudents = [
      ...(config.students || []).filter((s) => Number(s.roll) !== rollNum),
      updatedStudent,
    ].sort((a, b) => Number(a.roll) - Number(b.roll));

    await persistConfig({
      ...config,
      students: nextStudents,
    });

    setStudentRoll("");
    setStudentName("");
    setStudentPassword("");
    setStudentAltMobile("");
  }

  async function handleDeleteStudent(rollToRemove) {
    const nextStudents = (config.students || []).filter(
      (s) => Number(s.roll) !== Number(rollToRemove),
    );
    await persistConfig({ ...config, students: nextStudents });
  }

  async function handleAddTeacher(e) {
    e.preventDefault();
    const cleanName = sanitizeText(teacherName, 60).trim();
    const cleanSubject = sanitizeText(teacherSubject, 50).trim();
    if (!cleanName || !cleanSubject) {
      return notify("Enter teacher name and subject.");
    }

    const nextTeachers = [
      ...(config.teachers || []),
      {
        id: `tch-${Date.now()}`,
        name: cleanName,
        subject: cleanSubject,
        mobile: sanitizeText(teacherMobile, 20).trim(),
        note: sanitizeText(teacherNote, 200).trim(),
      },
    ];

    await persistConfig({ ...config, teachers: nextTeachers });
    setTeacherName("");
    setTeacherSubject("");
    setTeacherMobile("");
    setTeacherNote("");
  }

  async function handleDeleteTeacher(id) {
    const nextTeachers = (config.teachers || []).filter((t) => t.id !== id);
    await persistConfig({ ...config, teachers: nextTeachers });
  }

  async function handleAddHoliday(e) {
    e.preventDefault();
    const cleanTitle = sanitizeText(holidayTitle, 80).trim();
    if (!cleanTitle || !holidayStart) {
      return notify("Enter holiday title and start date.");
    }

    const nextHolidays = [
      ...(config.holidays || []),
      {
        title: cleanTitle,
        startDate: sanitizeText(holidayStart, 10),
        endDate: sanitizeText(holidayEnd || holidayStart, 10),
        note: sanitizeText(holidayNote, 120).trim() || "School holiday",
      },
    ];

    await persistConfig({ ...config, holidays: nextHolidays });
    setHolidayTitle("");
    setHolidayStart("");
    setHolidayEnd("");
    setHolidayNote("");
  }

  async function handleDeleteHoliday(index) {
    const nextHolidays = (config.holidays || []).filter((_, i) => i !== index);
    await persistConfig({ ...config, holidays: nextHolidays });
  }

  async function handleAddSubject(e) {
    e.preventDefault();
    const cleaned = sanitizeSubjectName(newSubject);
    if (!cleaned) return;
    if ((config.subjects || []).includes(cleaned)) {
      return notify("Subject already exists.");
    }
    await persistConfig({
      ...config,
      subjects: [...(config.subjects || []), cleaned],
    });
  
