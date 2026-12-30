import React, { useEffect, useState } from "react";

function isSafeMediaUrl(val) {
  if (typeof val !== "string") return false;
  return (
    val.startsWith("https://") ||
    val.startsWith("blob:") ||
    val.startsWith("data:image/") ||
    val.startsWith("data:video/")
  );
}

export function AttachmentPreview({ file }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (file?.url && typeof file.url === "string" && file.url.startsWith("https://")) {
      setUrl(file.url);
      return;
    }

    if (!file?.blob) {
      setUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  if (!url || !isSafeMediaUrl(url)) return null;

  const safeName =
    typeof file?.name === "string" && file.name.trim()
      ? file.name.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, 120)
      : "attachment";

  const isVideo =
    file?.resourceType === "video" || file?.type?.startsWith("video/");

  return (
    <div className="attachment">
      {isVideo ? (
        <video src={url} controls preload="metadata" aria-label={safeName} />
      ) : (
        <img src={url} alt={safeName} />
      )}
      <span>{safeName}</span>
    </div>
  );
}
