import { useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LogOut } from "lucide-react";
import { KeyRound, Menu, ShieldCheck, Send, Siren, SlidersHorizontal, X } from "lucide-react";
import { Brand } from "./Brand";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ThemeToggle } from "./ThemeToggle";
import { cn } from "../../lib/utils";
import { useAuth } from "../../lib/auth/AuthProvider";

const navItems = [
  { to: "/settings/account", labelKey: "nav.account", icon: KeyRound },
  { to: "/settings/security/password", labelKey: "nav.security", icon: ShieldCheck },
  { to: "/sends", labelKey: "nav.sends", icon: Send },
  { to: "/settings/emergency-access", labelKey: "nav.emergency", icon: Siren },
  { to: "/settings/appearance", labelKey: "nav.appearance", icon: SlidersHorizontal },
];

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <nav className="flex flex-col gap-1" aria-label={t("brand.name")}>
      {navItems.map(({ to, labelKey, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
              isActive ? "bg-secondary font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )
          }
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
          {t(labelKey)}
        </NavLink>
      ))}
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  function logout() {
    auth.logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="min-h-screen bg-muted/20">
      <header className="sticky top-0 z-20 border-b bg-background">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <Link to="/settings/account" className="flex items-center" aria-label={t("brand.name")}>
            <Brand />
          </Link>
          <div className="hidden items-center gap-1 md:flex">
            <LanguageSwitcher />
            <ThemeToggle />
            <button type="button" onClick={logout} className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent" aria-label={t("nav.logout")} title={t("nav.logout")}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent md:hidden"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-label={open ? t("common.closeMenu") : t("common.openMenu")}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl gap-8 px-4 py-8">
        <aside className="hidden w-56 shrink-0 md:block">
          <NavItems />
        </aside>

        {open ? (
          <div className="fixed inset-x-0 top-16 z-30 border-b bg-background p-4 shadow-sm md:hidden">
            <NavItems onNavigate={() => setOpen(false)} />
            <div className="mt-4 flex items-center gap-2 border-t pt-4">
              <LanguageSwitcher />
              <ThemeToggle />
              <button type="button" onClick={logout} className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-accent" aria-label={t("nav.logout")}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
