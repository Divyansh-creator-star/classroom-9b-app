import React, { useRef, useState } from "react";
import { SUBJECTS } from "../data/seed";
import { Icon } from "./Icon";

export function ComposerModal({
  type,
  profile,
  onClose,
  onSave,
  onNeedProfile,
}) {
  const [subject, setSubject] = useState("Mathematics");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");

  const inputRef = useRef(null);
  const isDoubt = type === "doubt";

  async function submit(e) {
    e.preventDefault();

    if (!profile || !profile.name) {
      return onNeedProfile();
    }

    if (title.trim().length < 3) {
      return setError("Add a short, clear title.");
    }

    if (!body.trim()) {
      return setError(
        isDoubt
          ? "Tell the class what you’re stuck on."
          : "Add a note about today’s work.",
      );
    }

    const total = files.reduce((sum, file) => sum + file.size, 0);

    if (total > 35 * 1024 * 1024) {
      return setError("Attachments must be under 35 MB in total.");
    }

    const prepared = files.map((file) => ({
      name: file.name,
      type: file.type,
      blob: file,
    }));

    await onSave({
      id: crypto.randomUUID(),
      type: isDoubt ? "doubt" : "work",
      subject,
      title: title.trim().slice(0, 100),
      body: body.trim().slice(0, 2000),
      name: profile.name,
      roll: profile.roll,
      time: Date.now(),
      files: prepared,
      replies: [],
    });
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
              CLASS 9B · {isDoubt ? "ASK THE CLASS" : "SHARE WHAT YOU DID"}
            </span>

            <h2>{isDoubt ? "Ask a doubt" : "Share today’s work"}</h2>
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
          <span className="profile-avatar">
            {profile?.name?.slice(0, 1).toUpperCase() || "?"}
          </span>

          <span>
            <b>{profile?.name || "Your name"}</b>
            <small>Roll no. {profile?.roll || "—"} · Class 9B</small>
          </span>

          <span className="share-badge">Visible to 9B</span>
        </div>

        <label className="form-label">
          Subject
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            {SUBJECTS.slice(1).map((item) => (
              <option key={item}>{item}</option>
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
                ? "e.g. I’m stuck on question 4…"
                : "e.g. Today’s fractions worksheet"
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
            const selected = [...e.target.files];

            const valid = selected.filter(
              (file) =>
                file.type.startsWith("image/") ||
                file.type.startsWith("video/"),
            );

            if (valid.length !== selected.length) {
              setError("Only images and videos are supported.");
            }

            setFiles((current) => [...current, ...valid].slice(0, 5));

            e.target.value = "";
          }}
        />

        <div className="attachment-picker">
          <button type="button" onClick={() => inputRef.current?.click()}>
            <Icon name="image" size={18} /> Add photo or video
          </button>

          <span>Up to 5 files · 35 MB total</span>
        </div>

        {files.length > 0 && (
          <div className="selected-files">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`}>
                <Icon
                  name={file.type.startsWith("video/") ? "video" : "image"}
                  size={14}
                />

                {file.name}

                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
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

          <button className="primary-button" type="submit">
            {isDoubt ? "Post your doubt" : "Share with 9B"}
            <Icon name="send" size={15} />
          </button>
        </div>
      </form>
    </div>
  );
}
