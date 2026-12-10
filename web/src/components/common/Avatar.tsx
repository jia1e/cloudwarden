import { cn } from "../../lib/utils";

const sizes = {
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-16 w-16 text-xl",
  xl: "h-[72px] w-[72px] text-2xl",
} as const;

export type AvatarSize = keyof typeof sizes;

function initials(name: string | null | undefined, email: string): string {
  const trimmed = (name ?? "").trim();
  const source = trimmed.length > 0 ? trimmed : email.split("@")[0] ?? "?";
  if (/[\u3400-\u9fff]/u.test(source)) {
    return source.slice(0, 1);
  }
  const parts = source.split(/[\s._-]+/u).filter(Boolean);
  const letters = [parts[0]?.[0], parts[1]?.[0]].filter(Boolean).join("");
  return (letters || source.slice(0, 2)).toUpperCase();
}

function readableForeground(hex: string): string {
  const normalized = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/u.test(normalized)) return "#ffffff";
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  // 相对亮度足够亮时用深色文字，避免白字对比不足。
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#0f172a" : "#ffffff";
}

export function Avatar({
  name,
  email,
  color,
  size = "md",
  className,
}: {
  name?: string | null;
  email: string;
  color?: string | null;
  size?: AvatarSize;
  className?: string;
}) {
  const background = color && /^#[0-9a-fA-F]{6}$/u.test(color) ? color : "#2563eb";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold uppercase leading-none",
        sizes[size],
        className
      )}
      style={{ backgroundColor: background, color: readableForeground(background) }}
    >
      {initials(name, email)}
    </span>
  );
}
