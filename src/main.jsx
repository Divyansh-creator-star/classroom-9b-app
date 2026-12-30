import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./lib/firebase";
import { useTheme } from "./hooks/useTheme";
import TeacherDashboard, {
  computeTurnInfo,
  isTeacherUnlocked,
  TeacherPasswordGate,
} from "./pages/TeacherDashboard";
import {
  subscribeCollection,
  getSettingsDoc,
  saveSettingsDoc,
  createItem,
  updateItem,
} from "./lib/cloudDb";
import { uploadToCloudinary } from "./lib/cloudinary";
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

function LockedNotice({ title, description, onSignIn }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <span>{description}</span>
      <button type="button" className="primary-button rgb-pill" onClick={onSignIn}>
        Sign in with student account
      </button>
    </div>
  );
}

function Icon({ name, size = 19 }) {
  const paths = {
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    home: (
      <>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" />
        <path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 10h8" />
      </>
    ),
    question: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.9 1.2-2.2 1.5-2.2 3.2M12 17h.01" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path d="m21 15-5-5L5 20" />
      </>
    ),
    video: (
      <>
        <rect x="3" y="5" width="13" height="14" rx="2" />
        <path d="m16 10 5-3v10l-5-3z" />
      </>
    ),
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    send: (
      <>
        <path d="m22 2-7 20-4-9-9-4Z" />
        <path d="M22 2 11 13" />
      </>
    ),
    close: <path d="m18 6-12 12M6 6l12 12" />,
    check: <path d="m5 12 4 4L19 6" />,
    spark: (
      <>
        <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
      </>
    ),
  };

  return (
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
      {paths[name]}
    </svg>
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

function AttachmentPreview({ file }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (file?.url && file.url.startsWith("https://")) {
      setUrl(file.url);
      return;
    }
    if (!file?.blob) return;
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  if (!url) return null;
  const safeName = sanitizeText(file.name, 120) || "attachment";
  const isVideo =
    file.resourceType === "video" || file.type?.startsWith("video/");

  return (
    <div className="attachment">
      {isVideo ? (
        <video src={url} controls preload="metadata" aria-label={safeName} />
      ) : (
        <img src={url} alt={safeName} />
      )}
      <span>{safeName}</span>
    </div>
  );
}

function EntryCard({
  entry,
  profile,
  isSignedIn,
  classLabel,
  onReply,
  onCopy,
  onRequireSignIn,
}) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");

  const isDoubt = entry.type === "doubt";
  const authorName = sanitizeText(entry.name, 60) || "Student";
  const subjectName = sanitizeText(entry.subject, 40) || "General";
  const initials = authorName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const authorPhoto =
    isSignedIn &&
    Number(profile?.roll) === Number(entry.roll) &&
    isValidPhotoUrl(profile?.photo)
      ? profile.photo
      : "";

  return (
    <article className="entry-card">
      <div className="entry-accent" />

      <div className="entry-top">
        <span
          className={`subject-dot ${subjectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        />
        <span className="entry-subject">{subjectName}</span>
        <span className={isDoubt ? "type-pill doubt-pill" : "type-pill"}>
          {isDoubt ? "QUESTION" : "CLASSWORK"}
        </span>
        {isSignedIn && (
          <span className="entry-time">{relativeTime(entry.time)}</span>
        )}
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
            {isSignedIn ? initials : "•"}
          </div>
        )}

        <div className="entry-content">
          <div className="entry-author">
            <strong>{isSignedIn ? authorName : "Class member"}</strong>
            <span>
              {isSignedIn
                ? entry.roll === "T"
                  ? `Teacher · ${classLabel}`
                  : `${classLabel} · Roll no. ${sanitizeText(String(entry.roll ?? ""), 5)}`
                : `${classLabel} · Sign in to view details`}
            </span>
          </div>

          <h3>
            {isSignedIn
              ? sanitizeText(entry.title, 120)
              : `${subjectName} ${isDoubt ? "question" : "classwork"} post`}
          </h3>

          {isSignedIn ? (
            <>
              <p>{sanitizeText(entry.body, 2000)}</p>

              {entry.files?.length > 0 && (
                <div className="attachment-grid">
                  {entry.files.map((file, index) => (
                    <AttachmentPreview
                      file={file}
                      key={`${safeKey(file?.name)}-${index}`}
                    />
                  ))}
                </div>
              )}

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
                          photo: isValidPhotoUrl(profile?.photo)
                            ? profile.photo
                            : "",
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
                      className="reply-button"
                      onClick={() => setReplying(true)}
                    >
                      <Icon name="plus" size={14} /> Add an answer
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="teacher-muted">
              Sign in with your student roll number and password to read post
              titles, notes, attachments, and replies.{" "}
              <button
                type="button"
                className="text-button"
                onClick={onRequireSignIn}
              >
                Sign in
              </button>
            </p>
          )}
        </div>
      </div>

      <div className=" </button>
    </div>
  );
}

function Icon({ name, size = 19 }) {
  const paths = {
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    home: (
      <>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" />
        <path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 10h8" />
      </>
    ),
    question: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.9 1.2-2.2 1.5-2.2 3.2M12 17h.01" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path d="m21 15-5-5L5 20" />
      </>
    ),
    video: (
      <>
        <rect x="3" y="5" width="13" height="14" rx="2" />
        <path d="m16 10 5-3v10l-5-3z" />
      </>
    ),
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    send: (
      <>
        <path d="m22 2-7 20-4-9-9-4Z" />
        <path d="M22 2 11 13" />
      </>
    ),
    close: <path d="m18 6-12 12M6 6l12 12" />,
    check: <path d="m5 12 4 4L19 6" />,
    spark: (
      <>
        <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
      </>
    ),
  };

  return (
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
      {paths[name]}
    </svg>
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

function AttachmentPreview({ file }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (file?.url && file.url.startsWith("https://")) {
      setUrl(file.url);
      return;
    }
    if (!file?.blob) return;
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  if (!url) return null;
  const safeName = sanitizeText(file.name, 120) || "attachment";
  const isVideo =
    file.resourceType === "video" || file.type?.startsWith("video/");

  return (
    <div className="attachment">
      {isVideo ? (
        <video src={url} controls preload="metadata" aria-label={safeName} />
      ) : (
        <img src={url} alt={safeName} />
      )}
      <span>{safeName}</span>
    </div>
  );
}

function EntryCard({
  entry,
  profile,
  isSignedIn,
  classLabel,
  onReply,
  onCopy,
  onRequireSignIn,
}) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");

  const isDoubt = entry.type === "doubt";
  const authorName = sanitizeText(entry.name, 60) || "Student";
  const subjectName = sanitizeText(entry.subject, 40) || "General";
  const initials = authorName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const authorPhoto =
    isSignedIn &&
    Number(profile?.roll) === Number(entry.roll) &&
    isValidPhotoUrl(profile?.photo)
      ? profile.photo
      : "";

  return (
    <article className="entry-card">
      <div className="entry-accent" />

      <div className="entry-top">
        <span
          className={`subject-dot ${subjectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        />
        <span className="entry-subject">{subjectName}</span>
        <span className={isDoubt ? "type-pill doubt-pill" : "type-pill"}>
          {isDoubt ? "QUESTION" : "CLASSWORK"}
        </span>
        {isSignedIn && (
          <span className="entry-time">{relativeTime(entry.time)}</span>
        )}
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
            {isSignedIn ? initials : "•"}
          </div>
        )}

        <div className="entry-content">
          <div className="entry-author">
            <strong>{isSignedIn ? authorName : "Class member"}</strong>
            <span>
              {isSignedIn
                ? entry.roll === "T"
                  ? `Teacher · ${classLabel}`
                  : `${classLabel} · Roll no. ${sanitizeText(String(entry.roll ?? ""), 5)}`
                : `${classLabel} · Sign in to view details`}
            </span>
          </div>

          <h3>
            {isSignedIn
              ? sanitizeText(entry.title, 120)
              : `${subjectName} ${isDoubt ? "question" : "classwork"} post`}
          </h3>

          {isSignedIn ? (
            <>
              <p>{sanitizeText(entry.body, 2000)}</p>

              {entry.files?.length > 0 && (
                <div className="attachment-grid">
                  {entry.files.map((file, index) => (
                    <AttachmentPreview
                      file={file}
                      key={`${safeKey(file?.name)}-${index}`}
                    />
                  ))}
                </div>
              )}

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
                          photo: isValidPhotoUrl(profile?.photo)
                            ? profile.photo
                            : "",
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
                      className="reply-button"
                      onClick={() => setReplying(true)}
                    >
                      <Icon name="plus" size={14} /> Add an answer
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="teacher-muted">
              Sign in with your student roll number and password to read post
              titles, notes, attachments, and replies.{" "}
              <button
                type="button"
                className="text-button"
                onClick={onRequireSignIn}
              >
                Sign in
              </button>
            </p>
          )}
        </div>
      </div>

      <div className=" </button>
    </div>
  );
}

