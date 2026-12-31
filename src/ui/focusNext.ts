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

let shown: { id: string; added: boolean } | undefined;

/** Called when an expense has just been added or changed from the list: it must be seen there, however far down it goes. */
export function bringIntoView(id: string, added: boolean): void {
  shown = { id, added };
}

/** The expense to show, given once, when the list is drawn with it. */
export function takeShown(): { id: string; added: boolean } | undefined {
  const s = shown;
  shown = undefined;
  return s;
}

/** Scrolls to a card and puts the focus on its title, so that it is read out; the focus stays where it is when it is already in the card. */
export function showCard(claimId: string): void {
  const title = document.getElementById(`claim-${claimId}`);
  const card = title?.closest("article");
  if (!title || !card) return;
  if (!card.contains(document.activeElement)) {
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
  card.scrollIntoView({ block: "nearest" });
}
