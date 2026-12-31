import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyFile, triggerDownload } from "../lib/fileHelpers";

const COLORS = ["#ef4444", "#2563eb", "#16a34a", "#f59e0b", "#e2e8f0"];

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
  const [smartTextHighlight, setSmartTextHighlight] = useState(true);
  const [detectingText, setDetectingText] = useState(false);
  const [textBoxes, setTextBoxes] = useState([]); // normalized [0..1] { x0, y0, x1, y1, text }
  const [color, setColor] = useState(COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [textNote, setTextNote] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const modalBoxRef = useRef(null);
  const stageRef = useRef(null);
  const mediaBoxRef = useRef(null);
  const imgRef = useRef(null);
  const canvasRef = useRef(null);

  // Scratch canvas prevents overlapping semi-transparent circles during a single stroke
  const scratchCanvasRef = useRef(null);
  const baseBeforeStrokeRef = useRef(null);
  const strokePointsRef = useRef([]);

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
    setTextBoxes([]);
    setColor(COLORS[0]);
    setStrokeWidth(4);
    setTextNote("");
    setStatusMsg("");
    pinchRef.current = null;
    drawingRef.current = false;
    prevPtRef.current = null;
    midPtRef.current = null;
    strokePointsRef.current = [];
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

  const runTextDetection = useCallback(async () => {
    if (kind !== "image" || !imgRef.current || !sourceInfo.src) return;
    setDetectingText(true);
    try {
      const tesseractMod = await import("tesseract.js");
      const recognize =
        tesseractMod.recognize || tesseractMod.default?.recognize;
      if (!recognize) {
        setStatusMsg("Install tesseract.js for automatic text detection.");
        return;
      }

      const imgEl = imgRef.current;
      const w = imgEl.naturalWidth || imgEl.width;
      const h = imgEl.naturalHeight || imgEl.height;
      if (!w || !h) return;

      const result = await recognize(sourceInfo.src, "eng");
      const words = result?.data?.words || [];

      // Keep clean printed-like words with decent confidence & consistent box height
      const boxes = words
        .filter((item) => {
          const text = String(item?.text || "").trim();
          const conf = Number(item?.confidence ?? 0);
          const b = item?.bbox;
          if (!text || !b || conf < 55) return false;
          const bw = b.x1 - b.x0;
          const bh = b.y1 - b.y0;
          // Filter out tall/slanted handwriting blobs
          return bw > 4 && bh > 6 && bh < h * 0.08 && bw / Math.max(1, bh) > 0.35;
        })
        .map((item) => ({
          text: String(item.text || "").trim(),
          x0: item.bbox.x0 / w,
          y0: item.bbox.y0 / h,
          x1: item.bbox.x1 / w,
          y1: item.bbox.y1 / h,
        }));

      setTextBoxes(boxes);
      setStatusMsg(
        boxes.length > 0
          ? `Detected ${boxes.length} text blocks for smart highlighting.`
          : "No printed text blocks detected.",
      );
    } catch {
      setStatusMsg("Text detection unavailable; freehand highlight active.");
    } finally {
      setDetectingText(false);
    }
  }, [kind, sourceInfo.src]);

  useEffect(() => {
    if (
      annotateMode &&
      tool === "highlight" &&
      smartTextHighlight &&
      kind === "image" &&
      textBoxes.length === 0 &&
      !detectingText
    ) {
      runTextDetection();
    }
  }, [
    annotateMode,
    tool,
    smartTextHighlight,
    kind,
    textBoxes.length,
    detectingText,
    runTextDetection,
  ]);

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

  function compositeStrokeToMain(canvas, scratch, isHighlight) {
    const ctx = canvas.getContext("2d");
    if (!ctx || !baseBeforeStrokeRef.current) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseBeforeStrokeRef.current, 0, 0);

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = isHighlight ? 0.26 : 0.96;
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
  }

  function isHandwritingStroke(pts, canvas) {
    if (pts.length < 6) return false;
    let pathLen = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (i > 0) {
        pathLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
      }
    }

    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    const straightDist = Math.max(
      1,
      Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y),
    );

    // Loopy/scribbly motion has high winding/path ratio compared to a horizontal highlight line
    const tortuosity = pathLen / straightDist;
    const verticalRatio = spanH / Math.max(spanW, canvas.height * 0.04);
    return tortuosity > 2.35 || verticalRatio > 0.75;
  }

  function applyDetectedTextHighlight(canvas, scratch, pts) {
    if (!smartTextHighlight || textBoxes.length === 0 || pts.length < 2) {
      return false;
    }

    // If user drew loops/handwriting, do not apply text-band highlight
    if (isHandwritingStroke(pts, canvas)) {
      return true; // consume as rejected handwriting
    }

    const cw = Math.max(1, canvas.width);
    const ch = Math.max(1, canvas.height);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const padY = ch * 0.012;
    const padX = cw * 0.01;
    const nMinX = (minX - padX) / cw;
    const nMaxX = (maxX + padX) / cw;
    const nMinY = (minY - padY) / ch;
    const nMaxY = (maxY + padY) / ch;

    const matched = textBoxes.filter((box) => {
      const overlapsX = box.x1 >= nMinX && box.x0 <= nMaxX;
      const overlapsY = box.y1 >= nMinY && box.y0 <= nMaxY;
      return overlapsX && overlapsY;
    });

    if (matched.length === 0) {
      return false;
    }

    const sctx = scratch.getContext("2d");
    sctx.clearRect(0, 0, scratch.width, scratch.height);
    sctx.save();
    sctx.fillStyle = color;

    // Group matched boxes by line (similar y0) and draw clean straight highlight bars
    const sorted = [...matched].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const lines = [];
    for (const box of sorted) {
      const midY = (box.y0 + box.y1) / 2;
      const targetLine = lines.find((ln) => {
        const lMid = (ln.y0 + ln.y1) / 2;
        return Math.abs(lMid - midY) < Math.max(0.02, (box.y1 - box.y0) * 0.65);
      });
      if (targetLine) {
        targetLine.x0 = Math.min(targetLine.x0, box.x0);
        targetLine.x1 = Math.max(targetLine.x1, box.x1);
        targetLine.y0 = Math.min(targetLine.y0, box.y0);
        targetLine.y1 = Math.max(targetLine.y1, box.y1);
      } else {
        lines.push({ ...box });
      }
    }

    const extraThickness = Math.max(0, (strokeWidth - 4) * 1.5);
    for (const ln of lines) {
      const rx = ln.x0 * cw;
      const ry = ln.y0 * ch - extraThickness / 2;
      const rw = Math.max(8, (ln.x1 - ln.x0) * cw);
      const rh = Math.max(10, (ln.y1 - ln.y0) * ch + extraThickness);
      const radius = Math.min(6, rh / 3);

      sctx.beginPath();
      sctx.roundRect(rx, ry, rw, rh, radius);
      sctx.fill();
    }

    sctx.restore();
    compositeStrokeToMain(canvas, scratch, true);
    return true;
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
    strokePointsRef.current = [pt];

    const { scratch, sctx } = prepareScratch(canvas);
    drawOnScratch(sctx, pt, pt, null, tool === "highlight");
    compositeStrokeToMain(canvas, scratch, tool === "highlight");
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
    strokePointsRef.current.push(currPt);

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
    compositeStrokeToMain(canvas, scratch, tool === "highlight");

    prevPtRef.current = currPt;
    midPtRef.current = nextMid;
  }

  function handleCanvasPointerUp(e) {
    if (!drawingRef.current) return;
    drawingRef.current = false;

    const canvas = canvasRef.current;
    const scratch = scratchCanvasRef.current;
    if (canvas && scratch && tool === "highlight" && smartTextHighlight) {
      const handledByText = applyDetectedTextHighlight(
        canvas,
        scratch,
        strokePointsRef.current,
      );
      if (handledByText && isHandwritingStroke(strokePointsRef.current, canvas)) {
        // Restore canvas without handwriting when smart text highlight is active
        if (baseBeforeStrokeRef.current) {
          const ctx = canvas.getContext("2d");
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(baseBeforeStrokeRef.current, 0, 0);
        }
        setStatusMsg("Handwriting ignored in Text Highlight mode.");
      }
    }

    prevPtRef.current = null;
    midPtRef.current = null;
    strokePointsRef.current = [];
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
              padding: "8px 10px",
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
              padding: "10px 12px",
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
              onClick={() => setTool("pen")}
              style={pillBtnStyle(tool === "pen")}
            >
              Pen
            </button>
            <button
              type="button"
              onClick={() => setTool("highlight")}
              style={pillBtnStyle(tool === "highlight")}
            >
              Highlight
            </button>
            {tool === "highlight" && kind === "image" && (
              <button
                type="button"
                disabled={detectingText}
                onClick={() => {
                  const next = !smartTextHighlight;
                  setSmartTextHighlight(next);
                  if (next && textBoxes.length === 0) {
                    runTextDetection();
                  }
                }}
                style={pillBtnStyle(smartTextHighlight)}
              >
                {detectingText
                  ? "Scanning Text..."
                  : smartTextHighlight
                    ? "Text Highlight: On"
                    : "Text Highlight: Off"}
              </button>
            )}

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
                style={{ width: 76, accentColor: "#38bdf8" }}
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
