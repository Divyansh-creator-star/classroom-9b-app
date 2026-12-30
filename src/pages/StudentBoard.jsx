import React, { useEffect, useMemo, useRef, useState } from "react";
import { AttachmentPreview } from "../components/AttachmentPreview";
import { ComposerModal } from "../components/ComposerModal";
import { Icon } from "../components/Icon";
import { ProfileAvatar, ProfileModal } from "../components/ProfileModal";
import { CONFIG_KEY, getClassConfig, PROFILE_KEY } from "../data/config";
import { saveEntry, seedIfEmpty } from "../data/db";
import { SUBJECTS } from "../data/seed";
import { DatesPage } from "./DatesPage";

const TODAY = new Date();

const dayIndex = Math.floor(
  (new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate()) -
    new Date(TODAY.getFullYear(), 0, 0)) /
    86400000,
);

function relativeTime(timestamp) {
  const minutes = Math.max(1, Math.floor((Date.now() - timestamp) / 60000));

  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours} hr${hours > 1 ? "s" : ""} ago`;
  }

  return new Date(timestamp).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

function EntryCard({ entry, profile, onReply, onCopy }) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");

  const isDoubt = entry.type === "doubt";

  const initials = entry.name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <article className="entry-card">
      <div className="entry-accent" />

      <div className="entry-top">
        <span
          className={`subject-dot ${entry.subject.toLowerCase().replaceAll(" ", "-")}`}
        />

        <span className="entry-subject">{entry.subject}</span>

        <span className={isDoubt ? "type-pill doubt-pill" : "type-pill"}>
          {isDoubt ? "QUESTION" : "CLASSWORK"}
        </span>

        <span className="entry-time">{relativeTime(entry.time)}</span>
      </div>

      <div className="entry-main">
        <div className={`entry-avatar avatar-${Number(entry.roll) % 5 || 0}`}>
          {initials}
        </div>

        <div className="entry-content">
          <div className="entry-author">
            <strong>{entry.name}</strong>
            <span>
              {entry.roll === "T" ? "Teacher" : `Roll no. ${entry.roll}`}
            </span>
          </div>

          <h3>{entry.title}</h3>
          <p>{entry.body}</p>

          {entry.files?.length > 0 && (
            <div className="attachment-grid">
              {entry.files.map((file, index) => (
                <AttachmentPreview file={file} key={`${file.name}-${index}`} />
              ))}
            </div>
          )}

          {isDoubt && (
            <div className="reply-area">
              {entry.replies?.map((reply, i) => (
                <div className="reply-item" key={i}>
                  <span className="reply-avatar">{reply.name.slice(0, 1)}</span>

                  <div>
                    <strong>
                      {reply.name}
                      <small>Roll {reply.roll}</small>
                    </strong>

                    <p>{reply.text}</p>
                  </div>
                </div>
              ))}

              {replying ? (
                <form
                  className="reply-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!replyText.trim()) return;

                    await onReply({
                      name: profile?.name || "Classmate",
                      roll: profile?.roll || "—",
                      text: replyText.trim(),
                    });

                    setReplyText("");
                    setReplying(false);
                  }}
                >
                  <input
                    aria-label="Write a reply"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a helpful reply…"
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
        </div>
      </div>

      <div className="entry-footer">
        <span>
          <span className="footer-check">
            <Icon name="check" size={12} />
          </span>
          Shared with {entry.className || "Class 9B"}
        </span>

        {!isDoubt && (
          <button
            onClick={() => {
              navigator.clipboard?.writeText(`${entry.title} — ${entry.body}`);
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

export function StudentBoard({ onOpenTeacherMode }) {
  const [config, setConfig] = useState(getClassConfig);

  const [profile, setProfile] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
    } catch {
      return null;
    }
  });

  const [showProfile, setShowProfile] = useState(false);
  const [entries, setEntries] = useState([]);
  const [page, setPage] = useState("home");
  const [subject, setSubject] = useState("All subjects");
  const [query, setQuery] = useState("");
  const [showComposer, setShowComposer] = useState(false);
  const [composeType, setComposeType] = useState("work");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);

  const searchInputRef = useRef(null);

  const totalStudents = config.totalStudents;
  const turnRoll = config.turnOverride || ((dayIndex - 1) % totalStudents) + 1;

  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (page === "dates") setPage("history");
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [page]);

  useEffect(() => {
    function handleStorage(e) {
      if (e.key === CONFIG_KEY) {
        setConfig(getClassConfig());
      }
    }

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    seedIfEmpty()
      .then((items) => setEntries(items.sort((a, b) => b.time - a.time)))
      .catch(() =>
        setToast("Could not open local storage. Try another browser."),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const workEntries = entries.filter((entry) => entry.type === "work");
  const doubtEntries = entries.filter((entry) => entry.type === "doubt");

  const visibleEntries = useMemo(() => {
    return entries.filter((entry) => {
      const matchesPage =
        page === "doubts" ? entry.type === "doubt" : entry.type === "work";

      const matchesSubject =
        subject === "All subjects" || entry.subject === subject;

      const text =
        `${entry.title} ${entry.body} ${entry.subject} ${entry.name}`.toLowerCase();

      return (
        matchesPage && matchesSubject && text.includes(query.toLowerCase())
      );
    });
  }, [entries, page, subject, query]);

  async function addEntry(entry) {
    try {
      await saveEntry(entry);

      setEntries((current) =>
        [entry, ...current].sort((a, b) => b.time - a.time),
      );

      setShowComposer(false);

      setToast(
        entry.type === "doubt"
          ? "Your doubt is on the board."
          : "Work posted to the class board.",
      );
    } catch {
      setToast("Could not save this post. Check available device storage.");
    }
  }

  function openComposer(type) {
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
          : "Overview";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            setPage("home");
          }}
        >
          <span className="brand-mark">
            <Icon name="book" size={21} />
          </span>

          <span>
            classroom<span className="brand-dot">.</span>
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
            <span className="nav-count">{workEntries.length}</span>
          </button>

          <button
            className={page === "doubts" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setPage("doubts");
              setSubject("All subjects");
            }}
          >
            <Icon name="question" /> Doubt corner
            <span className="nav-count">{doubtEntries.length}</span>
          </button>

          <button
            className={page === "dates" ? "nav-item active" : "nav-item"}
            onClick={() => setPage("dates")}
          >
            <Icon name="calendar" /> Dates &amp; holidays
          </button>
        </nav>

        <div className="sidebar-bottom">
          <div className="class-card">
            <div className="class-card-top">
              <span className="live-dot" /> YOUR CLASS
            </div>

            <strong>{config.className}</strong>
            <span>{totalStudents} students · Together</span>

            <div className="avatar-stack">
              <i>AS</i>
              <i>DM</i>
              <i>KR</i>
              <i>+{Math.max(0, totalStudents - 3)}</i>
            </div>
          </div>

          {profile?.name ? (
            <button
              className="profile-chip"
              onClick={() => setShowProfile(true)}
              title="Edit your student profile"
            >
              <ProfileAvatar profile={profile} className="profile-avatar" />

              <span className="profile-text">
                <b>{profile.name}</b>
                <small>Roll no. {profile.roll} · 9B</small>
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
                <b>Set up your details</b>
                <small>Name · mobile · roll no.</small>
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
          <div className="mobile-brand">
            <span className="brand-mark">
              <Icon name="book" size={18} />
            </span>
            classroom<span className="brand-dot">.</span>
          </div>

          <div className="breadcrumb">
            {config.className} <span>/</span>
            <b>{breadcrumbLabel}</b>
          </div>

          <div className="topbar-right">
            <span className="date-label">{dateText}</span>
            <button
              type="button"
              className="top-avatar"
              onClick={() => setShowProfile(true)}
              title={
                profile?.name
                  ? `Signed in as ${profile.name} — open profile`
                  : "Set up your student profile"
              }
              aria-label={
                profile?.name ? "Open student profile" : "Set up student profile"
              }
            >
              {profile?.name?.slice(0, 1).toUpperCase() || "9"}
            </button>
          </div>
        </header>

        <div className={`page-wrap ${page === "dates" ? "dates-page" : ""}`}>
          {page === "dates" ? (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    CLASS 9B · CALENDAR &amp; BIRTHDAYS
                  </div>

                  <h1>
                    Dates &amp; holidays<span className="wave">.</span>
                  </h1>

                  <p>
                    Upcoming school holidays and your saved birthday in one
                    place.
                  </p>
                </div>

                <button
                  className="primary-button"
                  onClick={() => setShowProfile(true)}
                >
                  <Icon name="calendar" size={16} />
                  {profile?.birthday ? "Update birthday" : "Add your birthday"}
                </button>
              </section>

              <DatesPage profile={profile} holidays={config.holidays} />
            </>
          ) : (
            <>
              {page === "home" && (
                <>
                  <section className="welcome-row">
                    <div>
                      <div className="eyebrow">
                        <span className="live-dot" /> CLASS BOARD IS UP TO DATE
                      </div>

                      <h1>
                        Good to see you,{" "}
                        {profile?.name?.split(" ")[0] || "class"}
                        <span className="wave">.</span>
                      </h1>

                      <p>
                        Your classwork, questions, and little wins — all in one
                        place.
                      </p>
                    </div>

                    <button
                      className="primary-button"
                      onClick={() => openComposer("work")}
                    >
                      <Icon name="plus" /> Share today’s work
                    </button>
                  </section>

                  <section className="hero-banner">
                    <div className="hero-copy">
                      <span className="hero-kicker">
                        <Icon name="spark" size={15} /> TODAY’S CLASS TURN
                      </span>

                      <h2>
                        One turn at a time.
                        <br />
                        <em>Everyone gets seen.</em>
                      </h2>

                      <p>
                        Today’s turn belongs to{" "}
                        <strong>Roll no. {turnRoll}</strong>. Add your work
                        whenever you’re ready.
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
                      aria-label={`Today's class turn is roll number ${turnRoll}`}
                    >
                      <div className="orbit orbit-one" />
                      <div className="orbit orbit-two" />

                      <div className="turn-number">
                        <small>ROLL NO.</small>
                        <strong>{String(turnRoll).padStart(2, "0")}</strong>
                        <span>TODAY’S TURN</span>
                      </div>

                      <div className="orbit-tag tag-a">9B</div>
                      <div className="orbit-tag tag-b">
                        <Icon name="check" size={13} />
                      </div>
                      <div className="orbit-tag tag-c">✦</div>
                    </div>

                    <div className="hero-foot">
                      <span>
                        <Icon name="clock" size={15} /> A new turn each school
                        day
                      </span>
                      <span className="hero-foot-line" />
                      <span>
                        Roll 01 <b>→</b> {totalStudents}
                      </span>
                    </div>
                  </section>

                  <section className="stats-grid">
                    <div className="stat-card">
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

                    <div className="stat-card">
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

                    <div className="stat-card">
                      <span className="stat-icon blue">
                        <Icon name="spark" />
                      </span>

                      <div>
                        <small>YOUR TURN</small>
                        <strong>
                          Roll{" "}
                          {String(profile?.roll || turnRoll).padStart(2, "0")}
                        </strong>
                      </div>

                      <span className="stat-note">in the class rotation</span>
                    </div>
                  </section>
                </>
              )}

              {page !== "home" && (
                <section className="subpage-heading">
                  <div>
                    <div className="eyebrow">
                      CLASS 9B ·{" "}
                      {page === "doubts"
                        ? "ASK, SHARE, LEARN"
                        : "EVERYTHING IN ONE PLACE"}
                    </div>

                    <h1>
                      {page === "doubts" ? "Doubt corner" : "Work === "doubts" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setPage("doubts");
              setSubject("All subjects");
            }}
          >
            <Icon name="question" /> Doubt corner
            <span className="nav-count">{doubtEntries.length}</span>
          </button>

          <button
            className={page === "dates" ? "nav-item active" : "nav-item"}
            onClick={() => setPage("dates")}
          >
            <Icon name="calendar" /> Dates &amp; holidays
          </button>
        </nav>

        <div className="sidebar-bottom">
          <div className="class-card">
            <div className="class-card-top">
              <span className="live-dot" /> YOUR CLASS
            </div>

            <strong>{config.className}</strong>
            <span>{totalStudents} students · Together</span>

            <div className="avatar-stack">
              <i>AS</i>
              <i>DM</i>
              <i>KR</i>
              <i>+{Math.max(0, totalStudents - 3)}</i>
            </div>
          </div>

          {profile?.name ? (
            <button
              className="profile-chip"
              onClick={() => setShowProfile(true)}
              title="Edit your student profile"
            >
              <ProfileAvatar profile={profile} className="profile-avatar" />

              <span className="profile-text">
                <b>{profile.name}</b>
                <small>Roll no. {profile.roll} · 9B</small>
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
                <b>Set up your details</b>
                <small>Name · mobile · roll no.</small>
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
          <div className="mobile-brand">
            <span className="brand-mark">
              <Icon name="book" size={18} />
            </span>
            classroom<span className="brand-dot">.</span>
          </div>

          <div className="breadcrumb">
            {config.className} <span>/</span>
            <b>{breadcrumbLabel}</b>
          </div>

          <div className="topbar-right">
            <span className="date-label">{dateText}</span>
            <span className="top-avatar">
              {profile?.name?.slice(0, 1).toUpperCase() || "9"}
            </span>
          </div>
        </header>

        <div className={`page-wrap ${page === "dates" ? "dates-page" : ""}`}>
          {page === "dates" ? (
            <>
              <section className="subpage-heading">
                <div>
                  <div className="eyebrow">
                    CLASS 9B · CALENDAR &amp; BIRTHDAYS
                  </div>

                  <h1>
                    Dates &amp; holidays<span className="wave">.</span>
                  </h1>

                  <p>
                    Upcoming school holidays and your saved birthday in one
                    place.
                  </p>
                </div>

                <button
                  className="primary-button"
                  onClick={() => setShowProfile(true)}
                >
                  <Icon name="calendar" size={16} />
                  {profile?.birthday ? "Update birthday" : "Add your birthday"}
                </button>
              </section>

              <DatesPage profile={profile} holidays={config.holidays} />
            </>
          ) : (
            <>
              {page === "home" && (
                <>
                  <section className="welcome-row">
                    <div>
                      <div className="eyebrow">
                        <span className="live-dot" /> CLASS BOARD IS UP TO DATE
                      </div>

                      <h1>
                        Good to see you,{" "}
                        {profile?.name?.split(" ")[0] || "class"}
                        <span className="wave">.</span>
                      </h1>

                      <p>
                        Your classwork, questions, and little wins — all in one
                        place.
                      </p>
                    </div>

                    <button
                      className="primary-button"
                      onClick={() => openComposer("work")}
                    >
                      <Icon name="plus" /> Share today’s work
                    </button>
                  </section>

                  <section className="hero-banner">
                    <div className="hero-copy">
                      <span className="hero-kicker">
                        <Icon name="spark" size={15} /> TODAY’S CLASS TURN
                      </span>

                      <h2>
                        One turn at a time.
                        <br />
                        <em>Everyone gets seen.</em>
                      </h2>

                      <p>
                        Today’s turn belongs to{" "}
                        <strong>Roll no. {turnRoll}</strong>. Add your work
                        whenever you’re ready.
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
                      aria-label={`Today's class turn is roll number ${turnRoll}`}
                    >
                      <div className="orbit orbit-one" />
                      <div className="orbit orbit-two" />

                      <div className="turn-number">
                        <small>ROLL NO.</small>
                        <strong>{String(turnRoll).padStart(2, "0")}</strong>
                        <span>TODAY’S TURN</span>
                      </div>

                      <div className="orbit-tag tag-a">9B</div>
                      <div className="orbit-tag tag-b">
                        <Icon name="check" size={13} />
                      </div>
                      <div className="orbit-tag tag-c">✦</div>
                    </div>

                    <div className="hero-foot">
                      <span>
                        <Icon name="clock" size={15} /> A new turn each school
                        day
                      </span>
                      <span className="hero-foot-line" />
                      <span>
                        Roll 01 <b>→</b> {totalStudents}
                      </span>
                    </div>
                  </section>

                  <section className="stats-grid">
                    <div className="stat-card">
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

                    <div className="stat-card">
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

                    <div className="stat-card">
                      <span className="stat-icon blue">
                        <Icon name="spark" />
                      </span>

                      <div>
                        <small>YOUR TURN</small>
                        <strong>
                          Roll{" "}
                          {String(profile?.roll || turnRoll).padStart(2, "0")}
                        </strong>
                      </div>

                      <span className="stat-note">in the class rotation</span>
                    </div>
                  </section>
                </>
              )}

              {page !== "home" && (
                <section className="subpage-heading">
                  <div>
                    <div className="eyebrow">
                      CLASS 9B ·{" "}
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
                    className="primary-button"
                    onClick={() =>
                      openComposer(page === "doubts" ? "doubt" : "work")
                    }
                  >
                    <Icon name="plus" />
                    {page === "doubts" ? "Ask a doubt" : "Share today’s work"}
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
                          ? "LOOK HOW FAR WE’VE COME"
                          : "FROM YOUR CLASSMATES"}
                    </span>

                    <h2>
                      {page === "doubts"
                        ? "Questions & answers"
                        : page === "history"
                          ? "The classwork archive"
                          : "Latest from 9B"}

                      <span className="heading-count">
                        {page === "doubts"
                          ? doubtEntries.length
                          : workEntries.length}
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
                    {SUBJECTS.map((item) => (
                      <button
                        role="tab"
                        aria-selected={subject === item}
                        className={
                          subject === item
                            ? "subject-tab selected"
                            : "subject-tab"
                        }
                        key={item}
                        onClick={() => setSubject(item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>

                  <label className="search-box">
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

                <div className="entry-list">
                  {loading ? (
                    <div className="empty-state">Loading your class board…</div>
                  ) : visibleEntries.length ? (
                    visibleEntries.map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        profile={profile}
                        onCopy={() => setToast("Copied post details!")}
                        onReply={async (reply) => {
                          const updated = {
                            ...entry,
                            replies: [...(entry.replies || []), reply],
                          };

                          await saveEntry(updated);

                          setEntries((items) =>
                            items.map((item) =>
                              item.id === entry.id ? updated : item,
                            ),
                          );

                          setToast("Reply added. Nice one!");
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
                          : "Be the first to share something with 9B."}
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
            <span>Made for 9B, with care.</span>
            <span>Your posts stay on this device in this preview.</span>
          </footer>
        </div>
      </main>

      <aside className="right-rail">
        <div className="rail-title">
          <span>THE DAILY ROTATION</span>
          <button
            aria-label="More information about turns"
            title="The roll number changes each school day."
          >
            i
          </button>
        </div>

        <div className="rotation-card">
          <div className="rotation-head">
            <span className="rotation-date">
              {TODAY.toLocaleDateString("en-IN", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
            </span>

            <span className="rotation-pill">
              <i /> IN PROGRESS
            </span>
          </div>

          <div className="current-turn">
            <div className="current-roll">
              {String(turnRoll).padStart(2, "0")}
            </div>

            <div>
              <span>ON THE BOARD TODAY</span>
              <strong>Roll no. {turnRoll}</strong>
              <small>It’s your turn to shine</small>
            </div>
          </div>

          <div className="rotation-divider" />

          <div className="up-next-label">COMING UP NEXT</div>

          <div className="next-student">
            <span className="next-number">
              {String(turnRoll === totalStudents ? 1 : turnRoll + 1).padStart(
                2,
                "0",
              )}
            </span>

            <span>
              Roll no. {turnRoll === totalStudents ? 1 : turnRoll + 1}
            </span>
            <span className="next-day">Next school day</span>
          </div>

          <div className="rotation-progress">
            <div style={{ width: `${(turnRoll / totalStudents) * 100}%` }} />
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
              Share clear photos of your work, and keep classmates’ personal
              details private.
            </p>
          </div>
        </div>

        <div className="rail-cta">
          <span className="cta-doodle">
            <Icon name="question" size={23} />
          </span>

          <div>
            <strong>Stuck on something?</strong>
            <p>Ask your class. Someone might know just the trick.</p>
          </div>

          <button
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
          <span>This preview saves data to this browser only.</span>
        </div>
      </aside>

      {showComposer && (
        <ComposerModal
          type={composeType}
          profile={profile}
          onClose={() => setShowComposer(false)}
          onSave={addEntry}
          onNeedProfile={() => {
            setShowComposer(false);
            setShowProfile(true);
          }}
        />
      )}

      {(!profile || showProfile) && (
        <ProfileModal
          profile={profile}
          totalStudents={totalStudents}
          onSave={(value) => {
            localStorage.setItem(PROFILE_KEY, JSON.stringify(value));
            setProfile(value);
            setShowProfile(false);
            setToast("You’re all set. Welcome to 9B!");
          }}
          onClose={() => {
            setShowProfile(false);
            if (!profile) {
              setProfile({});
            }
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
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
          className={page === "doubts" ? "mobile-nav-active" : ""}
          onClick={() => setPage("doubts")}
        >
          <Icon name="question" />
          <span>Doubts</span>
        </button>

        <button
          className={page === "dates" ? "mobile-nav-active" : ""}
          onClick={() => setPage("dates")}
        >
          <Icon name="calendar" />
          <span>Dates</span>
        </button>
      </nav>
    </div>
  );
}
