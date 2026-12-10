import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils";

export const menuItemClass =
  "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50";

/**
 * 顶栏弹层共用的开关/关闭逻辑：点击外部、Esc、路由变化都会关闭。
 * 不引入第三方依赖，保持与现有轻量 UI 组件一致。
 */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return {
    open,
    setOpen,
    toggle: () => setOpen((value) => !value),
    close: () => setOpen(false),
    rootRef,
    triggerRef,
  };
}

function focusableItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')
  ).filter((item) => !item.hasAttribute("disabled"));
}

function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  const items = focusableItems(event.currentTarget);
  if (items.length === 0) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    items[(index + 1 + items.length) % items.length]?.focus();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    items[(index - 1 + items.length) % items.length]?.focus();
  } else if (event.key === "Home") {
    event.preventDefault();
    items[0]?.focus();
  } else if (event.key === "End") {
    event.preventDefault();
    items[items.length - 1]?.focus();
  }
}

export function MenuPanel({
  children,
  className,
  align = "end",
}: {
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const first = panelRef.current ? focusableItems(panelRef.current)[0] : null;
    first?.focus();
  }, []);

  return (
    <div
      ref={panelRef}
      role="menu"
      onKeyDown={onPanelKeyDown}
      className={cn(
        "absolute top-[calc(100%+6px)] z-50 min-w-[12rem] rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg",
        align === "end" ? "right-0" : "left-0",
        className
      )}
    >
      {children}
    </div>
  );
}

export function MenuItem({
  icon: Icon,
  children,
  onSelect,
  danger = false,
  radio = false,
  selected = false,
  disabled = false,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  radio?: boolean;
  selected?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role={radio ? "menuitemradio" : "menuitem"}
      aria-checked={radio ? selected : undefined}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        menuItemClass,
        danger && "text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10"
      )}
    >
      {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {radio && selected ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
    </button>
  );
}

export function MenuLink({
  to,
  children,
  icon: Icon,
  onClick,
}: {
  to: string;
  children: ReactNode;
  icon?: LucideIcon;
  onClick?: () => void;
}) {
  return (
    <Link role="menuitem" to={to} onClick={onClick} className={menuItemClass}>
      {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </Link>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border" />;
}
