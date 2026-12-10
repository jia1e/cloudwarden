import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, LogOut, Palette, UserRound } from "lucide-react";
import { useAuth } from "../../lib/auth/AuthProvider";
import { Avatar } from "../common/Avatar";
import { cn } from "../../lib/utils";
import { MenuItem, MenuLink, MenuPanel, MenuSeparator, useMenu } from "../ui/menu";

export function AccountMenu() {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const { open, toggle, close, rootRef, triggerRef } = useMenu();
  const profile = auth.profile;

  if (!profile) return null;

  function logout() {
    close();
    auth.logout();
    navigate("/login", { replace: true });
  }

  return (
    <div ref={rootRef} className="relative hidden lg:block">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("nav.account")}
        className={cn(
          "flex h-9 items-center gap-2 rounded-md px-1.5 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          open && "bg-accent"
        )}
      >
        <Avatar name={profile.name} email={profile.email} color={profile.avatarColor} size="sm" />
        <span className="hidden max-w-[120px] truncate xl:inline">{profile.name || profile.email}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </button>
      {open ? (
        <MenuPanel className="w-56">
          <div className="flex items-center gap-3 px-3 py-2">
            <Avatar name={profile.name} email={profile.email} color={profile.avatarColor} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{profile.name || profile.email}</p>
              <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
            </div>
          </div>
          <MenuSeparator />
          <MenuLink to="/settings/account" icon={UserRound} onClick={close}>
            {t("nav.account")}
          </MenuLink>
          <MenuLink to="/settings/appearance" icon={Palette} onClick={close}>
            {t("nav.appearance")}
          </MenuLink>
          <MenuSeparator />
          <MenuItem icon={LogOut} danger onSelect={logout}>
            {t("nav.logout")}
          </MenuItem>
        </MenuPanel>
      ) : null}
    </div>
  );
}
