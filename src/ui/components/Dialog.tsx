import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";

interface Props {
  title: string;
  info?: string;
  /** Narrow dialogs for short actions, wide for the expense form. */
  size?: "small" | "wide";
  onClose: () => void;
  children: ComponentChildren;
}

/**
 * Modal built on the native <dialog> element: focus is kept inside, Escape
 * closes it and focus returns to the button that opened it.
 */
export function Dialog({ title, info, size = "small", onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const d = ref.current!;
    const opener = document.activeElement;
    d.showModal();
    // Start on the element marked data-autofocus (e.g. Cancel in a delete confirmation).
    d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    // Escape (or the Android back gesture) closes the native dialog; keep our state in step.
    const closed = () => onCloseRef.current();
    d.addEventListener("close", closed);
    return () => {
      d.removeEventListener("close", closed);
      if (d.open) d.close();
      // Closed by one of its buttons: it is already out of the page here, so the browser does not give the focus back itself.
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      class={`modal modal-${size}`}
      aria-labelledby="dialog-title"
      // Something was typed or chosen: the automatic lock then waits longer (see useLock). Written straight on the element,
      // not kept in state: drawing a form again between the `input` and the `change` of a list or a box would put back
      // its old value, and the first choice made would be lost.
      onInput={(e) => e.currentTarget.setAttribute("data-dirty", "")}
      // A click on the backdrop (outside the box) closes a small dialog. Never the wide form (a stray click
      // would lose the entry), and never a press on the dialog's own scrollbar (it is inside its rectangle).
      onMouseDown={(e) => {
        const d = ref.current;
        if (!d || e.target !== d || size === "wide") return;
        const r = d.getBoundingClientRect();
        const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (outside) onClose();
      }}
    >
      <div class="modal-box">
        <h2 id="dialog-title">{title}</h2>
        {info && <p class="meta">{info}</p>}
        {children}
      </div>
    </dialog>
  );
}
