import { Palette, ShieldCheck, Siren, UserRound } from "lucide-react";

export const primaryNav = [
  { to: "/settings/account", labelKey: "nav.account", icon: UserRound },
  { to: "/settings/security", labelKey: "nav.security", icon: ShieldCheck },
  { to: "/settings/appearance", labelKey: "nav.appearance", icon: Palette },
  { to: "/settings/emergency-access", labelKey: "nav.emergency", icon: Siren },
] as const;

export const securityNav = [
  { to: "/settings/security/password", labelKey: "settings.passwordTitle" },
  { to: "/settings/security/two-factor", labelKey: "settings.twoFactorTitle" },
  { to: "/settings/security/devices", labelKey: "settings.devicesTitle" },
  { to: "/settings/security/keys", labelKey: "settings.keysTitle" },
  { to: "/settings/security/api-key", labelKey: "settings.apiKeyTitle" },
] as const;
