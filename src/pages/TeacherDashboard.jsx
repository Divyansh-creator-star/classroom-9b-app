import React, { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAppUpdate } from "../hooks/useAppUpdate";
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

function NoUpdatePopup({ onClose }) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="profile-modal" role="dialog" aria-modal="true">
        <span className="eyebrow">APP UPDATE CHECK</span>
        <h2 className="rgb-text">No update available.</h2>
        <p>You are already running the latest version of the app.</p>
        <button
          type="button"
          className="primary-button modal-submit rgb-pill"
          onClick={onClose}
        >
          OK
        </button>
      </div>
    </div>
  );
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
  const [noUpdatePopup, setNoUpdatePopup] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const {
    latestBuild,
    updateAvailable,
    checking: checkingUpdate,
    updating: applyingUpdate,
    checkForUpdate,
    performUpdate,
  } = useAppUpdate();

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

  async function handleTeacherUpdateApp() {
    if (updateAvailable) {
      await performUpdate();
      return;
    }
    const foundNew = await checkForUpdate();
    if (foundNew) {
      await performUpdate();
    } else {
      setNoUpdatePopup(true);
    }
  }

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
      setSavingSettings(false);
    }
  }

  async function handleAddSubject(e) {
    e.preventDefault();
    const clean = sanitizeSubjectName(newSubjectName);
    if (!clean) return;
    if (config.subjects.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      return setToast(`"${clean}" already exists.`);
    }
    await persistConfig({ subjects: [...config.subjects, clean] });
    setNewSubjectName("");
    setToast(`Added "${clean}".`);
  }

  async function handleRemoveSubject(subj) {
    await persistConfig({
      subjects: config.subjects.filter((s) => s !== subj),
    });
    setToast(`Removed "${subj}".`);
  }

  async function handleAddHoliday(e) {
    e.preventDefault();
    const title = sanitizeText(holidayTitle, 80).trim();
    const start = parseIsoDateLocal(holidayStart);
    const end = parseIsoDateLocal(holidayEnd || holidayStart);
    if (!title || !start || !end) {
      return setToast("Enter a holiday title and valid date(s).");
    }
    const startIso = toIsoDateLocal(start);
    const endIso = toIsoDateLocal(end);
    const nextHolidays = [
      ...(config.holidays || []),
      {
        id: `hol-${Date.now()}`,
        title,
        startDate: startIso <= endIso ? startIso : endIso,
        endDate: startIso <= endIso ? endIso : startIso,
        note: sanitizeText(holidayNote, 120).trim() || "Holiday",
      },
    ];
    await persistConfig({ holidays: nextHolidays });
    setHolidayTitle("");
    setHolidayStart("");
    setHolidayEnd("");
    setHolidayNote("");
    setToast("Holiday added.");
  }

  async function handleDeleteHoliday(index) {
    await persistConfig({
      holidays: (config.holidays || []).filter((_, i) => i !== index),
    });
    setToast("Holiday removed.");
  }

  async function handleSaveStudent(e) {
    e.preventDefault();
    const rollNum = Number(studentRoll);
    const cleanName = sanitizeText(studentName, 60).trim();
    if (!rollNum || rollNum < 1 || rollNum > config.totalStudents) {
      return setToast(`Roll must be between 1 and ${config.totalStudents}.`);
    }
    if (cleanName.length < 2) {
      return setToast("Enter student name.");
    }

    const existing = config.students.find((s) => Number(s.roll) === rollNum);
    const passwordHash = studentPassword.trim()
      ? await hashSecret(studentPassword.trim())
      : existing?.passwordHash || "";

    const nextStudent = {
      id: existing?.id || `stu-${rollNum}`,
      roll: rollNum,
      class: classLabel,
      name: cleanName,
      passwordHash,
      alternateMobile: sanitizeText(studentMobile, 15).trim(),
    };

    const nextStudents = [
      ...config.students.filter((s) => Number(s.roll) !== rollNum),
      nextStudent,
    ].sort((a, b) => Number(a.roll) - Number(b.roll));

    await persistConfig({ students: nextStudents });
    setStudentRoll("");
    setStudentName("");
    setStudentPassword("");
    setStudentMobile("");
    setToast(`Saved Roll ${rollNum} (${cleanName}).`);
  }

  async function handleDeleteStudent(rollNum) {
    await persistConfig({
      students: config.students.filter((s) => Number(s.roll) !== Number(rollNum)),
    });
    setToast(`Removed Roll ${rollNum}.`);
  }

  async function handleAddTeacher(e) {
    e.preventDefault();
    const name = sanitizeText(teacherName, 60).trim();
    const subject = sanitizeText(teacherSubject, 50).trim();
    if (!name || !subject) {
      return setToast("Enter teacher name and subject.");
    }
    const nextTeachers = [
      ...(config.teachers || []),
      {
        id: `tch-${Date.now()}`,
        name,
        subject,
        mobile: sanitizeText(teacherMobile, 20).trim(),
        note: sanitizeText(teacherNote, 200).trim(),
      },
    ];
    await persistConfig({ teachers: nextTeachers });
    setTeacherName("");
    setTeacherSubject("");
    setTeacherMobile("");
    setTeacherNote("");
    setToast("Teacher contact added.");
  }

  async function handleDeleteTeacher(id) {
    await persistConfig({
      teachers: (config.teachers || []).filter((t) => t.id !== id),
    });
    setToast("Teacher contact removed.");
  }

  async function handleSendTeacherChat(e) {
    e.preventDefault();
    if (sendingChat) return;
    const text = sanitizeText(chatText, 1000).trim();
    if (!text && chatFiles.length === 0) return;

    setSendingChat(true);
    try {
      const uploadedFiles = await uploadFilesList(chatFiles);
      await createItem("chat", {
        authorName: "Teacher",
        authorRoll: "T",
        authorClass: classLabel,
        isTeacher: true,
        text,
        files: uploadedFiles,
        time: Date.now(),
      });
      setChatText("");
      setChatFiles([]);
      setToast("Sent message to group chat.");
    } catch {
      setToast("Could not send message.");
    } finally {
      setSendingChat(false);
    }
  }

  const bulkCandidates = useMemo(() => {
    const postItems = entries.map((p) => ({
      uid: `post:${p.id}`,
      rawId: p.id,
      category: "Posts",
      title: `${sanitizeText(p.title, 80) || "Untitled post"} (${sanitizeText(p.subject, 30) || "Post"})`,
    }));
    const chatItems = chatMessages.map((m) => ({
      uid: `chat:${m.id}`,
      rawId: m.id,
      category: "Chat",
      title: `${sanitizeText(m.authorName, 40) || "User"}: ${sanitizeText(m.text, 70) || "Media message"}`,
    }));
    const teacherItems = (config.teachers || []).map((t, idx) => ({
      uid: `teacher:${t.id || idx}`,
      rawId: t.id,
      category: "Teachers",
      title: `${sanitizeText(t.name, 50) || "Teacher"} (${sanitizeText(t.subject, 40) || "Faculty"})`,
    }));
    const accountItems = (config.students || []).map((s) => ({
      uid: `account:${s.roll}`,
      rawId: s.roll,
      category: "Accounts",
      title: `Roll ${s.roll} — ${sanitizeText(s.name, 50) || "Student"}`,
    }));

    return [...postItems, ...chatItems, ...teacherItems, ...accountItems];
  }, [entries, chatMessages, config.teachers, config.students]);

  const filteredBulkItems = useMemo(() => {
    if (bulkCategory === "All") return bulkCandidates;
    return bulkCandidates.filter((item) => item.category === bulkCategory);
  }, [bulkCandidates, bulkCategory]);

  const selectedBulkItems = useMemo(
    () => bulkCandidates.filter((item) => selectedIds.includes(item.uid)),
    [bulkCandidates, selectedIds],
  );

  const allItemsConfirmed =
    selectedBulkItems.length > 0 &&
    selectedBulkItems.every(
      (item) => (itemConfirmMap[item.uid] || "").trim() === "DELETE THIS",
    );

  const passwordsMatch =
    confirmPassOne.length > 0 && confirmPassOne === confirmPassTwo;

  const canRunBulkDelete =
    selectedBulkItems.length > 0 &&
    allItemsConfirmed &&
    passwordsMatch &&
    !deletingBulk;

  function toggleBulkSelection(uid) {
    setBulkError("");
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  }

  async function verifyCurrentTeacherPassword(passwordValue) {
    const envCode = import.meta.env.VITE_TEACHER_PASSCODE || "";
    const storedSecret =
      config.teacherPasscodeHash || config.teacherPasscode || "";
    if (storedSecret) {
      return verifySecret(passwordValue, storedSecret);
    }
    if (envCode) {
      return constantTimeEqual(passwordValue, envCode);
    }
    return false;
  }

  async function handleBulkDelete(e) {
    e.preventDefault();
    if (deletingBulk) return;
    setBulkError("");

    if (selectedBulkItems.length === 0) {
      return setBulkError("Select at least one item to delete.");
    }
    if (!allItemsConfirmed) {
      return setBulkError(
        'Type "DELETE THIS" in the confirmation box for every selected item.',
      );
    }
    if (!confirmPassOne || !confirmPassTwo) {
      return setBulkError("Enter your teacher password twice at the bottom.");
    }
    if (confirmPassOne !== confirmPassTwo) {
      return setBulkError("Both password entries must match.");
    }

    setDeletingBulk(true);
    try {
      const passwordOk = await verifyCurrentTeacherPassword(confirmPassOne);
      if (!passwordOk) {
        setBulkError("Teacher password is incorrect.");
        return;
      }

      const postIdsToDelete = selectedBulkItems
        .filter((i) => i.category === "Posts")
        .map((i) => i.rawId);
      const chatIdsToDelete = selectedBulkItems
        .filter((i) => i.category === "Chat")
        .map((i) => i.rawId);
      const teacherIdsToDelete = new Set(
        selectedBulkItems
          .filter((i) => i.category === "Teachers")
          .map((i) => String(i.rawId)),
      );
      const studentRollsToDelete = new Set(
        selectedBulkItems
          .filter((i) => i.category === "Accounts")
          .map((i) => Number(i.rawId)),
      );

      for (const id of postIdsToDelete) {
        await deleteItem("entries", id);
      }
      for (const id of chatIdsToDelete) {
        await deleteItem("chat", id);
      }

      const configUpdates = {};
      if (teacherIdsToDelete.size > 0) {
        configUpdates.teachers = (config.teachers || []).filter(
          (t, idx) => !teacherIdsToDelete.has(String(t.id || idx)),
        );
      }
      if (studentRollsToDelete.size > 0) {
        configUpdates.students = (config.students || []).filter(
          (s) => !studentRollsToDelete.has(Number(s.roll)),
        );
      }

      if (Object.keys(configUpdates).length > 0) {
        await persistConfig(configUpdates);
      }

      setSelectedIds([]);
      setItemConfirmMap({});
      setConfirmPassOne("");
      setConfirmPassTwo("");
      setToast(`Deleted ${selectedBulkItems.length} selected item(s).`);
    } catch {
      setBulkError("Could not complete bulk deletion.");
    } finally {
      setDeletingBulk(false);
    }
  }

  const updateButtonLabel = applyingUpdate
    ? "Updating..."
    : checkingUpdate
      ? "Checking..."
      : updateAvailable
        ? `Update App${latestBuild?.shortSha ? ` (${latestBuild.shortSha})` : " (New)"}`
        : "Update App";

  return (
    <div className="teacher-shell">
      <header className="teacher-topbar rgb-border rgb-banner">
        <div>
          <span className="teacher-badge rgb-pill">TEACHER DASHBOARD</span>
          <h1 className="rgb-text">{classLabel}</h1>
        </div>
        <div className="teacher-header-actions">
          <span className="teacher-turn-pill rgb-pill">
            {turnInfo.isHoliday
              ? "Today: Holiday"
              : `Today's Turn: Roll ${turnInfo.turnRoll}`}
          </span>
          <button
            type="button"
            className="teacher-primary-btn rgb-pill"
            disabled={checkingUpdate || applyingUpdate}
            onClick={handleTeacherUpdateApp}
          >
            {updateButtonLabel}
          </button>
          {onOpenStudentBoard && (
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={onOpenStudentBoard}
            >
              Student Board
            </button>
          )}
          <button
            type="button"
            className="teacher-danger-btn"
            onClick={() => {
              setTeacherUnlocked(false);
              onLockTeacherMode?.();
            }}
          >
            Lock
          </button>
        </div>
      </header>

      <div className="teacher-tabs" role="tablist">
        <button
          type="button"
          className={activeTab === "posts" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("posts")}
        >
          Posts ({entries.length})
        </button>
        <button
          type="button"
          className={activeTab === "subjects" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("subjects")}
        >
          Subjects ({config.subjects.length})
        </button>
        <button
          type="button"
          className={activeTab === "turn" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("turn")}
        >
          Turn ({turnInfo.isHoliday ? "Holiday" : `Roll ${turnInfo.turnRoll}`})
        </button>
        <button
          type="button"
          className={activeTab === "students" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("students")}
        >
          Students ({config.students.length})
        </button>
        <button
          type="button"
          className={activeTab === "holidays" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("holidays")}
        >
          Holidays ({config.holidays.length})
        </button>
        <button
          type="button"
          className={activeTab === "teachers" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("teachers")}
        >
          Teachers ({config.teachers.length})
        </button>
        <button
          type="button"
          className={activeTab === "chat" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("chat")}
        >
          Chat ({chatMessages.length})
        </button>
        <button
          type="button"
          className={activeTab === "bulk-delete" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("bulk-delete")}
        >
          Bulk Delete ({selectedBulkItems.length})
        </button>
        <button
          type="button"
          className={activeTab === "settings" ? "active rgb-pill" : ""}
          onClick={() => setActiveTab("settings")}
        >
          Settings
        </button>
      </div>

      {activeTab === "posts" && (
        <div className="teacher-grid-two">
          <div className="teacher-card rgb-border">
            <h2>Publish a post</h2>
            <form className="teacher-form" onSubmit={handlePublishPost}>
              <div className="teacher-row-two">
                <label>
                  Type
                  <select
                    value={postType}
                    onChange={(e) => setPostType(e.target.value)}
                  >
                    <option value="work">Classwork</option>
                    <option value="doubt">Question / Doubt</option>
                  </select>
                </label>
                <label>
                  Subject
                  <select
                    value={postSubject}
                    onChange={(e) => setPostSubject(e.target.value)}
                  >
                    {(config.subjects.length > 0
                      ? config.subjects
                      : DEFAULT_SUBJECTS
                    ).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Title
                <input
                  value={postTitle}
                  onChange={(e) => setPostTitle(e.target.value)}
                  placeholder="e.g. Chapter 5 notes & practice problems"
                  maxLength={120}
                  required
                />
              </label>
              <label>
                Details
                <textarea
                  rows="4"
                  value={postBody}
                  onChange={(e) => setPostBody(e.target.value)}
                  placeholder="Write classwork details or instructions..."
                  maxLength={2000}
                  required
                />
              </label>
              <label>
                Photos or videos
                <input
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  onChange={(e) => setPostFiles([...(e.target.files || [])])}
                />
              </label>
              <button
                type="submit"
                className="teacher-primary-btn rgb-pill"
                disabled={posting}
              >
                {posting ? "Publishing..." : "Publish post"}
              </button>
            </form>
          </div>

          <div className="teacher-card">
            <h2>All posts</h2>
            <div className="teacher-post-list">
              {entries.length === 0 ? (
                <p className="teacher-muted">No posts yet.</p>
              ) : (
                entries.map((item) => {
                  const draft = replyDrafts[item.id] || "";
                  return (
                    <div className="teacher-post-item" key={item.id}>
                      <div>
                        <strong>{sanitizeText(item.title, 120)}</strong>
                        <div className="teacher-post-meta">
                          <span>{sanitizeText(item.subject, 40)}</span>
                          <span>·</span>
                          <span>{item.type}</span>
                          <span>·</span>
                          <span>{sanitizeText(item.name, 60)}</span>
                          <span>·</span>
                          <span>{relativeTime(item.time)}</span>
                        </div>
                        <p>{sanitizeText(item.body, 400)}</p>
                        <form
                          className="reply-form"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const clean = sanitizeText(draft, 1000).trim();
                            if (!clean) return;
                            const nextReplies = [
                              ...(item.replies || []),
                              {
                                name: "Teacher",
                                roll: "T",
                                class: classLabel,
                                text: clean,
                              },
                            ];
                            await updateItem("entries", item.id, {
                              replies: nextReplies,
                            });
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [item.id]: "",
                            }));
                            setToast("Reply added.");
                          }}
                        >
                          <input
                            value={draft}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="Reply as teacher..."
                          />
                          <button type="submit">Reply</button>
                        </form>
                      </div>
                      <button
                        type="button"
                        className="teacher-danger-btn"
                        onClick={async () => {
                          await deleteItem("entries", item.id);
                          setToast("Post deleted.");
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "subjects" && (
        <div className="teacher-grid-two">
          <div className="teacher-card rgb-border">
            <h2>Add subject</h2>
            <form className="teacher-form" onSubmit={handleAddSubject}>
              <label>
                Subject name
                <input
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="e.g. Sanskrit or Physics"
                  maxLength={40}
                  required
                />
              </label>
              <button type="submit" className="teacher-primary-btn rgb-pill">
                Add subject
              </button>
            </form>
          </div>

          <div className="teacher-card">
            <h2>Subjects list ({config.subjects.length})</h2>
            <div className="subject-manager-chips">
              {(config.subjects || []).map((subj) => (
                <span className="subject-chip-item" key={subj}>
                  {subj}
                  <button
                    type="button"
                    aria-label={`Remove ${subj}`}
                    onClick={() => handleRemoveSubject(subj)}
                  >
                    x
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === "turn" && (
        <div className="teacher-grid-two">
          <div className="teacher-card rgb-border">
            <h2>Turn management</h2>
            <p className="teacher-muted">
              {turnInfo.isHoliday
                ? "Today is marked as a holiday. Setting a roll number below sets today's turn anchor."
                : `Current active roll for today: Roll ${turnInfo.turnRoll} of ${config.totalStudents}.`}
            </p>
            <div className="teacher-header-actions">
              <button
                type="button"
                className="teacher-secondary-btn"
                disabled={updatingTurn || !turnInfo.turnRoll}
                onClick={() => handleSetTodayTurn((turnInfo.turnRoll || 1) - 1)}
              >
                Previous roll
              </button>
              <button
                type="button"
                className="teacher-primary-btn rgb-pill"
                disabled={updatingTurn || !turnInfo.turnRoll}
                onClick={() => handleSetTodayTurn((turnInfo.turnRoll || 1) + 1)}
              >
                Next roll
              </button>
            </div>
          </div>

          <div className="teacher-card">
            <h2>Set specific roll turn</h2>
            <form
              className="teacher-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleSetTodayTurn(customTurnInput);
              }}
            >
              <label>
                Roll number (1–{config.totalStudents})
                <input
                  type="number"
                  min="1"
                  max={config.totalStudents}
                  value={customTurnInput}
                  onChange={(e) => setCustomTurnInput(e.target.value)}
                  required
                />
              </label>
              <button
                type="submit"
                className="teacher-primary-btn"
                disabled={updatingTurn}
              >
                {updatingTurn ? "Updating..." : "Apply roll turn"}
              </button>
            </form>
          </div>
        </div>
      )}

      {activeTab === "bulk-delete" && (
        <div className="teacher-card rgb-border">
          <h2>Bulk delete elements</h2>
          <p className="teacher-muted">
            Select one or more items across Posts, Chat, Teachers, or Accounts.
            Each selected item requires typing <strong>DELETE THIS</strong>, and
            you must enter your teacher password twice at the bottom.
          </p>

          <form className="teacher-form" onSubmit={handleBulkDelete}>
            <label>
              Filter element category
              <select
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
              >
                <option value="All">All elements ({bulkCandidates.length})</option>
                <option value="Posts">Posts ({entries.length})</option>
                <option value="Chat">Chat ({chatMessages.length})</option>
                <option value="Teachers">
                  Teachers ({(config.teachers || []).length})
                </option>
                <option value="Accounts">
                  Accounts ({(config.students || []).length})
                </option>
              </select>
            </label>

            <div className="teacher-post-list">
              {filteredBulkItems.length === 0 ? (
                <p className="teacher-muted">
                  No items available in this category.
                </p>
              ) : (
                filteredBulkItems.map((item) => {
                  const checked = selectedIds.includes(item.uid);
                  return (
                    <div className="teacher-post-item" key={item.uid}>
                      <div style={{ width: "100%" }}>
                        <label
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBulkSelection(item.uid)}
                          />
                          <span>
                            <strong>[{item.category}]</strong> {item.title}
                          </span>
                        </label>

                        {checked && (
                          <div style={{ marginTop: 8 }}>
                            <label>
                              Type DELETE THIS to confirm deleting this item
                              <input
                                type="text"
                                value={itemConfirmMap[item.uid] || ""}
                                onChange={(e) =>
                                  setItemConfirmMap((prev) => ({
                                    ...prev,
                                    [item.uid]: e.target.value,
                                  }))
                                }
                                placeholder="DELETE THIS"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {selectedBulkItems.length > 0 && (
              <div className="teacher-row-two">
                <label>
                  Teacher password (1st entry)
                  <input
                    type="password"
                    value={confirmPassOne}
                    onChange={(e) => setConfirmPassOne(e.target.value)}
                    placeholder="Enter teacher password"
                    autoComplete="current-password"
                  />
                </label>
                <label>
                  Teacher password (2nd entry)
                  <input
                    type="password"
                    value={confirmPassTwo}
                    onChange={(e) => setConfirmPassTwo(e.target.value)}
                    placeholder="Re-enter teacher password"
                    autoComplete="current-password"
                  />
                </label>
              </div>
            )}

            {bulkError && (
              <div className="form-error" role="alert">
                {bulkError}
              </div>
            )}

            <button
              type="submit"
              className="teacher-danger-btn"
              disabled={!canRunBulkDelete}
            >
              {deletingBulk
                ? "Deleting..."
                : `Delete selected (${selectedBulkItems.length})`}
            </button>
          </form>
        </div>
      )}

      {activeTab === "students" && (
        <div className="teacher-grid-two">
          <div className="teacher-card">
            <h2>Add or update student account</h2>
            <form className="teacher-form" onSubmit={handleSaveStudent}>
              <div className="teacher-row-two">
                <label>
                  Roll number
                  <input
                    type="number"
                    min="1"
                    max={config.totalStudents}
                    value={studentRoll}
                    onChange={(e) => setStudentRoll(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Student name
                  <input
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    maxLength={60}
                    required
                  />
                </label>
              </div>
              <label>
                Set / reset student password
                <input
                  type="password"
                  value={studentPassword}
                  onChange={(e) => setStudentPassword(e.target.value)}
                  placeholder="Leave blank to keep existing password"
                />
              </label>
              <label>
                Alternate mobile (optional)
                <input
                  value={studentMobile}
                  onChange={(e) => setStudentMobile(e.target.value)}
                  maxLength={15}
                />
              </label>
              <button type="submit" className="teacher-primary-btn">
                Save student
              </button>
            </form>
          </div>

          <div className="teacher-card">
            <h2>Registered students</h2>
            <div className="teacher-student-list">
              {config.students.length === 0 ? (
                <p className="teacher-muted">No student accounts added yet.</p>
              ) : (
                config.students.map((st) => (
                  <div className="teacher-student-row" key={st.roll}>
                    <div>
                      <strong>
                        Roll {st.roll} — {st.name}
                      </strong>
                      <div className="teacher-post-meta">
                        <span>
                          {st.passwordHash ? "Password set" : "No password"}
                        </span>
                        {st.alternateMobile && <span>· {st.alternateMobile}</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="teacher-danger-btn"
                      onClick={() => handleDeleteStudent(st.roll)}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "holidays" && (
        <div className="teacher-grid-two">
          <div className="teacher-card">
            <h2>Add holiday</h2>
            <form className="teacher-form" onSubmit={handleAddHoliday}>
              <label>
                Holiday name
                <input
                  value={holidayTitle}
                  onChange={(e) => setHolidayTitle(e.target.value)}
                  placeholder="e.g. Winter Break"
                  maxLength={80}
                  required
                />
              </label>
              <div className="teacher-row-two">
                <label>
                  Start date
                  <input
                    type="date"
                    value={holidayStart}
                    onChange={(e) => setHolidayStart(e.target.value)}
                    required
                  />
                </label>
                <label>
                  End date (optional)
                  <input
                    type="date"
                    value={holidayEnd}
                    onChange={(e) => setHolidayEnd(e.target.value)}
                  />
                </label>
              </div>
              <label>
                Note
                <input
                  value={holidayNote}
                  onChange={(e) => setHolidayNote(e.target.value)}
                  placeholder="Optional note"
                  maxLength={120}
                />
              </label>
              <button type="submit" className="teacher-primary-btn">
                Add holiday
              </button>
            </form>
          </div>

          <div className="teacher-card">
            <h2>Holidays list</h2>
            <div className="teacher-holiday-list">
              {(config.holidays || []).map((h, idx) => (
                <div className="teacher-holiday-row" key={h.id || idx}>
                  <div>
                    <strong>{sanitizeText(h.title, 80)}</strong>
                    <div className="teacher-post-meta">
                      <span>
                        {h.startDate
                          ? `${h.startDate}${h.endDate && h.endDate !== h.startDate ? ` to ${h.endDate}` : ""}`
                          : `Month ${Number(h.month) + 1}, Day ${h.day}`}
                      </span>
                      {h.note && <span>· {sanitizeText(h.note, 120)}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="teacher-danger-btn"
                    onClick={() => handleDeleteHoliday(idx)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === "teachers" && (
        <div className="teacher-grid-two">
          <div className="teacher-card">
            <h2>Add teacher contact</h2>
            <form className="teacher-form" onSubmit={handleAddTeacher}>
              <label>
                Teacher name
                <input
                  value={teacherName}
                  onChange={(e) => setTeacherName(e.target.value)}
                  maxLength={60}
                  required
                />
              </label>
              <label>
                Subject
                <input
                  value={teacherSubject}
                  onChange={(e) => setTeacherSubject(e.target.value)}
                  maxLength={50}
                  required
                />
              </label>
              <label>
                Mobile number
                <input
                  value={teacherMobile}
                  onChange={(e) => setTeacherMobile(e.target.value)}
                  maxLength={20}
                />
              </label>
              <label>
                Note
                <input
                  value={teacherNote}
                  onChange={(e) => setTeacherNote(e.target.value)}
                  maxLength={200}
                />
              </label>
              <button type="submit" className="teacher-primary-btn">
                Save teacher
              </button>
            </form>
          </div>

          <div className="teacher-card">
            <h2>Teacher contacts</h2>
            <div className="teacher-student-list">
              {(config.teachers || []).length === 0 ? (
                <p className="teacher-muted">No teacher contacts added yet.</p>
              ) : (
                config.teachers.map((t) => (
                  <div className="teacher-student-row" key={t.id}>
                    <div>
                      <strong>{sanitizeText(t.name, 60)}</strong>
                      <div className="teacher-post-meta">
                        <span>{sanitizeText(t.subject, 50)}</span>
                        {t.mobile && <span>· {sanitizeText(t.mobile, 20)}</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="teacher-danger-btn"
                      onClick={() => handleDeleteTeacher(t.id)}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "chat" && (
        <div className="teacher-card">
          <h2>Class group chat</h2>
          <form className="teacher-form" onSubmit={handleSendTeacherChat}>
            <textarea
              rows="3"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder={`Message ${classLabel} as Teacher...`}
              maxLength={1000}
            />
            <input
              type="file"
              accept="image/*,video/*"
              multiple
              onChange={(e) => setChatFiles([...(e.target.files || [])])}
            />
            <button
              type="submit"
              className="teacher-primary-btn"
              disabled={sendingChat}
            >
              {sendingChat ? "Sending..." : "Send message"}
            </button>
          </form>

          <div className="teacher-post-list">
            {chatMessages.map((m) => (
              <div className="teacher-post-item" key={m.id}>
                <div>
                  <strong>
                    {sanitizeText(m.authorName, 60)} ({m.authorRoll})
                  </strong>
                  <p>{sanitizeText(m.text, 1000)}</p>
                </div>
                <span className="teacher-post-meta">
                  {relativeTime(m.time)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === "settings" && (
        <div className="teacher-card">
          <h2>Class &amp; rotation settings</h2>
          <form className="teacher-form" onSubmit={handleSaveSettings}>
            <div className="teacher-row-two">
              <label>
                Class name
                <input
                  value={classNameInput}
                  onChange={(e) => setClassNameInput(e.target.value)}
                  maxLength={40}
                />
              </label>
              <label>
                Section
                <input
                  value={sectionInput}
                  onChange={(e) => setSectionInput(e.target.value)}
                  maxLength={20}
                />
              </label>
            </div>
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
            <div className="teacher-row-two">
              <label>
                Turn anchor date
                <input
                  type="date"
                  value={anchorDateInput}
                  onChange={(e) => setAnchorDateInput(e.target.value)}
                />
              </label>
              <label>
                Anchor roll no.
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, Number(totalStudentsInput) || 40)}
                  value={anchorRollInput}
                  onChange={(e) => setAnchorRollInput(e.target.value)}
                />
              </label>
            </div>
            <label>
              New teacher passcode (optional)
              <input
                type="password"
                value={newPasscode}
                onChange={(e) => setNewPasscode(e.target.value)}
                placeholder="Leave blank to keep current"
              />
            </label>
            <button
              type="submit"
              className="teacher-primary-btn"
              disabled={savingSettings}
            >
              {savingSettings ? "Saving..." : "Save settings"}
            </button>
          </form>
        </div>
      )}

      {noUpdatePopup && (
        <NoUpdatePopup onClose={() => setNoUpdatePopup(false)} />
      )}

      {toast && (
        <div className="teacher-toast rgb-border" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
