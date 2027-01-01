import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./lib/firebase";
import { useTheme } from "./hooks/useTheme";
import { useAppUpdate } from "./hooks/useAppUpdate";
import TeacherDashboard, {
  computeTurnInfo,
  isTeacherUnlocked,
  lockTeacherAccess,
  TeacherPasswordGate,
} from "./pages/TeacherDashboard";
import {
  subscribeCollection,
  saveSettingsDoc,
  createItem,
  updateItem,
} from "./lib/cloudDb";
import { uploadToCloudinary } from "./lib/cloudinary";
import FileViewerModal from "./components/FileViewerModal";
import ReactionBar from "./components/ReactionBar";
import { toggleEmojiReaction } from "./lib/reactions";
import { classifyFile, loadLocalFileState } from "./lib/fileHelpers";
import spectrumDLogo from "./assets/logo-spectrumd.jpg";
import "./style.css";
import "./teacher.css";
import "./mobile.css";
import "./styles/theme-rgb.css";

const CONFIG_KEY = "class9b-config";
const PROFILE_KEY = "class9b-profile";
const STUDENT_SESSION_KEY = "class9b-student-session";
const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_FILES_BYTES = 35 * 1024 * 1024;

const DEFAULT_SUBJECT_LIST = [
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

const WEEKDAY_OPTIONS = [
  { value: "", label: "Any day" },
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "0", label: "Sunday" },
];

const CALENDAR_WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const TODAY = new Date();

function toLocalDateInput(timestamp) {
  const d = new Date(Number(timestamp) || Date.now());
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatIsoDate(year, monthIndex, day) {
  const y = String(year);
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIsoDate(isoStr) {
  if (!isoStr || typeof isoStr !== "string") return null;
  const parts = isoStr.split("-");
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  const dt = new Date(y, m, d);
  if (Number.isNaN(dt.getTime())) return null;
  return { year: y, month: m, day: d, date: dt };
}

function sanitizeText(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLen);
}

function isValidPhotoUrl(val) {
  if (typeof val !== "string") return false;
  if (val.startsWith("https://")) return true;
  if (
    val.startsWith("data:image/jpeg;base64,") ||
    val.startsWith("data:image/png;base64,")
  ) {
    return val.length <= 180_000;
  }
  return false;
}

function sanitizePhoneHref(mobile) {
  const cleaned = String(mobile || "").replace(/[^+\d]/g, "");
  return cleaned.length >= 7 && cleaned.length <= 16 ? `tel:${cleaned}` : null;
}

function sanitizeSubjectName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

function safeKey(val) {
  return sanitizeText(val, 60).replace(/[^a-zA-Z0-9_-]/g, "_");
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

function normalizeConfig(saved) {
  const hasSubjectsArray = Array.isArray(saved?.subjects);
  const parsedSubjects = hasSubjectsArray
    ? Array.from(
        new Set(
          saved.subjects.map((s) => sanitizeSubjectName(s)).filter(Boolean),
        ),
      )
    : DEFAULT_SUBJECT_LIST;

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

function getClassConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return normalizeConfig({});
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return normalizeConfig({});
  }
}

function writeClassConfig(cfg) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

function getSavedProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== "object") return null;
    const rollNum = Number(p.roll);
    return {
      name: sanitizeText(p.name, 60),
      roll: Number.isInteger(rollNum) && rollNum > 0 ? rollNum : "",
      class: sanitizeText(p.class, 40) || "",
      alternateMobile: sanitizeText(p.alternateMobile, 15),
      photo: isValidPhotoUrl(p.photo) ? p.photo : "",
      keepSignedIn: Boolean(p.keepSignedIn),
    };
  } catch {
    return null;
  }
}

function getActiveStudentSession() {
  try {
    const localRaw = localStorage.getItem(STUDENT_SESSION_KEY);
    if (localRaw) {
      const parsed = JSON.parse(localRaw);
      if (parsed?.roll) return { ...parsed, keepSignedIn: true };
    }
    const sessionRaw = sessionStorage.getItem(STUDENT_SESSION_KEY);
    if (sessionRaw) {
      const parsed = JSON.parse(sessionRaw);
      if (parsed?.roll) return { ...parsed, keepSignedIn: false };
    }
    return null;
  } catch {
    return null;
  }
}

function persistStudentSession(sessionData, keepSignedIn) {
  try {
    localStorage.removeItem(STUDENT_SESSION_KEY);
    sessionStorage.removeItem(STUDENT_SESSION_KEY);
    if (!sessionData?.roll) return;
    const payload = JSON.stringify({
      roll: Number(sessionData.roll),
      signedInAt: Date.now(),
    });
    if (keepSignedIn) {
      localStorage.setItem(STUDENT_SESSION_KEY, payload);
    } else {
      sessionStorage.setItem(STUDENT_SESSION_KEY, payload);
    }
  } catch {}
}

