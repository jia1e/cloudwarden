import { NavLink, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { PageContainer } from "../common/PageContainer";
import { PageHeader } from "../common/PageHeader";
import { securityNav } from "./nav";

export function SecurityTabs() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("settings.security")} className="flex flex-wrap gap-1 rounded-2xl bg-muted/50 p-1">
      {securityNav.map(({ to, labelKey }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            cn(
              "inline-flex min-h-10 items-center rounded-xl px-3 text-sm transition-colors",
              isActive
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
            )
          }
        >
          {t(labelKey)}
        </NavLink>
      ))}
    </nav>
  );
}

export function SecurityLayout() {
  const { t } = useTranslation();
  return (
    <PageContainer width="form">
      <PageHeader title={t("settings.security")} description={t("settings.securityDescription")} />
      <SecurityTabs />
      <div className="mt-6">
        <Outlet />
      </div>
    </PageContainer>
  );
}
