import { isDemo } from "../demo/mode";

/** Saves text as a file through the browser's download (works offline, nothing is sent anywhere). */
export function download(name: string, text: string, type: string) {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, content: Blob) {
  // Files made in the demo are recognisable by their name.
  if (isDemo()) name = `demo-${name}`;
  const url = URL.createObjectURL(content);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
