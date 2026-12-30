import React, { useEffect, useState } from "react";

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

  if (!url) return null;

  const isVideo =
    file.resourceType === "video" || file.type?.startsWith("video/");

  return (
    <div className="attachment">
      {isVideo ? (
        <video src={url} controls preload="metadata" aria-label={file.name} />
      ) : (
        <img src={url} alt={file.name} />
      )}
      <span>{file.name}</span>
    </div>
  );
}