function validateUploadFiles(files = []) {
  let totalBytes = 0;
  for (const file of files) {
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

function resolveResourceType(file) {
  if (file?.resourceType) return file.resourceType;
  const kind = classifyFile(file);
  if (kind === "image") return "image";
  if (kind === "video") return "video";
  return "raw";
}

async function prepareFilesForCloud(rawFiles = []) {
  const results = await Promise.all(
    (rawFiles || []).map(async (f) => {
      if (f?.url && typeof f.url === "string" && f.url.startsWith("https://")) {
        return {
          name: sanitizeText(f.name, 120),
          type: sanitizeText(f.type, 80) || "application/octet-stream",
          url: f.url,
          publicId: sanitizeText(f.publicId, 160),
          resourceType: resolveResourceType(f),
        };
      }
      const blobOrFile = f?.blob || f;
      if (!blobOrFile) return null;
      const res = await uploadToCloudinary(blobOrFile);
      return {
        name: sanitizeText(f.name || blobOrFile.name || "attachment", 120),
        type: sanitizeText(
          f.type || blobOrFile.type || "application/octet-stream",
          80,
        ),
        url: res.url,
        publicId: sanitizeText(res.publicId, 160),
        resourceType: res.resourceType || resolveResourceType(blobOrFile),
      };
    }),
  );
  return results.filter(Boolean);
}

function relativeTime(timestamp) {
  const ts = Number(timestamp) || Date.now();
  const minutes = Math.max(1, Math.floor((Date.now() - ts) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours > 1 ? "s" : ""} ago`;
  return new Date(ts).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

function Icon({ name, size = 19 }) {
  const icons = {
    menu: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    ),
    home: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </svg>
    ),
    book: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" />
        <path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 10h8" />
      </svg>
    ),
    question: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.9 1.2-2.2 1.5-2.2 3.2M12 17h.01" />
      </svg>
    ),
    plus: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    ),
    calendar: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
      </svg>
    ),
    search: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </svg>
    ),
    image: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path d="m21 15-5-5L5 20" />
      </svg>
    ),
    video: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="13" height="14" rx="2" />
        <path d="m16 10 5-3v10l-5-3z" />
      </svg>
    ),
    arrow: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    ),
    clock: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    ),
    send: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m22 2-7 20-4-9-9-4Z" />
        <path d="M22 2 11 13" />
      </svg>
    ),
    close: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m18 6-12 12M6 6l12 12" />
      </svg>
    ),
    check: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m5 12 4 4L19 6" />
      </svg>
    ),
    spark: (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
      </svg>
    ),
  };

  return icons[name] || null;
}

function FeedSkeletonList({ count = 2 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, idx) => (
        <article className="entry-card rgb-border" aria-hidden="true" key={idx}>
          <div className="entry-accent" />
          <div className="entry-main">
            <div className="entry-avatar avatar-0" />
            <div className="entry-content" style={{ width: "100%" }}>
              <div
                style={{
                  height: 14,
                  width: "35%",
                  borderRadius: 6,
                  background: "currentColor",
                  opacity: 0.14,
                  marginBottom: 10,
                }}
              />
              <div
                style={{
                  height: 18,
                  width: "65%",
                  borderRadius: 6,
                  background: "currentColor",
                  opacity: 0.18,
                  marginBottom: 8,
                }}
              />
              <div
                style={{
                  height: 13,
                  width: "90%",
                  borderRadius: 6,
                  background: "currentColor",
                  opacity: 0.12,
                }}
              />
            </div>
          </div>
        </article>
      ))}
    </>
  );
}

function NoUpdatePopup({ onClose }) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="profile-modal rgb-border" role="dialog" aria-modal="true">
        <button
          type="button"
          className="modal-close"
          onClick={onClose}
          aria-label="Close popup"
        >
          <Icon name="close" />
        </button>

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

function ProfileAvatar({ profile, className = "" }) {
  const validPhoto = isValidPhotoUrl(profile?.photo) ? profile.photo : "";

  return validPhoto ? (
    <img
      key={validPhoto.slice(0, 48)}
      className={`profile-avatar-image ${className}`}
      src={validPhoto}
      alt={`${sanitizeText(profile?.name, 60) || "Student"} profile`}
    />
  ) : (
    <span className={className}>
      {(sanitizeText(profile?.name, 60) || "+").slice(0, 1).toUpperCase()}
    </span>
  );
}

function AttachmentPreview({ file, onOpenFile }) {
  const [url, setUrl] = useState("");
  const kind = classifyFile(file);
  const localState = loadLocalFileState(file);
  const hasLocalEdit = Boolean(
    localState?.editedImageDataUrl ||
      localState?.personalNotes ||
      localState?.textContent ||
      localState?.rotation,
  );

  useEffect(() => {
    if (file?.url && typeof file.url === "string" && file.url.startsWith("https://")) {
      setUrl(file.url);
      return;
    }
    if (!file?.blob) {
      setUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const safeName = sanitizeText(file?.name, 120) || "attachment";
  const effectiveFile = {
    ...file,
    name: safeName,
    url: file?.url || url,
  };

  return (
    <div className="attachment rgb-border">
      {kind === "video" && url ? (
        <video src={url} controls preload="metadata" aria-label={safeName} />
      ) : kind === "image" && url ? (
        <img
          src={localState?.editedImageDataUrl || url}
          alt={safeName}
          style={{ cursor: onOpenFile ? "pointer" : "default" }}
          onClick={() => onOpenFile?.(effectiveFile)}
        />
      ) : (
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid currentColor",
            fontSize: 12,
          }}
        >
          <strong>[{kind.toUpperCase()}]</strong> {safeName}
        </div>
      )}

      <span>
        {safeName}
        {hasLocalEdit ? " · Edited locally" : ""}
      </span>

      {onOpenFile && (
        <button
          type="button"
          className="reply-button rgb-border"
          style={{ marginTop: 6 }}
          onClick={(e) => {
            e.stopPropagation();
            onOpenFile(effectiveFile);
          }}
        >
          Open / Rotate / Edit / Annotate
        </button>
      )}
    </div>
  );
}

function EntryCard({
  entry,
  profile,
  classLabel,
  viewerTick,
  onOpenFile,
  onReply,
  onReact,
  onCopy,
}) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [copied, setCopied] = useState(false);

  const isDoubt = entry.type === "doubt";
  const replyCount = Array.isArray(entry.replies) ? entry.replies.length : 0;
  const authorName = sanitizeText(entry.name, 60) || "Student";
  const subjectName = sanitizeText(entry.subject, 40) || "General";
  const initials = authorName
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const authorPhoto =
    Number(profile?.roll) === Number(entry.roll) &&
    isValidPhotoUrl(profile?.photo)
      ? profile.photo
      : "";

  const currentUserId = `roll-${profile?.roll || "anon"}`;

  return (
    <article className="entry-card rgb-border">
      <div className="entry-accent" />

      <div className="entry-top">
        <span
          className={`subject-dot ${subjectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        />
        <span className="entry-subject">{subjectName}</span>
        <span className={isDoubt ? "type-pill doubt-pill" : "type-pill"}>
          {isDoubt ? "QUESTION" : "CLASSWORK"}
        </span>
        {isDoubt && (
          <span className="type-pill">
            {replyCount > 0
              ? `${replyCount} ANSWER${replyCount > 1 ? "S" : ""}`
              : "OPEN"}
          </span>
        )}
        <span className="entry-time">{relativeTime(entry.time)}</span>
      </div>

      <div className="entry-main">
        {authorPhoto ? (
          <img
            className="entry-avatar profile-avatar-image"
            src={authorPhoto}
            alt={`${authorName} avatar`}
          />
        ) : (
          <div className={`entry-avatar avatar-${Number(entry.roll) % 5 || 0}`}>
            {initials || "ST"}
          </div>
        )}

        <div className="entry-content">
          <div className="entry-author">
            <strong>{authorName}</strong>
            <span>
              {entry.roll === "T"
                ? `Teacher · ${classLabel}`
                : `${classLabel} · Roll no. ${sanitizeText(String(entry.roll ?? ""), 5)}`}
            </span>
          </div>

          <h3>{sanitizeText(entry.title, 120)}</h3>
          <p>{sanitizeText(entry.body, 2000)}</p>

          {entry.files?.length > 0 && (
            <div className="attachment-grid" data-viewer-sync={viewerTick}>
              {entry.files.map((file, index) => (
                <AttachmentPreview
                  file={file}
                  onOpenFile={onOpenFile}
                  key={`${safeKey(file?.name)}-${index}`}
                />
              ))}
            </div>
          )}

          <ReactionBar
            reactions={entry.reactions}
            currentUserId={currentUserId}
            onToggleReaction={(emoji) => onReact?.(emoji)}
          />

          {isDoubt && (
            <div className="reply-area">
              {entry.replies?.map((reply, i) => {
                const replyPhoto =
                  Number(profile?.roll) === Number(reply.roll) &&
                  isValidPhotoUrl(profile?.photo)
                    ? profile.photo
                    : "";

                return (
                  <div className="reply-item" key={i}>
                    {replyPhoto ? (
                      <img
                        className="reply-avatar profile-avatar-image"
                        src={replyPhoto}
                        alt={`${sanitizeText(reply.name, 40) || "Classmate"} avatar`}
                      />
                    ) : (
                      <span className="reply-avatar">
                        {(sanitizeText(reply.name, 40) || "C")
                          .slice(0, 1)
                          .toUpperCase()}
                      </span>
                    )}
                    <div>
                      <strong>
                        {sanitizeText(reply.name, 60)}
                        <small>
                          {classLabel} · Roll{" "}
                          {sanitizeText(String(reply.roll ?? "—"), 5)}
                        </small>
                      </strong>
                      <p>{sanitizeText(reply.text, 1000)}</p>
                    </div>
                  </div>
                );
              })}

              {replying ? (
                <form
                  className="reply-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const cleanReply = sanitizeText(replyText, 1000).trim();
                    if (!cleanReply) return;
                    await onReply({
                      name: sanitizeText(profile?.name, 60) || "Classmate",
                      roll: profile?.roll || "—",
                      class: classLabel,
                      text: cleanReply,
                    });
                    setReplyText("");
                    setReplying(false);
                  }}
                >
                  <input
                    aria-label="Write a reply"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a helpful reply..."
                    maxLength={1000}
                    autoFocus
                  />
                  <button aria-label="Send reply" type="submit">
                    <Icon name="send" size={16} />
                  </button>
                </form>
              ) : (
                <button
                  className="reply-button rgb-border"
                  onClick={() => setReplying(true)}
                >
                  <Icon name="plus" size={14} /> Add an answer
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="entry-footer">
        <span>
          <span className="footer-check">
            <Icon name="check" size={12} />
          </span>
          Shared with {classLabel}
        </span>

        {!isDoubt && (
          <button
            onClick={() => {
              const text = `${sanitizeText(entry.title, 120)} — ${sanitizeText(entry.body, 2000)}`;
              navigator.clipboard?.writeText(text).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
              onCopy?.();
            }}
            title="Copy post text"
          >
            {copied ? "Copied" : "Copy details"}
          </button>
        )}
      </div>
    </article>
  );
}

function ProfileModal({
  profile,
  classLabel,
  totalStudents = 40,
  registeredStudents = [],
  standalone = false,
  updateState = null,
  onSave,
  onClose,
  onSwitchToTeacher,
}) {
  const existingSession = getActiveStudentSession();
  const [name, setName] = useState(profile?.name || "");
  const [roll, setRoll] = useState(profile?.roll ? String(profile.roll) : "");
  const [studentPassword, setStudentPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [keepSignedIn, setKeepSignedIn] = useState(
    existingSession?.keepSignedIn ?? profile?.keepSignedIn ?? true,
  );
  const [alternateMobile, setAlternateMobile] = useState(
    profile?.alternateMobile || "",
  );
  const [photo, setPhoto] = useState(profile?.photo || "");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    setPhoto(profile?.photo || "");
  }, [profile?.photo]);

  function selectPhoto(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      return setError("Choose an image file for your profile picture.");
    }
    if (file.size > 5 * 1024 * 1024) {
      return setError("Choose a picture smaller than 5 MB.");
    }

    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 180 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.62);
        setPhoto(isValidPhotoUrl(dataUrl) ? dataUrl : "");
        setError("");
      };
      image.onerror = () =>
        setError("This picture could not be opened. Try another image.");
      image.src = reader.result;
    };
    reader.onerror = () =>
      setError("This picture could not be read. Try another image.");
    reader.readAsDataURL(file);
  }

  const matchedRoster = registeredStudents.find(
    (s) => Number(s.roll) === Number(roll),
  );

  return (
    <div className="modal-backdrop">
      <form
        className="profile-modal rgb-border"
        onSubmit={async (e) => {
          e.preventDefault();
          if (verifying) return;
          setVerifying(true);
          setError("");

          try {
            const rollNum = Number(roll);
            if (!rollNum || rollNum < 1 || rollNum > totalStudents) {
              return setError(
                `Roll number must be from 1 to ${totalStudents}.`,
              );
            }

            const rosterAccount = registeredStudents.find(
              (s) => Number(s.roll) === rollNum,
            );
            if (!rosterAccount) {
              return setError(
                "No student account found for this roll number. Ask your teacher to create your account first.",
              );
            }

            const isSameAlreadySignedIn =
              existingSession &&
              Number(existingSession.roll) === rollNum &&
              Number(profile?.roll) === rollNum &&
              !studentPassword;

            const storedSecret = rosterAccount.passwordHash || "";
            if (storedSecret) {
              if (!isSameAlreadySignedIn) {
                const ok = await verifySecret(studentPassword, storedSecret);
                if (!ok) {
                  return setError(
                    "Incorrect student password. Enter the password set by your teacher.",
                  );
                }
              }
            } else if (!isSameAlreadySignedIn) {
              return setError(
                "Ask your teacher to set a password for this student account.",
              );
            }

            const finalName = sanitizeText(
              name.trim() || rosterAccount.name || "",
              60,
            ).trim();
            if (finalName.length < 2) {
              return setError("Please enter your name.");
            }

            persistStudentSession({ roll: rollNum }, keepSignedIn);

            onSave({
              name: finalName,
              roll: rollNum,
              class: classLabel,
              alternateMobile: alternateMobile
                .replace(/[^\d\s]/g, "")
                .slice(0, 12),
              photo,
              keepSignedIn,
            });
          } finally {
            setVerifying(false);
          }
        }}
      >
        {!standalone && onClose && (
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="close" />
          </button>
        )}

        <span className="eyebrow">YOUR {classLabel.toUpperCase()} PROFILE</span>
        <h2 className="rgb-text">
          {profile?.name
            ? "Edit your profile."
            : "Sign in to your class profile."}
        </h2>
        <p>
          Student accounts and passwords are set by your teacher. Enter your
          registered roll number and student password to sign in.
        </p>

        <label>
          Class &amp; roll number
          <div className="class-roll-fields">
            <input value={classLabel} disabled aria-label="Class" />
            <input
              type="number"
              min="1"
              max={totalStudents}
              value={roll}
              onChange={(e) => {
                const val = e.target.value;
                setRoll(val);
                const found = registeredStudents.find(
                  (s) => Number(s.roll) === Number(val),
                );
                if (found) {
                  setName(sanitizeText(found.name, 60));
                  setAlternateMobile(sanitizeText(found.alternateMobile, 15));
                }
              }}
              placeholder="Roll no."
              required
            />
          </div>
        </label>

        <label>
          Your name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Aanya Sharma"
            maxLength={60}
            required
          />
        </label>

        <label>
          Student password
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type={showPassword ? "text" : "password"}
              value={studentPassword}
              onChange={(e) => setStudentPassword(e.target.value)}
              placeholder={
                matchedRoster?.passwordHash
                  ? "Enter your student password"
                  : "Teacher-assigned student password"
              }
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="text-button rgb-border"
              onClick={() => setShowPassword((prev) => !prev)}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={keepSignedIn}
            onChange={(e) => setKeepSignedIn(e.target.checked)}
          />
          <span>Keep me signed in on this device</span>
        </label>

        <label>
          Alternate mobile number (optional)
          <input
            value={alternateMobile}
            onChange={(e) =>
              setAlternateMobile(
                e.target.value.replace(/[^\d\s]/g, "").slice(0, 12),
              )
            }
            placeholder="Alternate 10-digit number"
            inputMode="numeric"
          />
        </label>

        <label className="photo-label">
          Profile picture
          <span className="photo-controls">
            <ProfileAvatar
              profile={{ name, photo }}
              className="profile-photo-preview"
            />
            <input
              type="file"
              accept="image/*"
              onChange={(e) => selectPhoto(e.target.files?.[0])}
            />
            {photo && (
              <button
                type="button"
                className="photo-remove"
                onClick={() => setPhoto("")}
              >
                Remove picture
              </button>
            )}
          </span>
        </label>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <button
          className="primary-button modal-submit rgb-pill"
          type="submit"
          disabled={verifying}
        >
          {verifying ? "Signing in..." : "Save & sign in"}{" "}
          <Icon name="arrow" size={16} />
        </button>

        {updateState && (
          <button
            type="button"
            className="primary-button rgb-pill modal-submit"
            disabled={updateState.checking || updateState.updating}
            onClick={updateState.onUpdateApp}
          >
            {updateState.updating
              ? "Updating..."
              : updateState.checking
                ? "Checking..."
                : updateState.updateAvailable
                  ? `Update App${updateState.latestBuild?.shortSha ? ` (${updateState.latestBuild.shortSha})` : " (New)"}`
                  : "Update App"}
          </button>
        )}

        {onSwitchToTeacher && (
          <button
            type="button"
            className="teacher-secondary-btn modal-submit"
            onClick={onSwitchToTeacher}
          >
            Switch to Teacher Dashboard
          </button>
        )}
      </form>
    </div>
  );
}

