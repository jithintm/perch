import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Content, Mail } from "./mail";
import { clean, destination, doubt } from "./safe";

export const openLink = (href: string) => ("__TAURI_INTERNALS__" in window ? void openUrl(href) : void window.open(href, "_blank", "noopener"));

/** The message itself. Formatted mail sits in its own style scope, clipped so it cannot cover the app. */
/** Give it a key per mail: "Load once" must never carry over to the next one. */
export function Body({ mail, content, trusted, trust, own = false }: { mail: Mail; content: Content; trusted: boolean; trust?: () => void; own?: boolean }) {
  const [once, setOnce] = useState(false);
  const [asking, setAsking] = useState<{ href: string; why: string } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  // A reported or junked mail never loads pictures by itself.
  const images = once || (trusted && mail.folder !== "junk");
  const made = useMemo(() => (content.html ? clean(content.html, images) : null), [content.html, images]);
  useEffect(() => {
    if (!made) return;
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    // Mail is designed for white paper. It takes the theme's colours unless its own are asked for.
    const paper = own ? ".paper{background:#fff;color:#1c1c1e;padding:16px;border-radius:10px}a{color:#1a5fd0}" : ".paper{color:var(--foreground)}.paper *:not(img){color:inherit!important;background-color:transparent!important;background-image:none!important;border-color:var(--line)!important;box-shadow:none!important;text-shadow:none!important}.paper a,.paper a *{color:var(--accent)!important}";
    root.innerHTML = `<style>:host{display:block}${paper}.paper{font:14px/1.6 -apple-system,sans-serif;overflow:auto}img{max-width:100%;height:auto}blockquote{margin:8px 0;padding:0 0 0 12px;border-left:2px solid #8886;opacity:.8}summary{display:inline-block;margin:8px 0;padding:0 10px;border-radius:6px;background:#8883;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}</style><div class="paper">${made.html}</div>`;
    // Earlier messages quoted under a reply stay folded until asked for.
    for (const quote of root.querySelectorAll(".paper blockquote")) {
      if (quote.parentElement?.closest("blockquote, details")) continue;
      const fold = document.createElement("details"), label = document.createElement("summary");
      label.textContent = "••• Show earlier messages";
      quote.replaceWith(fold);
      fold.append(label, quote);
    }
    const click = (e: Event) => {
      const link = (e.target as Element).closest?.("a[href], area[href]");
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute("href")!, why = doubt(href, link.textContent ?? "");
      if (why) setAsking({ href, why });
      else openLink(href);
    };
    root.addEventListener("click", click);
    root.addEventListener("auxclick", click);
    return () => { root.removeEventListener("click", click); root.removeEventListener("auxclick", click); };
  }, [made, own]);

  return (
    <>
      {made && made.blocked > 0 && !images && (
        <div className="banner">
          <span>Pictures from outside are blocked, so the sender cannot see that you opened this.</span>
          <button className="chip" onClick={() => setOnce(true)}>Load once</button>
          {trust && mail.folder !== "junk" && <button className="chip" onClick={trust}>Always for this sender</button>}
        </div>
      )}
      {asking && (
        <div className="banner danger" role="alertdialog">
          <span><b>Check this link.</b> {asking.why}<br /><code>{destination(asking.href)?.href ?? asking.href}</code></span>
          <button className="chip" autoFocus onClick={() => setAsking(null)}>Don’t open</button>
          <button className="chip" onClick={() => { openLink(asking.href); setAsking(null); }}>Open anyway</button>
        </div>
      )}
      {/* The clip sits outside the mail's style scope, where its CSS cannot reach. */}
      {made ? <div className="body html"><div ref={host} /></div> : <div className="body">{content.text}</div>}
    </>
  );
}
