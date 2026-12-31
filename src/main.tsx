import { render } from "preact";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/bricolage-grotesque/latin-600.css";
import "@fontsource/bricolage-grotesque/latin-700.css";
import { App } from "./ui/App";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { applyLang, initialLang } from "./ui/strings";
import { consumeDemoParam } from "./demo/mode";
import { watchForUpdates } from "./ui/update";
import { setBuildTime } from "./domain/clock";
import "./ui/styles.css";

/** Written by the build (see vite.config.ts). */
declare const __BUILT_AT__: number;
setBuildTime(__BUILT_AT__);
if (import.meta.env.PROD) watchForUpdates();

// An address ending in ?demo opens the demo.
// Language first, so the very first render is already in the right language.
applyLang(initialLang(), false);
void consumeDemoParam().then(() => render(<ErrorBoundary><App /></ErrorBoundary>, document.getElementById("app")!));
