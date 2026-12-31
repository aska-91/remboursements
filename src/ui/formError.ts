import { useCallback, useState } from "preact/hooks";

/**
 * The message of a refused form, and the number of refusals. The number is the `key` of the element that holds the message:
 * it is made again each time, so that a screen reader says it again even when the message is the same as before.
 */
export function useFormError(): [text: string, set: (text: string) => void, tries: number] {
  const [e, setE] = useState({ text: "", tries: 0 });
  // Emptying an empty message changes nothing: typing does not draw the form once more.
  const set = useCallback((text: string) => setE((p) => (text || p.text ? { text, tries: text ? p.tries + 1 : p.tries } : p)), []);
  return [e.text, set, e.tries];
}
