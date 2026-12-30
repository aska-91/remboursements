import { useState } from "preact/hooks";
import { Dialog } from "../components/Dialog";
import { strings } from "../strings";

/** Where a section's button leads: a screen, or the new-expense form. */
export type GuideTarget = "new" | "tracking" | "live" | "insights" | "history" | "budgets" | "recurring";

interface Props {
  demo: boolean;
  onGo: (target: GuideTarget) => void;
  onDemo: () => void;
  onLeaveDemo: () => void;
  onClose: () => void;
}

/** The how-to, one short section at a time; each section can take you to the screen it describes. */
export function GuideDialog({ demo, onGo, onDemo, onLeaveDemo, onClose }: Props) {
  const G = strings.guide;
  const [open, setOpen] = useState<string>(G.sections[0]!.id);
  return (
    <Dialog title={G.title} size="wide" onClose={onClose}>
      <p class="guide-intro">{G.intro}</p>
      {demo ? <p class="banner demo" role="note">{G.demoNote}</p> : null}
      <div class="guide-actions">
        {demo
          ? <button type="button" class="btn" onClick={onLeaveDemo}>{G.leaveDemo}</button>
          : <button type="button" class="btn" onClick={onDemo}>{G.tryDemo}</button>}
      </div>
      <div class="guide-list">
        {G.sections.map((s) => (
          <details key={s.id} class="guide-sec" open={open === s.id} onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) setOpen(s.id); else if (open === s.id) setOpen(""); }}>
            <summary>{s.title}</summary>
            <div class="guide-body">
              <p class="guide-lead">{s.lead}</p>
              <ul class="guide-points">{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
              {"go" in s && s.go ? <button type="button" class="btn small primary" onClick={() => onGo(s.go as GuideTarget)}>{s.goLabel}</button> : null}
            </div>
          </details>
        ))}
      </div>
      <div class="row end">
        <button type="button" class="btn primary" onClick={onClose} data-autofocus>{G.close}</button>
      </div>
    </Dialog>
  );
}
