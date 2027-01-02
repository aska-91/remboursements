import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GROUPS } from "../src/domain/types";

const css = readFileSync("src/ui/styles.css", "utf8");
type Rgb = [number, number, number];
/** The colour variables of a block, from its first line. */
function vars(selector: string): Record<string, Rgb> {
  const start = css.indexOf(selector);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+): #([0-9a-f]{6})/g)].map((m) => [m[1]!, [0, 2, 4].map((i) => parseInt(m[2]!.slice(i, i + 2), 16)) as Rgb]));
}
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** A colour drawn with an opacity over another. */
const over = (c: Rgb, bg: Rgb, alpha: number) => c.map((v, i) => v * alpha + bg[i]! * (1 - alpha)) as Rgb;

const linear = (c: Rgb) => c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as Rgb;
const times = (m: readonly Rgb[], c: Rgb) => m.map((row) => row.reduce((s, k, i) => s + k * c[i]!, 0)) as Rgb;
/** How each kind of eye sees a colour (Machado, Oliveira & Fernandes 2009, full severity). */
const EYES: Record<string, Rgb[]> = {
  usual: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const oklab = (c: Rgb): Rgb => {
  const [l, m, s] = times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], c).map(Math.cbrt) as Rgb;
  return times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], [l, m, s]);
};
/** Distance between two colours as an eye sees them (OKLab, times 100): 15 is plainly another colour, 8 is enough beside a label. */
const distance = (a: Rgb, b: Rgb, eye: string) => {
  const see = (c: Rgb) => oklab(times(EYES[eye]!, linear(c)).map((v) => Math.min(1, Math.max(0, v))) as Rgb);
  const [x, y] = [see(a), see(b)];
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]!));
};

const light = vars(":root {");
const themes = { light, "dark (device)": { ...light, ...vars(':root:not([data-theme="light"])') }, "dark (chosen)": { ...light, ...vars(':root[data-theme="dark"]') } };

describe.each(Object.entries(themes))("colours, %s", (_, v) => {
  it("edges of the fields: 3:1 against the field and what is around it (WCAG 1.4.11)", () => {
    for (const bg of ["bg", "surface"]) expect(contrast(v.field!, v[bg]!), bg).toBeGreaterThanOrEqual(3);
  });
  it("bars and swatches of each family: 3:1 on a panel, even at the lighter setting of the monthly bars", () => {
    const opacity = Number(/\.ins-bar rect:not\(\.hit\) \{[^}]*opacity: ([\d.]+)/.exec(css)![1]);
    for (const f of GROUPS) {
      expect(contrast(over(v[`fam-${f}`]!, v.surface!, opacity), v.surface!), f).toBeGreaterThanOrEqual(3);
    }
  });
  it("restaurants and leisure are told apart from every other family, also by colour-blind eyes", () => {
    for (const mine of ["dining", "leisure"]) {
      for (const f of GROUPS) {
        if (f === mine) continue;
        const d = (eye: string) => distance(v[`fam-${mine}`]!, v[`fam-${f}`]!, eye);
        expect(d("usual"), `${mine} / ${f}`).toBeGreaterThanOrEqual(15);
        for (const eye of ["protan", "deutan"]) expect(d(eye), `${mine} / ${f}, ${eye}`).toBeGreaterThanOrEqual(8);
      }
    }
  });
  it("texts: 4.5:1", () => {
    const pairs = [["ink", "bg"], ["ink", "surface"], ["muted", "bg"], ["muted", "surface"], ["accent-ink", "accent"], ["wait", "wait-bg"], ["ok", "ok-bg"], ["late", "late-bg"], ["part", "part-bg"], ["gap", "gap-bg"], ["off", "off-bg"]] as const;
    for (const [a, b] of pairs) expect(contrast(v[a]!, v[b]!), `${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
  });
});

it("both dark themes are the same, and every typed field uses the visible edge", () => {
  expect(vars(':root[data-theme="dark"]')).toEqual(vars(':root:not([data-theme="light"])'));
  for (const rule of css.match(/[^{}]*\b(?:input|select|textarea)\b[^{}]*\{[^}]*border: 1px solid[^}]*\}/g)!) expect(rule).toContain("var(--field)");
});
