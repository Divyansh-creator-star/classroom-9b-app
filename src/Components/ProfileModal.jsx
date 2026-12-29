import React, { useState } from "react";
import { Icon } from "./Icon";

export function ProfileAvatar({ profile, className = "" }) {
  return profile?.photo ? (
    <img
      className={`profile-avatar-image ${className}`}
      src={profile.photo}
      alt={`${profile.name || "Student"} profile`}
    />
  ) : (
    <span className={className}>
      {profile?.name?.slice(0, 1).toUpperCase() || "+"}
    </span>
  );
}

export function ProfileModal({ profile, totalStudents = 40, onSave, onClose }) {
  const [name, setName] = useState(profile?.name || "");
  const [mobile, setMobile] = useState(profile?.mobile || "");
  const [roll, setRoll] = useState(profile?.roll ? String(profile.roll) : "");
  const [birthday, setBirthday] = useState(profile?.birthday || "");
  const [photo, setPhoto] = useState(profile?.photo || "");
  const [error, setError] = useState("");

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
        const scale = Math.min(1, 320 / Math.max(image.width, image.height));

        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));

        canvas
          .getContext("2d")
          .drawImage(image, 0, 0, canvas.width, canvas.height);

        setPhoto(canvas.toDataURL("image/jpeg", 0.78));
        setError("");
      };

      image.onerror = () => {
        setError("This picture could not be opened. Try another image.");
      };

      image.src = reader.result;
    };

    reader.onerror = () => {
      setError("This picture could not be read. Try another image.");
    };

    reader.readAsDataURL(file);
  }

  return (
    <div className="modal-backdrop">
      <form
        className="profile-modal"
        onSubmit={(e) => {
          e.preventDefault();

          if (name.trim().length < 2) {
            return setError("Please enter your name.");
          }

          if (!/^\d{10}$/.test(mobile.replace(/\s/g, ""))) {
            return setError("Enter a 10-digit mobile number.");
          }

          if (+roll < 1 || +roll > totalStudents || !roll) {
            return setError(`Roll number must be from 1 to ${totalStudents}.`);
          }

          onSave({
            ...profile,
            name: name.trim().slice(0, 60),
            mobile: mobile.replace(/\s/g, ""),
            roll: Number(roll),
            class: "9B",
            birthday,
            photo,
          });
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

        <span className="modal-mark">
          <Icon name="book" size={22} />
        </span>

        <span className="eyebrow">YOUR CLASS 9B PROFILE</span>

        <h2>
          {profile?.name ? "Edit your profile." : "Let’s get you on the board."}
        </h2>

        <p>
          No account or password needed. Your details are saved only on this
          device.
        </p>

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
          Mobile number
          <input
            value={mobile}
            onChange={(e) =>
              setMobile(e.target.value.replace(/[^\d\s]/g, "").slice(0, 12))
            }
            placeholder="10-digit number"
            inputMode="numeric"
            required
          />
          <small>Private on this device; never shown on posts.</small>
        </label>

        <label>
          Class & roll number
          <div className="class-roll-fields">
            <input value="Class 9B" disabled aria-label="Class" />

            <input
              type="number"
              min="1"
              max={totalStudents}
              value={roll}
              onChange={(e) => setRoll(e.target.value)}
              placeholder="Roll no."
              required
            />
          </div>
        </label>

        <label>
          Birthday
          <input
            type="date"
            value={birthday}
            onChange={(e) => setBirthday(e.target.value)}
            max={new Date().toISOString().slice(0, 10)}
          />
          <small>Optional. Only visible in your calendar on this device.</small>
        </label>

        <label className="photo-label">
          Profile picture
          <span className="photo-controls">
            <ProfileAvatar
              profile={{ ...profile, name, photo }}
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

        <div className="local-disclaimer">
          This preview stores your profile in this browser only. Your mobile
          number is not displayed on the class board.
        </div>

        <button className="primary-button modal-submit" type="submit">
          Save profile <Icon name="arrow" size={16} />
        </button>
      </form>
    </div>
  );
}
