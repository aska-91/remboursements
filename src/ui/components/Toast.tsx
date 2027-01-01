import { useCallback, useEffect, useRef, useState } from "preact/hooks";

/** Short confirmation message, announced to screen readers. */
export function useToast(): [string | null, (msg: string) => void] {
  const [shown, setShown] = useState<{ text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const toast = useCallback((text: string) => {
    // The previous timer is stopped here, not after the drawing: on a busy page it would end in between, and erase this message unread.
    clearTimeout(timer.current);
    const next = { text };
    setShown(next);
    // Time to read it: at least 2.8 s, more for long messages.
    timer.current = setTimeout(() => setShown((now) => (now === next ? null : now)), Math.min(12000, Math.max(2800, text.length * 60)));
  }, []);
  return [shown?.text || null, toast];
}

/** Always in the page, empty when there is nothing to say: a live region that appears together with its text is often not read. */
export function Toast({ msg }: { msg: string | null }) {
  return (
    <div class="toast" role="status" aria-live="polite">
      {msg}
    </div>
  );
}
