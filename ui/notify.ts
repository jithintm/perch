import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** What a system notification is about, so a click on it can be acted on. `join` adds a Join button. */
export interface About { kind: "mail" | "inbox" | "meeting" | "follow"; key: string; join?: string; code?: string; link?: string }

/** A system notification. In a plain browser there is none, and the in-app notice stands alone. */
export async function notify(title: string, body: string, about: About, subtitle = ""): Promise<void> {
  if (isTauri()) await invoke("notice_show", { title, subtitle, body, about });
}

/** Calls back for each notification clicked, including the one that launched the app. */
export function onNoticeClick(run: (about: About) => void): () => void {
  if (!isTauri()) return () => {};
  const take = () => void invoke<About | null>("notice_take").then((about) => about && run(about));
  const stop = listen("notice", take);
  void stop.then(take);
  return () => void stop.then((off) => off());
}
