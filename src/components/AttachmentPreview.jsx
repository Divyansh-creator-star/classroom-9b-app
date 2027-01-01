import React, { useEffect, useMemo, useState } from "react";
import { classifyFile } from "../lib/fileHelpers";

function isSafeMediaUrl(val) {
  if (typeof val !== "string") return false;
  return (
    val.startsWith("https://") ||
    val.startsWith("blob:") ||
    val.startsWith("data:image/") ||
    val.startsWith("data:video/") ||
    val.startsWith("data:audio/") ||
    val.startsWith("data:application/pdf")
  );
}

export function AttachmentPreview({ file, onOpen }) {
  const [url, setUrl] = useState("");
  const kind = useMemo(() => classifyFile(file), [file]);

  useEffect(() => {
    if (
      file?.url &&
      typeof file.url === "string" &&
      file.url.startsWith("https://")
    ) {
      setUrl(file.url);
      return;
    }

    if (!(file?.blob instanceof Blob)) {
      setUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  const safeName =
    typeof file?.name === "string" && file.name.trim()
      ? file.name.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, 120)
      : "attachment";

  const canPreviewUrl = url && isSafeMediaUrl(url);
  const isVideo = kind === "video" || file?.resourceType === "video";
  const isImage = kind === "image" && file?.resourceType !== "video";
  const isAudio = kind === "audio";

  function handleOpen(e) {
    if (!onOpen) return;
    e.preventDefault();
    e.stopPropagation();
    onOpen(file);
  }

  return (
    <div
      className="attachment"
      onClick={onOpen ? handleOpen : undefined}
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onKeyDown={
        onOpen
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") handleOpen(e);
            }
          : undefined
      }
    >
      {canPreviewUrl && isVideo ? (
        <video
          src={url}
          controls
          preload="metadata"
          aria-label={safeName}
          onClick={(e) => e.stopPropagation()}
        />
      ) : canPreviewUrl && isImage ? (
        <img src={url} alt={safeName} />
      ) : canPreviewUrl && isAudio ? (
        <audio
          src={url}
          controls
          preload="metadata"
          aria-label={safeName}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <div className="attachment-file-badge" aria-hidden="true">
          <span>{kind.toUpperCase()}</span>
        </div>
      )}
      <span>{safeName}</span>
    </div>
  );
}
