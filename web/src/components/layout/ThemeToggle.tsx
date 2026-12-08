import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme, type ThemePreference } from "../../lib/theme";
import { Button } from "../ui/button";

const order: ThemePreference[] = ["light", "dark", "system"];
const labels = { light: "themeLight", dark: "themeDark", system: "themeSystem" } as const;

export function ThemeToggle() {
  const { t } = useTranslation();
  const { preference, setPreference } = useTheme();
  const next = order[(order.indexOf(preference) + 1) % order.length];
  const Icon = preference === "light" ? Sun : preference === "dark" ? Moon : Monitor;
  const label = `${t("common.theme")}: ${t(`common.${labels[preference]}`)}`;

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => setPreference(next)}
      aria-label={label}
      title={label}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}
