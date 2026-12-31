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

  const passHash =
    typeof saved?.teacherPasscodeHash === "string" &&
    saved.teacherPasscodeHash.trim()
      ? saved.teacherPasscodeHash.trim()
      : typeof saved?.teacherPasscode === "string" &&
          saved.teacherPasscode.trim()
        ? saved.teacherPasscode.trim()
        : "";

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
    teacherPasscodeHash: passHash,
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
  const [showPasscode, setShowPasscode] = useState(false);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [hasStoredPasscode, setHasStoredPasscode] = useState(() => {
    const initial = loadConfig();
    return Boolean(initial.teacherPasscodeHash);
  });

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        setSyncError("");
        if (!snap.exists()) {
          setHasStoredPasscode(Boolean(loadConfig().teacherPasscodeHash));
          return;
        }
        const current = loadConfig();
        const incoming = snap.data() || {};
        const merged = normalizeConfig({
          ...current,
          ...incoming,
          teacherPasscodeHash:
            (typeof incoming.teacherPasscodeHash === "string" &&
            incoming.teacherPasscodeHash.trim()) ||
            (typeof incoming.teacherPasscode === "string" &&
            incoming.teacherPasscode.trim()) ||
            current.teacherPasscodeHash ||
            "",
        });
        saveConfigLocal(merged);
        setHasStoredPasscode(Boolean(merged.teacherPasscodeHash));
      },
      (err) => {
        setSyncError(
          err?.message || "Could not read settings/class9b from Firebase.",
        );
      },
    );
    return () => unsub?.();
  }, []);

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
          syncError
            ? `Firebase sync error: ${syncError}`
            : "No teacher passcode found in Firebase settings yet. Set one in Teacher Dashboard.",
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
    <div className="modal-backdrop teacher-gate-backdrop">
      <form
        className="profile-modal teacher-gate-modal rgb-border"
        onSubmit={handleSubmit}
      >
        <span className="eyebrow">TEACHER ACCESS</span>
        <h2 className="rgb-text">Unlock Teacher Dashboard</h2>
        <p>
          {syncError
            ? `Firebase issue: ${syncError}`
            : hasStoredPasscode
              ? "Enter your teacher passcode to manage the class."
              : "Checking Firebase settings for a teacher passcode..."}
        </p>

        <label className="form-label">
          Teacher passcode
          <div className="passcode-input-row">
            <input
              type={showPasscode ? "text" : "password"}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter teacher passcode"
              autoFocus
              required
            />
            <button
              type="button"
              className="text-button passcode-toggle-btn"
              onClick={() => setShowPasscode((prev) => !prev)}
            >
              {showPasscode ? "Hide" : "Show"}
            </button>
          </div>
        </label>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="primary-button modal-submit rgb-pill"
          disabled={verifying}
        >
          {verifying ? "Verifying..." : "Unlock dashboard"}
        </button>

        {onCancel && (
          <button
            type="button"
            className="teacher-secondary-btn modal-submit"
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
  const [showNewPasscodes, setShowNewPasscodes] = useState(false);

  const [noticeSubject, setNoticeSubject] = useState(
    config.subjects[0] || "General",
  );
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeBody, setNoticeBody] = useState("");
  const [chatText, setChatText] = useState("");

  useEffect(() => {
    return () => {
      lockTeacherAccess();
    };
  }, []);

  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        if (!snap.exists()) return;
        const current = loadConfig();
        const incoming = snap.data() || {};
        const merged = normalizeConfig({
          ...current,
          ...incoming,
          teacherPasscodeHash:
            (typeof incoming.teacherPasscodeHash === "string" &&
            incoming.teacherPasscodeHash.trim()) ||
            (typeof incoming.teacherPasscode === "string" &&
            incoming.teacherPasscode.trim()) ||
            current.teacherPasscodeHash ||
            "",
        });
        saveConfigLocal(merged);
        setConfig(merged);
        setClassNameInput(merged.className);
        setSectionNameInput(merged.sectionName);
        setTotalStudentsInput(String(merged.totalStudents));
      },
      (err) => {
        setStatusMsg(err?.message || "Could not sync settings with Firebase.");
      },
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
    } catch (err) {
      notify(err?.message || "Saved locally, check connection for cloud sync.");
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
    setNewSubject("");
  }

  async function handleRemoveSubject(subj) {
    await persistConfig({
      ...config,
      subjects: (config.subjects || []).filter((s) => s !== subj),
    });
  }

  async function handleUpdateTeacherPasscode(e) {
    e.preventDefault();
    if (newPasscode.trim().length < 4) {
      return notify("New passcode must be at least 4 characters.");
    }
    if (newPasscode !== confirmPasscode) {
      return notify("Passcodes do not match.");
    }
    const hashed = await hashSecretWithSalt(newPasscode.trim());
    await persistConfig({
      ...config,
      teacherPasscodeHash: hashed,
    });
    setNewPasscode("");
    setConfirmPasscode("");
  }

  async function handlePostNotice(e) {
    e.preventDefault();
    const cleanTitle = sanitizeText(noticeTitle, 100).trim();
    const cleanBody = sanitizeText(noticeBody, 2000).trim();
    if (!cleanTitle || !cleanBody) {
      return notify("Enter notice title and message.");
    }
    try {
      await createItem("entries", {
        type: "work",
        subject: noticeSubject || config.subjects[0] || "General",
        title: cleanTitle,
        body: cleanBody,
        name: "Teacher",
        roll: "T",
        class: classLabel,
        time: Date.now(),
        files: [],
        reactions: {},
        replies: [],
      });
      setNoticeTitle("");
      setNoticeBody("");
      notify("Posted to class board.");
    } catch {
      notify("Could not post notice.");
    }
  }

  async function handleSendTeacherChat(e) {
    e.preventDefault();
    const clean = sanitizeText(chatText, 1000).trim();
    if (!clean) return;
    try {
      await createItem("chat", {
        authorName: "Teacher",
        authorRoll: "T",
        authorClass: classLabel,
        isTeacher: true,
        text: clean,
        files: [],
        reactions: {},
        time: Date.now(),
      });
      setChatText("");
      notify("Sent to group chat.");
    } catch {
      notify("Could not send chat message.");
    }
  }

  async function handleDeleteEntry(id) {
    if (!id) return;
    try {
      await deleteItem("entries", id);
      setEntries((prev) => prev.filter((item) => item.id !== id));
      notify("Post deleted.");
    } catch {
      notify("Could not delete post.");
    }
  }

  async function handleDeleteChatMessage(id) {
    if (!id) return;
    try {
      await deleteItem("chat", id);
      setChatMessages((prev) => prev.filter((m) => m.id !== id));
      notify("Message deleted.");
    } catch {
      notify("Could not delete message.");
    }
  }

  function handleExitToStudentBoard() {
    lockTeacherAccess();
    onOpenStudentBoard?.();
  }

  return (
    <div className="teacher-shell">
      <header className="teacher-topbar">
        <div>
          <span className="eyebrow">TEACHER DASHBOARD · {classLabel}</span>
          <h1 className="rgb-text">Class Management</h1>
        </div>

        <div className="teacher-top-actions">
          <button
            type="button"
            className="text-button rgb-border"
            onClick={toggleTheme}
          >
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>

          {onOpenStudentBoard && (
            <button
              type="button"
              className="primary-button rgb-pill"
              onClick={handleExitToStudentBoard}
            >
              Go to student dashboard
            </button>
          )}
        </div>
      </header>

      {statusMsg && (
        <div className="teacher-banner rgb-border" role="status">
          {statusMsg}
        </div>
      )}

      <nav className="teacher-tabs" aria-label="Teacher sections">
        {[
          ["overview", "Overview"],
          ["students", `Students (${(config.students || []).length})`],
          ["teachers", `Teachers (${(config.teachers || []).length})`],
          ["holidays", `Holidays (${(config.holidays || []).length})`],
          ["posts", `Posts (${entries.length})`],
          ["chat", `Chat (${chatMessages.length})`],
          ["security", "Subjects & Security"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "teacher-tab active rgb-pill" : "teacher-tab"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <main className="teacher-main">
        {tab === "overview" && (
          <div className="teacher-grid">
            <form
              className="teacher-card rgb-border"
              onSubmit={handleSaveClassSettings}
            >
              <h3>Class &amp; Roll Rotation</h3>
              <label className="teacher-field">
                <span>Class name</span>
                <input
                  value={classNameInput}
                  onChange={(e) => setClassNameInput(e.target.value)}
                  placeholder="Class 9"
                />
              </label>
              <label className="teacher-field">
                <span>Section</span>
                <input
                  value={sectionNameInput}
                  onChange={(e) => setSectionNameInput(e.target.value)}
                  placeholder="B"
                />
              </label>
              <label className="teacher-field">
                <span>Total students</span>
                <input
                  type="number"
                  min="1"
                  max="200"
                  value={totalStudentsInput}
                  onChange={(e) => setTotalStudentsInput(e.target.value)}
                />
              </label>
              <label className="teacher-field">
                <span>Today&apos;s turn roll number</span>
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, Number(totalStudentsInput) || 40)}
                  value={turnRollInput}
                  onChange={(e) => setTurnRollInput(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="primary-button rgb-pill"
                disabled={saving}
              >
                {saving ? "Saving..." : "Save class settings"}
              </button>
              <p className="teacher-hint">
                Current status:{" "}
                {todayTurn.isHoliday
                  ? "Holiday today (no turn)"
                  : `Roll no. ${todayTurn.turnRoll}`}
              </p>
            </form>

            <form
              className="teacher-card rgb-border"
              onSubmit={handlePostNotice}
            >
              <h3>Post Class Notice / Work</h3>
              <label className="teacher-field">
                <span>Subject</span>
                <select
                  value={noticeSubject}
                  onChange={(e) => setNoticeSubject(e.target.value)}
                >
                  {(config.subjects || DEFAULT_SUBJECTS).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="teacher-field">
                <span>Title</span>
                <input
                  value={noticeTitle}
                  onChange={(e) => setNoticeTitle(e.target.value)}
                  placeholder="Notice or assignment title"
                />
              </label>
              <label className="teacher-field">
                <span>Details</span>
                <textarea
                  rows="4"
                  value={noticeBody}
                  onChange={(e) => setNoticeBody(e.target.value)}
                  placeholder="Write details for the class..."
                />
              </label>
              <button type="submit" className="primary-button rgb-pill">
                Publish post
              </button>
            </form>
          </div>
        )}

        {tab === "students" && (
          <div className="teacher-grid">
            <form
              className="teacher-card rgb-border"
              onSubmit={handleAddOrUpdateStudent}
            >
              <h3>Add or Update Student Account</h3>
              <label className="teacher-field">
                <span>Roll number</span>
                <input
                  type="number"
                  min="1"
                  max={config.totalStudents}
                  value={studentRoll}
                  onChange={(e) => setStudentRoll(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>Student name</span>
                <input
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>Student password</span>
                <input
                  type="password"
                  value={studentPassword}
                  onChange={(e) => setStudentPassword(e.target.value)}
                  placeholder="Leave blank to keep existing"
                />
              </label>
              <label className="teacher-field">
                <span>Alternate mobile (optional)</span>
                <input
                  value={studentAltMobile}
                  onChange={(e) => setStudentAltMobile(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="primary-button rgb-pill"
                disabled={saving}
              >
                Save student
              </button>
            </form>

            <div className="teacher-card rgb-border">
              <h3>Registered Students ({(config.students || []).length})</h3>
              <div className="teacher-list">
                {(config.students || []).map((st) => (
                  <div className="teacher-row" key={st.roll}>
                    <div>
                      <strong>
                        Roll {st.roll} · {st.name}
                      </strong>
                      {st.alternateMobile && <small> · {st.alternateMobile}</small>}
                    </div>
                    <ConfirmActionButton
                      label="Remove"
                      confirmLabel="Remove student?"
                      onConfirm={() => handleDeleteStudent(st.roll)}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "teachers" && (
          <div className="teacher-grid">
            <form className="teacher-card rgb-border" onSubmit={handleAddTeacher}>
              <h3>Add Teacher Contact</h3>
              <label className="teacher-field">
                <span>Teacher name</span>
                <input
                  value={teacherName}
                  onChange={(e) => setTeacherName(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>Subject</span>
                <input
                  value={teacherSubject}
                  onChange={(e) => setTeacherSubject(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>Mobile number</span>
                <input
                  value={teacherMobile}
                  onChange={(e) => setTeacherMobile(e.target.value)}
                />
              </label>
              <label className="teacher-field">
                <span>Note</span>
                <input
                  value={teacherNote}
                  onChange={(e) => setTeacherNote(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="primary-button rgb-pill"
                disabled={saving}
              >
                Add teacher
              </button>
            </form>

            <div className="teacher-card rgb-border">
              <h3>Faculty Directory</h3>
              <div className="teacher-list">
                {(config.teachers || []).map((tch) => (
                  <div className="teacher-row" key={tch.id}>
                    <div>
                      <strong>{tch.name}</strong> · <span>{tch.subject}</span>
                      {tch.mobile && <small> · {tch.mobile}</small>}
                    </div>
                    <ConfirmActionButton
                      label="Remove"
                      confirmLabel="Remove teacher?"
                      onConfirm={() => handleDeleteTeacher(tch.id)}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "holidays" && (
          <div className="teacher-grid">
            <form className="teacher-card rgb-border" onSubmit={handleAddHoliday}>
              <h3>Add Holiday / Date Range</h3>
              <label className="teacher-field">
                <span>Title</span>
                <input
                  value={holidayTitle}
                  onChange={(e) => setHolidayTitle(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>Start date</span>
                <input
                  type="date"
                  value={holidayStart}
                  onChange={(e) => setHolidayStart(e.target.value)}
                  required
                />
              </label>
              <label className="teacher-field">
                <span>End date (optional)</span>
                <input
                  type="date"
                  value={holidayEnd}
                  onChange={(e) => setHolidayEnd(e.target.value)}
                />
              </label>
              <label className="teacher-field">
                <span>Note</span>
                <input
                  value={holidayNote}
                  onChange={(e) => setHolidayNote(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="primary-button rgb-pill"
                disabled={saving}
              >
                Save holiday
              </button>
            </form>

            <div className="teacher-card rgb-border">
              <h3>Scheduled Holidays</h3>
              <div className="teacher-list">
                {(config.holidays || []).map((h, idx) => (
                  <div className="teacher-row" key={`${h.title}-${idx}`}>
                    <div>
                      <strong>{h.title}</strong>
                      <small>
                        {h.startDate
                          ? ` · ${h.startDate}${h.endDate && h.endDate !== h.startDate ? ` to ${h.endDate}` : ""}`
                          : ""}
                      </small>
                    </div>
                    <ConfirmActionButton
                      label="Remove"
                      confirmLabel="Remove holiday?"
                      onConfirm={() => handleDeleteHoliday(idx)}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "posts" && (
          <div className="teacher-card rgb-border">
            <h3>Class Board Posts ({entries.length})</h3>
            <div className="teacher-list">
              {entries.map((item) => (
                <div className="teacher-row" key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    <small>
                      {" "}
                      · {item.subject} · {item.name}
                    </small>
                    <p>{item.body}</p>
                  </div>
                  <ConfirmActionButton
                    label="Delete"
                    confirmLabel="Delete post?"
                    onConfirm={() => handleDeleteEntry(item.id)}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "chat" && (
          <div className="teacher-card rgb-border">
            <h3>Group Chat Moderation</h3>
            <form
              className="teacher-inline-form"
              onSubmit={handleSendTeacherChat}
            >
              <input
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="Send an announcement in group chat..."
              />
              <button type="submit" className="primary-button rgb-pill">
                Send
              </button>
            </form>
            <div className="teacher-list">
              {chatMessages.map((m) => (
                <div className="teacher-row" key={m.id}>
                  <div>
                    <strong>{m.authorName}</strong>: <span>{m.text}</span>
                  </div>
                  <ConfirmActionButton
                    label="Delete"
                    confirmLabel="Delete message?"
                    onConfirm={() => handleDeleteChatMessage(m.id)}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "security" && (
          <div className="teacher-grid">
            <div className="teacher-card rgb-border">
              <h3>Subjects</h3>
              <form className="teacher-inline-form" onSubmit={handleAddSubject}>
                <input
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Add subject..."
                />
                <button
                  type="submit"
                  className="primary-button rgb-pill"
                  disabled={saving}
                >
                  Add
                </button>
              </form>
              <div className="teacher-list">
                {(config.subjects || []).map((subj) => (
                  <div className="teacher-row" key={subj}>
                    <span>{subj}</span>
                    <ConfirmActionButton
                      label="Remove"
                      confirmLabel="Remove subject?"
                      onConfirm={() => handleRemoveSubject(subj)}
                    />
                  </div>
                ))}
              </div>
            </div>

            <form
              className="teacher-card rgb-border"
              onSubmit={handleUpdateTeacherPasscode}
            >
              <h3>Change Teacher Passcode</h3>
              <label className="teacher-field">
                <span>New passcode</span>
                <div className="passcode-input-row">
                  <input
                    type={showNewPasscodes ? "text" : "password"}
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="text-button passcode-toggle-btn"
                    onClick={() => setShowNewPasscodes((prev) => !prev)}
                  >
                    {showNewPasscodes ? "Hide" : "Show"}
                  </button>
                </div>
              </label>
              <label className="teacher-field">
                <span>Confirm new passcode</span>
                <input
                  type={showNewPasscodes ? "text" : "password"}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  required
                />
              </label>
              <button
                type="submit"
                className="primary-button rgb-pill"
                disabled={saving}
              >
                Update passcode
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
