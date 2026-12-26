/** A question asked in a dialog before something is done. Esc and clicking outside say no. */
export interface Question { title: string; body?: string; action: string; /** Cannot be taken back: Enter must not do it by accident. */ final?: boolean }

export function confirm({ title, body, action, final }: Question): Promise<boolean> {
  if (document.querySelector("dialog.confirm")) return Promise.resolve(false);
  const box = document.createElement("dialog");
  box.className = "panel confirm";
  box.setAttribute("role", "alertdialog");
  const add = (tag: string, text: string, to: HTMLElement) => to.appendChild(Object.assign(document.createElement(tag), { textContent: text }));
  const inner = add("div", "", box);
  add("b", title, inner);
  if (body) add("p", body, inner);
  const row = add("footer", "", inner);
  const no = add("button", "Cancel", row) as HTMLButtonElement, yes = add("button", action, row) as HTMLButtonElement;
  no.type = yes.type = "button";
  no.className = "chip";
  yes.className = final ? "chip primary danger" : "chip primary";
  return new Promise((answer) => {
    const done = (ok: boolean) => { box.close(); box.remove(); answer(ok); };
    no.onclick = () => done(false);
    yes.onclick = () => done(true);
    box.onclick = (e) => { if (e.target === box) done(false); };
    box.oncancel = (e) => { e.preventDefault(); done(false); };
    // Keys pressed here are not for the mail behind it.
    box.onkeydown = (e) => e.stopPropagation();
    document.body.appendChild(box);
    box.showModal();
    (final ? no : yes).focus();
  });
}
