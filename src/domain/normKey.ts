/** "Decathlon", "decathlon " and "DÉCATHLON" are the same store; a curly apostrophe is a plain one. */
export function normKey(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'").toLowerCase().replace(/\s+/g, " ").trim();
}
