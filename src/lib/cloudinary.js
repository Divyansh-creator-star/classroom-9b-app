const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

export function isCloudinaryConfigured() {
  return Boolean(CLOUD_NAME && UPLOAD_PRESET);
}

export async function uploadToCloudinary(file) {
  if (!CLOUD_NAME || !UPLOAD_PRESET) {
    throw new Error("Missing Cloudinary environment variables.");
  }
  if (!file) {
    throw new Error("No file provided for upload.");
  }

  const isVideo = file.type?.startsWith("video/");
  const isImage = file.type?.startsWith("image/");
  const resourceType = isVideo ? "video" : isImage ? "image" : "auto";
  const endpoint = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/upload`;

  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", UPLOAD_PRESET);

  const response = await fetch(endpoint, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const info = await response.json().catch(() => null);
    throw new Error(
      `Upload failed: ${info?.error?.message || `status ${response.status}`}`,
    );
  }

  const data = await response.json();
  return {
    url: data.secure_url,
    publicId: data.public_id,
    resourceType: data.resource_type || resourceType,
  };
}
