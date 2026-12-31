import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyFile, triggerDownload } from "../lib/fileHelpers";

const COLORS = ["#ef4444", "#2563eb", "#16a34a", "#f59e0b", "#e2e8f0"];
const DEFAULT_PEN_DARKNESS = 96;
const DEFAULT_HIGHLIGHT_DARKNESS = 25;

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

function getTouchDistance(t1, t2) {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.hypot(dx, dy);
}

function getTouchCenter(t1, t2) {
  return {
    x: (t1.clientX + t2.clientX) / 2,
    y: (t1.clientY + t2.clientY) / 2,
  };
}

export default function FileViewerModal({ file, onClose }) {
  const kind = useMemo(() => classifyFile(file), [file]);
  const safeName = useMemo(() => sanitizeName(file?.name), [file?.name]);

  const [sourceInfo, setSourceInfo] = useState(() => resolveInitialSource(file));
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0); // 1-direction only: 0, 90, 180, 270
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Annotation state
  const [annotateMode, setAnnotateMode] = useState(false);
  const [tool, setTool] = useState("pen"); // "pen" | "highlight"
  const [penDarkness, setPenDarkness] = useState(DEFAULT_PEN_DARKNESS); // 10..100 (%)
  const [highlightDarkness, setHighlightDarkness] = useState(
    DEFAULT_HIGHLIGHT_DARKNESS,
  ); // 10..100 (%)
  const [color, setColor] = useState(COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [textNote, setTextNote] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const activeDarkness =
    tool === "highlight" ? highlightDarkness : penDarkness;

  function handleDarknessChange(nextValue) {
    const clamped = Math.min(100, Math.max(10, Number(nextValue) || 10));
    if (tool === "highlight") {
      setHighlightDarkness(clamped);
    } else {
      setPenDarkness(clamped);
    }
  }

  function handleSelectTool(nextTool) {
    setTool(nextTool);
  }

  const modalBoxRef = useRef(null);
  const stageRef = useRef(null);
  const mediaBoxRef = useRef(null);
  const imgRef = useRef(null);
  const canvasRef = useRef(null);

  // Scratch canvas prevents overlapping semi-transparent circles during a single stroke
  const scratchCanvasRef = useRef(null);
  const baseBeforeStrokeRef = useRef(null);

  const drawingRef = useRef(false);
  const prevPtRef = useRef(null);
  const midPtRef = useRef(null);
  const pinchRef = useRef(null);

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
    setScale(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setAnnotateMode(false);
    setTool("pen");
    setPenDarkness(DEFAULT_PEN_DARKNESS);
    setHighlightDarkness(DEFAULT_HIGHLIGHT_DARKNESS);
    setColor(COLORS[0]);
    setStrokeWidth(4);
    setTextNote("");
    setStatusMsg("");
    pinchRef.current = null;
    drawingRef.current = false;
    prevPtRef.current = null;
    midPtRef.current = null;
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

  const syncCanvasResolution = useCallback(() => {
    if (!annotateMode || kind !== "image") return;
    const canvas = canvasRef.current;
    const box = mediaBoxRef.current;
    if (!canvas || !box) return;

    const rect = box.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));

    if (canvas.width === targetW && canvas.height === targetH) return;

    const snapshot = document.createElement("canvas");
    snapshot.width = canvas.width || 1;
    snapshot.height = canvas.height || 1;
    const snapCtx = snapshot.getContext("2d");
    if (canvas.width > 0 && canvas.height > 0 && snapCtx) {
      snapCtx.drawImage(canvas, 0, 0);
    }

    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext("2d");
    if (ctx && snapshot.width > 1 && snapshot.height > 1) {
      ctx.drawImage(snapshot, 0, 0, canvas.width, canvas.height);
    }
  }, [annotateMode, kind]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(syncCanvasResolution);
    window.addEventListener("resize", syncCanvasResolution);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncCanvasResolution);
    };
  }, [syncCanvasResolution, rotation, isFullscreen, annotateMode]);

  function handleRotateOneWay() {
    setRotation((prev) => (prev + 90) % 360);
    setPan({ x: 0, y: 0 });
  }

  function resetTwoFingerView() {
    setScale(1);
    setPan({ x: 0, y: 0 });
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
      // Keep UI fullscreen state when native fullscreen is restricted
    }
  }

  function getCanvasPoint(clientX, clientY) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  function prepareScratch(canvas) {
    if (!scratchCanvasRef.current) {
      scratchCanvasRef.current = document.createElement("canvas");
    }
    const scratch = scratchCanvasRef.current;
    scratch.width = canvas.width;
    scratch.height = canvas.height;
    const sctx = scratch.getContext("2d");
    sctx.clearRect(0, 0, scratch.width, scratch.height);

    const backup = document.createElement("canvas");
    backup.width = canvas.width;
    backup.height = canvas.height;
    const bctx = backup.getContext("2d");
    bctx.drawImage(canvas, 0, 0);
    baseBeforeStrokeRef.current = backup;

    return { scratch, sctx };
  }

  function compositeStrokeToMain(canvas, scratch, darknessPercent) {
    const ctx = canvas.getContext("2d");
    if (!ctx || !baseBeforeStrokeRef.current) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseBeforeStrokeRef.current, 0, 0);

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = Math.min(1, Math.max(0.05, darknessPercent / 100));
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
  }

  function drawOnScratch(sctx, prevPt, currPt, midPt, isHighlight) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    sctx.save();
    sctx.lineCap = "round";
    sctx.lineJoin = "round";
    sctx.strokeStyle = color;
    sctx.globalAlpha = 1;
    sctx.lineWidth = isHighlight
      ? Math.max(16, strokeWidth * 3.8) * dpr
      : Math.max(1, strokeWidth) * dpr;

    sctx.beginPath();
    if (midPt) {
      sctx.moveTo(midPt.x, midPt.y);
      sctx.quadraticCurveTo(prevPt.x, prevPt.y, currPt.x, currPt.y);
    } else {
      sctx.moveTo(prevPt.x, prevPt.y);
      sctx.lineTo(currPt.x + 0.01, currPt.y + 0.01);
    }
    sctx.stroke();
    sctx.restore();
  }

  function handleCanvasPointerDown(e) {
    if (!annotateMode || kind !== "image") return;
    if (e.pointerType === "touch" && !e.isPrimary) return;
    syncCanvasResolution();

    const canvas = canvasRef.current;
    if (!canvas) return;

    e.stopPropagation();
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {}

    const pt = getCanvasPoint(e.clientX, e.clientY);
    drawingRef.current = true;
    prevPtRef.current = pt;
    midPtRef.current = pt;

    const { scratch, sctx } = prepareScratch(canvas);
    drawOnScratch(sctx, pt, pt, null, tool === "highlight");
    compositeStrokeToMain(canvas, scratch, activeDarkness);
  }

  function handleCanvasPointerMove(e) {
    if (!drawingRef.current || !annotateMode || kind !== "image") return;
    if (e.pointerType === "touch" && !e.isPrimary) return;

    const canvas = canvasRef.current;
    const scratch = scratchCanvasRef.current;
    if (!canvas || !scratch || !prevPtRef.current || !midPtRef.current) return;

    e.preventDefault();
    e.stopPropagation();

    const currPt = getCanvasPoint(e.clientX, e.clientY);
    const nextMid = {
      x: (prevPtRef.current.x + currPt.x) / 2,
      y: (prevPtRef.current.y + currPt.y) / 2,
    };

    const sctx = scratch.getContext("2d");
    drawOnScratch(
      sctx,
      prevPtRef.current,
      nextMid,
      midPtRef.current,
      tool === "highlight",
    );
    compositeStrokeToMain(canvas, scratch, activeDarkness);

    prevPtRef.current = currPt;
    midPtRef.current = nextMid;
  }

  function handleCanvasPointerUp(e) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    prevPtRef.current = null;
    midPtRef.current = null;
    baseBeforeStrokeRef.current = null;

    try {
      canvasRef.current?.releasePointerCapture?.(e.pointerId);
    } catch {}
  }

  function handleStageTouchStart(e) {
    if (e.touches.length === 2) {
      drawingRef.current = false;
      prevPtRef.current = null;
      midPtRef.current = null;
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const center = getTouchCenter(e.touches[0], e.touches[1]);
      pinchRef.current = {
        startDist: Math.max(1, dist),
        startScale: scale,
        startCenter: center,
        startPan: { ...pan },
      };
    }
  }

  function handleStageTouchMove(e) {
    if (e.touches.length === 2 && pinchRef.current) {
      e.preventDefault();
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const center = getTouchCenter(e.touches[0], e.touches[1]);
      const ratio = dist / pinchRef.current.startDist;
      const nextScale = Math.min(
        4,
        Math.max(1, Number((pinchRef.current.startScale * ratio).toFixed(2))),
      );

      const dx = center.x - pinchRef.current.startCenter.x;
      const dy = center.y - pinchRef.current.startCenter.y;

      setScale(nextScale);
      setPan(
        nextScale <= 1
          ? { x: 0, y: 0 }
          : {
              x: Math.round(pinchRef.current.startPan.x + dx),
              y: Math.round(pinchRef.current.startPan.y + dy),
            },
      );
    }
  }

  function handleStageTouchEnd(e) {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  }

  function clearAnnotations() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setTextNote("");
    setStatusMsg("Annotations cleared.");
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

    if (textNote.trim()) {
      const fontSize = Math.max(18, Math.round(exportCanvas.width * 0.022));
      const pad = Math.round(fontSize * 0.9);
      const boxH = fontSize + pad * 1.6;
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
      ctx.fillRect(
        pad,
        exportCanvas.height - boxH - pad,
        exportCanvas.width - pad * 2,
        boxH,
      );
      ctx.fillStyle = "#f8fafc";
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText(
        textNote.trim().slice(0, 140),
        pad * 1.8,
        exportCanvas.height - boxH / 2 - pad,
      );
      ctx.restore();
    }

    return new Promise((resolve) => {
      exportCanvas.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function saveBlobWithPickerOrFallback(blob, filename) {
    if (typeof window.showSaveFilePicker === "function") {
      try {
        const ext = filename.includes(".")
          ? filename.slice(filename.lastIndexOf(".")).toLowerCase()
          : "";
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: ext
            ? [
                {
                  description: "File",
                  accept: { "application/octet-stream": [ext] },
                },
              ]
            : undefined,
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return "Saved to chosen location.";
      } catch (err) {
        if (err?.name === "AbortError") {
          return "Download cancelled.";
        }
      }
    }

    triggerDownload(blob, filename);
    return "Downloaded to device.";
  }

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    setStatusMsg("");

    try {
      if (
        kind === "image" &&
        sourceInfo.src &&
        (annotateMode || rotation !== 0 || textNote.trim())
      ) {
        try {
          const mergedBlob = await buildMergedImageBlob();
          if (mergedBlob) {
            const outName = safeName.endsWith(".png")
              ? safeName
              : `${safeName.replace(/\.[^.]+$/, "") || "image"}-annotated.png`;
            const msg = await saveBlobWithPickerOrFallback(mergedBlob, outName);
            setStatusMsg(msg);
            return;
          }
        } catch {
          // Fall back to original blob/file if cross-origin canvas is tainted
        }
      }

      if (sourceInfo.blob instanceof Blob) {
        const msg = await saveBlobWithPickerOrFallback(
          sourceInfo.blob,
          safeName,
        );
        setStatusMsg(msg);
        return;
      }

      if (sourceInfo.src) {
        const res = await fetch(sourceInfo.src, { mode: "cors" });
        if (res.ok) {
          const blob = await res.blob();
          const msg = await saveBlobWithPickerOrFallback(blob, safeName);
          setStatusMsg(msg);
          return;
        }
      }

      triggerDownload(sourceInfo.src, safeName);
      setStatusMsg("Download started.");
    } catch {
      if (sourceInfo.src) {
        triggerDownload(sourceInfo.src, safeName);
      }
      setStatusMsg("Download started.");
    } finally {
      setDownloading(false);
    }
  }

  if (!file) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(2, 6, 23, 0.86)",
        backdropFilter: "blur(6px)",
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
        role="dialog"
        aria-modal="true"
        style={{
          background: "#0f172a",
          color: "#f8fafc",
          border: isFullscreen
            ? "none"
            : "1px solid rgba(148, 163, 184, 0.22)",
          borderRadius: isFullscreen ? 0 : 16,
          width: isFullscreen ? "100vw" : "min(960px, 96vw)",
          height: isFullscreen ? "100vh" : "min(90vh, 820px)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.55)",
        }}
      >
        {isFullscreen ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              padding: "28px 10px 10px",
              background: "#1e293b",
              borderBottom: "1px solid rgba(148, 163, 184, 0.2)",
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 5,
              }}
            >
              <button
                type="button"
                onClick={handleRotateOneWay}
                style={pillBtnStyle(false)}
              >
                Rotate ({rotation}°)
              </button>
              <button
                type="button"
                onClick={() => setAnnotateMode((v) => !v)}
                style={pillBtnStyle(annotateMode)}
              >
                {annotateMode ? "Annotate: On" : "Annotate"}
              </button>
              {scale > 1 && (
                <button
                  type="button"
                  onClick={resetTwoFingerView}
                  style={pillBtnStyle(false)}
                >
                  Reset {Math.round(scale * 100)}%
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              style={dangerBtnStyle}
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
              gap: 6,
              padding: "16px 12px 10px",
              background: "#1e293b",
              borderBottom: "1px solid rgba(148, 163, 184, 0.2)",
            }}
          >
            <div style={{ minWidth: 0, flex: "1 1 160px" }}>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 13,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {safeName}
              </div>
              <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 1 }}>
                {kind.toUpperCase()} · {rotation}° · 2-finger pinch (
                {Math.round(scale * 100)}%)
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 5,
              }}
            >
              <button
                type="button"
                onClick={handleRotateOneWay}
                style={pillBtnStyle(false)}
              >
                Rotate ({rotation}°)
              </button>
              <button
                type="button"
                onClick={() => setAnnotateMode((v) => !v)}
                style={pillBtnStyle(annotateMode)}
              >
                {annotateMode ? "Annotate: On" : "Annotate"}
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                style={pillBtnStyle(false)}
              >
                Full Screen
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownload}
                style={primaryBtnStyle}
              >
                {downloading ? "Saving..." : "Download"}
              </button>
              <button
                type="button"
                onClick={() => onClose?.()}
                style={dangerBtnStyle}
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
              gap: 6,
              padding: "8px 10px",
              background: "#172033",
              borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
            }}
          >
            <button
              type="button"
              onClick={() => handleSelectTool("pen")}
              style={pillBtnStyle(tool === "pen")}
            >
              Pen
            </button>
            <button
              type="button"
              onClick={() => handleSelectTool("highlight")}
              style={pillBtnStyle(tool === "highlight")}
            >
              Highlight
            </button>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                flexShrink: 0,
              }}
            >
              {COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Select color ${hex}`}
                  onClick={() => setColor(hex)}
                  style={{
                    width: 22,
                    height: 22,
                    flexShrink: 0,
                    borderRadius: "50%",
                    backgroundColor: hex,
                    border:
                      color === hex
                        ? "3px solid #ffffff"
                        : "2px solid rgba(255,255,255,0.28)",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11,
                color: "#cbd5e1",
                flexShrink: 0,
              }}
            >
              Adjust ({strokeWidth}px)
              <input
                type="range"
                min="1"
                max="16"
                value={strokeWidth}
                onChange={(e) => setStrokeWidth(Number(e.target.value))}
                style={{ width: 68, accentColor: "#38bdf8" }}
              />
            </label>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11,
                color: "#cbd5e1",
                flexShrink: 0,
              }}
            >
              Darkness ({activeDarkness}%)
              <input
                type="range"
                min="10"
                max="100"
                value={activeDarkness}
                onChange={(e) => handleDarknessChange(e.target.value)}
                style={{ width: 68, accentColor: "#38bdf8" }}
              />
            </label>

            <input
              type="text"
              value={textNote}
              onChange={(e) => setTextNote(e.target.value)}
              placeholder="Note text..."
              style={{
                flex: "1 1 110px",
                minWidth: 96,
                padding: "5px 8px",
                borderRadius: 8,
                border: "1px solid rgba(148, 163, 184, 0.3)",
                background: "#0f172a",
                color: "#f8fafc",
                fontSize: 12,
              }}
            />

            <button
              type="button"
              onClick={clearAnnotations}
              style={pillBtnStyle(false)}
            >
              Clear
            </button>
          </div>
        )}

        <div
          ref={stageRef}
          onTouchStart={handleStageTouchStart}
          onTouchMove={handleStageTouchMove}
          onTouchEnd={handleStageTouchEnd}
          style={{
            position: "relative",
            flex: 1,
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#020617",
            padding: 12,
            touchAction: annotateMode && kind === "image" ? "none" : "pan-y",
          }}
        >
          <div
            ref={mediaBoxRef}
            style={{
              position: "relative",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale}) rotate(${rotation}deg)`,
              transformOrigin: "center center",
              transition:
                pinchRef.current || drawingRef.current
                  ? "none"
                  : "transform 0.16s ease",
            }}
          >
            {kind === "image" && sourceInfo.src ? (
              <img
                ref={imgRef}
                src={sourceInfo.src}
                alt={safeName}
                onLoad={syncCanvasResolution}
                draggable={false}
                style={{
                  maxWidth: "84vw",
                  maxHeight: isFullscreen ? "78vh" : "62vh",
                  width: "auto",
                  height: "auto",
                  display: "block",
                  borderRadius: 8,
                  userSelect: "none",
                  pointerEvents: "none",
                }}
              />
            ) : kind === "video" && sourceInfo.src ? (
              <video
                src={sourceInfo.src}
                controls
                style={{
                  maxWidth: "84vw",
                  maxHeight: isFullscreen ? "78vh" : "62vh",
                  borderRadius: 8,
                }}
              />
            ) : kind === "audio" && sourceInfo.src ? (
              <audio src={sourceInfo.src} controls />
            ) : sourceInfo.src ? (
              <iframe
                src={sourceInfo.src}
                title={safeName}
                style={{
                  width: "78vw",
                  height: isFullscreen ? "76vh" : "58vh",
                  border: "none",
                  borderRadius: 8,
                  background: "#ffffff",
                }}
              />
            ) : (
              <div style={{ color: "#94a3b8", fontSize: 14 }}>
                Preview unavailable. Use Download to save this file.
              </div>
            )}

            {annotateMode && kind === "image" && (
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  borderRadius: 8,
                  touchAction: "none",
                  cursor: "crosshair",
                }}
              />
            )}
          </div>
        </div>

        {statusMsg && (
          <div
            role="status"
            style={{
              padding: "8px 14px",
              fontSize: 12,
              color: "#bae6fd",
              background: "#0b1324",
              borderTop: "1px solid rgba(148, 163, 184, 0.15)",
            }}
          >
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}

function pillBtnStyle(active) {
  return {
    padding: "5px 9px",
    flexShrink: 0,
    borderRadius: 999,
    border: active
      ? "1px solid #38bdf8"
      : "1px solid rgba(148, 163, 184, 0.28)",
    background: active ? "#0284c7" : "rgba(15, 23, 42, 0.75)",
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: 600,
    cursor: "pointer",
  };
}

const primaryBtnStyle = {
  padding: "5px 11px",
  flexShrink: 0,
  borderRadius: 999,
  border: "none",
  background: "#22c55e",
  color: "#052e16",
  fontSize: 11,
  fontWeight: 700,
  cursor: "pointer",
};

const dangerBtnStyle = {
  padding: "5px 9px",
  flexShrink: 0,
  borderRadius: 999,
  border: "1px solid rgba(248, 113, 113, 0.4)",
  background: "rgba(127, 29, 29, 0.45)",
  color: "#fecaca",
  fontSize: 11,
  fontWeight: 600,
  cursor: "pointer",
};
