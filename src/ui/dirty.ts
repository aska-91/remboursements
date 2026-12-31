/**
 * True while something typed is not saved: in an open window (see `Dialog`) or in the quick entry of the "Live" view.
 * Nothing may reload the page by itself then. The mark is written straight on the element, never kept in a state.
 */
export const formInProgress = (): boolean => !!document.querySelector("dialog[open][data-dirty], form[data-dirty]");
