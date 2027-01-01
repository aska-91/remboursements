import type { Attachment } from "../domain/types";
import { cleanFileName, MAX_FILE_BYTES, MAX_PHOTO_BYTES } from "../domain/documents";
import { looksLike } from "../domain/fileTypes";

/** The longest side of a picture, once kept. */
export const MAX_SIDE = 2000;

/** A few kilobytes can describe a picture of a gigabyte. This is more than the largest usual photo (108 megapixels). */
export const MAX_PIXELS = 120_000_000;

export type Refusal = "type" | "size" | "photoSize" | "pixels" | "unreadable";
export class FileRefused extends Error {
  override name = "FileRefused";
  constructor(readonly why: Refusal) { super(why); }
}

export type Prepared = Pick<Attachment, "name" | "mime" | "size"> & { bytes: ArrayBuffer };

/** Some systems give no type, or a general one: the extension says it then. */
function typeOf(f: File): "pdf" | "picture" | null {
  if (f.type === "application/pdf" || (!f.type && /\.pdf$/i.test(f.name))) return "pdf";
  if (f.type.startsWith("image/") || (!f.type && /\.(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i.test(f.name))) return "picture";
  return null;
}

/** The size of a picture, which the browser knows from its first bytes, before it takes the memory to open it. */
async function dimensions(f: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(f);
  try {
    return await new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok({ width: i.naturalWidth, height: i.naturalHeight });
      i.onerror = () => no(new FileRefused("unreadable"));
      i.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A picture is drawn again: smaller, and without anything written in it besides the picture (place, date, camera). Whatever
 * the browser cannot read as a picture is refused, so nothing is ever kept as it came except PDFs.
 */
async function redraw(f: File): Promise<Blob> {
  const { width, height } = await dimensions(f);
  if (width * height > MAX_PIXELS) throw new FileRefused("pixels");
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(f, { imageOrientation: "from-image" });
  } catch {
    throw new FileRefused("unreadable");
  }
  try {
    const ratio = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * ratio));
    canvas.height = Math.max(1, Math.round(picture.height * ratio));
    const to = canvas.getContext("2d");
    if (!to) throw new FileRefused("unreadable");
    to.fillStyle = "#fff"; // a JPEG has no transparency: it would be black
    to.fillRect(0, 0, canvas.width, canvas.height);
    to.imageSmoothingQuality = "high";
    to.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const made = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!made) throw new FileRefused("unreadable");
    return made;
  } finally {
    picture.close();
  }
}

/** What to keep of a file chosen or a photo taken. Throws `FileRefused`. */
export async function prepareFile(f: File): Promise<Prepared> {
  const type = typeOf(f);
  if (!type) throw new FileRefused("type");
  if (type === "pdf" ? f.size > MAX_FILE_BYTES : f.size > MAX_PHOTO_BYTES) throw new FileRefused(type === "pdf" ? "size" : "photoSize");
  const read = (b: Blob) => b.arrayBuffer().catch(() => { throw new FileRefused("unreadable"); });
  if (type === "pdf") {
    const bytes = await read(f);
    if (!looksLike("application/pdf", new Uint8Array(bytes))) throw new FileRefused("unreadable");
    return { name: cleanFileName(f.name), mime: "application/pdf", size: bytes.byteLength, bytes };
  }
  const made = await redraw(f);
  if (made.size > MAX_FILE_BYTES) throw new FileRefused("unreadable"); // never at this size, whatever the picture
  return { name: cleanFileName(`${f.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`), mime: "image/jpeg", size: made.size, bytes: await read(made) };
}
