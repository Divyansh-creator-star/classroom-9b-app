import React, { useEffect, useState } from "react";
import { Icon } from "./Icon";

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

export function ProfileAvatar({ profile, className = "" }) {
  const validPhoto = isValidPhotoUrl(profile?.photo) ? profile.photo : "";

  if (validPhoto) {
    return (
      <img
        className={`profile-avatar-image ${className}`}
        src={validPhoto}
        alt={`${sanitizeText(profile?.name, 60) || "Student"} profile`}
      />
    );
  }

  return (
    <span className={className}>
      {(sanitizeText(profile?.name, 60) || "+").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProfileModal({
  profile,
  classLabel = "Class 9B",
  totalStudents = 40,
  onSave,
  onClose,
}) {
  const [name, setName] = useState(profile?.name || "");
  const [roll, setRoll] = useState(profile?.roll ? String(profile.roll) : "");
  const [alternateMobile, setAlternateMobile] = useState(
    profile?.alternateMobile || "",
  );
  const [photo, setPhoto] = useState(profile?.photo || "");
  const [error, setError] = useState("");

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
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 180 / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.62);
        setPhoto(isValidPhotoUrl(dataUrl) ? dataUrl : "");
        setError("");
      };
      img.onerror = () => setError("Could not load that image.");
      img.src = reader.result;
    };
    reader.onerror = () => setError("Could not read that file.");
    reader.readAsDataURL(file);
  }

  function handleSubmit(e) {
    e.preventDefault();
    const cleanName = sanitizeText(name, 60).trim();
    const rollNum = Number(roll);

    if (cleanName.length < 2) {
      return setError("Please enter your name.");
    }
    if (!rollNum || rollNum < 1 || rollNum > totalStudents) {
      return setError(`Roll number must be between 1 and ${totalStudents}.`);
    }

    setError("");
    onSave?.({
      name: cleanName,
      roll: rollNum,
      class: classLabel,
      alternateMobile: alternateMobile.replace(/[^\d\s]/g, "").slice(0, 12),
      photo,
    });
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <form className="profile-modal" onSubmit={handleSubmit}>
        <button
          type="button"
          className="modal-close"
          onClick={onClose}
          aria-label="Close"
        >
          <Icon name="close" />
        </button>

        <span className="modal-mark">
          <Icon name="book" size={22} />
        </span>

        <span className="eyebrow">YOUR {classLabel.toUpperCase()} PROFILE</span>
        <h2>{profile?.name ? "Edit your profile." : "Set up your profile."}</h2>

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
          Roll number (1–{totalStudents})
          <input
            type="number"
            min="1"
            max={totalStudents}
            value={roll}
            onChange={(e) => setRoll(e.target.value)}
            required
          />
        </label>

        <label>
          Alternate mobile (optional)
          <input
            value={alternateMobile}
            onChange={(e) =>
              setAlternateMobile(
                e.target.value.replace(/[^\d\s]/g, "").slice(0, 12),
              )
            }
            placeholder="10-digit number"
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

        <button className="primary-button modal-submit" type="submit">
          Save profile <Icon name="arrow" size={16} />
        </button>
      </form>
    </div>
  );
}
