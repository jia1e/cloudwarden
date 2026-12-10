import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

const widths = {
  default: "max-w-[960px]",
  account: "max-w-[800px]",
  form: "max-w-[720px]",
  appearance: "max-w-[640px]",
  narrow: "max-w-[560px]",
  auth: "max-w-[420px]",
} as const;

export type PageWidth = keyof typeof widths;

export function PageContainer({
  children,
  width = "default",
  className,
}: {
  children: ReactNode;
  width?: PageWidth;
  className?: string;
}) {
  return <div className={cn("mx-auto w-full", widths[width], className)}>{children}</div>;
}

export function PageSection({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("space-y-6", className)}>{children}</div>;
}