function TeacherCornerPanel({
  teachers = [],
  subjects = DEFAULT_SUBJECT_LIST,
  canManageSubjects = false,
  onOpenTeacherMode,
  onAddSubject,
  onRemoveSubject,
}) {
  const [filter, setFilter] = useState("");
  const [newSubject, setNewSubject] = useState("");

  const filtered = teachers.filter((tch) =>
    `${sanitizeText(tch.name, 60)} ${sanitizeText(tch.subject, 40)} ${sanitizeText(tch.mobile, 20)} ${sanitizeText(tch.note, 200)}`
      .toLowerCase()
      .includes(sanitizeText(filter, 80).trim().toLowerCase()),
  );

  return (
    <div className="entry-list">
      <div className="subject-manager-box rgb-border">
        <strong>Class subjects</strong>
        <div className="subject-manager-chips">
          {subjects.map((subj) => (
            <span className="subject-chip-item rgb-border" key={subj}>
              {subj}
              {canManageSubjects && (
                <button
                  type="button"
                  aria-label={`Remove ${subj}`}
                  onClick={() => onRemoveSubject?.(subj)}
                >
                  x
                </button>
              )}
            </span>
          ))}
        </div>

        {canManageSubjects ? (
          <form
            className="subject-manager-row"
            onSubmit={(e) => {
              e.preventDefault();
              const cleaned = sanitizeSubjectName(newSubject);
              if (!cleaned) return;
              onAddSubject?.(cleaned);
              setNewSubject("");
            }}
          >
            <input
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder="New subject name (e.g. Sanskrit)"
              aria-label="New subject name"
              maxLength={40}
            />
            <button type="submit" className="primary-button rgb-pill">
              + Add
            </button>
          </form>
        ) : (
          <div className="subject-manager-row">
            <small>Only a teacher can add or remove subjects.</small>
            {onOpenTeacherMode && (
              <button
                type="button"
                className="text-button rgb-border"
                onClick={onOpenTeacherMode}
              >
                Switch to Teacher Dashboard
              </button>
            )}
          </div>
        )}
      </div>

      <div className="feed-tools">
        <label className="search-box rgb-border">
          <Icon name="search" size={17} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search teacher or subject..."
            maxLength={80}
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state rgb-border">
          <strong>No teacher contacts listed yet.</strong>
          <span>
            Only the teacher can add teacher contact details from the Teacher
            Dashboard.
          </span>
        </div>
      ) : (
        filtered.map((tch, idx) => {
          const tName = sanitizeText(tch.name, 60) || "Teacher";
          const tInitials = tName
            .split(" ")
            .map((p) => p[0])
            .filter(Boolean)
            .join("")
            .slice(0, 2)
            .toUpperCase();
          const phoneHref = sanitizePhoneHref(tch.mobile);
          return (
            <article className="entry-card rgb-border" key={safeKey(tch.id) || idx}>
              <div className="entry-main">
                <div className="entry-avatar avatar-1">
                  {tInitials || "TC"}
                </div>
                <div className="entry-content">
                  <div className="entry-author">
                    <strong>{tName}</strong>
                    <span>{sanitizeText(tch.subject, 50)}</span>
                  </div>
                  <p>
                    Contact mobile:{" "}
                    {phoneHref ? (
                      <a href={phoneHref}>{sanitizeText(tch.mobile, 20)}</a>
                    ) : (
                      <span>Not listed</span>
                    )}
                  </p>
                  {tch.note && <p>{sanitizeText(tch.note, 200)}</p>}
                </div>
              </div>
            </article>
          );
        })
      )}
    </div>
  );
}

function DatesCalendar({ holidays = DEFAULT_HOLIDAYS }) {
  const events = (holidays || []).map((item, idx) => {
    const start = item.startDate
      ? new Date(`${sanitizeText(item.startDate, 10)}T00:00:00`)
      : new Date(
          new Date().getFullYear(),
          Number(item.month) || 0,
          Number(item.day) || 1,
        );
    const end = item.endDate
      ? new Date(`${sanitizeText(item.endDate, 10)}T00:00:00`)
      : start;
    const isRange = item.endDate && item.endDate !== item.startDate;
    const noteText = sanitizeText(item.note, 120);

    return {
      key: `${safeKey(item.title)}-${idx}`,
      title: sanitizeText(item.title, 80) || "Holiday",
      note: isRange
        ? `${noteText} (${sanitizeText(item.startDate, 10)} to ${sanitizeText(item.endDate, 10)})`
        : noteText,
      date: start,
      endDate: end,
      kind: "holiday",
    };
  });

  events.sort((a, b) => a.date - b.date);

  return (
    <>
      <div className="calendar-privacy rgb-border">
        <Icon name="spark" size={18} />
        <span>
          Saturdays, Sundays, and teacher holiday ranges have no roll turns;
          turns continue on the next school day.
        </span>
      </div>

      <div className="dates-list">
        {events.map((event) => (
          <article className="date-card rgb-border" key={event.key}>
            <div className={`date-badge ${event.kind}`}>
              <strong>
                {event.date.toLocaleDateString("en-IN", { day: "2-digit" })}
              </strong>
              <span>
                {event.date.toLocaleDateString("en-IN", { month: "short" })}
              </span>
            </div>

            <div className="date-info">
              <strong>{event.title}</strong>
              <span>{event.note}</span>
            </div>

            <time>
              {event.date.toLocaleDateString("en-IN", {
                weekday: "short",
                year: "numeric",
              })}
            </time>
          </article>
        ))}
      </div>
    </>
  );
}

