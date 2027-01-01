/** The types of file kept: pictures (always made again by the app, see ui/prepareFile.ts) and PDFs. */
const TYPES: Record<string, { ext: string; first: readonly number[][] }> = {
  "image/jpeg": { ext: "jpg", first: [[0xff, 0xd8, 0xff]] },
  "image/png": { ext: "png", first: [[0x89, 0x50, 0x4e, 0x47]] },
  "image/webp": { ext: "webp", first: [[0x52, 0x49, 0x46, 0x46]] },
  "application/pdf": { ext: "pdf", first: [[0x25, 0x50, 0x44, 0x46, 0x2d]] },
};

/** Nothing else is ever shown or opened: a page or a drawing with a script in it, say, would run as part of the app. */
export const allowedType = (mime: string): boolean => Object.hasOwn(TYPES, mime);
export const isPicture = (mime: string): boolean => mime.startsWith("image/") && allowedType(mime);

/** The name to give a file taken out of the app: its extension is always the one of what it really is. */
export function downloadName(name: string, mime: string): string {
  if (!allowedType(mime)) return name;
  const { ext } = TYPES[mime]!;
  const now = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return now === ext || (ext === "jpg" && now === "jpeg") ? name : `${name}.${ext}`;
}

/** The content really starts like a file of this type. */
export function looksLike(mime: string, bytes: Uint8Array): boolean {
  const startsAt = (at: number) => TYPES[mime]!.first.some((f) => f.every((b, k) => bytes[at + k] === b));
  if (!allowedType(mime)) return false;
  if (startsAt(0)) return true;
  // Some programs write a few bytes before the beginning of a PDF; every reader accepts it.
  for (let k = 1; mime === "application/pdf" && k < 1024; k++) if (startsAt(k)) return true;
  return false;
}
