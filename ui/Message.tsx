import { Attachment01Icon, Download04Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "./Avatar";
import { Body, openLink } from "./Body";
import { codeIn, linkIn } from "./codes";
import { InviteCard } from "./Invite";
import { attachments, inMemory, LIVE, previewAttached, saveAttached, type Attached } from "./account";
import { content as readContent } from "./db";
import type { Content, Mail } from "./mail";
import { external, risky, warnings } from "./safe";

/** One mail of a conversation: a line when closed, everything when open. The body is read only when opened. */
export function Message({ mail, expanded, toggle, trusted, trust, own, onMenu, children }: { mail: Mail; expanded: boolean; toggle?: () => void; trusted: boolean; trust: () => void; own?: boolean; onMenu?: (e: React.MouseEvent) => void; children?: React.ReactNode }) {
  const [body, setBody] = useState<Content | null>(null);
  useEffect(() => {
    let live = true;
    // A moment's wait before asking the server, so that holding J does not fetch every mail passed.
    const t = expanded ? setTimeout(() => void readContent(mail.id).then((c) => live && setBody(c)), LIVE && !inMemory(mail.id) ? 80 : 0) : undefined;
    return () => { live = false; clearTimeout(t); };
  }, [mail.id, mail.preview, expanded]);
  // A connected account is told only that there are files: their names are asked for when the mail is opened.
  const [files, setFiles] = useState<Attached[]>([]);
  const [saved, setSaved] = useState("");
  useEffect(() => {
    let live = true;
    setFiles([]); setSaved("");
    if (LIVE && expanded && mail.files.length) void attachments(mail.id).then((found) => live && setFiles(found), () => live && setSaved("Could not list the attachments."));
    return () => { live = false; };
  }, [mail.id, expanded]);
  const warns = expanded && mail.folder !== "sent" ? warnings(mail) : [];
  const [copied, setCopied] = useState(false);
  const read = expanded && body?.id === mail.id && mail.folder !== "sent" ? body : null;
  const code = useMemo(() => read && codeIn(mail.subject, read.text), [read]);
  // A link is offered only for mail that nothing is wrong with, and always with where it goes.
  const signIn = useMemo(() => read?.html && !warns.length && mail.folder !== "junk" ? linkIn(mail.subject, read.html) : undefined, [read, warns.length]);
  return (
    <section className={expanded ? "card open" : "card"} onContextMenu={(e) => { if (!(e.target as Element).closest(".body, input, textarea")) onMenu?.(e); }}>
      <button className="who" aria-expanded={expanded} disabled={!toggle} onClick={toggle}>
        <Avatar name={mail.from} />
        <span><b>{mail.from}</b>{expanded ? <small>&lt;{mail.email}&gt; to {mail.to.join(", ")}{mail.cc.length > 0 && ` · cc ${mail.cc.join(", ")}`}</small> : <small>{mail.preview}</small>}</span>
        <time>{new Date(mail.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time>
      </button>
      {expanded && (
        <>
          {warns.length > 0 && <div className="banner danger"><span><b>Be careful with this one.</b><br />{warns.map((w) => <span key={w}>{w}<br /></span>)}</span></div>}
          {external(mail.email) && <div className="banner"><span>This came from outside your company.</span></div>}
          {children}
          {(code || signIn) && <div className="banner signin">
            <span>{code ? <>Sign-in code <b>{code}</b></> : <>Sign-in link to <b>{signIn!.host}</b></>}</span>
            {code && <button className="chip primary" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy code"}</button>}
            {signIn && <button className="chip" title={signIn.url} onClick={() => openLink(signIn.url)}>{code ? `Open link to ${signIn.host}` : "Open link"}</button>}
          </div>}
          {LIVE && files.length > 0 && <div className="files">{files.map((f) => { const save = () => void saveAttached(mail.id, f.Id).then((name) => setSaved(`Saved ${name} to Downloads`), (error) => setSaved(String(error))); return <span key={f.Id} className="file-pair"><button className={risky(f.Name) ? "file risky" : "file"} title={risky(f.Name) ? "This kind of file can run code. It is saved to Downloads and not opened." : "Preview"} onClick={() => (risky(f.Name) ? save() : void previewAttached(mail.id, f.Id).catch((error) => setSaved(String(error))))}><HugeiconsIcon icon={Attachment01Icon} size={14} /> {f.Name}</button><button className="file" title="Save to Downloads" aria-label={`Save ${f.Name}`} onClick={save}><HugeiconsIcon icon={Download04Icon} size={14} /></button></span>; })}</div>}
          {saved && <p className="hint-quiet">{saved}</p>}
          {!LIVE && mail.files.length > 0 && <div className="files">{mail.files.map((f) => <span key={f} className={risky(f) ? "file risky" : "file"} title={risky(f) ? "This kind of file can run code" : "Downloads once connected"}><HugeiconsIcon icon={Attachment01Icon} size={14} /> {f}</span>)}</div>}
          {LIVE && body?.id === mail.id && body.eventId && <InviteCard key={body.eventId} eventId={body.eventId} />}
          {body?.id === mail.id && <Body key={mail.id} mail={mail} content={body} trusted={trusted} trust={trust} own={own} />}
        </>
      )}
    </section>
  );
}
