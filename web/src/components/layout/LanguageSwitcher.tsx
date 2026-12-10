import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Languages } from "lucide-react";
import { supportedLanguages } from "../../lib/i18n";
import { cn } from "../../lib/utils";
import { MenuItem, MenuPanel, useMenu } from "../ui/menu";

const languageOptions = [
  { value: "zh-CN", label: "中文" },
  { value: "en-US", label: "English" },
] as const;

export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n, t } = useTranslation();
  const { open, toggle, close, rootRef, triggerRef } = useMenu();
  const current = supportedLanguages.includes(i18n.language as never) ? i18n.language : "zh-CN";
  const currentLabel = languageOptions.find((option) => option.value === current)?.label ?? "中文";

  useEffect(() => {
    document.documentElement.lang = current;
  }, [current]);

  function choose(value: string) {
    close();
    void i18n.changeLanguage(value);
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("common.language")}
        className={cn(
          "inline-flex h-10 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:h-9",
          open && "bg-accent"
        )}
      >
        <Languages className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="hidden lg:inline">{currentLabel}</span>
        <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground lg:block" aria-hidden="true" />
      </button>
      {open ? (
        <MenuPanel className="w-52">
          {languageOptions.map((option) => (
            <MenuItem
              key={option.value}
              radio
              selected={option.value === current}
              onSelect={() => choose(option.value)}
            >
              <span lang={option.value}>{option.label}</span>
            </MenuItem>
          ))}
        </MenuPanel>
      ) : null}
    </div>
  );
}
