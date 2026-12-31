import React, { useEffect, useRef, useState } from "react";
import {
  classifyFile,
  clearLocalFileState,
  loadLocalFileState,
  saveLocalFileState,
  triggerDownload,
} from "../lib/fileHelpers";

export default function FileViewerModal({ file, onClose }) {
  const kind = classifyFile(file);
  const savedState = loadLocalFileState(file);

  const [rotation, setRotation] = useState(Number(savedState?.rotation) || 0);
  const [zoom, setZoom] = useState(Number(savedState?.zoom) || 1);
  const [mode, setMode] = useState("view"); // "view" | "edit" | "annotate"

  // Image filter & canvas annotation state (local only)
  const [brightness, setBrightness] = useState(
    Number(savedState?.brightness) || 100,
  );
  const [contrast, setContrast] = useState(Number(savedState?.contrast) || 100);
  const [grayscale, setGrayscale] = useState(Number(savedState?.grayscale) || 0);
  const [brushColor, setBrushColor] = useState("#ff2a55");
  const [brushSize, setBrushSize] = useState(4);
  const [textAnnotation, setTextAnnotation] = useState("");
  const [editedImageDataUrl, setEditedImageDataUrl] = useState(
    savedState?.editedImageDataUrl || "",
  );

  // Text / document editing & personal notes (local only)
  const [textContent, setTextContent] = useState(savedState?.textContent || "");
  const [personalNotes, setPersonalNotes] = useState(
    savedState?.personalNotes || "",
  );
  const [statusMsg, setStatusMsg] = useState("");

  const canvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef(null);

  useEffect(() => {
    if (!statusMsg) return;
    const t = setTimeout(() => setStatusMsg(""), 2500);
    return () => clearTimeout(t);
  }, [statusMsg]);

  useEffect(() => {
    if (kind !== "text" || !file?.url) return;
    if (savedState?.textContent) return;

    let active = true;
    fetch(file.url)
      .then((res) => res.text())
      .then((txt) => {
        if (active) setTextContent(txt);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [file, kind, savedState?.textContent]);

  function initImageCanvas() {
    const canvas = canvasRef.current;
    if (!canvas || kind !== "image") return;

    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      const maxW = 860;
      const scale = img.width > maxW ? maxW / img.width : 1;
      canvas.width = Math.max(300, Math.round(img.width * scale));
      canvas.height = Math.max(220, Math.round(img.height * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };

    img.src = editedImageDataUrl || file.url;
  }

  useEffect(() => {
    if (mode === "annotate" && kind === "image") {
      initImageCanvas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, kind, file?.url]);

  function getCanvasCoords(e) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches?.[0]?.clientX ?? e.clientX;
    const clientY = e.touches?.[0]?.clientY ?? e.clientY;
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  function startStroke(e) {
    if (kind !== "image") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    isDrawingRef.current = true;
    lastPointRef.current = getCanvasCoords(e);
  }

  function moveStroke(e) {
    if (!isDrawingRef.current || kind !== "image") return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const pt = getCanvasCoords(e);
    const prev = lastPointRef.current || pt;

    ctx.strokeStyle = brushColor;
    ctx.lineWidth = brushSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastPointRef.current = pt;
  }

  function endStroke() {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  }

  function stampTextOnCanvas() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const cleanText = textAnnotation.trim();
    if (!canvas || !ctx || !cleanText) return;

    ctx.font = `bold ${Math.max(16, brushSize * 5)}px sans-serif`;
    ctx.fillStyle = brushColor;
    ctx.fillText(cleanText, 24, 42);
    setTextAnnotation("");
    setStatusMsg("Added text annotation to canvas.");
  }

  function saveLocalChanges() {
    let nextDataUrl = editedImageDataUrl;
    if (kind === "image" && mode === "annotate" && canvasRef.current) {
      try {
        nextDataUrl = canvasRef.current.toDataURL("image/png");
        setEditedImageDataUrl(nextDataUrl);
      } catch {
        setStatusMsg("Canvas export blocked by cross-origin headers; notes saved.");
      }
    }

    saveLocalFileState(file, {
      rotation,
      zoom,
      brightness,
      contrast,
      grayscale,
      editedImageDataUrl: nextDataUrl,
      textContent,
      personalNotes,
    });
    setStatusMsg("Saved locally on your device only.");
  }

  function resetLocalChanges() {
    clearLocalFileState(file);
    setRotation(0);
    setZoom(1);
    setBrightness(100);
    setContrast(100);
    setGrayscale(0);
    setEditedImageDataUrl("");
    setPersonalNotes("");
    setStatusMsg("Reset local edits for this file.");
  }

  function handleDownload() {
    const baseName = file?.name || "file";
    if (kind === "image") {
      if (mode === "annotate" && canvasRef.current) {
        try {
          canvasRef.current.toBlob((blob) => {
            if (blob) {
              triggerDownload(blob, `annotated-${baseName}.png`);
              setStatusMsg("Downloaded annotated image.");
              return;
            }
            triggerDownload(file.url, baseName);
          }, "image/png");
          return;
        } catch {}
      }
      if (editedImageDataUrl) {
        triggerDownload(editedImageDataUrl, `edited-${baseName}.png`);
        setStatusMsg("Downloaded edited image.");
        return;
      }
    }

    if (kind === "text" && mode === "edit") {
      const blob = new Blob([textContent], {
        type: file?.type || "text/plain;charset=utf-8",
      });
      triggerDownload(blob, `edited-${baseName}`);
      setStatusMsg("Downloaded edited text file.");
      return;
    }

    triggerDownload(file.url, baseName);
    setStatusMsg("Download started.");
  }

  if (!file) return null;

  const activeMediaSrc = editedImageDataUrl || file.url;
  const imageFilterStyle = {
    filter: `brightness(${brightness}%) contrast(${contrast}%) grayscale(${grayscale}%)`,
    transform: `rotate(${rotation}deg) scale(${zoom})`,
    transition: "transform 0.2s ease, filter 0.15s ease",
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={file.name || "File viewer"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className="profile-modal"
        style={{ maxWidth: 960, width: "94vw", maxHeight: "90vh", overflowY: "auto" }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div>
            <span className="eyebrow">LOCAL VIEWER · ONLY VISIBLE TO YOU</span>
            <h2 style={{ margin: "4px 0" }}>{file.name || "Uploaded File"}</h2>
          </div>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            marginTop: 12,
            marginBottom: 12,
          }}
        >
          <button
            type="button"
            className={mode === "view" ? "primary-button rgb-pill" : "teacher-secondary-btn"}
            onClick={() => setMode("view")}
          >
            View
          </button>
          <button
            type="button"
            className={mode === "edit" ? "primary-button rgb-pill" : "teacher-secondary-btn"}
            onClick={() => setMode("edit")}
          >
            Edit
          </button>
          <button
            type="button"
            className={mode === "annotate" ? "primary-button rgb-pill" : "teacher-secondary-btn"}
            onClick={() => setMode("annotate")}
          >
            Annotate
          </button>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
          >
            Rotate Left
          </button>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={() => setRotation((r) => (r + 90) % 360)}
          >
            Rotate Right
          </button>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          >
            Zoom -
          </button>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
          >
            Zoom +
          </button>
          <button
            type="button"
            className="teacher-primary-btn"
            onClick={handleDownload}
          >
            Download
          </button>
          <button
            type="button"
            className="teacher-secondary-btn"
            onClick={saveLocalChanges}
          >
            Save Locally
          </button>
          <button
            type="button"
            className="teacher-danger-btn"
            onClick={resetLocalChanges}
          >
            Reset Local
          </button>
        </div>

        {mode === "edit" && kind === "image" && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <label>
              Brightness ({brightness}%)
              <input
                type="range"
                min="40"
                max="160"
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
              />
            </label>
            <label>
              Contrast ({contrast}%)
              <input
                type="range"
                min="40"
                max="160"
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
              />
            </label>
            <label>
              Grayscale ({grayscale}%)
              <input
                type="range"
                min="0"
                max="100"
                value={grayscale}
                onChange={(e) => setGrayscale(Number(e.target.value))}
              />
            </label>
          </div>
        )}

        {mode === "annotate" && kind === "image" && (
          <div
            style={{
              display: "flex",
              gap: 10,
              flexWrap: "wrap",
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              Pen
              <input
                type="color"
                value={brushColor}
                onChange={(e) => setBrushColor(e.target.value)}
              />
            </label>
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              Size
              <input
                type="range"
                min="1"
                max="16"
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
              />
            </label>
            <input
              type="text"
              value={textAnnotation}
              onChange={(e) => setTextAnnotation(e.target.value)}
              placeholder="Add label/text..."
              style={{ maxWidth: 200 }}
            />
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={stampTextOnCanvas}
            >
              Stamp Text
            </button>
            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={initImageCanvas}
            >
              Clear Strokes
            </button>
          </div>
        )}

        <div
          style={{
            minHeight: 240,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            overflow: "auto",
            padding: 12,
            borderRadius: 12,
            background: "rgba(0,0,0,0.04)",
          }}
        >
          {kind === "image" && mode === "annotate" ? (
            <canvas
              ref={canvasRef}
              onMouseDown={startStroke}
              onMouseMove={moveStroke}
              onMouseUp={endStroke}
              onMouseLeave={endStroke}
              onTouchStart={startStroke}
              onTouchMove={moveStroke}
              onTouchEnd={endStroke}
              style={{
                maxWidth: "100%",
                transform: `rotate(${rotation}deg) scale(${zoom})`,
                touchAction: "none",
              }}
            />
          ) : kind === "image" ? (
            <img
              src={activeMediaSrc}
              alt={file.name || "Attachment"}
              style={{ maxWidth: "100%", maxHeight: "55vh", ...imageFilterStyle }}
            />
          ) : kind === "pdf" ? (
            <iframe
              src={file.url}
              title={file.name || "PDF preview"}
              style={{
                width: "100%",
                height: "52vh",
                border: "none",
                transform: `rotate(${rotation}deg)`,
              }}
            />
          ) : kind === "video" ? (
            <video
              src={file.url}
              controls
              style={{
                maxWidth: "100%",
                maxHeight: "52vh",
                transform: `rotate(${rotation}deg) scale(${zoom})`,
              }}
            />
          ) : kind === "audio" ? (
            <audio src={file.url} controls style={{ width: "100%" }} />
          ) : kind === "text" && mode === "edit" ? (
            <textarea
              rows={12}
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
              style={{ width: "100%", fontFamily: "monospace" }}
            />
          ) : (
            <div style={{ textAlign: "center" }}>
              <p>
                <strong>{file.name || "File"}</strong> ({file.type || "All formats supported"})
              </p>
              <p className="teacher-muted">
                Preview is not built in for this file type, but you can add private
                notes below or download the file directly.
              </p>
            </div>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <label>
            My private notes &amp; annotations (only visible to you)
            <textarea
              rows={3}
              value={personalNotes}
              onChange={(e) => setPersonalNotes(e.target.value)}
              placeholder="Write your own notes, highlights, or reminders for this file..."
            />
          </label>
        </div>

        {statusMsg && (
          <div className="teacher-toast" role="status" style={{ position: "static", marginTop: 10 }}>
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}
