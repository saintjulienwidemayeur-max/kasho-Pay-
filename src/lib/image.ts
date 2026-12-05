// Prepares the photo of an ID document taken or chosen by the customer: shrunk so that it travels fast (the card issuer wants
// 4 MB at most, 600 x 400 px at least), turned into a JPEG, orientation applied. Nothing leaves the phone except what the customer sends.

export const MIN_LONG_SIDE = 600;
export const MIN_SHORT_SIDE = 400;
const MAX_SIDE = 2000;

export type IdPhoto = { dataUrl: string; width: number; height: number; bytes: number };

/** Why a photo cannot be used (in words the customer understands), or null. */
export function photoProblem(width: number, height: number): string | null {
  if (Math.max(width, height) < MIN_LONG_SIDE || Math.min(width, height) < MIN_SHORT_SIDE) {
    return `This photo is too small (${width} x ${height}). Take it again closer, with the whole document in the frame.`;
  }
  return null;
}

export async function prepareIdPhoto(file: File): Promise<IdPhoto> {
  if (!/^image\//.test(file.type)) throw new Error("Choose a photo (JPEG or PNG).");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("This file could not be opened as a photo. Take the photo again.");
  const { width, height } = bitmap;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot prepare the photo.");
  ctx.fillStyle = "#fff"; // a PNG with transparency becomes a JPEG on white
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  return { dataUrl, width: w, height: h, bytes: Math.round((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75) };
}