function Icon({ name, size = 19 }) {
  const paths = {
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    home: (
      <>
        <path d="m3 10 9-7 9 7" />
        <path d="M5 9v11h14V9M9 20v-6h6v6" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" />
        <path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 10h8" />
      </>
    ),
    question: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.9 1.2-2.2 1.5-2.2 3.2M12 17h.01" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    image: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path d="m21 15-5-5L5 20" />
      </>
    ),
    video: (
      <>
        <rect x="3" y="5" width="13" height="14" rx="2" />
        <path d="m16 10 5-3v10l-5-3z" />
      </>
    ),
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    send: (
      <>
        <path d="m22 2-7 20-4-9-9-4Z" />
        <path d="M22 2 11 13" />
      </>
    ),
    close: <path d="m18 6-12 12M6 6l12 12" />,
    check: <path d="m5 12 4 4L19 6" />,
    spark: (
      <>
        <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
      </>
    ),
  };

  return (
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
      {paths[name]}
    </svg>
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

function AttachmentPreview({ file }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (file?.url && file.url.startsWith("https://")) {
      setUrl(file.url);
      return;
    }
    if (!file?.blob) return;
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  if (!url) return null;
  const safeName = sanitizeText(file.name, 120) || "attachment";
  const isVideo =
    file.resourceType === "video" || file.type?.startsWith("video/");

  return (
    <div className="attachment">
      {isVideo ? (
        <video src={url} controls preload="metadata" aria-label={safeName} />
      ) : (
        <img src={url} alt={safeName} />
      )}
      <span>{safeName}</span>
    </div>
  );
}

function EntryCard({
  entry,
  profile,
  isSignedIn,
  classLabel,
  onReply,
  onCopy,
  onRequireSignIn,
}) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");

  const isDoubt = entry.type === "doubt";
  const authorName = sanitizeText(entry.name, 60) || "Student";
  const subjectName = sanitizeText(entry.subject, 40) || "General";
  const initials = authorName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const authorPhoto =
    isSignedIn &&
    Number(profile?.roll) === Number(entry.roll) &&
    isValidPhotoUrl(profile?.photo)
      ? profile.photo
      : "";

  return (
    <article className="entry-card">
      <div className="entry-accent" />

      <div className="entry-top">
        <span
          className={`subject-dot ${subjectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        />
        <span className="entry-subject">{subjectName}</span>
        <span className={isDoubt ? "type-pill doubt-pill" : "type-pill"}>
          {isDoubt ? "QUESTION" : "CLASSWORK"}
        </span>
        {isSignedIn && (
          <span className="entry-time">{relativeTime(entry.time)}</span>
        )}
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
            {isSignedIn ? initials : "•"}
          </div>
        )}

        <div className="entry-content">
          <div className="entry-author">
            <strong>{isSignedIn ? authorName : "Class member"}</strong>
            <span>
              {isSignedIn
                ? entry.roll === "T"
                  ? `Teacher · ${classLabel}`
                  : `${classLabel} · Roll no. ${sanitizeText(String(entry.roll ?? ""), 5)}`
                : `${classLabel} · Sign in to view details`}
            </span>
          </div>

          <h3>
            {isSignedIn
              ? sanitizeText(entry.title, 120)
              : `${subjectName} ${isDoubt ? "question" : "classwork"} post`}
          </h3>

          {isSignedIn ? (
            <>
              <p>{sanitizeText(entry.body, 2000)}</p>

              {entry.files?.length > 0 && (
                <div className="attachment-grid">
                  {entry.files.map((file, index) => (
                    <AttachmentPreview
                      file={file}
                      key={`${safeKey(file?.name)}-${index}`}
                    />
                  ))}
                </div>
              )}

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
                          photo: isValidPhotoUrl(profile?.photo)
                            ? profile.photo
                            : "",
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
                      className="reply-button"
                      onClick={() => setReplying(true)}
                    >
                      <Icon name="plus" size={14} /> Add an answer
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="teacher-muted">
              Sign in with your student roll number and password to read post
              titles, notes, attachments, and replies.{" "}
              <button
                type="button"
                className="text-button"
                onClick={onRequireSignIn}
              >
                Sign in
              </button>
            </p>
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

        {isSignedIn && !isDoubt && (
          <button
            onClick={() => {
              const text = `${sanitizeText(entry.title, 120)} — ${sanitizeText(entry.body, 2000)}`;
              navigator.clipboard?.writeText(text).catch(() => {});
              onCopy?.();
            }}
            title="Copy post text"
          >
            Copy details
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
  onSave,
  onClose,
}) {
  const existingSession = getActiveStudentSession();
  const [name, setName] = useState(profile?.name || "");
  const [roll, setRoll] = useState(profile?.roll ? String(profile.roll) : "");
  const [studentPassword, setStudentPassword] = useState("");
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
        className="profile-modal"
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
            } else if (
              !isSameAlreadySignedIn &&
              studentPassword.trim().length < 4
            ) {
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
        <button
          type="button"
          className="modal-close"
          onClick={onClose}
          aria-label="Close"
        >
          <Icon name="close" />
        </button>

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
          <input
            type="password"
            value={studentPassword}
            onChange={(e) => setStudentPassword(e.target.value)}
            placeholder={
              matchedRoster?.passwordHash
                ? "Enter your student password"
                : "Teacher-assigned student password"
            }
          />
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
      </form>
    </div>
  );
}

function TeacherCornerPanel({
  teachers = [],
  subjects = DEFAULT_SUBJECT_LIST,
  isSignedIn = false,
  canManageSubjects = false,
  onOpenTeacherMode,
  onAddSubject,
  onRemoveSubject,
  onRequireSignIn,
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
            <span className="subject-chip-item" key={subj}>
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
                className="text-button"
                onClick={onOpenTeacherMode}
              >
                Teacher login
              </button>
            )}
          </div>
        )}
      </div>

      {!isSignedIn ? (
        <LockedNotice
          title="Sign in to view teacher contact details"
          description="Subject names are shown above; sign in with your student account to view teacher directory contacts."
          onSignIn={onRequireSignIn}
        />
      ) : (
        <>
          <div className="feed-tools">
            <label className="search-box">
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
            <div className="empty-state">
              <strong>No teacher contacts listed yet.</strong>
              <span>
                Only the teacher can add teacher contact details from the
                Teacher Dashboard.
              </span>
            </div>
          ) : (
            filtered.map((tch, idx) => {
              const tName = sanitizeText(tch.name, 60) || "Teacher";
              const phoneHref = sanitizePhoneHref(tch.mobile);
              return (
                <article className="entry-card" key={safeKey(tch.id) || idx}>
                  <div className="entry-main">
                    <div className="entry-avatar avatar-1">
                      {tName
                        .split(" ")
                        .map((p) => p[0])
                        .join("")
                        .slice(0, 2)
                        .toUpperCase()}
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
        </>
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
      <div className="calendar-privacy">
        <Icon name="spark" size={18} />
        <span>
          Saturdays, Sundays, and teacher holiday ranges have no roll turns;
          turns continue on the next school day.
        </span>
      </div>

      <div className="dates-list">
        {events.map((event) => (
          <article className="date-card" key={event.key}>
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

function ClassmatesPanel({
  students = [],
  profile,
  isSignedIn = false,
  classLabel,
  onConnect,
  onRequireSignIn,
}) {
  const [filter, setFilter] = useState("");

  const roster = useMemo(() => {
    if (!isSignedIn) return [];
    const list = [...students];
    if (
      profile?.name &&
      profile?.roll &&
      !list.some((s) => Number(s.roll) === Number(profile.roll))
    ) {
      list.push(profile);
    }
    return list.sort((a, b) => Number(a.roll) - Number(b.roll));
  }, [students, profile, isSignedIn]);

  const filtered = roster.filter((st) =>
    `${sanitizeText(st.name, 60)} ${Number(st.roll) || ""} ${classLabel}`
      .toLowerCase()
      .includes(sanitizeText(filter, 80).trim().toLowerCase()),
  );

  if (!isSignedIn) {
    return (
      <LockedNotice
        title="Sign in to view classmates"
        description={`Sign in with your student account to browse the ${classLabel} roster and open group chat.`}
        onSignIn={onRequireSignIn}
      />
    );
  }

  return (
    <div className="entry-list">
      <div className="feed-tools">
        <label className="search-box">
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
        <div className="empty-state">
          <strong>No classmates found.</strong>
          <span>
            Ask your teacher to add student accounts in the Teacher Dashboard.
          </span>
        </div>
      ) : (
        filtered.map((st, idx) => {
          const sName = sanitizeText(st.name, 60) || "Student";
          const sRoll = Number(st.roll) || idx + 1;
          const sPhoto =
            Number(profile?.roll) === sRoll && isValidPhotoUrl(profile?.photo)
              ? profile.photo
              : "";

          return (
            <article className="entry-card" key={sRoll}>
              <div className="entry-main">
                {sPhoto ? (
                  <img
                    className="entry-avatar profile-avatar-image"
                    src={sPhoto}
                    alt={`${sName} avatar`}
                  />
                ) : (
                  <div className={`entry-avatar avatar-${sRoll % 5 || 0}`}>
                    {sName
                      .split(" ")
                      .map((p) => p[0])
                      .join("")
                      .slice(0, 2)
                      .toUpperCase()}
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
                  className="text-button"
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
  isSignedIn = false,
  classLabel,
  onSendMessage,
  onRequireSignIn,
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef(null);

  if (!isSignedIn) {
    return (
      <LockedNotice
        title="Sign in to view and send group chat messages"
        description={`Group chat messages are visible to signed-in ${classLabel} students.`}
        onSignIn={onRequireSignIn}
      />
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (sending) return;
    if (!profile?.name || !profile?.roll) {
      return setError(
        "Sign in to your student profile first to send messages.",
      );
    }
    const cleanText = sanitizeText(text, 1000).trim();
    const mediaErr = validateMediaFiles(files);
    if (mediaErr) {
      return setError(mediaErr);
    }
    if (!cleanText && files.length === 0) {
      return setError("Type a message or attach a photo/video.");
    }
    setError("");
    setSending(true);
    try {
      await onSendMessage({
        authorName: sanitizeText(profile.name, 60),
        authorRoll: profile.roll,
        authorClass: classLabel,
        authorPhoto: isValidPhotoUrl(profile.photo) ? profile.photo : "",
        isTeacher: false,
        text: cleanText,
        files: files.map((f) => ({
          name: sanitizeText(f.name, 120),
          type: f.type,
          size: f.size,
          blob: f,
        })),
        time: Date.now(),
      });
      setText("");
      setFiles([]);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="entry-list">
      <div className="entry-card">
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
            accept="image/*,video/*"
            multiple
            onChange={(e) => {
              const selected = [...(e.target.files || [])];
              const mediaErr = validateMediaFiles(selected);
              if (mediaErr) {
                setError(mediaErr);
              } else {
                setError("");
              }
              const valid = selected.filter(
                (f) =>
                  (f.type.startsWith("image/") ||
                    f.type.startsWith("video/")) &&
                  Number(f.size || 0) <= MAX_SINGLE_FILE_BYTES,
              );
              setFiles((prev) => [...prev, ...valid].slice(0, 5));
              e.target.value = "";
            }}
          />

          <div className="attachment-picker">
            <button type="button" onClick={() => fileRef.current?.click()}>
              <Icon name="image" size={18} /> Attach photo or video
            </button>
            <span>{files.length} file(s) attached (max 5 · 10 MB each)</span>
          </div>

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
        <div className="empty-state">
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
            <article className="entry-card" key={safeKey(msg.id)}>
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
                    <div className="attachment-grid">
                      {msg.files.map((file, i) => (
                        <AttachmentPreview
                          file={file}
                          key={`${safeKey(file?.name)}-${i}`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })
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
  onNeedProfile,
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
    if (!profile || !profile.name || !profile.roll) return onNeedProfile();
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

    const mediaErr = validateMediaFiles(files);
    if (mediaErr) {
      return setError(mediaErr);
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
        authorPhoto: isValidPhotoUrl(profile.photo) ? profile.photo : "",
        time: Date.now(),
        files: files.map((file) => ({
          name: sanitizeText(file.name, 120),
          type: file.type,
          size: file.size,
          blob: file,
        })),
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
      <form className="composer-modal" onSubmit={submit}>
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
          accept="image/*,video/*"
          multiple
          onChange={(e) => {
            const selected = [...(e.target.files || [])];
            const mediaErr = validateMediaFiles(selected);
            if (mediaErr) {
              setError(mediaErr);
            } else {
              setError("");
            }
            const valid = selected.filter(
              (file) =>
                (file.type.startsWith("image/") ||
                  file.type.startsWith("video/")) &&
                Number(file.size || 0) <= MAX_SINGLE_FILE_BYTES,
            );
            setFiles((current) => [...current, ...valid].slice(0, 5));
            e.target.value = "";
          }}
        />

        <div className="attachment-picker">
          <button type="button" onClick={() => inputRef.current?.click()}>
            <Icon name="image" size={18} /> Add photo or video
          </button>
          <span>Up to 5 files · 10 MB each · 35 MB total</span>
        </div>

        {files.length > 0 && (
          <div className="selected-files">
            {files.map((file, index) => (
              <span key={`${safeKey(file.name)}-${index}`}>
                <Icon
                  name={file.type.startsWith("video/") ? "video" : "image"}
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

function App({ onOpenTeacherMode }) {
  const { theme, toggleTheme } = useTheme();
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
  const [showComposer, setShowComposer] = useState(false);
  const [composeType, setComposeType] = useState("work");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);

  const searchInputRef = useRef(null);

  const canManageSubjects = isTeacherUnlocked();
  const subjects = Array.isArray(config.subjects) ? config.subjects : [];
  const subjectTabs = useMemo(() => ["All subjects", ...subjects], [subjects]);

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
      unsubSettings?.();
      unsubEntries?.();
      unsubChat?.();
    };
  }, []);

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

  function navigateTo(targetPage) {
    setPage(targetPage);
    if (
      targetPage === "home" ||
      targetPage === "history" ||
      targetPage === "doubts"
    ) {
      setSubject("All subjects");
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

  const workEntries = entries.filter((entry) => entry.type === "work");
  const doubtEntries = entries.filter((entry) => entry.type === "doubt");

  const visibleEntries = useMemo(() => {
    const cleanQuery = sanitizeText(query, 80).toLowerCase();
    return entries.filter((entry) => {
      const matchesPage =
        page === "doubts" ? entry.type === "doubt" : entry.type === "work";
      const matchesSubject =
        subject === "All subjects" || entry.subject === subject;
      if (!isSignedIn) {
        return matchesPage && matchesSubject && !cleanQuery;
      }
      const text =
        `${entry.title} ${entry.body} ${entry.subject} ${entry.name}`.toLowerCase();
      return matchesPage && matchesSubject && text.includes(cleanQuery);
    });
  }, [entries, page, subject, query, isSignedIn]);

  async function addEntry(entry) {
    if (!isSignedIn) {
      setShowComposer(false);
      setShowProfile(true);
      return;
    }
    const mediaErr = validateMediaFiles(entry.files);
    if (mediaErr) {
      setToast(mediaErr);
      return;
    }
    try {
      const cloudFiles = await prepareFilesForCloud(entry.files);
      const docData = {
        ...entry,
        authorPhoto: isValidPhotoUrl(entry.authorPhoto)
          ? entry.authorPhoto
          : isValidPhotoUrl(profile?.photo)
            ? profile.photo
            : "",
        files: cloudFiles,
        time: entry.time || Date.now(),
      };
      await createItem("entries", docData);
      setShowComposer(false);
      setToast(
        entry.type === "doubt"
          ? "Your doubt is on the board."
          : "Work posted to the class board.",
      );
    } catch {
      setToast(
        "Could not save this post. Check your internet or upload preset.",
      );
    }
  }

  async function handleSendChat(msg) {
    if (!isSignedIn) {
      setShowProfile(true);
      return;
    }
    const mediaErr = validateMediaFiles(msg.files);
    if (mediaErr) {
      setToast(mediaErr);
      return;
    }
    try {
      const cloudFiles = await prepareFilesForCloud(msg.files);
      await createItem("chat", {
        ...msg,
        authorPhoto: isValidPhotoUrl(msg.authorPhoto)
          ? msg.authorPhoto
          : isValidPhotoUrl(profile?.photo)
            ? profile.photo
            : "",
        files: cloudFiles,
        time: msg.time || Date.now(),
      });
      setToast("Sent to group chat.");
    } catch {
      setToast("Could not send chat message.");
    }
  }

  function openComposer(type) {
    if (!isSignedIn) {
      setShowProfile(true);
      return;
    }
    setComposeType(type);
    setShowComposer(true);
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

  return (
    <div className="app-shell">
      {drawerOpen && (
        <div
          className="mobile-drawer-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside className="mobile-drawer" aria-label="Scrollable mobile menu">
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

            <div className="drawer-profile-card">
              <ProfileAvatar profile={profile} className="profile-avatar" />
              <strong>
                {isSignedIn
                  ? `${profile.name} · Roll ${profile.roll}`
                  : "Student Profile"}
              </strong>
              <small>
                {isSignedIn
                  ? `${classLabel} · ${profile.keepSignedIn ? "Kept signed in" : "Session login"}`
                  : "Signed out (limited view)"}
              </small>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setDrawerOpen(false);
                  setShowProfile(true);
                }}
              >
                {isSignedIn ? "Edit profile" : "Student login"}
              </button>
            </div>

            <button
              type="button"
              className="text-button rgb-border"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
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
                <Icon name="book" /> Work archive (
                {isSignedIn ? workEntries.length : "🔒"})
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("doubts")}
              >
                <Icon name="question" /> Doubt corner (
                {isSignedIn ? doubtEntries.length : "🔒"})
              </button>
              <button
                type="button"
                className="nav-item"
                onClick={() => navigateTo("chat")}
              >
                <Icon name="send" /> Group chat (
                {isSignedIn ? chatMessages.length : "🔒"})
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
                  Teacher dashboard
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
            className={page === "home" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setPage("home");
              setSubject("All subjects");
            }}
          >
            <Icon name="home" /> Overview
          </button>

          <button
            className={page === "history" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setPage("history");
              setSubject("All subjects");
            }}
          >
            <Icon name="book" /> Work archive
            <span className="nav-count">
              {isSignedIn ? workEntries.length : "🔒"}
            </span>
          </button>

          <button
            className={page === "doubts" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setPage("doubts");
              setSubject("All subjects");
            }}
          >
            <Icon name="question" /> Doubt corner
            <span className="nav-count">
              {isSignedIn ? doubtEntries.length : "🔒"}
            </span>
          </button>

          <button
            className={page === "chat" ? "nav-item active" : "nav-item"}
            onClick={() => setPage("chat")}
          >
            <Icon name="send" /> Group chat
            <span className="nav-count">
              {isSignedIn ? chatMessages.length : "🔒"}
            </span>
          </button>

          <button
            className={page === "classmates" ? "nav-item active" : "nav-item"}
            onClick={() => setPage("classmates")}
          >
            <Icon name="spark" /> My classmates
          </button>

          <button
            className={page === "teachers" ? "nav-item active" : "nav-item"}
            onClick={() => setPage("teachers")}
          >
            <Icon name="book" /> Teacher corner
          </button>

          <button
            className={page === "dates" ? "nav-item active" : "nav-item"}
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

          {isSignedIn ? (
            <button
              className="profile-chip"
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
          ) : (
            <button
              className="profile-chip"
              onClick={() => setShowProfile(true)}
            >
              <span className="profile-avatar">+</span>
              <span className="profile-text">
                <b>Student sign in</b>
                <small>Roll no. &amp; password</small>
              </span>
            </button>
          )}

          {onOpenTeacherMode && (
            <button
              type="button"
              className="nav-item"
              onClick={onOpenTeacherMode}
            >
              Teacher dashboard
            </button>
          )}
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <button
            type="button"
            className="mobile-menu-trigger"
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
              className="text-button rgb-border"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <span className="date-label">{dateText}</span>
            <ProfileAvatar profile={profile} className="top-avatar" />
          </div>
        </header>

        <div className={`page-wrap ${page === "dates" ? "dates-page" : ""}`}>
          {!isSignedIn && (
            <div className="calendar-privacy rgb-border" role="status">
              <Icon name="spark" size={18} />
              <span>
                Limited preview mode: sign in with your student roll number and
                password to view full posts, replies, classmates, and group
                chat.
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => setShowProfile(true)}
              >
                Sign in
              </button>
            </div>
          )}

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
                isSignedIn={isSignedIn}
                canManageSubjects={canManageSubjects}
                onOpenTeacherMode={onOpenTeacherMode}
                onAddSubject={handleAddSubject}
                onRemoveSubject={handleRemoveSubject}
                onRequireSignIn={() => setShowProfile(true)}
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
                isSignedIn={isSignedIn}
                classLabel={classLabel}
                onConnect={() => setPage("chat")}
                onRequireSignIn={() => setShowProfile(true)}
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
                    Discuss topics, share photos or videos, and collaborate with{" "}
                    {classLabel}.
                  </p>
                </div>
              </section>

              <GroupChatPanel
                messages={chatMessages}
                profile={profile}
                isSignedIn={isSignedIn}
                classLabel={classLabel}
                onSendMessage={handleSendChat}
                onRequireSignIn={() => setShowProfile(true)}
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
                            {isSignedIn
                              ? sanitizeText(profile?.name, 60).split(" ")[0]
                              : "class"}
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
                        <Icon name="plus" />{" "}
                        {isSignedIn ? "Share today's work" : "Sign in to post"}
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
                            {isSignedIn ? workEntries.length : "🔒"}
                            {isSignedIn && <span> posts</span>}
                          </strong>
                        </div>
                        <span className="stat-note">
                          {isSignedIn ? "from your class" : "sign in to view"}
                        </span>
                      </div>

                      <div className="stat-card rgb-border">
                        <span className="stat-icon peach">
                          <Icon name="question" />
                        </span>
                        <div>
                          <small>OPEN DOUBTS</small>
                          <strong>
                            {isSignedIn ? doubtEntries.length : "🔒"}
                            {isSignedIn && <span> questions</span>}
                          </strong>
                        </div>
                        <span className="stat-note">
                          {isSignedIn
                            ? "ask without hesitation"
                            : "sign in to view"}
                        </span>
                      </div>

                      <div className="stat-card rgb-border">
                        <span className="stat-icon blue">
                          <Icon name="spark" />
                        </span>
                        <div>
                          <small>YOUR TURN</small>
                          <strong>
                            {isSignedIn
                              ? `Roll ${String(profile.roll).padStart(2, "0")}`
                              : "Sign in"}
                          </strong>
                        </div>
                        <span className="stat-note">
                          {isSignedIn
                            ? "in the class rotation"
                            : "to see your roll"}
                        </span>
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
                      {!isSignedIn
                        ? "Sign in to post"
                        : page === "doubts"
                          ? "Ask a doubt"
                          : "Share today's work"}
                    </button>
                  </section>
                )}

                <section className="feed-section">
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
                          {isSignedIn
                            ? page === "doubts"
                              ? doubtEntries.length
                              : workEntries.length
                            : "🔒"}
                        </span>
                      </h2>
                    </div>

                    {page === "home" && (
                      <button
                        className="text-button"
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

                    {isSignedIn && (
                      <label className="search-box">
                        <Icon name="search" size={17} />
                        <input
                          ref={searchInputRef}
                          aria-label="Search class posts"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Search posts"
                          maxLength={80}
                        />
                        <kbd>Ctrl K</kbd>
                      </label>
                    )}
                  </div>

                  <div className="entry-list">
                    {loading ? (
                      <div className="empty-state">
                        Loading your class board...
                      </div>
                    ) : !isSignedIn ? (
                      <LockedNotice
                        title={`Sign in to view ${classLabel} board posts`}
                        description="Subject tabs and rotation details are visible; sign in with your student roll number and password to read full posts and replies."
                        onSignIn={() => setShowProfile(true)}
                      />
                    ) : visibleEntries.length ? (
                      visibleEntries.map((entry) => (
                        <EntryCard
                          key={safeKey(entry.id)}
                          entry={entry}
                          profile={profile}
                          isSignedIn={isSignedIn}
                          classLabel={classLabel}
                          onCopy={() => setToast("Copied post details!")}
                          onRequireSignIn={() => setShowProfile(true)}
                          onReply={async (reply) => {
                            if (!isSignedIn) {
                              setShowProfile(true);
                              return;
                            }
                            try {
                              const nextReplies = [
                                ...(entry.replies || []),
                                reply,
                              ];
                              await updateItem("entries", entry.id, {
                                replies: nextReplies,
                              });
                              setToast("Reply added. Nice one!");
                            } catch {
                              setToast("Could not save reply.");
                            }
                          }}
                        />
                      ))
                    ) : (
                      <div className="empty-state">
                        <span className="empty-mark">
                          <Icon
                            name={page === "doubts" ? "question" : "book"}
                            size={24}
                          />
                        </span>
                        <strong>
                          {query
                            ? "No matches this time."
                            : page === "doubts"
                              ? "No doubts in this subject yet."
                              : "A fresh page, waiting for your class."}
                        </strong>
                        <span>
                          {query
                            ? "Try a different search or subject."
                            : `Be the first to share something with ${classLabel}.`}
                        </span>
                        <button
                          className="text-button"
                          onClick={() =>
                            openComposer(page === "doubts" ? "doubt" : "work")
                          }
                        >
                          <Icon name="plus" size={16} /> Create a post
                        </button>
                      </div>
                    )}
                  </div>

                  {page === "home" && (
                    <div className="load-more-row">
                      <span>Showing the latest class updates</span>
                      <button onClick={() => setPage("history")}>
                        Open full archive <Icon name="arrow" size={15} />
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}

          <footer className="page-footer">
            <span>SpectrumD · Made for {classLabel}, with care.</span>
            <span>Synced with {classLabel} cloud storage.</span>
          </footer>
        </div>
      </main>

      <aside className="right-rail">
        <div className="rail-title">
          <span>THE DAILY ROTATION</span>
          <button
            aria-label="More information about turns"
            title="Holidays skip turns; school days continue in sequence."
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
            <div className="current-roll rgb-pill">
              {turnInfo.isHoliday ? "--" : String(turnRoll).padStart(2, "0")}
            </div>
            <div>
              <span>
                {turnInfo.isHoliday ? "NO TURN TODAY" : "ON THE BOARD TODAY"}
              </span>
              <strong>
                {turnInfo.isHoliday ? "Holiday" : `Roll no. ${turnRoll}`}
              </strong>
              <small>
                {turnInfo.isHoliday
                  ? "Turn resumes after holiday"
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
              className="rgb-pill"
              style={{
                width: `${((turnRoll || 0) / totalStudents) * 100}%`,
              }}
            />
          </div>

          <div className="rotation-foot">
            <span>ROLL 01</span>
            <span>ROLL {totalStudents}</span>
          </div>
        </div>

        <div className="rail-tip">
          <span className="tip-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <strong>A little reminder</strong>
            <p>
              Share clear photos of your work, and avoid sharing personal
              contact numbers in public posts.
            </p>
          </div>
        </div>

        <div className="rail-cta">
          <span className="cta-doodle">
            <Icon name="question" size={23} />
          </span>
          <div>
            <strong>Stuck on something?</strong>
            <p>Ask your class or jump into group chat.</p>
          </div>
          <button
            className="rgb-pill"
            onClick={() => {
              setPage("chat");
            }}
          >
            Open group chat <Icon name="arrow" size={14} />
          </button>
        </div>

        <div className="privacy-note">
          SPECTRUMD · {classLabel.toUpperCase()}
          <br />
          <span>Synced across devices for {classLabel}.</span>
        </div>
      </aside>

      {showComposer && (
        <Composer
          type={composeType}
          profile={profile}
          classLabel={classLabel}
          subjects={subjects}
          onClose={() => setShowComposer(false)}
          onSave={addEntry}
          onNeedProfile={() => {
            setShowComposer(false);
            setShowProfile(true);
          }}
        />
      )}

      {showProfile && (
        <ProfileModal
          profile={profile}
          classLabel={classLabel}
          totalStudents={totalStudents}
          registeredStudents={config.students || []}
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
              setShowProfile(false);
              setToast(`You're signed in to SpectrumD (${classLabel})!`);
            } catch {
              try {
                const withoutPhoto = { ...nextProfile, photo: "" };
                localStorage.setItem(PROFILE_KEY, JSON.stringify(withoutPhoto));
                setProfile(withoutPhoto);
                setShowProfile(false);
                setToast("Signed in, though the picture was too large.");
              } catch {
                setToast("Could not save profile in browser storage.");
              }
            }
          }}
          onClose={() => {
            setShowProfile(false);
          }}
        />
      )}

      {toast && (
        <div className="toast rgb-border" role="status">
          <Icon name="check" size={17} />
          {toast}
        </div>
      )}

      <nav className="mobile-nav" aria-label="Mobile navigation">
        <button
          className={page === "home" ? "mobile-nav-active" : ""}
          onClick={() => setPage("home")}
        >
          <Icon name="home" />
          <span>Home</span>
        </button>

        <button
          className={page === "history" ? "mobile-nav-active" : ""}
          onClick={() => setPage("history")}
        >
          <Icon name="book" />
          <span>Archive</span>
        </button>

        <button
          className={page === "chat" ? "mobile-nav-active" : ""}
          onClick={() => setPage("chat")}
        >
          <Icon name="send" />
          <span>Chat</span>
        </button>

        <button
          className={page === "teachers" ? "mobile-nav-active" : ""}
          onClick={() => setPage("teachers")}
        >
          <Icon name="book" />
          <span>Teachers</span>
        </button>
      </nav>
    </div>
  );
}

function RootApp() {
  const initialTeacher =
    new URLSearchParams(window.location.search).get("teacher") === "1";
  const [teacherMode, setTeacherMode] = useState(initialTeacher);
  const [unlocked, setUnlocked] = useState(() =>
    initialTeacher ? isTeacherUnlocked() : false,
  );

  function openTeacherMode() {
    setUnlocked(isTeacherUnlocked());
    setTeacherMode(true);
  }

  if (teacherMode) {
    if (!unlocked) {
      return (
        <TeacherPasswordGate
          onUnlocked={() => setUnlocked(true)}
          onCancel={() => setTeacherMode(false)}
        />
      );
    }

    return (
      <TeacherDashboard
        onOpenStudentBoard={() => setTeacherMode(false)}
        onLockTeacherMode={() => {
          setUnlocked(false);
          setTeacherMode(false);
        }}
      />
    );
  }

  return <App onOpenTeacherMode={openTeacherMode} />;
}

createRoot(document.getElementById("root")).render(<RootApp />);
