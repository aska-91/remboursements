import { strings } from "./strings";

/** Thrown to a form whose entry could not be recorded because the clock is wrong: it stays open and says why. */
export class ClockRefused extends Error {
  override name = "ClockRefused";
}

/** What a form says after a refusal: the clock when it is the reason, else its own message. */
export const whyRefused = (e: unknown, otherwise: string): string => (e instanceof ClockRefused ? strings.clock.refused : otherwise);
