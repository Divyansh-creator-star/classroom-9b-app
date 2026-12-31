import React, { useEffect, useMemo, useRef, useState } from "react";
import { classifyFile, triggerDownload } from "../lib/fileHelpers";

const COLORS = ["#ef4444", "#2563eb", "#16a34a", "#f59e0b", "#111827"];

function sanitizeName(name) {
  const clean = String(name || "download")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  return clean || "download";
}

function resolveInitialSource(file) {
  if (file?.blob instanceof Blob) {
    return {
      src: URL.createObjectURL(file.blob),
      revoke: true,
      blob: file.blob,
    };
  }
  if (typeof file?.url === "string" && file.url.trim()) {
    return {
      src: file.url.trim(),
      revoke: false,
      blob: null,
    };
  }
  return {
    src: "",
    revoke: false,
    blob: null,
  };
}

export default function FileViewerModal({ file, onClose }) {
  const kind = useMemo(() => classifyFile(file), [file]);
  const safeName = useMemo(() => sanitizeName(file?.name), [file?.name]);

  const [sourceInfo, setSourceInfo] = useState(() => resolveInitialSource(file));
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0); // 1-direction only: 0, 90, 180, 270
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Annotation state
  const [annotateMode, setAnnotateMode] = useState(false);
  const [tool, setTool] = useState("pen"); // "pen" | "highlight"
  const [color, setColor] = useState(COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [textNotes, setTextNotes] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const modalBoxRef = useRef(null);
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef(null);

  useEffect(() => {
    const next = resolveInitialSource(file);
    setSourceInfo((prev) => {
      if (prev?.revoke && prev?.src) {
        try {
          URL.revokeObjectURL(prev.src);
        } catch {}
      }
      return next;
    });
    setZoom(1);
    setRotation(0);
    setAnnotateMode(false);
    setTool("pen");
    setColor(COLORS[0]);
    setStrokeWidth(4);
    setTextNotes("");
    setStatusMsg("");
  }, [file]);

  useEffect(() => {
    return () => {
      if (sourceInfo?.revoke && sourceInfo?.src) {
        try {
          URL.revokeObjectURL(sourceInfo.src);
        } catch {}
      }
    };
  }, [sourceInfo]);

  useEffect(() => {
    function handleFsChange() {
      const activeEl =
        document.fullscreenElement || document.webkitFullscreenElement;
      setIsFullscreen(Boolean(activeEl));
    }
    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
    };
  }, []);

  useEffect(() => {
    if (!annotateMode || kind !== "image") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!canvas.width || !canvas.height) {
      canvas.width = 900;
      canvas.height = 600;
    }
  }, [annotateMode, kind, rotation]);

  function handleRotateOneWay() {
    setRotation((prev) => (prev + 90) % 360);
  }

  function handleZoomIn() {
    setZoom((z) => Math.min(3.5, Number((z + 0.25).toFixed(2))));
  }

  function handleZoomOut() {
    setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
  }

  async function toggleFullscreen() {
    const nextState = !isFullscreen;
    setIsFullscreen(nextState);

    const el = modalBoxRef.current;
    try {
      if (nextState && el?.requestFullscreen) {
        await el.requestFullscreen();
      } else if (
        !nextState &&
        document.fullscreenElement &&
        document.exitFullscreen
      ) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback CSS fullscreen state remains active even if native fullscreen is blocked
    }
  }

  function getCanvasCoords(e) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches?.[0]?.clientX ?? e.clientX;
    const clientY = e.touches?.[0]?.clientY ?? e.clientY;
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  function startDraw(e) {
    if (!annotateMode || kind !== "image") return;
    e.stopPropagation();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;

    const pt = getCanvasCoords(e);
    drawingRef.current = true;
    lastPointRef.current = pt;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (tool === "highlight") {
      ctx.globalCompositeOperation = "multiply";
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = Math.max(12, strokeWidth * 3);
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.globalAlpha = 1;
      ctx.lineWidth = strokeWidth;
    }
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
    ctx.stroke();
    ctx.restore();
  }

  function moveDraw(e) {
    if (!drawingRef.current || !annotateMode || kind !== "image") return;
    e.preventDefault();
    e.stopPropagation();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !lastPointRef.current) return;

    const pt = getCanvasCoords(e);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (tool === "highlight") {
      ctx.globalCompositeOperation = "multiply";
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = Math.max(12, strokeWidth * 3);
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
      ctx.globalAlpha = 1;
      ctx.lineWidth = strokeWidth;
    }
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();

    lastPointRef.current = pt;
  }

  function endDraw() {
    drawingRef.current = false;
    lastPointRef.current = null;
  }

  function clearAnnotations() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setTextNotes("");
    setStatusMsg("Cleared annotations.");
  }

  async function buildMergedImageBlob() {
    const baseImg = new Image();
    baseImg.crossOrigin = "anonymous";

    await new Promise((resolve, reject) => {
      baseImg.onload = resolve;
      baseImg.onerror = reject;
      baseImg.src = sourceInfo.src;
    });

    const swapSides = rotation % 180 !== 0;
    const outW = swapSides ? baseImg.naturalHeight : baseImg.naturalWidth;
    const outH = swapSides ? baseImg.naturalWidth : baseImg.naturalHeight;

    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = Math.max(1, outW);
    exportCanvas.height = Math.max(1, outH);
    const ctx = exportCanvas.getContext("2d");

    ctx.save();
    ctx.translate(exportCanvas.width / 2, exportCanvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(
      baseImg,
      -baseImg.naturalWidth / 2,
      -baseImg.naturalHeight / 2,
    );
    ctx.restore();

    if (canvasRef.current && annotateMode) {
      ctx.drawImage(
        canvasRef.current,
        0,
        0,
        exportCanvas.width,
        exportCanvas.height,
      );
    }

    if (textNotes.trim()) {
      ctx.save();
      ctx.fillStyle = "rgba(17, 24, 39, 0.85)";
      ctx.fillRect(16, exportCanvas.height - 76, exportCanvas.width - 32, 60);
      ctx.fillStyle = "#ffffff";
      ctx.font = "16px sans-serif";
      ctx.fillText(textNotes.trim().slice(0, 140), 28, exportCanvas.height - 40);
      ctx.restore();
    }

    return new Promise((resolve) => {
      exportCanvas.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function handleDirectDownload() {
    if (downloading) return;
    setDownloading(true);
    setStatusMsg("");

    try {
      if (
        kind === "image" &&
        sourceInfo.src &&
        (annotateMode || rotation !== 0)
      ) {
        try {
          const mergedBlob = await buildMergedImageBlob();
          if (mergedBlob) {
            const downloadName = safeName.endsWith(".png")
              ? safeName
              : `${safeName.replace(/\.[^.]+$/, "") || "image"}-annotated.png`;
            triggerDownload(mergedBlob, downloadName);
            setStatusMsg("Downloaded file.");
            return;
          }
        } catch {
          // Fall back to direct blob fetch if cross-origin canvas is tainted
        }
      }

      if (sourceInfo.blob instanceof Blob) {
        triggerDownload(sourceInfo.blob, safeName);
        setStatusMsg("Downloaded file.");
        return;
      }

      if (sourceInfo.src) {
        const res = await fetch(sourceInfo.src, { mode: "cors" });
        if (res.ok) {
          const blob = await res.blob();
          triggerDownload(blob, safeName);
          setStatusMsg("Downloaded file.");
          return;
        }
      }

      triggerDownload(sourceInfo.src, safeName);
      setStatusMsg("Started download.");
    } catch {
      if (sourceInfo.src) {
        triggerDownload(sourceInfo.src, safeName);
      }
      setStatusMsg("Attempted direct download.");
    } finally {
      setDownloading(false);
    }
  }

  if (!file) return null;

  return (
    <div
      className="modal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(0, 0, 0, 0.82)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: isFullscreen ? 0 : 12,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isFullscreen) onClose?.();
      }}
    >
      <div
        ref={modalBoxRef}
        className="profile-modal"
        role="dialog"
        aria-modal="true"
        style={
          isFullscreen
            ? {
                width: "100vw",
                height: "100vh",
                maxWidth: "100vw",
                maxHeight: "100vh",
                borderRadius: 0,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }
            : {
                width: "min(920px, 96vw)",
                maxHeight: "92vh",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }
        }
      >
        {isFullscreen ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button
                type="button"
                className="reply-button"
                onClick={handleZoomOut}
              >
                Zoom -
              </button>
              <span style={{ alignSelf: "center", fontSize: 13 }}>
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="reply-button"
                onClick={handleZoomIn}
              >
                Zoom +
              </button>
              <button
                type="button"
                className="reply-button"
                onClick={handleRotateOneWay}
              >
                Rotate ({rotation}°)
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => setAnnotateMode((v) => !v)}
              >
                {annotateMode ? "Exit Annotate" : "Annotate"}
              </button>
            </div>

            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={toggleFullscreen}
            >
              Exit Full Screen
            </button>
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div>
              <strong>{safeName}</strong>
              <div style={{ fontSize: 12, opacity: 0.75 }}>
                Type: {kind.toUpperCase()} · Rotation: {rotation}° · Zoom:{" "}
                {Math.round(zoom * 100)}%
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button
                type="button"
                className="reply-button"
                onClick={handleZoomOut}
              >
                Zoom -
              </button>
              <button
                type="button"
                className="reply-button"
                onClick={handleZoomIn}
              >
                Zoom +
              </button>
              <button
                type="button"
                className="reply-button"
                onClick={handleRotateOneWay}
              >
                Rotate ({rotation}°)
              </button>
              <button
                type="button"
                className="reply-button"
                onClick={() => setAnnotateMode((v) => !v)}
              >
                {annotateMode ? "Done Annotating" : "Annotate"}
              </button>
              <button
                type="button"
                className="reply-button"
                onClick={toggleFullscreen}
              >
                Full Screen
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={downloading}
                onClick={handleDirectDownload}
              >
                {downloading ? "Downloading..." : "Download"}
              </button>
              <button
                type="button"
                className="teacher-danger-btn"
                onClick={() => onClose?.()}
              >
                Close
              </button>
            </div>
          </div>
        )}

        {annotateMode && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 10,
              padding: 10,
              borderRadius: 10,
              border: "1px solid rgba(128,128,128,0.35)",
            }}
          >
            <button
              type="button"
              className={tool === "pen" ? "primary-button" : "reply-button"}
              onClick={() => setTool("pen")}
            >
              Pen
            </button>
            <button
              type="button"
              className={
                tool === "highlight" ? "primary-button" : "reply-button"
              }
              onClick={() => setTool("highlight")}
            >
              Highlight
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => setColor(hex)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    backgroundColor: hex,
                    border:
                      color === hex ? "3px solid #ffffff" : "1px solid #000000",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
              }}
            >
              Adjust ({strokeWidth}px)
              <input
                type="range"
                min="1"
                max="16"
                value={strokeWidth}
                onChange={(e) => setStrokeWidth(Number(e.target.value))}
              />
            </label>

            <input
              type="text"
              value={textNotes}
              onChange={(e) => setTextNotes(e.target.value)}
              placeholder="Add note label..."
              style={{ flex: "1 1 160px", minWidth: 140 }}
            />

            <button
              type="button"
              className="teacher-secondary-btn"
              onClick={clearAnnotations}
            >
              Clear
            </button>
          </div>
        )}

        <div
          style={{
            position: "relative",
            flex: 1,
            minHeight: isFullscreen ? "75vh" : 280,
            overflow: "auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(15, 23, 42, 0.45)",
            borderRadius: 10,
            padding: 12,
          }}
        >
          <div
            style={{
              position: "relative",
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
              transformOrigin: "center center",
              transition: drawingRef.current ? "none" : "transform 0.15s ease",
            }}
          >
            {kind === "image" && sourceInfo.src ? (
              <img
                src={sourceInfo.src}
                alt={safeName}
                style={{
                  maxWidth: "80vw",
                  maxHeight: "65vh",
                  display: "block",
                  userSelect: "none",
                }}
              />
            ) : kind === "video" && sourceInfo.src ? (
              <video
                src={sourceInfo.src}
                controls
                style={{ maxWidth: "80vw", maxHeight: "65vh" }}
              />
            ) : kind === "audio" && sourceInfo.src ? (
              <audio src={sourceInfo.src} controls />
            ) : sourceInfo.src ? (
              <iframe
                src={sourceInfo.src}
                title={safeName}
                style={{
                  width: "75vw",
                  height: "60vh",
                  border: "none",
                  background: "#ffffff",
                }}
              />
            ) : (
              <div>Preview unavailable. Use Download to save this file.</div>
            )}

            {annotateMode && kind === "image" && (
              <canvas
                ref={canvasRef}
                onMouseDown={startDraw}
                onMouseMove={moveDraw}
                onMouseUp={endDraw}
                onMouseLeave={endDraw}
                onTouchStart={startDraw}
                onTouchMove={moveDraw}
                onTouchEnd={endDraw}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  touchAction: "none",
                  cursor: "crosshair",
                }}
              />
            )}
          </div>
        </div>

        {statusMsg && (
          <div style={{ fontSize: 13, opacity: 0.9 }} role="status">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}
