import { useEffect, useState } from "react";
import { getSettingsDoc, saveTeacherPasswordFast } from "../lib/cloudDb";

export default function TeacherPasswordSection({
  onBack,
  onTeacherAuthenticated,
  showToast,
  passwordField = "teacherPasscode",
}) {
  const [savedPassword, setSavedPassword] = useState("");
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [password, setPassword] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let active = true;
    setLoadingInitial(true);

    getSettingsDoc("class9b")
      .then((docData) => {
        if (!active) return;
        const existing = String(docData?.[passwordField] ?? "").trim();
        setSavedPassword(existing);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err?.message || "Could not check teacher passcode.");
      })
      .finally(() => {
        if (active) setLoadingInitial(false);
      });

    return () => {
      active = false;
    };
  }, [passwordField]);

  const hasExistingPassword = Boolean(savedPassword);

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving || loadingInitial) return;

    const cleanPassword = password.trim();
    if (!cleanPassword) {
      const msg = hasExistingPassword
        ? "Enter the teacher passcode."
        : "Enter a new teacher passcode.";
      setErrorMsg(msg);
      showToast?.(msg, "error");
      return;
    }

    setErrorMsg("");
    setIsSaving(true);

    try {
      if (hasExistingPassword) {
        if (cleanPassword !== savedPassword) {
          setErrorMsg("Incorrect teacher passcode.");
          showToast?.("Incorrect teacher passcode.", "error");
          return;
        }
        setPassword("");
        showToast?.("Logged in to teacher dashboard.", "success");
        onTeacherAuthenticated?.();
        return;
      }

      await saveTeacherPasswordFast(cleanPassword, "class9b", passwordField);
      setSavedPassword(cleanPassword);
      setPassword("");
      showToast?.("Teacher passcode saved.", "success");
      onTeacherAuthenticated?.();
    } catch (err) {
      const msg = err?.message || "Failed to save passcode.";
      setErrorMsg(msg);
      showToast?.(msg, "error");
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

        <h2 className="mobile-header-title">
          {hasExistingPassword ? "Teacher Login" : "Teacher Passcode"}
        </h2>

        <button
          type="submit"
          form="teacher-password-form"
          className="mobile-btn mobile-btn--primary"
          disabled={isSaving || loadingInitial}
        >
          {isSaving ? "Saving..." : hasExistingPassword ? "Login" : "Save"}
        </button>
      </div>

      <form id="teacher-password-form" className="mobile-form" onSubmit={handleSubmit}>
        <label htmlFor="new-teacher-password" className="mobile-label">
          {loadingInitial
            ? "Checking saved passcode..."
            : hasExistingPassword
              ? "Teacher Passcode"
              : "New Teacher Passcode"}
        </label>
        <input
          id="new-teacher-password"
          type="password"
          className="mobile-input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={
            hasExistingPassword ? "Enter teacher passcode" : "Enter new passcode"
          }
          autoComplete={hasExistingPassword ? "current-password" : "new-password"}
          disabled={isSaving || loadingInitial}
        />

        {errorMsg ? <div className="form-error">{errorMsg}</div> : null}
      </form>
    </section>
  );
}
