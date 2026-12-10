import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useTheme, type ThemePreference } from "../../lib/theme";
import { cn } from "../../lib/utils";
import { MenuItem, MenuPanel, useMenu } from "../ui/menu";

const options: Array<{ value: ThemePreference; labelKey: string; icon: LucideIcon }> = [
  { value: "light", labelKey: "common.themeLight", icon: Sun },
  { value: "dark", labelKey: "common.themeDark", icon: Moon },
  { value: "system", labelKey: "common.themeSystem", icon: Monitor },
];

export function ThemeToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const { open, toggle, close, rootRef, triggerRef } = useMenu();
  const currentOption = options.find((option) => option.value === preference) ?? options[2]!;
  const CurrentIcon = currentOption.icon;
  const label = `${t("common.theme")}: ${t(currentOption.labelKey)}`;

  function choose(value: ThemePreference) {
    setPreference(value);
    close();
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex h-10 w-10 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:h-9 lg:w-9",
          open && "bg-accent"
        )}
      >
        <CurrentIcon className="h-4 w-4" aria-hidden="true" />
      </button>
      {open ? (
        <MenuPanel className="w-44">
          {options.map(({ value, labelKey, icon: Icon }) => (
            <MenuItem
              key={value}
              icon={Icon}
              radio
              selected={preference === value}
              onSelect={() => choose(value)}
            >
              {t(labelKey)}
            </MenuItem>
          ))}
        </MenuPanel>
      ) : null}
    </div>
  );
}
