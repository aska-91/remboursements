/**
 * Where the focus goes once a card is deleted: its button is gone, and the browser would leave the focus on the page
 * itself, so a keyboard or a screen reader would start again from the top.
 */
let next: { id?: string } | undefined;

/** Called just before the deletion: remembers the card after this one, else the one before. */
export function rememberNeighbour(claimId: string): void {
  const card = document.getElementById(`claim-${claimId}`)?.closest("article");
  const other = card?.nextElementSibling ?? card?.previousElementSibling;
  next = { id: other?.querySelector("h3")?.id };
}

/** Called once the list is drawn without the deleted card. `list` takes the focus when no card is left. */
export function focusNeighbour(list: HTMLElement | null): void {
  if (!next) return;
  const target = (next.id && document.getElementById(next.id)) || list;
  next = undefined;
  if (!target) return;
  target.tabIndex = -1; // only now: a title is not a stop for the Tab key, nor for a click
  target.focus();
}
