import type { Attachment } from "../domain/types";
import { cleanFileName, MAX_FILE_BYTES } from "../domain/documents";
import { looksLike } from "../domain/fileTypes";

/** The longest side of a picture, once kept. */
export const MAX_SIDE = 2000;

export type Refusal = "type" | "size" | "unreadable";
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

/**
 * A picture is drawn again: smaller, and without anything written in it besides the picture (place, date, camera). Whatever
 * the browser cannot read as a picture is refused, so nothing is ever kept as it came except PDFs.
 */
async function redraw(f: File): Promise<Blob> {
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
  if (f.size > MAX_FILE_BYTES) throw new FileRefused("size");
  const read = (b: Blob) => b.arrayBuffer().catch(() => { throw new FileRefused("unreadable"); });
  if (type === "pdf") {
    const bytes = await read(f);
    if (!looksLike("application/pdf", new Uint8Array(bytes))) throw new FileRefused("unreadable");
    return { name: cleanFileName(f.name), mime: "application/pdf", size: bytes.byteLength, bytes };
  }
  const made = await redraw(f);
  return { name: cleanFileName(`${f.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`), mime: "image/jpeg", size: made.size, bytes: await read(made) };
}
