import React, { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  getSettingsDoc,
  saveSettingsDoc,
  createItem,
  updateItem,
  deleteItem,
  subscribeCollection,
} from "../lib/cloudDb";
import { uploadToCloudinary } from "../lib/cloudinary";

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

function sanitizeText(value, maxLen = 500) {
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

function isValidUrl(val) {
  return typeof val === "string" && val.startsWith("https://");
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

export async function hashSecret(secret) {
  const plain = String(secret || "");
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const hex = await sha256Hex(`${salt}:${plain}`);
  return `sha256$${salt}$${hex}`;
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

export function isTeacherUnlocked() {
  try {
    return sessionStorage.getItem(TEACHER_UNLOCK_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTeacherUnlocked(unlocked) {
  try {
    if (unlocked) {
      sessionStorage.setItem(TEACHER_UNLOCK_KEY, "1");
    } else {
      sessionStorage.removeItem(TEACHER_UNLOCK_KEY);
    }
  } catch {}
}

function parseIsoDateLocal(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const dt = new Date(year, month, day, 12, 0, 0, 0);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

function toIsoDateLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeConfig(saved) {
  const hasSubjectsArray = Array.isArray(saved?.subjects);
  const subjects = hasSubjectsArray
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
        .map((st, idx) => ({
          id: sanitizeText(st?.id, 40) || `stu-${idx + 1}`,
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
    className: cleanClass,
    sectionName: rawSection,
    totalStudents: safeTotal,
    turnAnchor: saved?.turnAnchor || null,
    subjects,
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
    teacherPasscode:
      typeof saved?.teacherPasscode === "string" ? saved.teacherPasscode : "",
  };
}

function readLocalConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return normalizeConfig(raw ? JSON.parse(raw) : {});
  } catch {
    return normalizeConfig({});
  }
}

function writeLocalConfig(cfg) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

function isHolidayDate(date, holidays = [], totalStudents = 40) {
  const dayOfWeek = date.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) return true;
  if (totalStudents <= 0) return true;

  const currentIso = toIsoDateLocal(date);
  const month = date.getMonth();
  const day = date.getDate();

  return (holidays || []).some((h) => {
    if (h.startDate) {
      const startDate = parseIsoDateLocal(h.startDate);
      const endDate = parseIsoDateLocal(h.endDate || h.startDate);
      if (startDate && endDate) {
        const startIso = toIsoDateLocal(startDate);
        const endIso = toIsoDateLocal(endDate);
        return currentIso >= startIso && currentIso <= endIso;
      }
    }
    return Number(h.month) === month && Number(h.day) === day;
  });
}

export function computeTurnInfo(config, targetDate = new Date()) {
  const total = Math.max(1, Number(config?.totalStudents) || 40);
  const holidays = Array.isArray(config?.holidays) ? config.holidays : [];

  if (isHolidayDate(targetDate, holidays, total)) {
    return { isHoliday: true, turnRoll: null };
  }

  const anchor = config?.turnAnchor;
  const anchorRoll = Math.max(1, Math.min(total, Number(anchor?.roll) || 1));
  const anchorDate =
    (anchor?.date && parseIsoDateLocal(anchor.date)) ||
    new Date(
      targetDate.getFullYear(),
      targetDate.getMonth(),
      targetDate.getDate(),
      12,
      0,
      0,
      0,
    );

  const start = new Date(
    anchorDate.getFullYear(),
    anchorDate.getMonth(),
    anchorDate.getDate(),
    12,
    0,
    0,
    0,
  );
  const end = new Date(
    targetDate.getFullYear(),
    targetDate.getMonth(),
    targetDate.getDate(),
    12,
    0,
    0,
    0,
  );

  if (end.getTime() === start.getTime()) {
    return { isHoliday: false, turnRoll: anchorRoll };
  }

  let schoolDaysDiff = 0;
  const step = end > start ? 1 : -1;
  const cursor = new Date(start);

  while (cursor.getTime() !== end.getTime()) {
    cursor.setDate(cursor.getDate() + step);
    if (!isHolidayDate(cursor, holidays, total)) {
      schoolDaysDiff += step;
    }
  }

  const rawIndex = (anchorRoll - 1 + schoolDaysDiff) % total;
  const normalizedRoll = (((rawIndex % total) + total) % total) + 1;
  return { isHoliday: false, turnRoll: normalizedRoll };
}

function relativeTime(ts) {
  const diff = Math.max(0, Date.now() - (Number(ts) || Date.now()));
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function TeacherPasswordGate({ onUnlocked, onCancel }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  async function handleUnlock(e) {
    e.preventDefault();
    if (checking) return;
    setChecking(true);
    setError("");

    try {
      const envCode = import.meta.env.VITE_TEACHER_PASSCODE || "";
      const cloudSettings = await getSettingsDoc("class9b").catch(() => null);
      const localCfg = readLocalConfig();
      const merged = normalizeConfig({
        ...localCfg,
        ...(cloudSettings || {}),
      });

      const storedSecret =
        merged.teacherPasscodeHash ||
        localCfg.teacherPasscodeHash ||
        merged.teacherPasscode ||
        localCfg.teacherPasscode ||
        cloudSettings?.teacherPasscode ||
        "";
      let ok = false;

      if (storedSecret) {
        ok = await verifySecret(passcode, storedSecret);
      } else if (envCode) {
        ok = constantTimeEqual(passcode, envCode);
      } else {
        setError(
          "No teacher passcode is configured yet. Set VITE_TEACHER_PASSCODE in .env or configure one in settings.",
        );
        return;
      }

      if (!ok) {
        setError("Incorrect teacher passcode.");
        return;
      }

      setTeacherUnlocked(true);
      onUnlocked?.();
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="profile-modal" onSubmit={handleUnlock}>
        <span className="eyebrow">TEACHER ACCESS</span>
        <h2 className="rgb-text">Unlock Teacher Dashboard</h2>
        <p>Enter your teacher passcode to manage the class.</p>
        <label>
          Teacher passcode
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
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <button
          className="primary-button modal-submit rgb-pill"
          type="submit"
          disabled={checking}
        >
          {checking ? "Verifying..." : "Unlock dashboard"}
        </button>
        {onCancel && (
          <button
            type="button"
            className="teacher-secondary-btn modal-submit"
            onClick={onCancel}
          >
            Back to student board
          </button>
        )}
      </form>
    </div>
  );
}

export default function TeacherDashboard({
  onOpenStudentBoard,
  onLockTeacherMode,
}) {
  const [config, setConfig] = useState(readLocalConfig);
  const [activeTab, setActiveTab] = useState("posts");
  const [entries, setEntries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [toast, setToast] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const [postType, setPostType] = useState("work");
  const [postSubject, setPostSubject] = useState(DEFAULT_SUBJECTS[0]);
  const [postTitle, setPostTitle] = useState("");
  const [postBody, setPostBody] = useState("");
  const [postFiles, setPostFiles] = useState([]);
  const [posting, setPosting] = useState(false);

  const [classNameInput, setClassNameInput] = useState(config.className);
  const [sectionInput, setSectionInput] = useState(config.sectionName);
  const [totalStudentsInput, setTotalStudentsInput] = useState(
    String(config.totalStudents),
  );
  const [anchorDateInput, setAnchorDateInput] = useState(
    config.turnAnchor?.date || toIsoDateLocal(new Date()),
  );
  const [anchorRollInput, setAnchorRollInput] = useState(
    String(config.turnAnchor?.roll || 1),
  );
  const [customTurnInput, setCustomTurnInput] = useState(
    String(config.turnAnchor?.roll || 1),
  );
  const [updatingTurn, setUpdatingTurn] = useState(false);
  const [newPasscode, setNewPasscode] = useState("");
  const [newSubjectName, setNewSubjectName] = useState("");

  const [holidayTitle, setHolidayTitle] = useState("");
  const [holidayStart, setHolidayStart] = useState("");
  const [holidayEnd, setHolidayEnd] = useState("");
  const [holidayNote, setHolidayNote] = useState("");

  const [studentRoll, setStudentRoll] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentPassword, setStudentPassword] = useState("");
  const [studentMobile, setStudentMobile] = useState("");

  const [teacherName, setTeacherName] = useState("");
  const [teacherSubject, setTeacherSubject] = useState("");
  const [teacherMobile, setTeacherMobile] = useState("");
  const [teacherNote, setTeacherNote] = useState("");

  const [chatText, setChatText] = useState("");
  const [chatFiles, setChatFiles] = useState([]);
  const [sendingChat, setSendingChat] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState({});

  const [bulkCategory, setBulkCategory] = useState("All");
  const [selectedIds, setSelectedIds] = useState([]);
  const [itemConfirmMap, setItemConfirmMap] = useState({});
  const [confirmPassOne, setConfirmPassOne] = useState("");
  const [confirmPassTwo, setConfirmPassTwo] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [deletingBulk, setDeletingBulk] = useState(false);

  const classLabel = useMemo(() => {
    const cls = sanitizeText(config.className, 40).trim() || "Class 9";
    const sec = sanitizeText(config.sectionName, 20).trim();
    if (!sec) return cls;
    if (cls.toLowerCase().endsWith(` ${sec.toLowerCase()}`)) return cls;
    return `${cls} ${sec}`;
  }, [config.className, config.sectionName]);

  const turnInfo = useMemo(() => computeTurnInfo(config, new Date()), [config]);

  useEffect(() => {
    setClassNameInput(config.className);
    setSectionInput(config.sectionName);
    setTotalStudentsInput(String(config.totalStudents));
    setAnchorDateInput(config.turnAnchor?.date || toIsoDateLocal(new Date()));
    setAnchorRollInput(String(config.turnAnchor?.roll || 1));
    if (turnInfo.turnRoll) {
      setCustomTurnInput(String(turnInfo.turnRoll));
    }
    if (config.subjects.length > 0 && !config.subjects.includes(postSubject)) {
      setPostSubject(config.subjects[0]);
    }
  }, [config, postSubject, turnInfo.turnRoll]);

  useEffect(() => {
    let active = true;

    function applySettings(data) {
      if (!active || !data) return;
      const merged = normalizeConfig({ ...readLocalConfig(), ...data });
      writeLocalConfig(merged);
      setConfig(merged);
    }

    getSettingsDoc("class9b")
      .then(applySettings)
      .catch(() => {});

    const unsubSettings = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        if (snap.exists()) {
          applySettings(snap.data());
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
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  async function persistConfig(partial) {
    const next = normalizeConfig({ ...config, ...partial });
    writeLocalConfig(next);
    setConfig(next);
    await saveSettingsDoc(next, "class9b");
  }

  async function uploadFilesList(fileList) {
    const uploaded = [];
    for (const file of fileList || []) {
      const res = await uploadToCloudinary(file);
      if (isValidUrl(res?.url)) {
        uploaded.push({
          name: sanitizeText(file.name, 120),
          type: sanitizeText(file.type, 80),
          url: res.url,
          publicId: sanitizeText(res.publicId, 160),
          resourceType: res.resourceType === "video" ? "video" : "image",
        });
      }
    }
    return uploaded;
  }

  async function handlePublishPost(e) {
    e.preventDefault();
    if (posting) return;
    const title = sanitizeText(postTitle, 120).trim();
    const body = sanitizeText(postBody, 2000).trim();
    if (title.length < 2 || !body) {
      return setToast("Add a title and message first.");
    }

    setPosting(true);
    try {
      const uploadedFiles = await uploadFilesList(postFiles);
      await createItem("entries", {
        type: postType === "doubt" ? "doubt" : "work",
        subject: postSubject,
        title,
        body,
        name: "Teacher",
        roll: "T",
        class: classLabel,
        time: Date.now(),
        files: uploadedFiles,
        replies: [],
      });
      setPostTitle("");
      setPostBody("");
      setPostFiles([]);
      setToast("Published to class board.");
    } catch {
      setToast("Could not publish post.");
    } finally {
      setPosting(false);
    }
  }

  async function handleSetTodayTurn(targetRoll) {
    if (updatingTurn) return;
    const total = Math.max(1, config.totalStudents || 40);
    const raw = Number(targetRoll);
    if (!Number.isFinite(raw) || raw < 1) {
      return setToast("Enter a valid roll number.");
    }
    const normalizedRoll = (((raw - 1) % total) + total) % total + 1;
    const todayIso = toIsoDateLocal(new Date());

    setUpdatingTurn(true);
    try {
      await persistConfig({
        turnAnchor: { date: todayIso, roll: normalizedRoll },
      });
      setAnchorDateInput(todayIso);
      setAnchorRollInput(String(normalizedRoll));
      setCustomTurnInput(String(normalizedRoll));
      setToast(`Today's turn set to Roll ${normalizedRoll}.`);
    } catch {
      setToast("Could not update turn.");
    } finally {
      setUpdatingTurn(false);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);

    try {
      const total = Math.max(
        1,
        Math.min(200, Number(totalStudentsInput) || 40),
      );
      const roll = Math.max(1, Math.min(total, Number(anchorRollInput) || 1));
      const parsedAnchor = parseIsoDateLocal(anchorDateInput);
      const anchorDateStr = parsedAnchor
        ? toIsoDateLocal(parsedAnchor)
        : toIsoDateLocal(new Date());

      const partial = {
        className: sanitizeText(classNameInput, 40).trim() || "Class 9",
        sectionName: sanitizeText(sectionInput, 20).trim(),
        totalStudents: total,
        turnAnchor: { date: anchorDateStr, roll },
      };

      if (newPasscode.trim()) {
        partial.teacherPasscodeHash = await hashSecret(newPasscode.trim());
      }

      await persistConfig(partial);
      setNewPasscode("");
      setToast("Class settings saved.");
    } catch {
      setToast("Could not save settings.");
    } finally {
      setSavingSettin
