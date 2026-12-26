/* Two fingers across a row: right archives, left deletes. Nothing happens until the fingers and their glide have stopped. */
export const FAR = 90, REST = 180;

export interface Swipe { axis?: "x" | "y"; offset: number; last: number }
export const still = (): Swipe => ({ offset: 0, last: 0 });

/** One wheel event. The first movement decides whether this gesture scrolls the list or moves the row. */
export function feed(s: Swipe, dx: number, dy: number, now: number): Swipe {
  const fresh = now - s.last > REST;
  const axis = (fresh ? undefined : s.axis) ?? (Math.abs(dx) > Math.abs(dy) * 1.5 && Math.abs(dx) > 2 ? "x" : Math.abs(dy) > 0 ? "y" : undefined);
  const from = fresh ? 0 : s.offset;
  // With natural scrolling the content follows the fingers, against the wheel's sign.
  return { axis, offset: axis === "x" ? Math.max(-150, Math.min(150, from - dx)) : 0, last: now };
}
export const meant = (s: Swipe): "archive" | "deleted" | undefined => (s.offset >= FAR ? "archive" : s.offset <= -FAR ? "deleted" : undefined);
