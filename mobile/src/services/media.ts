import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

import { apiFetch } from "./api";

export type MediaPurpose = "gallery" | "chat" | "avatar";
export type MediaKind = "image" | "video";

export type UploadTarget = {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresInSeconds: number;
};

export type SerializedMedia = {
  id: string;
  kind: MediaKind;
  purpose: MediaPurpose;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number | null;
  status: "pending" | "ready" | "deleted";
  url: string;
  expiresAt?: string | null;
};

export type UserPhoto = {
  photoId: string;
  mediaId: string;
  position: number;
  kind: MediaKind;
  status: string;
  url: string;
  mimeType: string;
  createdAt: string;
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 60 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 60;

/** Ask for gallery access once; returns false when the user denies it. */
export async function requestGalleryPermission(): Promise<boolean> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return permission.granted;
}

export async function pickFromGallery(options: {
  videos?: boolean;
  multiple?: boolean;
  limit?: number;
}): Promise<ImagePicker.ImagePickerAsset[]> {
  const granted = await requestGalleryPermission();
  if (!granted) {
    throw new Error("Gallery access is needed to choose photos. Enable it in your device settings.");
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: options.videos ? ["images", "videos"] : ["images"],
    allowsEditing: false,
    quality: options.videos ? 1 : 0.9,
    selectionLimit: options.multiple ? options.limit ?? 6 : 1,
  });
  if (result.canceled) return [];
  return result.assets;
}

function mediaKind(asset: ImagePicker.ImagePickerAsset): MediaKind {
  if (asset.type === "video" || asset.mimeType?.startsWith("video/")) return "video";
  return "image";
}

function mimeFor(asset: ImagePicker.ImagePickerAsset, kind: MediaKind): string {
  if (asset.mimeType) return asset.mimeType;
  if (kind === "video") return "video/mp4";
  return "image/jpeg";
}

async function fileSizeOf(asset: ImagePicker.ImagePickerAsset): Promise<number> {
  if (asset.fileSize && asset.fileSize > 0) return asset.fileSize;
  if (Platform.OS === "web") {
    const response = await fetch(asset.uri);
    const blob = await response.blob();
    return blob.size;
  }
  const info = await FileSystem.getInfoAsync(asset.uri);
  return info.exists && "size" in info ? info.size ?? 0 : 0;
}

/** PUT the untouched bytes to Brevo-style signed local storage (no bearer token). */
async function putRaw(upload: UploadTarget, uri: string, mimeType: string): Promise<void> {
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    const blob = await response.blob();
    const put = await fetch(upload.url, {
      method: "PUT",
      headers: upload.headers,
      body: blob,
    });
    if (!put.ok) throw new Error("The upload failed. Please try again.");
    return;
  }
  const put = await FileSystem.uploadAsync(upload.url, uri, {
    httpMethod: "PUT",
    headers: upload.headers,
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
  });
  if (put.status < 200 || put.status >= 300) {
    throw new Error("The upload failed. Please try again.");
  }
}

/** Upload one picked asset to the server and mark it ready. */
export async function uploadPickedAsset(
  asset: ImagePicker.ImagePickerAsset,
  purpose: MediaPurpose
): Promise<SerializedMedia> {
  const kind = mediaKind(asset);
  const mimeType = mimeFor(asset, kind);
  const sizeBytes = await fileSizeOf(asset);
  const durationSeconds =
    kind === "video" && asset.duration ? Math.round(asset.duration / 1000) : undefined;

  if (kind === "image" && sizeBytes > MAX_IMAGE_BYTES) {
    throw new Error("Images must be 10 MB or smaller.");
  }
  if (kind === "video") {
    if (sizeBytes > MAX_VIDEO_BYTES) throw new Error("Videos must be 60 MB or smaller.");
    if (durationSeconds && durationSeconds > MAX_VIDEO_SECONDS) {
      throw new Error("Chat videos must be 60 seconds or shorter.");
    }
  }

  const created = await apiFetch<{
    uploads: { media: SerializedMedia; upload: UploadTarget }[];
  }>("/api/media/uploads", {
    method: "POST",
    body: {
      files: [
        {
          purpose,
          mimeType,
          sizeBytes,
          durationSeconds,
          fileName: asset.fileName ?? undefined,
        },
      ],
    },
  });

  const target = created.uploads[0];
  if (!target) throw new Error("The server did not provide an upload location.");
  await putRaw(target.upload, asset.uri, mimeType);

  const completed = await apiFetch<{ media: SerializedMedia }>(
    `/api/media/${target.media.id}/complete`,
    { method: "POST" }
  );
  if (completed.media.status !== "ready") {
    throw new Error("The uploaded file could not be verified. Please try again.");
  }
  return completed.media;
}
