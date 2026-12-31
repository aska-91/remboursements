/** True while a form holds something typed and not saved (see `Dialog`): nothing may reload the page then. */
export const formInProgress = (): boolean => !!document.querySelector("dialog[open][data-dirty]");
