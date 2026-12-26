import { confirm } from "./confirm";
import { LOOKS } from "./theme/looks";
import { findLook, paletteOf, readLook, tokens, type Look, type Mode } from "./theme/theme";

export interface Theming { look: string; mode: "system" | "light" | "dark"; own: Look[] }

export function Themes({ value, set, shown }: { value: Theming; set: (t: Theming) => void; shown: Mode }) {
  const look = findLook(value.look, value.own), mine = value.own.some((l) => l.id === look.id);
  /** A built-in theme is never changed: the first edit makes your own copy. */
  const edit = (patch: Partial<Look>) => {
    const made = mine ? { ...look, ...patch } : { ...look, id: `own${Date.now().toString(36)}`, name: `My ${look.name}`, ...patch };
    set({ ...value, look: made.id, own: mine ? value.own.map((l) => (l.id === made.id ? made : l)) : [...value.own, made] });
  };
  // Picking colours takes over from the fixed window colours a classic theme has.
  const colors = (next: string[]) => { const { chrome: _, ...light } = look.light, { chrome: __, ...dark } = look.dark; edit({ colors: next, light, dark }); };
  const accent = paletteOf(look, shown).accent;
  const paste = async (text: string) => {
    try {
      const made = readLook(JSON.parse(text), `own${Date.now().toString(36)}`);
      if (made) set({ ...value, look: made.id, own: [...value.own, made] });
    } catch { /* not a theme: leave things as they are */ }
  };
  return (
    <div className="themes" aria-label="Themes">
      <div className="modes">
        {(["system", "light", "dark"] as const).map((m) => <button key={m} className="chip" aria-pressed={value.mode === m} onClick={() => set({ ...value, mode: m })}>{m}</button>)}
      </div>
      <div className="looks">
        {[...value.own, ...LOOKS].map((l) => {
          const v = tokens(l, shown).vars;
          return (
            <button key={l.id} aria-pressed={look.id === l.id} onClick={() => set({ ...value, look: l.id })}>
              <span style={{ background: v.chrome }}><i style={{ background: v.surface }}><u style={{ background: v.accent }} /></i></span>
              {l.name}
            </button>
          );
        })}
      </div>
      <h3>Customise</h3>
      <div className="tune">
        <span>Window</span>
        <span className="swatches">
          {look.colors.map((c, i) => <input key={i} type="color" aria-label={`Window colour ${i + 1}`} value={c} onChange={(e) => colors(look.colors.map((x, j) => (j === i ? e.target.value : x)))} />)}
          {look.colors.length < 3 && <button className="chip" onClick={() => colors([...look.colors, "#38a9f8"])}>+</button>}
          {look.colors.length > 1 && <button className="chip" onClick={() => colors(look.colors.slice(0, -1))}>−</button>}
        </span>
        <span>Accent</span>
        <span className="swatches"><input type="color" aria-label="Accent" value={accent} onChange={(e) => edit({ [shown]: { ...look[shown], accent: e.target.value } })} /></span>
        {([["strength", "Vividness", 100], ["grain", "Grain", 100], ["angle", "Angle", 360]] as const).map(([key, label, max]) => (
          <label key={key} className="slide"><span>{label}</span><output>{key === "angle" ? `${look[key]}°` : `${look[key]}%`}</output><input type="range" min={0} max={max} value={look[key]} style={{ "--fill": `${(look[key] / max) * 100}%` } as React.CSSProperties} onChange={(e) => edit({ [key]: Number(e.target.value) })} /></label>
        ))}
      </div>
      <div className="modes">
        <button className="chip" onClick={() => void navigator.clipboard.writeText(JSON.stringify(look))}>Copy theme</button>
        <button className="chip" onClick={() => void navigator.clipboard.readText().then(paste)}>Paste theme</button>
        {mine && <button className="chip" onClick={() => void confirm({ title: `Delete the theme “${look.name}”?`, body: "It cannot be brought back.", action: "Delete", final: true }).then((yes) => { if (yes) set({ ...value, look: LOOKS[0].id, own: value.own.filter((l) => l.id !== look.id) }); })}>Delete</button>}
      </div>
    </div>
  );
}
