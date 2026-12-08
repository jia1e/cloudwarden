import { Navigate, Route, Routes } from "react-router-dom";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { NotFoundPage, PlaceholderPage } from "../features/public/pages/PlaceholderPage";
import { SendsPage, SettingsPage } from "../features/settings/pages/SettingsPage";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/two-factor" element={<PlaceholderPage titleKey="public.loginTitle" />} />
      <Route path="/finish-signup" element={<PlaceholderPage titleKey="public.finishTitle" />} />
      <Route path="/verify-email" element={<PlaceholderPage titleKey="public.verifyTitle" />} />
      <Route path="/signup-link-expired" element={<PlaceholderPage titleKey="public.expiredTitle" />} />
      <Route path="/password-hint" element={<PlaceholderPage titleKey="public.hintTitle" />} />
      <Route path="/recover-2fa" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/recover-delete" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/verify-recover-delete" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/accept-emergency" element={<PlaceholderPage titleKey="public.emergencyTitle" />} />
      <Route path="/send/:sendId/:key" element={<PlaceholderPage titleKey="public.sendTitle" />} />
      <Route path="/send/:sendId" element={<PlaceholderPage titleKey="public.sendTitle" />} />
      <Route path="/login-with-device" element={<PlaceholderPage titleKey="public.loginTitle" />} />

      <Route path="/settings" element={<Navigate to="/settings/account" replace />} />
      <Route path="/settings/account" element={<SettingsPage titleKey="settings.account" descriptionKey="settings.accountDescription" />} />
      <Route path="/settings/security" element={<Navigate to="/settings/security/session-timeout" replace />} />
      <Route
        path="/settings/security/password"
        element={<SettingsPage titleKey="settings.security" descriptionKey="settings.securityDescription" />}
      />
      <Route
        path="/settings/security/two-factor"
        element={<SettingsPage titleKey="settings.security" descriptionKey="settings.securityDescription" />}
      />
      <Route
        path="/settings/security/device-management"
        element={<SettingsPage titleKey="settings.security" descriptionKey="settings.securityDescription" />}
      />
      <Route
        path="/settings/security/session-timeout"
        element={<SettingsPage titleKey="settings.security" descriptionKey="settings.securityDescription" />}
      />
      <Route
        path="/settings/security/security-keys"
        element={<SettingsPage titleKey="settings.security" descriptionKey="settings.securityDescription" />}
      />
      <Route path="/settings/appearance" element={<SettingsPage titleKey="settings.appearance" descriptionKey="settings.appearanceDescription" />} />
      <Route path="/settings/emergency-access" element={<SettingsPage titleKey="settings.emergency" descriptionKey="settings.emergencyDescription" />} />
      <Route path="/settings/emergency-access/:id" element={<SettingsPage titleKey="settings.emergency" descriptionKey="settings.emergencyDescription" />} />
      <Route path="/sends" element={<SendsPage />} />
      <Route path="/sends/:id" element={<SendsPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
