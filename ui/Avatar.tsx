export function Avatar({ name }: { name: string }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = name.split(/[\s.@]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return <span className="avatar" aria-hidden="true" style={{ background: `oklch(0.62 0.11 ${hue})` }}>{initials}</span>;
}
