import { isGenerated } from "../domain/recurring";
import type { Claim } from "../domain/types";
import { groupOf } from "../domain/types";
import { strings } from "./strings";

/**
 * What kind of expense this is, in words: the type of care for health, the store for shopping,
 * otherwise the family; plus the optional detail (practitioner or sub-category) and who it is for.
 */
export function kindLabel(c: Claim): string {
  const g = groupOf(c.category);
  const detail = g === "health" ? c.practitioner.trim() : c.subcategory.trim();
  return [typeOrStore(c), detail, c.project.trim(), c.beneficiary.trim(), isGenerated(c) ? strings.recurring.badge : ""].filter(Boolean).join(" · ");
}

/** "Type / Store" column of the history: type of care, store, or the family. */
export function typeOrStore(c: Claim): string {
  const g = groupOf(c.category);
  return g === "health" ? strings.categories[c.category] : g === "shopping" ? c.store.trim() || strings.noStore : strings.groups[g];
}
