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

const TODAY = new Date();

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
        <article className="entry-card" aria-hidden="true" key={idx}>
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
      <div className="profile-modal" role="dialog" aria-modal="true">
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
    <div className="attachment">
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
       
