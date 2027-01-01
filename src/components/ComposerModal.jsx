import React, { useEffect, useRef, useState } from "react";
import { SUBJECTS } from "../data/seed";
import { isCloudinaryConfigured, uploadToCloudinary } from "../lib/cloudinary";
import { classifyFile } from "../lib/fileHelpers";
import { Icon } from "./Icon";

const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_FILES_BYTES = 35 * 1024 * 1024;

export function ComposerModal({
  type,
  profile,
  classLabel = "Class 9B",
  subjects,
  onClose,
  onSave,
  onNeedProfile,
}) {
  const availableSubjects =
    Array.isArray(subjects) && subjects.length > 0
      ? subjects
      : SUBJECTS.filter((s) => s !== "All subjects");

  const [subject, setSubject] = useState(
    availableSubjects[0] || "Mathematics",
  );
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!availableSubjects.includes(subject)) {
      setSubject(availableSubjects[0] || "Mathematics");
    }
  }, [availableSubjects, subject]);

  const inputRef = useRef(null);
  const isDoubt = type === "doubt";

  async function prepareAttachments(fileList) {
    const cloudReady = isCloudinaryConfigured();
    const results = [];

    for (const file of fileList) {
      const baseMeta = {
        name: file.name,
        type: file.type || "application/octet-stream",
        size: file.size,
      };

      if (cloudReady) {
        try {
          const uploaded = await uploadToCloudinary(file);
          results.push({
            ...baseMeta,
            url: uploaded.url,
            publicId: uploaded.publicId,
            resourceType: uploaded.resourceType,
          });
          continue;
        } catch {
          // Fall back to local blob if upload fails
        }
      }

      results.push({
        ...baseMeta,
        blob: file,
      });
    }

    return results;
  }

  async function submit(e) {
    e.preventDefault();
    if (submitting) return;

    if (!profile || !profile.name) {
      return onNeedProfile?.();
    }

    if (title.trim().length < 3) {
      return setError("Add a short, clear title.");
    }

    if (!body.trim()) {
      return setError(
        isDoubt
          ? "Tell the class what you're stuck on."
          : "Add a note about today's work.",
      );
    }

    const total = files.reduce((sum, file) => sum + Number(file.size || 0), 0);

    if (total > MAX_TOTAL_FILES_BYTES) {
      return setError("Attachments must be under 35 MB in total.");
    }

    setError("");
    setSubmitting(true);
    try {
      const prepared = await prepareAttachments(files);
      await onSave?.({
        id: crypto.randomUUID(),
        type: isDoubt ? "doubt" : "work",
        subject,
        title: title.trim().slice(0, 100),
        body: body.trim().slice(0, 2000),
        name: profile.name,
        roll: profile.roll,
        class: classLabel,
        time: Date.now(),
        files: prepared,
        replies: [],
        reactions: {},
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your post.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <form className="composer-modal" onSubmit={submit}>
        <div className="composer-head">
          <div>
            <span className="eyebrow">
              {classLabel.toUpperCase()} ·{" "}
              {isDoubt ? "ASK THE CLASS" : "SHARE WHAT YOU DID"}
            </span>

            <h2>{isDoubt ? "Ask a doubt" : "Share today's work"}</h2>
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
            <small>
              Roll no. {profile?.roll || "—"} · {classLabel}
            </small>
          </span>

          <span className="share-badge">Visible to {classLabel}</span>
        </div>

        <label className="form-label">
          Subject
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            {availableSubjects.map((item) => (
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
            const oversized = selected.filter(
              (file) => Number(file.size || 0) > MAX_SINGLE_FILE_BYTES,
            );
            const valid = selected.filter(
              (file) =>
                Number(file.size || 0) > 0 &&
                Number(file.size || 0) <= MAX_SINGLE_FILE_BYTES,
            );

            if (oversized.length > 0) {
              setError("Each file must be 10 MB or smaller.");
            } else {
              setError("");
            }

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
              <span key={`${file.name}-${index}`}>
                <Icon
                  name={classifyFile(file) === "video" ? "video" : "image"}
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

          <button
            className="primary-button"
            type="submit"
            disabled={submitting}
          >
            {submitting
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
