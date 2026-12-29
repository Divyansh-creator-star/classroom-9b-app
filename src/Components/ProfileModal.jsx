import { useState } from "react";
import { saveTeacherPasswordFast } from "../lib/cloudDb";

export default function TeacherPasswordSection({ onBack, onSavePassword, showToast }) {
  const [password, setPassword] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    try {
      await saveTeacherPasswordFast(onSavePassword, password);
      setPassword("");
      showToast?.("Teacher password saved.", "success");
    } catch (err) {
      showToast?.(err?.message || "Failed to save password.", "error");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="mobile-screen">
      <div className="mobile-header">
        <button
          type="button"
          className="mobile-btn"
          onClick={onBack}
          disabled={isSaving}
        >
          Back
        </button>

        <h2 className="mobile-header-title">Teacher Password</h2>

        <button
          type="submit"
          form="teacher-password-form"
          className="mobile-btn mobile-btn--primary"
          disabled={isSaving}
        >
          {isSaving ? "Saving..." : "Save"}
        </button>
      </div>

      <form id="teacher-password-form" className="mobile-form" onSubmit={handleSubmit}>
        <label htmlFor="new-teacher-password" className="mobile-label">
          New Teacher Password
        </label>
        <input
          id="new-teacher-password"
          type="password"
          className="mobile-input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Enter new password"
          autoComplete="new-password"
          disabled={isSaving}
        />
      </form>
    </section>
  );
}
