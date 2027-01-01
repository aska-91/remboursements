/**
 * Files being attached. Kept here and not on the card: the card can go away (another view, a filter) while the files are still
 * being added. `picking`: the window of the phone or computer to choose a file, or the camera, is open.
 */
let picking = false;
let adding = 0;

/**
 * True while something typed is not saved: in an open window (see `Dialog`) or in the quick entry of the "Live" view; or while
 * files are being chosen or added. Nothing may reload the page by itself then. The mark is written straight on the element,
 * never kept in a state.
 */
export const formInProgress = (): boolean => picking || adding > 0 || !!document.querySelector("dialog[open][data-dirty], form[data-dirty]");

export const addingFiles = (): boolean => adding > 0;

/** The button to choose a file was pressed. Over when files arrive, or nothing is chosen (`pickingOver`). */
export function pickingStarted(): void {
  picking = true;
  // A browser that does not say when nothing was chosen: a press on the page means that the other window is closed.
  window.addEventListener("pointerdown", pickingOver, { capture: true, once: true });
  window.addEventListener("keydown", pickingOver, { capture: true, once: true });
}
export function pickingOver(): void {
  picking = false;
  window.removeEventListener("pointerdown", pickingOver, { capture: true });
  window.removeEventListener("keydown", pickingOver, { capture: true });
}

/** `work` adds files; until it is over, `formInProgress`. */
export async function whileAdding<T>(work: () => Promise<T>): Promise<T> {
  adding++;
  try {
    return await work();
  } finally {
    adding--;
  }
}

let stopped = false;
/** The app is about to lock and cannot wait any longer: no other file is started. */
export const stopAdding = (): void => { stopped = true; };
export const addingStopped = (): boolean => stopped;
/** The page was not reloaded after all. */
export const resumeAdding = (): void => { stopped = false; };
