import { Component, type ComponentChildren } from "preact";
import { rawDump } from "../storage/rescue";
import { download } from "./download";
import { isDemo } from "../demo/mode";
import { strings } from "./strings";

interface State { failed: boolean; exported: boolean; exportFailed: boolean }

/**
 * Last line of defence: if drawing the app fails (a damaged record, a bug), the person is not left with a blank page
 * but can copy their data out and reload.
 */
export class ErrorBoundary extends Component<{ children?: ComponentChildren }, State> {
  state: State = { failed: false, exported: false, exportFailed: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  private save = async () => {
    try {
      download("my-expenses-raw-data.json", await rawDump(), "application/json");
      this.setState({ exported: true, exportFailed: false });
    } catch {
      this.setState({ exportFailed: true });
    }
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const E = strings.crash;
    return (
      <main class="main">
        <div role="alert">
          <h1>{E.title}</h1>
          <p>{E.text}</p>
        </div>
        <div class="row">
          <button type="button" class="btn primary" onClick={() => window.location.reload()}>{E.reload}</button>
          {!isDemo() && <button type="button" class="btn" onClick={() => void this.save()}>{E.export}</button>}
        </div>
        {this.state.exported && <p class="hint">{E.exported}</p>}
        {this.state.exportFailed && <p class="hint">{E.exportFailed}</p>}
      </main>
    );
  }
}