function ClassmatesPanel({ students = [], profile, classLabel, onConnect }) {
  const [filter, setFilter] = useState("");

  const roster = useMemo(() => {
    const list = [...students];
    if (
      profile?.name &&
      profile?.roll &&
      !list.some((s) => Number(s.roll) === Number(profile.roll))
    ) {
      list.push(profile);
    }
    return list.sort((a, b) => Number(a.roll) - Number(b.roll));
  }, [students, profile]);

  const filtered = roster.filter((st) =>
    `${sanitizeText(st.name, 60)} ${Number(st.roll) || ""} ${classLabel}`
      .toLowerCase()
      .includes(sanitizeText(filter, 80).trim().toLowerCase()),
  );

  return (
    <div className="entry-list">
      <div className="feed-tools">
        <label className="search-box rgb-border">
          <Icon name="search" size={17} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find classmate by name or roll no."
            maxLength={80}
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state rgb-border">
          <strong>No classmates found.</strong>
          <span>
            Ask your teacher to add student accounts in the Teacher Dashboard.
          </span>
        </div>
      ) : (
        filtered.map((st, idx) => {
          const sName = sanitizeText(st.name, 60) || "Student";
          const sInitials = sName
            .split(" ")
            .map((p) => p[0])
            .filter(Boolean)
            .join("")
            .slice(0, 2)
            .toUpperCase();
          const sRoll = Number(st.roll) || idx + 1;
          const sPhoto =
            Number(profile?.roll) === sRoll && isValidPhotoUrl(profile?.photo)
              ? profile.photo
              : "";

          return (
            <article className="entry-card rgb-border" key={sRoll}>
              <div className="entry-main">
                {sPhoto ? (
                  <img
                    className="entry-avatar profile-avatar-image"
                    src={sPhoto}
                    alt={`${sName} avatar`}
                  />
                ) : (
                  <div className={`entry-avatar avatar-${sRoll % 5 || 0}`}>
                    {sInitials || "ST"}
                  </div>
                )}
                <div className="entry-content">
                  <div className="entry-author">
                    <strong>{sName}</strong>
                    <span>
                      {classLabel} · Roll no. {sRoll}
                    </span>
                  </div>
                  {st.alternateMobile && (
                    <p>
                      Alternate contact: {sanitizeText(st.alternateMobile, 15)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="text-button rgb-border"
                  onClick={() => onConnect(st)}
                >
                  Say hi in chat <Icon name="arrow" size={14} />
                </button>
              </div>
            </article>
          );
        })
      )}
    </div>
  );
}

function GroupChatPanel({
  messages,
  profile,
  classLabel,
  viewerTick,
  onOpenFile,
  onSendMessage,
  onReactMessage,
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const fileRef = useRef(null);
  const bottomRef = useRef(null);

  const currentUserId = `roll-${profile?.roll || "anon"}`;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length]);

  useEffect(() => {
    function onScroll() {
      const el = bottomRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setShowJumpToLatest(rect.top > window.innerHeight + 120);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    if (sending) return;
    if (!profile?.name || !profile?.roll) {
      return setError("Sign in to your student profile first to send messages.");
    }
    const cleanText = sanitizeText(text, 1000).trim();
    const fileErr = validateUploadFiles(files);
    if (fileErr) {
      return setError(fileErr);
    }
    if (!cleanText && files.length === 0) {
      return setError("Type a message or attach a file.");
    }
    setError("");
    setSending(true);
    try {
      const sent = await onSendMessage({
        authorName: sanitizeText(profile.name, 60),
        authorRoll: profile.roll,
        authorClass: classLabel,
        isTeacher: false,
        text: cleanText,
        files: files.map((f) => ({
          name: sanitizeText(f.name, 120),
          type: f.type || "application/octet-stream",
          size: f.size,
          blob: f,
        })),
        reactions: {},
        time: Date.now(),
      });
      if (sent !== false) {
        setText("");
        setFiles([]);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="entry-list">
      <div className="entry-card rgb-border">
        <form onSubmit={handleSubmit}>
          <label className="form-label">
            Message {classLabel} group chat
            <textarea
              rows="3"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Discuss lessons, share notes, or ask a quick question..."
              maxLength={1000}
            />
          </label>

          <input
            ref={fileRef}
            className="hidden-file-input"
            type="file"
            accept="*/*"
            multiple
            onChange={(e) => {
              const selected = [...(e.target.files || [])];
              const fileErr = validateUploadFiles(selected);
              if (fileErr) {
                setError(fileErr);
              } else {
                setError("");
              }
              const valid = selected.filter(
                (f) =>
                  Number(f.size || 0) > 0 &&
                  Number(f.size || 0) <= MAX_SINGLE_FILE_BYTES,
              );
              setFiles((prev) => [...prev, ...valid].slice(0, 5));
              e.target.value = "";
            }}
          />

          <div className="attachment-picker">
            <button type="button" onClick={() => fileRef.current?.click()}>
              <Icon name="image" size={18} /> Attach any file format
            </button>
            <span>{files.length} file(s) attached (max 5 · 10 MB each)</span>
          </div>

          {files.length > 0 && (
            <div className="selected-files">
              {files.map((file, index) => (
                <span key={`${safeKey(file.name)}-${index}`}>
                  <Icon
                    name={file.type?.startsWith("video/") ? "video" : "image"}
                    size={14}
                  />
                  {sanitizeText(file.name, 60)}
                  <button
                    type="button"
                    aria-label={`Remove ${sanitizeText(file.name, 60)}`}
                    onClick={() =>
                      setFiles((items) => items.filter((_, i) => i !== index))
                    }
                  >
                    <Icon name="close" size={13} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <div className="composer-foot">
            <span>
              {classLabel} · Roll{" "}
              {sanitizeText(String(profile?.roll ?? "—"), 5)}
            </span>
            <button
              className="primary-button rgb-pill"
              type="submit"
              disabled={sending}
            >
              {sending ? "Sending..." : "Send message"}{" "}
              <Icon name="send" size={15} />
            </button>
          </div>
        </form>
      </div>

      {messages.length === 0 ? (
        <div className="empty-state rgb-border">
          <strong>No chat messages yet.</strong>
          <span>Start the conversation with {classLabel}.</span>
        </div>
      ) : (
        messages.map((msg) => {
          const msgPhoto =
            Number(profile?.roll) === Number(msg.authorRoll) &&
            isValidPhotoUrl(profile?.photo)
              ? profile.photo
              : "";
          const senderName = sanitizeText(msg.authorName, 60) || "Student";

          return (
            <article className="entry-card rgb-border" key={safeKey(msg.id)}>
              <div className="entry-main">
                {msgPhoto ? (
                  <img
                    className="entry-avatar profile-avatar-image"
                    src={msgPhoto}
                    alt={`${senderName} avatar`}
                  />
                ) : (
                  <div
                    className={`entry-avatar avatar-${Number(msg.authorRoll) % 5 || 0}`}
                  >
                    {senderName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="entry-content">
                  <div className="entry-author">
                    <strong>{senderName}</strong>
                    <span>
                      {msg.isTeacher
                        ? `Teacher · ${classLabel}`
                        : `${classLabel} · Roll no. ${sanitizeText(String(msg.authorRoll ?? ""), 5)}`}
                    </span>
                    <span className="entry-time">{relativeTime(msg.time)}</span>
                  </div>
                  {msg.text && <p>{sanitizeText(msg.text, 1000)}</p>}
                  {msg.files?.length > 0 && (
                    <div className="attachment-grid" data-viewer-sync={viewerTick}>
                      {msg.files.map((file, i) => (
                        <AttachmentPreview
                          file={file}
                          onOpenFile={onOpenFile}
                          key={`${safeKey(file?.name)}-${i}`}
                        />
                      ))}
                    </div>
                  )}

                  <ReactionBar
                    compact
                    reactions={msg.reactions}
                    currentUserId={currentUserId}
                    onToggleReaction={(emoji) => onReactMessage?.(msg, emoji)}
                  />
                </div>
              </div>
            </article>
          );
        })
      )}

      <div ref={bottomRef} />

      {showJumpToLatest && messages.length > 0 && (
        <div className="load-more-row">
          <button
            type="button"
            onClick={() =>
              bottomRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "end",
              })
            }
          >
            Jump to latest message <Icon name="arrow" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function Composer({
  type,
  profile,
  classLabel,
  subjects = DEFAULT_SUBJECT_LIST,
  onClose,
  onSave,
}) {
  const effectiveSubjects = subjects.length > 0 ? subjects : ["General"];
  const [subject, setSubject] = useState(effectiveSubjects[0]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!effectiveSubjects.includes(subject)) {
      setSubject(effectiveSubjects[0]);
    }
  }, [effectiveSubjects, subject]);

  const inputRef = useRef(null);
  const isDoubt = type === "doubt";

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    if (!profile || !profile.name || !profile.roll) return;
    const cleanTitle = sanitizeText(title, 100).trim();
    const cleanBody = sanitizeText(body, 2000).trim();
    if (cleanTitle.length < 3) {
      return setError("Add a short, clear title.");
    }
    if (!cleanBody) {
      return setError(
        isDoubt
          ? "Tell the class what you are stuck on."
          : "Add a note about today's work.",
      );
    }

    const fileErr = validateUploadFiles(files);
    if (fileErr) {
      return setError(fileErr);
    }

    const validSubject = effectiveSubjects.includes(subject)
      ? subject
      : effectiveSubjects[0];

    setSaving(true);
    try {
      await onSave({
        type: isDoubt ? "doubt" : "work",
        subject: validSubject,
        title: cleanTitle,
        body: cleanBody,
        name: sanitizeText(profile.name, 60),
        roll: profile.roll,
        class: classLabel,
        time: Date.now(),
        files: files.map((file) => ({
          name: sanitizeText(file.name, 120),
          type: file.type || "application/octet-stream",
          size: file.size,
          blob: file,
        })),
        reactions: {},
        replies: [],
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="composer-modal rgb-border" onSubmit={submit}>
        <div className="composer-head">
          <div>
            <span className="eyebrow">
              {classLabel.toUpperCase()} ·{" "}
              {isDoubt ? "ASK THE CLASS" : "SHARE WHAT YOU DID"}
            </span>
            <h2 className="rgb-text">
              {isDoubt ? "Ask a doubt" : "Share today's work"}
            </h2>
          </div>
          <button
            type="button"
            className="modal-close static-close"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="composer-author">
          <ProfileAvatar profile={profile} className="profile-avatar" />
          <span>
            <b>{sanitizeText(profile?.name, 60) || "Your name"}</b>
            <small>
              {classLabel} · Roll no.{" "}
              {sanitizeText(String(profile?.roll ?? "—"), 5)}
            </small>
          </span>
          <span className="share-badge">Visible to {classLabel}</span>
        </div>

        <label className="form-label">
          Subject
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            {effectiveSubjects.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <label className="form-label">
          A short title
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              isDoubt
                ? "e.g. I'm stuck on question 4..."
                : "e.g. Today's fractions worksheet"
            }
            maxLength={100}
          />
        </label>

        <label className="form-label">
          {isDoubt ? "What would you like help with?" : "Tell us a little more"}
          <textarea
            rows="4"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
            placeholder={
              isDoubt
                ? "Show where you got stuck. The more detail, the easier it is to help."
                : "What did you work on today? Any tricky bits or helpful notes for your classmates?"
            }
          />
          <span className="char-count">{body.length}/2000</span>
        </label>

        <input
          ref={inputRef}
          className="hidden-file-input"
          type="file"
          accept="*/*"
          multiple
          onChange={(e) => {
            const selected = [...(e.target.files || [])];
            const fileErr = validateUploadFiles(selected);
            if (fileErr) {
              setError(fileErr);
            } else {
              setError("");
            }
            const valid = selected.filter(
              (file) =>
                Number(file.size || 0) > 0 &&
                Number(file.size || 0) <= MAX_SINGLE_FILE_BYTES,
            );
            setFiles((current) => [...current, ...valid].slice(0, 5));
            e.target.value = "";
          }}
        />

        <div className="attachment-picker">
          <button type="button" onClick={() => inputRef.current?.click()}>
            <Icon name="image" size={18} /> Add any file format
          </button>
          <span>Up to 5 files · 10 MB each · 35 MB total</span>
        </div>

        {files.length > 0 && (
          <div className="selected-files">
            {files.map((file, index) => (
              <span key={`${safeKey(file.name)}-${index}`}>
                <Icon
                  name={file.type?.startsWith("video/") ? "video" : "image"}
                  size={14}
                />
                {sanitizeText(file.name, 60)}
                <button
                  type="button"
                  aria-label={`Remove ${sanitizeText(file.name, 60)}`}
                  onClick={() =>
                    setFiles((items) => items.filter((_, i) => i !== index))
                  }
                >
                  <Icon name="close" size={13} />
                </button>
              </span>
            ))}
          </div>
        )}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div className="composer-foot">
          <span>
            <Icon name="check" size={14} />
            Be kind. Keep it class-appropriate.
          </span>
          <button
            className="primary-button rgb-pill"
            type="submit"
            disabled={saving}
          >
            {saving
              ? "Posting..."
              : isDoubt
                ? "Post your doubt"
                : `Share with ${classLabel}`}
            <Icon name="send" size={15} />
          </button>
        </div>
      </form>
    </div>
  );
}

function MobileBottomTabs({ page, onSelect }) {
  const mainTabs = [
    { id: "home", label: "Home", icon: "home" },
    { id: "history", label: "Archive", icon: "book" },
    { id: "doubts", label: "Doubts", icon: "question" },
    { id: "chat", label: "Chat", icon: "send" },
  ];

  return (
    <nav
      className="mobile-bottom-tabs rgb-border"
      aria-label="Quick section tabs"
      style={{
        position: "fixed",
        left: 10,
        right: 10,
        bottom: "calc(10px + env(safe-area-inset-bottom, 0px))",
        zIndex: 45,
        display: "grid",
        gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
        gap: 6,
        padding: 6,
        borderRadius: 18,
        backdropFilter: "blur(12px)",
      }}
    >
      {mainTabs.map((item) => {
        const active = page === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={active ? "mobile-tab-btn active rgb-pill" : "mobile-tab-btn"}
            onClick={() => onSelect(item.id)}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              minHeight: 46,
              padding: "6px 4px",
              borderRadius: 14,
              border: "none",
              background: active ? undefined : "transparent",
              color: "inherit",
              fontSize: 11,
              fontWeight: active ? 700 : 500,
              cursor: "pointer",
            }}
          >
            <Icon name={item.icon} size={17} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function App({ onOpenTeacherMode }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const [config, setConfig] = useState(getClassConfig);
  const classLabel = useMemo(() => formatClassLabel(config), [config]);

  const [profile, setProfile] = useState(() => {
    const saved = getSavedProfile();
    const session = getActiveStudentSession();
    if (
      !saved?.roll ||
      !session ||
      Number(session.roll) !== Number(saved.roll)
    ) {
      return null;
    }
    const rosterMatch = (getClassConfig().students || []).find(
      (s) => Number(s.roll) === Number(saved.roll),
    );
    if (!rosterMatch) return null;
    return {
      ...saved,
      name: sanitizeText(saved.name || rosterMatch.name, 60),
      class: formatClassLabel(getClassConfig()),
      photo: isValidPhotoUrl(saved.photo) ? saved.photo : "",
      keepSignedIn: Boolean(session.keepSignedIn),
    };
  });

  const isSignedIn = Boolean(profile?.name && profile?.roll);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [entries, setEntries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [page, setPage] = useState("home");
  const [subject, setSubject] = useState("All subjects");
  const [query, setQuery] = useState("");
  const [archiveDate, setArchiveDate] = useState("");
  const [archiveDay, setArchiveDay] = useState("");
  const [archiveRange, setArchiveRange] = useState("all");
  const [dayMenuOpen, setDayMenuOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [calendarCursor, setCalendarCursor] = useState(() => ({
    year: TODAY.getFullYear(),
    month: TODAY.getMonth(),
  }));
  const [focusedFilterField, setFocusedFilterField] = useState("");
  const [showComposer, setShowComposer] = useState(false);
  const [composeType, setComposeType] = useState("work");
  const [activeFile, setActiveFile] = useState(null);
  const [viewerTick, setViewerTick] = useState(0);
  const [toast, setToast] = useState("");
  const [noUpdatePopup, setNoUpdatePopup] = useState(false);
  const [loading, setLoading] = useState(true);

  const {
    latestBuild,
    updateAvailable,
    checking: checkingUpdate,
    updating: applyingUpdate,
    checkForUpdate,
    performUpdate,
  } = useAppUpdate();

  const searchInputRef = useRef(null);
  const dayDropdownRef = useRef(null);
  const datePickerRef = useRef(null);

  const canManageSubjects = isTeacherUnlocked();
  const subjects = Array.isArray(config.subjects) ? config.subjects : [];
  const subjectTabs = useMemo(() => ["All subjects", ...subjects], [subjects]);

  async function handleUpdateApp() {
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
    if (!dayMenuOpen && !datePickerOpen) return;
    function handleOutside(e) {
      if (
        dayMenuOpen &&
        dayDropdownRef.current &&
        !dayDropdownRef.current.contains(e.target)
      ) {
        setDayMenuOpen(false);
        setFocusedFilterField("");
      }
      if (
        datePickerOpen &&
        datePickerRef.current &&
        !datePickerRef.current.contains(e.target)
      ) {
        setDatePickerOpen(false);
        setFocusedFilterField("");
      }
    }
    function handleEsc(e) {
      if (e.key === "Escape") {
        setDayMenuOpen(false);
        setDatePickerOpen(false);
        setFocusedFilterField("");
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [dayMenuOpen, datePickerOpen]);

  useEffect(() => {
    if (subject !== "All subjects" && !subjects.includes(subject)) {
      setSubject("All subjects");
    }
  }, [subjects, subject]);

  useEffect(() => {
    setProfile((prev) => (prev ? { ...prev, class: classLabel } : prev));
  }, [classLabel]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    const safetyTimer = setTimeout(() => {
      if (active) setLoading(false);
    }, 1500);

    function applyCloudSettings(cloudCfg) {
      if (!active || !cloudCfg) return;
      const merged = normalizeConfig({ ...getClassConfig(), ...cloudCfg });
      writeClassConfig(merged);
      setConfig(merged);

      setProfile((current) => {
        if (!current?.roll) return current;
        const stillRegistered = (merged.students || []).find(
          (s) => Number(s.roll) === Number(current.roll),
        );
        if (!stillRegistered) {
          persistStudentSession(null, false);
          return null;
        }
        return {
          ...current,
          name: sanitizeText(stillRegistered.name || current.name, 60),
          class: formatClassLabel(merged),
        };
      });
    }

    const unsubSettings = onSnapshot(
      doc(db, "settings", "class9b"),
      (snap) => {
        if (snap.exists()) {
          applyCloudSettings(snap.data());
        }
      },
      (err) => {
        if (active) {
          setToast(err?.message || "Could not sync settings with Firebase.");
        }
      },
    );

    const unsubEntries = subscribeCollection(
      "entries",
      (items) => {
        if (!active) return;
        setEntries([...items].sort((a, b) => (b.time || 0) - (a.time || 0)));
        clearTimeout(safetyTimer);
        setLoading(false);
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
      clearTimeout(safetyTimer);
      unsubSettings?.();
      unsubEntries?.();
      unsubChat?.();
    };
  }, []);

  function handleStudentSignOut() {
    persistStudentSession(null, false);
    setProfile(null);
    setShowProfile(false);
    setDrawerOpen(false);
    setToast("Signed out.");
  }

  function updateSubjects(nextSubjects) {
    if (!isTeacherUnlocked()) {
      return setToast("Only a teacher can change subjects.");
    }
    const cleaned = Array.from(
      new Set(nextSubjects.map((s) => sanitizeSubjectName(s)).filter(Boolean)),
    );
    setConfig((prev) => {
      const updated = normalizeConfig({ ...prev, subjects: cleaned });
      writeClassConfig(updated);
      saveSettingsDoc({ subjects: updated.subjects }, "class9b").catch(
        () => {},
      );
      return updated;
    });
  }

  function handleAddSubject(name) {
    if (!isTeacherUnlocked()) {
      return setToast("Only a teacher can add subjects.");
    }
    const cleanName = sanitizeSubjectName(name);
    if (!cleanName) return;
    if (subjects.some((s) => s.toLowerCase() === cleanName.toLowerCase())) {
      return setToast(`"${cleanName}" is already in the subject list.`);
    }
    updateSubjects([...subjects, cleanName]);
    setToast(`Added subject "${cleanName}".`);
  }

  function handleRemoveSubject(name) {
    if (!isTeacherUnlocked()) {
      return setToast("Only a teacher can remove subjects.");
    }
    updateSubjects(subjects.filter((s) => s !== name));
    setToast(`Removed subject "${name}".`);
  }

  const totalStudents = config.totalStudents;
  const turnInfo = useMemo(() => computeTurnInfo(config, TODAY), [config]);
  const turnRoll = turnInfo.turnRoll;
  const nextTurnRoll = turnRoll
    ? turnRoll === totalStudents
      ? 1
      : turnRoll + 1
    : 1;

  function resetArchiveFilters() {
    setArchiveDate("");
    setArchiveDay("");
    setArchiveRange("all");
    setDayMenuOpen(false);
    setDatePickerOpen(false);
  }

  function navigateTo(targetPage) {
    setPage(targetPage);
    if (
      targetPage === "home" ||
      targetPage === "history" ||
      targetPage === "doubts"
    ) {
      setSubject("All subjects");
    }
    if (targetPage !== "history") {
      resetArchiveFilters();
    }
    setDrawerOpen(false);
  }

  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (
          page === "dates" ||
          page === "chat" ||
          page === "classmates" ||
          page === "teachers"
        ) {
          setPage("history");
        }
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [page]);

  useEffect(() => {
    function handleStorage(e) {
      if (e.key === CONFIG_KEY) {
        const latestConfig = getClassConfig();
        setConfig(latestConfig);
        setProfile((current) => {
          if (!current?.roll) return current;
          const stillRegistered = (latestConfig.students || []).find(
            (s) => Number(s.roll) === Number(current.roll),
          );
          if (!stillRegistered) {
            persistStudentSession(null, false);
            return null;
          }
          return {
            ...current,
            name: sanitizeText(stillRegistered.name || current.name, 60),
            class: formatClassLabel(latestConfig),
          };
        });
      } else if (e.key === PROFILE_KEY || e.key === STUDENT_SESSION_KEY) {
        const saved = getSavedProfile();
        const session = getActiveStudentSession();
        if (
          !saved?.roll ||
          !session ||
          Number(session.roll) !== Number(saved.roll)
        ) {
          setProfile(null);
        } else {
          setProfile({
            ...saved,
            class: formatClassLabel(getClassConfig()),
            keepSignedIn: Boolean(session.keepSignedIn),
          });
        }
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const workEntries = useMemo(
    () => entries.filter((entry) => entry.type === "work"),
    [entries],
  );
  const doubtEntries = useMemo(
    () => entries.filter((entry) => entry.type === "doubt"),
    [entries],
  );

  const visibleEntries = useMemo(() => {
    const cleanQuery = sanitizeText(query, 80).toLowerCase();
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    return entries.filter((entry) => {
      const matchesPage =
        page === "doubts" ? entry.type === "doubt" : entry.type === "work";
      const matchesSubject =
        subject === "All subjects" || entry.subject === subject;
      const text =
        `${entry.title} ${entry.body} ${entry.subject} ${entry.name}`.toLowerCase();
      if (!matchesPage || !matchesSubject || !text.includes(cleanQuery)) {
        return false;
      }

      if (page !== "history") return true;

      const entryTime = Number(entry.time) || 0;
      const entryDateObj = new Date(entryTime);

      if (archiveDate && toLocalDateInput(entryTime) !== archiveDate) {
        return false;
      }

      if (archiveDay !== "" && String(entryDateObj.getDay()) !== archiveDay) {
        return false;
      }

      if (archiveRange === "today") {
        if (toLocalDateInput(entryTime) !== toLocalDateInput(now)) {
          return false;
        }
      } else if (archiveRange === "7d") {
        if (now - entryTime > 7 * dayMs) return false;
      } else if (archiveRange === "30d") {
        if (now - entryTime > 30 * dayMs) return false;
      }

      return true;
    });
  }, [
    entries,
    page,
    subject,
    query,
    archiveDate,
    archiveDay,
    archiveRange,
  ]);

  const hasArchiveFilters =
    page === "history" &&
    Boolean(archiveDate || archiveDay !== "" || archiveRange !== "all");

  async function addEntry(entry) {
    if (!isSignedIn) return;
    const fileErr = validateUploadFiles(entry.files);
    if (fileErr) {
      setToast(fileErr);
      return;
    }
    try {
      const cloudFiles = await prepareFilesForCloud(entry.files);
      await createItem("entries", {
        ...entry,
        files: cloudFiles,
        reactions: entry.reactions || {},
        time: entry.time || Date.now(),
      });
      setShowComposer(false);
      setToast(
        entry.type === "doubt"
          ? "Your doubt is on the board."
          : "Work posted to the class board.",
      );
    } catch (err) {
      console.error(err);
      setToast(
        `Could not save this post. ${err?.message || "Check your internet."}`,
      );
    }
  }

  async function handleReactEntry(entry, emoji) {
    if (!isSignedIn || !entry?.id) return;
    const userId = `roll-${profile?.roll || "anon"}`;
    const nextReactions = toggleEmojiReaction(
      entry.reactions || {},
      emoji,
      userId,
    );
    setEntries((prev) =>
      prev.map((item) =>
        item.id === entry.id ? { ...item, reactions: nextReactions } : item,
      ),
    );
    try {
      await updateItem("entries", entry.id, { reactions: nextReactions });
    } catch {
      setToast("Could not update reaction.");
    }
  }

  async function handleSendChat(msg) {
    if (!isSignedIn) return false;
    const fileErr = validateUploadFiles(msg.files);
    if (fileErr) {
      setToast(fileErr);
      return false;
    }
    try {
      const cloudFiles = await prepareFilesForCloud(msg.files);
      await createItem("chat", {
        ...msg,
        files: cloudFiles,
        reactions: msg.reactions || {},
        time: msg.time || Date.now(),
      });
      setToast("Sent to group chat.");
      return true;
    } catch (err) {
      console.error(err);
      setToast(`Could not send chat message. ${err?.message || ""}`);
      return false;
    }
  }

  async function handleReactChatMessage(msg, emoji) {
    if (!isSignedIn || !msg?.id) return;
    const userId = `roll-${profile?.roll || "anon"}`;
    const nextReactions = toggleEmojiReaction(
      msg.reactions || {},
      emoji,
      userId,
    );
    setChatMessages((prev) =>
      prev.map((item) =>
        item.id === msg.id ? { ...item, reactions: nextReactions } : item,
      ),
    );
    try {
      await updateItem("chat", msg.id, { reactions: nextReactions });
    } catch {
      setToast("Could not update chat reaction.");
    }
  }

  function openComposer(type) {
    if (!isSignedIn) return;
    setComposeType(type);
    setShowComposer(true);
  }

  const updateButtonLabel = applyingUpdate
    ? "Updating..."
    : checkingUpdate
      ? "Checking..."
      : updateAvailable
        ? `Update App${latestBuild?.shortSha ? ` (${latestBuild.shortSha})` : " (New)"}`
        : "Update App";

  if (!isSignedIn) {
    return (
      <>
        <ProfileModal
          standalone
          profile={profile}
          classLabel={classLabel}
          totalStudents={totalStudents}
          registeredStudents={config.students || []}
          updateState={{
            latestBuild,
            updateAvailable,
            checking: checkingUpdate,
            updating: applyingUpdate,
            onUpdateApp: handleUpdateApp,
          }}
          onSave={(value) => {
            const nextProfile = {
              name: sanitizeText(value.name, 60),
              roll: Number(value.roll) || "",
              class: classLabel,
              alternateMobile: sanitizeText(value.alternateMobile, 15),
              photo: isValidPhotoUrl(value.photo) ? value.photo : "",
              keepSignedIn: Boolean(value.keepSignedIn),
            };
            try {
              localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
              setProfile(nextProfile);
              setToast(`You're signed in to SpectrumD (${classLabel})!`);
            } catch {
              try {
                const withoutPhoto = { ...nextProfile, photo: "" };
                localStorage.setItem(
                  PROFILE_KEY,
                  JSON.stringify(withoutPhoto),
                );
                setProfile(withoutPhoto);
                setToast("Signed in, though the picture was too large.");
              } catch {
                setToast("Could not save profile in browser storage.");
              }
            }
          }}
          onSwitchToTeacher={onOpenTeacherMode}
        />

        {noUpdatePopup && (
          <NoUpdatePopup onClose={() => setNoUpdatePopup(false)} />
        )}

        {toast && (
          <div className="toast rgb-border" role="status">
            <Icon name="check" size={17} />
            {toast}
          </div>
        )}
      </>
    );
  }

  const dateText = TODAY.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const breadcrumbLabel =
    page === "doubts"
      ? "Doubt corner"
      : page === "history"
        ? "Work archive"
        : page === "dates"
          ? "Dates & holidays"
          : page === "chat"
            ? "Group chat"
            : page === "classmates"
              ? "My classmates"
              : page === "teachers"
                ? "Teacher corner"
                : "Overview";

  const selectedDayLabel =
    WEEKDAY_OPTIONS.find((opt) => opt.value === archiveDay)?.label || "Any day";

  const parsedSelectedDate = parseIsoDate(archiveDate);
  const selectedDateLabel = parsedSelectedDate
    ? parsedSelectedDate.date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "Pick date";

  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(
      calendarCursor.year,
      calendarCursor.month,
      1,
    ).getDay();
    const daysInMonth = new Date(
      calendarCursor.year,
      calendarCursor.month + 1,
      0,
    ).getDate();
    const cells = [];
    for (let i = 0; i < firstDayOfMonth; i += 1) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push(d);
    }
    return cells;
  }, [calendarCursor.year, calendarCursor.month]);

  function stepCalendarMonth(delta) {
    setCalendarCursor((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  const getFilterControlSurface = (fieldKey, isActive = false) => {
    const isFocused = focusedFilterField === fieldKey;
    if (isActive) {
      return {
        background: isDark
          ? "linear-gradient(120deg, rgba(56, 189, 248, 0.25), rgba(168, 85, 247, 0.25))"
          : "linear-gradient(120deg, rgba(59, 130, 246, 0.16), rgba(16, 185, 129, 0.16))",
        color: isDark ? "#f8fafc" : "#0f172a",
        boxShadow: isDark
          ? "0 0 0 1px rgba(125, 211, 252, 0.45), 0 4px 14px rgba(15, 23, 42, 0.55)"
          : "0 0 0 1px rgba(37, 99, 235, 0.35), 0 4px 12px rgba(15, 23, 42, 0.1)",
      };
    }

    if (isFocused) {
      return {
        background: isDark
          ? "rgba(30, 41, 59, 0.96)"
          : "rgba(255, 255, 255, 0.98)",
        color: isDark ? "#f8fafc" : "#0f172a",
        boxShadow: isDark
          ? "0 0 0 2px rgba(168, 85, 247, 0.45), 0 6px 18px rgba(0, 0, 0, 0.5)"
          : "0 0 0 2px rgba(59, 130, 246, 0.35), 0 6px 16px rgba(15, 23, 42, 0.1)",
      };
    }

    return {
      background: isDark
        ? "rgba(15, 23, 42, 0.9)"
        : "rgba(248, 250, 252, 0.95)",
      color: isDark ? "#e2e8f0" : "#1e293b",
      boxShadow: isDark
        ? "0 2px 8px rgba(0, 0, 0, 0.35)"
        : "0 2px 8px rgba(15, 23, 42, 0.05)",
    };
  };

  return (
    <div className="app-shell">
      {drawerOpen && (
        <div
          className="mobile-drawer-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside className="mobile-drawer rgb-border" aria-label="Scrollable mobile menu">
            <div className="mobile-drawer-head">
              <strong className="rgb-text">SpectrumD · {classLabel}</strong>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="drawer-profile-card rgb-border">
              <ProfileAvatar profile={profile} className="profile-avatar" />
              <strong>{`${profile.name} · Roll ${profile.roll}`}</strong>
              <small>
                {`${classLabel} · ${profile.keepSignedIn ? "Kept signed in" : "Session login"}`}
              </small>
              <button
                type="button"
                className="text-button rgb-border"
                onClick={() => {
                  setDrawerOpen(false);
                  setShowProfile(true);
                }}
              >
                Edit profile
              </button>
              <button
                type="button"
                className="text-button rgb-border"
                onClick={handleStudentSignOut}
              >
                Sign out
              </button>
            </div>

            <button
              type="button"
              className="text-button rgb-border"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>

            <button
              type="button"
              className="primary-button rgb-pill"
              disabled={checkingUpdate || applyingUpdate}
              onClick={handleUpdateApp}
            >
              {updateButtonLabel}
            </button>

            <nav className="mobile-drawer-nav">
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("home")}
              >
                <Icon name="home" /> Overview
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("history")}
              >
                <Icon name="book" /> Work archive ({workEntries.length})
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("doubts")}
              >
                <Icon name="question" /> Doubt corner ({doubtEntries.length})
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("chat")}
              >
                <Icon name="send" /> Group chat ({chatMessages.length})
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("classmates")}
              >
                <Icon name="spark" /> My classmates
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("teachers")}
              >
                <Icon name="book" /> Teacher corner
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("dates")}
              >
                <Icon name="calendar" /> Dates &amp; holidays
              </button>
              {onOpenTeacherMode && (
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenTeacherMode();
                  }}
                >
                  Switch to Teacher Dashboard
                </button>
              )}
            </nav>
          </aside>
        </div>
      )}

      <aside className="sidebar">
        <a
          className="brand"
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            setPage("home");
          }}
        >
          <span className="brand-mark rgb-border rgb-glow">
            <img
              src={spectrumDLogo}
              alt="SpectrumD logo"
              className="brand-logo-img"
            />
          </span>
          <span>
            <span className="rgb-text">SpectrumD</span>
            <small>YOUR CLASS, IN SYNC</small>
          </span>
        </a>

        <div className="nav-label">CLASS SPACE</div>

        <nav className="main-nav" aria-label="Main navigation">
          <button
            className={page === "home" ? "nav-item active rgb-pill" : "nav-item"}
            onClick={() => {
              setPage("home");
              setSubject("All subjects");
              resetArchiveFilters();
            }}
          >
            <Icon name="home" /> Overview
          </button>

          <button
            className={
              page === "history" ? "nav-item active rgb-pill" : "nav-item"
            }
            onClick={() => {
              setPage("history");
              setSubject("All subjects");
            }}
          >
            <Icon name="book" /> Work archive
            <span className="nav-count">{workEntries.length}</span>
          </button>

          <button
            className={
              page === "doubts" ? "nav-item active rgb-pill" : "nav-item"
            }
            onClick={() => {
              setPage("doubts");
              setSubject("All subjects");
              resetArchiveFilters();
            }}
          >
            <Icon name="question" /> Doubt corner
            <span className="nav-count">{doubtEntries.length}</span>
          </button>

          <button
            className={page === "chat" ? "nav-item active rgb-pill" : "nav-item"}
            onClick={() => setPage("chat")}
          >
            <Icon name="send" /> Group chat
            <span className="nav-count">{chatMessages.length}</span>
          </button>

          <button
            className={
              page === "classmates" ? "nav-item active rgb-pill" : "nav-item"
            }
            onClick={() => setPage("classmates")}
          >
            <Icon name="spark" /> My classmates
          </button>

          <button
            className={
              page === "teachers" ? "nav-item active rgb-pill" : "nav-item"
            }
            onClick={() => setPage("teachers")}
          >
            <Icon name="book" /> Teacher corner
          </button>

          <button
            className={
              page === "dates" ? "nav-item active rgb-pill" : "nav-item"
            }
            onClick={() => setPage("dates")}
          >
            <Icon name="calendar" /> Dates &amp; holidays
          </button>
        </nav>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="text-button rgb-border"
            onClick={toggleTheme}
          >
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>

          <button
            type="button"
            className="primary-button rgb-pill"
            disabled={checkingUpdate || applyingUpdate}
            onClick={handleUpdateApp}
          >
            {updateButtonLabel}
          </button>

          <div className="class-card rgb-border">
            <div className="class-card-top">
              <span className="live-dot" /> YOUR CLASS
            </div>
            <strong>{classLabel}</strong>
            <span>{totalStudents} students · Together</span>
            <div className="avatar-stack">
              <i>AS</i>
              <i>DM</i>
              <i>KR</i>
              <i>+{Math.max(0, totalStudents - 3)}</i>
            </div>
          </div>

          <button
            className="profile-chip rgb-border"
            onClick={() => setShowProfile(true)}
            title="Edit your student profile"
          >
            <ProfileAvatar profile={profile} className="profile-avatar" />
            <span className="profile-text">
              <b>{profile.name}</b>
              <small>
                {classLabel} · Roll no. {profile.roll}
              </small>
            </span>
            <span className="profile-edit">Edit</span>
          </button>

          <button
            type="button"
            className="nav-item"
            onClick={handleStudentSignOut}
          >
            Sign out
          </button>

          {onOpenTeacherMode && (
            <button
              type="button"
              className="nav-item"
              onClick={onOpenTeacherMode}
            >
              Switch to Teacher Dashboard
            </button>
          )}
        </div>
      </aside>

      <main className="main-content" style={{ paddingBottom: 88, overflow: "visible" }}>
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu-trigger rgb-border"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
          >
            <Icon name="menu" size={20} />
          </button>

          <div className="mobile-brand">
            <span className="mobile-brand-text rgb-text">SpectrumD</span>
          </div>

          <div className="breadcrumb">
            {classLabel} <span>/</span>
            <b>{breadcrumbLabel}</b>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="text-button rgb-border desktop-theme-btn"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <span className="date-label">{dateText}</span>
            <ProfileAvatar profile={profile} className="top-avatar" />
          </div>
        </header>

        <div
          className={`page-wrap ${page === "dates" ? "dates-page" : ""}`}
          style={{ overflow: "visible" }}
        >
          {page === "dates" && (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    {classLabel.toUpperCase()} · CALENDAR &amp; HOLIDAYS
                  </div>
                  <h1>
                    Dates &amp; holidays<span className="wave">.</span>
                  </h1>
                  <p>
                    Upcoming school holidays and rotation schedule in one place.
                  </p>
                </div>
              </section>

              <DatesCalendar holidays={config.holidays} />
            </>
          )}

          {page === "teachers" && (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    {classLabel.toUpperCase()} · FACULTY DIRECTORY
                  </div>
                  <h1>
                    Teacher corner<span className="wave">.</span>
                  </h1>
                  <p>
                    Subject teachers, subject list, and contact details for{" "}
                    {classLabel}.
                  </p>
                </div>
              </section>

              <TeacherCornerPanel
                teachers={config.teachers || []}
                subjects={subjects}
                canManageSubjects={canManageSubjects}
                onOpenTeacherMode={onOpenTeacherMode}
                onAddSubject={handleAddSubject}
                onRemoveSubject={handleRemoveSubject}
              />
            </>
          )}

          {page === "classmates" && (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    {classLabel.toUpperCase()} · DIRECTORY
                  </div>
                  <h1>
                    My classmates<span className="wave">.</span>
                  </h1>
                  <p>
                    Find classmates in {classLabel} by name or roll number and
                    jump into group chat.
                  </p>
                </div>
              </section>

              <ClassmatesPanel
                students={config.students || []}
                profile={profile}
                classLabel={classLabel}
                onConnect={() => setPage("chat")}
              />
            </>
          )}

          {page === "chat" && (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    {classLabel.toUpperCase()} · DISCUSSION
                  </div>
                  <h1>
                    Group chat<span className="wave">.</span>
                  </h1>
                  <p>
                    Discuss topics, share files, and collaborate with{" "}
                    {classLabel}.
                  </p>
                </div>
              </section>

              <GroupChatPanel
                messages={chatMessages}
                profile={profile}
                classLabel={classLabel}
                viewerTick={viewerTick}
                onOpenFile={(file) => setActiveFile(file)}
                onSendMessage={handleSendChat}
                onReactMessage={handleReactChatMessage}
              />
            </>
          )}

          {page !== "dates" &&
            page !== "classmates" &&
            page !== "chat" &&
            page !== "teachers" && (
              <>
                {page === "home" && (
                  <>
                    <section className="welcome-row">
                      <div>
                        <div className="eyebrow">
                          <span className="live-dot" /> CLASS BOARD IS UP TO
                          DATE
                        </div>
                        <h1>
                          Good to see you,{" "}
                          <span className="rgb-text">
                            {sanitizeText(profile?.name, 60).split(" ")[0]}
                          </span>
                          <span className="wave">.</span>
                        </h1>
                        <p>
                          Your classwork, questions, and little wins — all in
                          one place.
                        </p>
                      </div>

                      <button
                        className="primary-button rgb-pill"
                        onClick={() => openComposer("work")}
                      >
                        <Icon name="plus" /> Share today's work
                      </button>
                    </section>

                    <section className="hero-banner rgb-border rgb-banner">
                      <div className="hero-copy">
                        <span className="hero-kicker">
                          <Icon name="spark" size={15} /> TODAY'S CLASS TURN
                        </span>
                        <h2>
                          One turn at a time.
                          <br />
                          <em className="rgb-text">Everyone gets seen.</em>
                        </h2>
                        <p>
                          {turnInfo.isHoliday ? (
                            <>
                              Today is a <strong>holiday</strong> — no roll turn
                              today. Rotation resumes on the next school day.
                            </>
                          ) : (
                            <>
                              Today's turn belongs to{" "}
                              <strong>Roll no. {turnRoll}</strong>. Add your
                              work whenever you're ready.
                            </>
                          )}
                        </p>
                        <button
                          className="hero-link"
                          onClick={() => setPage("history")}
                        >
                          Explore the work archive
                          <Icon name="arrow" size={16} />
                        </button>
                      </div>

                      <div
                        className="turn-visual"
                        aria-label={
                          turnInfo.isHoliday
                            ? "Holiday today, no turn"
                            : `Today's class turn is roll number ${turnRoll}`
                        }
                      >
                        <div className="turn-number rgb-border rgb-glow">
                          <small>
                            {turnInfo.isHoliday ? "HOLIDAY" : "ROLL NO."}
                          </small>
                          <strong className="rgb-text">
                            {turnInfo.isHoliday
                              ? "--"
                              : String(turnRoll).padStart(2, "0")}
                          </strong>
                          <span>
                            {turnInfo.isHoliday ? "NO TURN" : "TODAY'S TURN"}
                          </span>
                        </div>
                      </div>

                      <div className="hero-foot">
                        <span>
                          <Icon name="clock" size={15} /> Holidays skipped;
                          turns continue on school days
                        </span>
                        <span className="hero-foot-line" />
                        <span>
                          Roll 01 <b>→</b> {totalStudents}
                        </span>
                      </div>
                    </section>

                    <section className="stats-grid">
                      <div className="stat-card rgb-border">
                        <span className="stat-icon green">
                          <Icon name="book" />
                        </span>
                        <div>
                          <small>WORK SHARED</small>
                          <strong>
                            {workEntries.length}
                            <span> posts</span>
                          </strong>
                        </div>
                        <span className="stat-note">from your class</span>
                      </div>

                      <div className="stat-card rgb-border">
                        <span className="stat-icon peach">
                          <Icon name="question" />
                        </span>
                        <div>
                          <small>OPEN DOUBTS</small>
                          <strong>
                            {doubtEntries.length}
                            <span> questions</span>
                          </strong>
                        </div>
                        <span className="stat-note">ask without hesitation</span>
                      </div>

                      <div className="stat-card rgb-border">
                        <span className="stat-icon blue">
                          <Icon name="spark" />
                        </span>
                        <div>
                          <small>YOUR ROLL NO.</small>
                          <strong>
                            {`Roll ${String(profile.roll).padStart(2, "0")}`}
                          </strong>
                        </div>
                        <span className="stat-note">in {classLabel}</span>
                      </div>
                    </section>
                  </>
                )}

                {page !== "home" && (
                  <section className="subpage-heading">
                    <div>
                      <div className="eyebrow">
                        {classLabel.toUpperCase()} ·{" "}
                        {page === "doubts"
                          ? "ASK, SHARE, LEARN"
                          : "EVERYTHING IN ONE PLACE"}
                      </div>
                      <h1>
                        {page === "doubts" ? "Doubt corner" : "Work archive"}
                        <span className="wave">.</span>
                      </h1>
                      <p>
                        {page === "doubts"
                          ? "No question is too small. Help each other figure it out."
                          : "A growing record of what our class has been learning."}
                      </p>
                    </div>

                    <button
                      className="primary-button rgb-pill"
                      onClick={() =>
                        openComposer(page === "doubts" ? "doubt" : "work")
                      }
                    >
                      <Icon name="plus" />
                      {page === "doubts"
                        ? "Ask a doubt"
                        : "Share today's work"}
                    </button>
                  </section>
                )}

                <section className="feed-section" style={{ overflow: "visible" }}>
                  <div className="section-heading">
                    <div>
                      <span className="section-overline">
                        {page === "doubts"
                          ? "LEARN TOGETHER"
                          : page === "history"
                            ? "LOOK HOW FAR WE'VE COME"
                            : "FROM YOUR CLASSMATES"}
                      </span>
                      <h2>
                        {page === "doubts"
                          ? "Questions & answers"
                          : page === "history"
                            ? "The classwork archive"
                            : `Latest from ${classLabel}`}
                        <span className="heading-count">
                          {page === "history" && hasArchiveFilters
                            ? visibleEntries.length
                            : page === "doubts"
                              ? doubtEntries.length
                              : workEntries.length}
                        </span>
                      </h2>
                    </div>

                    {page === "home" && (
                      <button
                        className="text-button rgb-border"
                        onClick={() => setPage("history")}
                      >
                        View all work <Icon name="arrow" size={15} />
                      </button>
                    )}
                  </div>

                  <div className="feed-tools">
                    <div className="subject-tabs" role="tablist">
                      {subjectTabs.map((item) => (
                        <button
                          role="tab"
                          aria-selected={subject === item}
                          className={
                            subject === item
                              ? "subject-tab selected rgb-pill"
                              : "subject-tab"
                          }
                          key={item}
                          onClick={() => setSubject(item)}
                        >
                          {item}
                        </button>
                      ))}
                    </div>

                    <label className="search-box rgb-border">
                      <Icon name="search" size={17} />
                      <input
                        ref={searchInputRef}
                        aria-label="Search class posts"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search posts"
                      />
                      <kbd>⌘ K</kbd>
                    </label>
                  </div>

                  {page === "history" && (
                    <div
                      className="archive-filter-bar rgb-border"
                      role="region"
                      aria-label="Work archive date and day filters"
                      style={{
                        position: "relative",
                        zIndex: 40,
                        overflow: "visible",
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 10,
                        alignItems: "center",
                        padding: 12,
                        borderRadius: 16,
                        marginBottom: 14,
                        background: isDark
                          ? "rgba(15, 23, 42, 0.88)"
                          : "rgba(255, 255, 255, 0.94)",
                        boxShadow: isDark
                          ? "0 8px 24px rgba(0, 0, 0, 0.45)"
                          : "0 6px 18px rgba(15, 23, 42, 0.08)",
                      }}
                    >
                      <div
                        ref={datePickerRef}
                        style={{
                          position: "relative",
                          zIndex: 60,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 13,
                        }}
                      >
                        <span className={isDark ? "rgb-text" : ""}>Date</span>
                        <button
                          type="button"
                          className="rgb-border"
                          aria-haspopup="dialog"
                          aria-expanded={datePickerOpen}
                          aria-label="Filter archive by exact date"
                          onFocus={() => setFocusedFilterField("date")}
                          onBlur={() => {
                            if (!datePickerOpen) setFocusedFilterField("");
                          }}
                          onClick={() => {
                            const base =
                              parsedSelectedDate?.date || TODAY;
                            setCalendarCursor({
                              year: base.getFullYear(),
                              month: base.getMonth(),
                            });
                            setDatePickerOpen((prev) => !prev);
                            setDayMenuOpen(false);
                            setFocusedFilterField("date");
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 11px",
                            borderRadius: 10,
                            outline: "none",
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: "pointer",
                            ...getFilterControlSurface(
                              "date",
                              Boolean(archiveDate) || datePickerOpen,
                            ),
                          }}
                        >
                          <Icon name="calendar" size={14} />
                          <span>{selectedDateLabel}</span>
                        </button>

                        {datePickerOpen && (
                          <div
                            role="dialog"
                            aria-label="Choose archive date"
                            className="rgb-border"
                            style={{
                              position: "fixed",
                              left: 16,
                              right: 16,
                              top: "50%",
                              transform: "translateY(-50%)",
                              maxWidth: 310,
                              margin: "0 auto",
                              zIndex: 999,
                              padding: 12,
                              borderRadius: 16,
                              background: isDark ? "#090d16" : "#ffffff",
                              color: isDark ? "#f8fafc" : "#0f172a",
                              boxShadow: isDark
                                ? "0 18px 42px rgba(0, 0, 0, 0.85)"
                                : "0 14px 32px rgba(15, 23, 42, 0.22)",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                marginBottom: 8,
                              }}
                            >
                              <button
                                type="button"
                                className="text-button rgb-border"
                                style={{ padding: "4px 9px", fontSize: 12 }}
                                onClick={() => stepCalendarMonth(-1)}
                                aria-label="Previous month"
                              >
                                ‹
                              </button>
                              <strong style={{ fontSize: 13 }}>
                                {MONTH_NAMES[calendarCursor.month]}{" "}
                                {calendarCursor.year}
                              </strong>
                              <button
                                type="button"
                                className="text-button rgb-border"
                                style={{ padding: "4px 9px", fontSize: 12 }}
                                onClick={() => stepCalendarMonth(1)}
                                aria-label="Next month"
                              >
                                ›
                              </button>
                            </div>

                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "repeat(7, 1fr)",
                                gap: 3,
                                textAlign: "center",
                                marginBottom: 4,
                              }}
                            >
                              {CALENDAR_WEEKDAYS.map((wd, idx) => (
                                <span
                                  key={`${wd}-${idx}`}
                                  style={{
                                    fontSize: 11,
                                    opacity: 0.7,
                                    padding: "3px 0",
                                  }}
                                >
                                  {wd}
                                </span>
                              ))}
                            </div>

                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "repeat(7, 1fr)",
                                gap: 3,
                              }}
                            >
                              {calendarCells.map((dayNum, idx) => {
                                if (!dayNum) {
                                  return <span key={`empty-${idx}`} />;
                                }
                                const iso = formatIsoDate(
                                  calendarCursor.year,
                                  calendarCursor.month,
                                  dayNum,
                                );
                                const isChosen = archiveDate === iso;
                                const isTodayCell =
                                  iso === toLocalDateInput(TODAY.getTime());

                                return (
                                  <button
                                    key={iso}
                                    type="button"
                                    className={
                                      isChosen ? "rgb-pill" : undefined
                                    }
                                    onClick={() => {
                                      setArchiveDate(iso);
                                      setArchiveRange("all");
                                      setDatePickerOpen(false);
                                      setFocusedFilterField("");
                                    }}
                                    style={{
                                      height: 32,
                                      borderRadius: 9,
                                      border: isTodayCell && !isChosen
                                        ? "1px solid rgba(56, 189, 248, 0.55)"
                                        : "none",
                                      fontSize: 12,
                                      fontWeight: isChosen || isTodayCell ? 700 : 500,
                                      cursor: "pointer",
                                      background: isChosen
                                        ? undefined
                                        : isDark
                                          ? "rgba(15, 23, 42, 0.9)"
                                          : "rgba(248, 250, 252, 0.95)",
                                      color: isChosen
                                        ? isDark
                                          ? "#ffffff"
                                          : "#0f172a"
                                        : isDark
                                          ? "#e2e8f0"
                                          : "#1e293b",
                                    }}
                                  >
                                    {dayNum}
                                  </button>
                                );
                              })}
                            </div>

                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                marginTop: 10,
                                gap: 6,
                              }}
                            >
                              <button
                                type="button"
                                className="text-button rgb-border"
                                style={{ padding: "5px 9px", fontSize: 12 }}
                                onClick={() => {
                                  setArchiveDate("");
                                  setDatePickerOpen(false);
                                  setFocusedFilterField("");
                                }}
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                className="text-button rgb-border"
                                style={{ padding: "5px 9px", fontSize: 12 }}
                                onClick={() => {
                                  setArchiveDate(
                                    toLocalDateInput(TODAY.getTime()),
                                  );
                                  setArchiveRange("all");
                                  setDatePickerOpen(false);
                                  setFocusedFilterField("");
                                }}
                              >
                                Today
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div
                        ref={dayDropdownRef}
                        style={{
                          position: "relative",
                          zIndex: 60,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 13,
                        }}
                      >
                        <span className={isDark ? "rgb-text" : ""}>Day</span>
                        <button
                          type="button"
                          className="rgb-border"
                          aria-haspopup="listbox"
                          aria-expanded={dayMenuOpen}
                          aria-label="Filter archive by day of week"
                          onFocus={() => setFocusedFilterField("day")}
                          onBlur={() => {
                            if (!dayMenuOpen) setFocusedFilterField("");
                          }}
                          onClick={() => {
                            setDayMenuOpen((prev) => !prev);
                            setDatePickerOpen(false);
                            setFocusedFilterField("day");
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 11px",
                            borderRadius: 10,
                            outline: "none",
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: "pointer",
                            ...getFilterControlSurface(
                              "day",
                              archiveDay !== "" || dayMenuOpen,
                            ),
                          }}
                        >
                          <span>{selectedDayLabel}</span>
                          <span aria-hidden="true" style={{ fontSize: 10 }}>
                            {dayMenuOpen ? "▲" : "▼"}
                          </span>
                        </button>

                        {dayMenuOpen && (
                          <div
                            role="listbox"
                            aria-label="Select day of week"
                            className="rgb-border"
                            style={{
                              position: "fixed",
                              left: 16,
                              right: 16,
                              top: "50%",
                              transform: "translateY(-50%)",
                              maxWidth: 220,
                              margin: "0 auto",
                              zIndex: 999,
                              padding: 6,
                              borderRadius: 14,
                              background: isDark ? "#090d16" : "#ffffff",
                              color: isDark ? "#f8fafc" : "#0f172a",
                              boxShadow: isDark
                                ? "0 16px 36px rgba(0, 0, 0, 0.85)"
                                : "0 12px 28px rgba(15, 23, 42, 0.2)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 2,
                            }}
                          >
                            {WEEKDAY_OPTIONS.map((opt) => {
                              const isSelected = archiveDay === opt.value;
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  className={
                                    isSelected ? "rgb-pill" : undefined
                                  }
                                  onClick={() => {
                                    setArchiveDay(opt.value);
                                    setDayMenuOpen(false);
                                    setFocusedFilterField("");
                                  }}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    width: "100%",
                                    padding: "6px 10px",
                                    borderRadius: 9,
                                    border: "none",
                                    textAlign: "left",
                                    fontSize: 12.5,
                                    fontWeight: isSelected ? 700 : 500,
                                    cursor: "pointer",
                                    background: isSelected
                                      ? undefined
                                      : isDark
                                        ? "rgba(15, 23, 42, 0.9)"
                                        : "rgba(248, 250, 252, 0.95)",
                                    color: isSelected
                                      ? isDark
                                        ? "#ffffff"
                                        : "#0f172a"
                                      : isDark
                                        ? "#e2e8f0"
                                        : "#1e293b",
                                  }}
                                >
                                  <span>{opt.label}</span>
                                  {isSelected && (
                                    <Icon name="check" size={13} />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        {[
                          { id: "all", label: "All dates" },
                          { id: "today", label: "Today" },
                          { id: "7d", label: "Last 7 days" },
                          { id: "30d", label: "Last 30 days" },
                        ].map((preset) => {
                          const active = archiveRange === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              className={
                                active
                                  ? "subject-tab selected rgb-pill"
                                  : "subject-tab rgb-border"
                              }
                              onFocus={() =>
                                setFocusedFilterField(`range-${preset.id}`)
                              }
                              onBlur={() => setFocusedFilterField("")}
                              style={
                                !active
                                  ? {
                                      ...getFilterControlSurface(
                                        `range-${preset.id}`,
                                        false,
                                      ),
                                    }
                                  : {
                                      color: isDark ? "#ffffff" : "#0f172a",
                                    }
                              }
                              onClick={() => {
                                setArchiveRange(preset.id);
                                if (preset.id !== "all") setArchiveDate("");
                              }}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      {hasArchiveFilters && (
                        <button
                          type="button"
                          className="text-button rgb-border"
                          onFocus={() => setFocusedFilterField("reset")}
                          onBlur={() => setFocusedFilterField("")}
                          style={{
                            ...getFilterControlSurface("reset", false),
                          }}
                          onClick={resetArchiveFilters}
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  )}

                  <div className="entry-list" style={{ position: "relative", zIndex: 1 }}>
                    {loading ? (
                      <FeedSkeletonList count={2} />
                    ) : visibleEntries.length > 0 ? (
                      visibleEntries.map((entry) => (
                        <EntryCard
                          key={entry.id}
                          entry={entry}
                          profile={profile}
                          classLabel={classLabel}
                          viewerTick={viewerTick}
                          onOpenFile={(file) => setActiveFile(file)}
                          onReply={async (reply) => {
                            if (!entry?.id) return;
                            const nextReplies = [
                              ...(entry.replies || []),
                              reply,
                            ];
                            setEntries((prev) =>
                              prev.map((item) =>
                                item.id === entry.id
                                  ? { ...item, replies: nextReplies }
                                  : item,
                              ),
                            );
                            try {
                              await updateItem("entries", entry.id, {
                                replies: nextReplies,
                              });
                            } catch {
                              setToast("Could not save reply.");
                            }
                          }}
                          onReact={(emoji) => handleReactEntry(entry, emoji)}
                          onCopy={() => setToast("Copied post details!")}
                        />
                      ))
                    ) : (
                      <div className="empty-state rgb-border">
                        <span className="empty-mark">
                          <Icon
                            name={page === "doubts" ? "question" : "book"}
                            size={24}
                          />
                        </span>
                        <strong>
                          {query || hasArchiveFilters
                            ? "No matches this time."
                            : page === "doubts"
                              ? "No doubts in this subject yet."
                              : "A fresh page, waiting for your class."}
                        </strong>
                        <span>
                          {query || hasArchiveFilters
                            ? "Try a different date, day, subject, or search."
                            : "Be the first to share something with your class."}
                        </span>
                        {hasArchiveFilters ? (
                          <button
                            type="button"
                            className="text-button rgb-border"
                            onClick={resetArchiveFilters}
                          >
                            Reset date &amp; day filters
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="text-button rgb-border"
                            onClick={() =>
                              openComposer(page === "doubts" ? "doubt" : "work")
                            }
                          >
                            <Icon name="plus" size={16} /> Create a post
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {page === "home" && (
                    <div className="load-more-row">
                      <span>Showing the latest class updates</span>
                      <button
                        type="button"
                        className="rgb-border"
                        onClick={() => setPage("history")}
                      >
                        Open full archive <Icon name="arrow" size={15} />
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
        </div>
      </main>

      <MobileBottomTabs page={page} onSelect={navigateTo} />

      <aside className="right-rail">
        <div className="rail-title">
          <span>THE DAILY ROTATION</span>
          <button
            type="button"
            aria-label="More information about turns"
            title="The roll number changes each school day."
          >
            i
          </button>
        </div>

        <div className="rotation-card rgb-border">
          <div className="rotation-head">
            <span className="rotation-date">
              {TODAY.toLocaleDateString("en-IN", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
            </span>

            <span className="rotation-pill">
              <i /> {turnInfo.isHoliday ? "HOLIDAY" : "IN PROGRESS"}
            </span>
          </div>

          <div className="current-turn">
            <div className="current-roll rgb-border">
              {turnInfo.isHoliday
                ? "--"
                : String(turnRoll).padStart(2, "0")}
            </div>

            <div>
              <span>ON THE BOARD TODAY</span>
              <strong>
                {turnInfo.isHoliday
                  ? "No turn today"
                  : `Roll no. ${turnRoll}`}
              </strong>
              <small>
                {turnInfo.isHoliday
                  ? "Resumes next school day"
                  : "It's your turn to shine"}
              </small>
            </div>
          </div>

          <div className="rotation-divider" />

          <div className="up-next-label">COMING UP NEXT</div>

          <div className="next-student">
            <span className="next-number">
              {String(nextTurnRoll).padStart(2, "0")}
            </span>
            <span>Roll no. {nextTurnRoll}</span>
            <span className="next-day">Next school day</span>
          </div>

          <div className="rotation-progress">
            <div
              style={{
                width: turnInfo.isHoliday
                  ? "0%"
                  : `${(turnRoll / totalStudents) * 100}%`,
              }}
            />
          </div>

          <div className="rotation-foot">
            <span>ROLL 01</span>
            <span>ROLL {totalStudents}</span>
          </div>
        </div>

        <div className="rail-tip rgb-border">
          <span className="tip-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <strong>A little reminder</strong>
            <p>
              Share clear photos of your work, and keep classmates&apos;
              personal details private.
            </p>
          </div>
        </div>

        <div className="rail-cta rgb-border">
          <span className="cta-doodle">
            <Icon name="question" size={23} />
          </span>
          <div>
            <strong>Stuck on something?</strong>
            <p>Ask your class. Someone might know just the trick.</p>
          </div>
          <button
            type="button"
            className="rgb-pill"
            onClick={() => {
              setPage("doubts");
              setSubject("All subjects");
            }}
          >
            Visit doubt corner <Icon name="arrow" size={14} />
          </button>
        </div>

        <div className="privacy-note">
          NO PASSWORDS. NO FUSS.
          <br />
          <span>Signed-in students only. Be kind and stay class-appropriate.</span>
        </div>
      </aside>

      {showProfile && (
        <ProfileModal
          profile={profile}
          classLabel={classLabel}
          totalStudents={totalStudents}
          registeredStudents={config.students || []}
          onSave={(value) => {
            const nextProfile = {
              ...profile,
              name: sanitizeText(value.name, 60),
              roll: Number(value.roll) || profile.roll,
              class: classLabel,
              alternateMobile: sanitizeText(value.alternateMobile, 15),
              photo: isValidPhotoUrl(value.photo) ? value.photo : "",
              keepSignedIn: profile.keepSignedIn,
            };
            try {
              localStorage.setItem(PROFILE_KEY, JSON.stringify(nextProfile));
            } catch {}
            setProfile(nextProfile);
            setShowProfile(false);
            setToast("Profile updated.");
          }}
          onClose={() => setShowProfile(false)}
        />
      )}

      {showComposer && (
        <Composer
          type={composeType}
          profile={profile}
          classLabel={classLabel}
          subjects={subjects}
          onClose={() => setShowComposer(false)}
          onSave={addEntry}
        />
      )}

      {activeFile && (
        <FileViewerModal
          file={activeFile}
          onClose={() => {
            setActiveFile(null);
            setViewerTick((t) => t + 1);
          }}
        />
      )}

      {noUpdatePopup && (
        <NoUpdatePopup onClose={() => setNoUpdatePopup(false)} />
      )}

      {toast && (
        <div className="toast rgb-border" role="status">
          <Icon name="check" size={17} />
          {toast}
        </div>
      )}
    </div>
  );
}

function Root() {
  const [teacherMode, setTeacherMode] = useState(false);
  const [unlocked, setUnlocked] = useState(() => isTeacherUnlocked());

  if (teacherMode) {
    if (!unlocked) {
      return (
        <TeacherPasswordGate
          onUnlocked={() => setUnlocked(true)}
          onCancel={() => {
            lockTeacherAccess();
            setTeacherMode(false);
          }}
        />
      );
    }
    return (
      <TeacherDashboard
        onOpenStudentBoard={() => {
          setTeacherMode(false);
          setUnlocked(isTeacherUnlocked());
        }}
      />
    );
  }

  return <App onOpenTeacherMode={() => setTeacherMode(true)} />;
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
