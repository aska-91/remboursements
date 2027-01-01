/** Bytes as base64 text and back, for the files in a backup (a few megabytes at a time). */
export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  // By pieces: a whole file as the arguments of one call would overflow. A multiple of 3, so that the pieces join up.
  for (let k = 0; k < bytes.length; k += 24_573) parts.push(btoa(String.fromCharCode(...bytes.subarray(k, k + 24_573))));
  return parts.join("");
}

/** Throws when it is not base64. */
export function fromBase64(text: string): ArrayBuffer {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k);
  return out.buffer;
}
