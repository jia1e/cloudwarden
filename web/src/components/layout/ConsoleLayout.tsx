import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LogOut, Menu, X } from "lucide-react";
import { useAuth } from "../../lib/auth/AuthProvider";
import { cn } from "../../lib/utils";
import { Avatar } from "../common/Avatar";
import { AccountMenu } from "./AccountMenu";
import { Brand } from "./Brand";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ThemeToggle } from "./ThemeToggle";
import { primaryNav } from "./nav";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "relative flex h-16 items-center px-3 text-sm transition-colors",
    "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full",
    isActive
      ? "font-medium text-foreground after:bg-primary"
      : "text-muted-foreground after:bg-transparent hover:text-foreground"
  );

export function ConsoleLayout() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const profile = auth.profile;

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const firstLink = panelRef.current?.querySelector<HTMLElement>("a[data-mobile-nav]");
    firstLink?.focus();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  function logout() {
    setMenuOpen(false);
    auth.logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="min-h-dvh bg-muted/20">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:shadow-lg"
      >
        {t("common.skipToContent")}
      </a>

      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-3 px-4 sm:px-6 lg:h-16 lg:px-8">
          <Link
            to="/settings/account"
            className="flex shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            aria-label={t("brand.name")}
          >
            <Brand />
          </Link>

          <nav className="ml-3 hidden items-center gap-1 lg:flex" aria-label={t("brand.name")}>
            {primaryNav.map(({ to, labelKey }) => (
              <NavLink key={to} to={to} className={navLinkClass}>
                {t(labelKey)}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
            <LanguageSwitcher />
            <ThemeToggle />
            <div className="mx-1 hidden h-5 w-px bg-border lg:block" aria-hidden="true" />
            <AccountMenu />
            <button
              ref={triggerRef}
              type="button"
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:hidden"
              onClick={() => setMenuOpen((value) => !value)}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              aria-label={menuOpen ? t("common.closeMenu") : t("common.openMenu")}
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </header>

      {menuOpen ? (
        <div
          id="mobile-nav"
          ref={panelRef}
          className="fixed inset-x-0 top-14 z-30 max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-b bg-background shadow-xl lg:hidden"
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
              setMenuOpen(false);
            }
          }}
        >
          <div className="mx-auto w-full max-w-[1120px] px-4 py-2 sm:px-6">
            <nav className="flex flex-col" aria-label={t("brand.name")}>
              {primaryNav.map(({ to, labelKey, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  data-mobile-nav
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      "flex min-h-12 items-center gap-3 rounded-md px-3 text-sm transition-colors",
                      isActive
                        ? "border-l-4 border-primary bg-secondary font-medium text-foreground"
                        : "border-l-4 border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                    )
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {t(labelKey)}
                </NavLink>
              ))}
            </nav>

            <div className="mt-3 border-t pt-3">
              {profile ? (
                <div className="flex items-center gap-3 px-3 py-2">
                  <Avatar name={profile.name} email={profile.email} color={profile.avatarColor} size="md" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{profile.name || profile.email}</p>
                    <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                  </div>
                </div>
              ) : null}
              <button
                type="button"
                onClick={logout}
                className="mt-1 flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-sm text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                {t("nav.logout")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <main
        id="main-content"
        className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
      >
        <Outlet />
      </main>
    </div>
  );
}
