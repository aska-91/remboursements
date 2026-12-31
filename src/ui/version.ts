import { formatDate, toYmd } from "../domain/dates";

/** Written by the build (see vite.config.ts): the day it was made, and the commit it was made from. */
declare const __BUILT_AT__: number;
declare const __BUILD_ID__: string;
export const BUILT_AT = __BUILT_AT__;
export const BUILD_ID = __BUILD_ID__;
export const builtOn = () => formatDate(toYmd(BUILT_AT));
