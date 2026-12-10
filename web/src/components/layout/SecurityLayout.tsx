import { NavLink, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { PageContainer } from "../common/PageContainer";
import { PageHeader } from "../common/PageHeader";
import { securityNav } from "./nav";

export function SecurityTabs() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("settings.security")} className="border-b">
      <div className="hidden gap-6 md:flex">
        {securityNav.map(({ to, labelKey }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                "relative -mb-px whitespace-nowrap border-b-2 px-0.5 py-3 text-sm transition-colors",
                isActive
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )
            }
          >
            {t(labelKey)}
          </NavLink>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 py-3 md:hidden">
        {securityNav.map(({ to, labelKey }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                "inline-flex min-h-10 items-center rounded-full border px-3 text-[13px] transition-colors",
                isActive
                  ? "border-primary/30 bg-primary/10 font-medium text-primary"
                  : "border-input text-muted-foreground hover:bg-accent hover:text-foreground"
              )
            }
          >
            {t(labelKey)}
          </NavLink>
        ))}
      </div>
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
