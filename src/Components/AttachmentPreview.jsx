import React, { useEffect, useState } from "react";

export function AttachmentPreview({ file }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (!file?.blob) return;
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  if (!url) return null;

  return (
    <div className="attachment">
      {file.type?.startsWith("video/") ? (
        <video src={url} controls preload="metadata" aria-label={file.name} />
      ) : (
        <img src={url} alt={file.name} />
      )}
      <span>{file.name}</span>
    </div>
  );
}
