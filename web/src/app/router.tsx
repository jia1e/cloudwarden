import { Navigate, Route, Routes } from "react-router-dom";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { FinishSignupPage } from "../features/auth/pages/FinishSignupPage";
import { SignupPage } from "../features/auth/pages/SignupPage";
import { VerifyEmailPage } from "../features/auth/pages/VerifyEmailPage";
import { DeleteRecoverPage } from "../features/auth/pages/DeleteRecoverPage";
import { RecoverTwoFactorPage } from "../features/auth/pages/RecoverTwoFactorPage";
import { NotFoundPage, PlaceholderPage } from "../features/public/pages/PlaceholderPage";
import { SendAccessPage } from "../features/sends/pages/SendAccessPage";
import { EmergencyAccessPage } from "../features/emergency/pages/EmergencyAccessPage";
import { AcceptEmergencyPage } from "../features/emergency/pages/AcceptEmergencyPage";
import { AccountPage } from "../features/settings/pages/AccountPage";
import { PasswordPage } from "../features/settings/pages/PasswordPage";
import { KeysPage } from "../features/settings/pages/KeysPage";
import { TwoFactorPage } from "../features/settings/pages/TwoFactorPage";
import { DevicesPage } from "../features/settings/pages/DevicesPage";
import { ApiKeyPage } from "../features/settings/pages/ApiKeyPage";
import { AppearancePage } from "../features/settings/pages/AppearancePage";
import { ConsoleLayout } from "../components/layout/ConsoleLayout";
import { SecurityLayout } from "../components/layout/SecurityLayout";
import { AnonymousRoute, ProtectedRoute } from "./guards";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<AnonymousRoute><LoginPage /></AnonymousRoute>} />
      <Route path="/two-factor" element={<AnonymousRoute><LoginPage /></AnonymousRoute>} />
      <Route path="/signup" element={<AnonymousRoute><SignupPage /></AnonymousRoute>} />
      <Route path="/finish-signup" element={<FinishSignupPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/signup-link-expired" element={<PlaceholderPage titleKey="public.expiredTitle" />} />
      <Route path="/password-hint" element={<PlaceholderPage titleKey="public.hintTitle" />} />
      <Route path="/recover-2fa" element={<RecoverTwoFactorPage />} />
      <Route path="/recover-delete" element={<DeleteRecoverPage />} />
      <Route path="/verify-recover-delete" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/accept-emergency" element={<AcceptEmergencyPage />} />
      <Route path="/send/:sendId/:key" element={<SendAccessPage />} />
      <Route path="/send/:sendId" element={<SendAccessPage />} />
      <Route path="/login-with-device" element={<PlaceholderPage titleKey="public.loginTitle" />} />

      <Route element={<ProtectedRoute><ConsoleLayout /></ProtectedRoute>}>
        <Route path="/settings" element={<Navigate to="/settings/account" replace />} />
        <Route path="/settings/account" element={<AccountPage />} />

        <Route path="/settings/security" element={<SecurityLayout />}>
          <Route index element={<Navigate to="password" replace />} />
          <Route path="password" element={<PasswordPage />} />
          <Route path="two-factor" element={<TwoFactorPage />} />
          <Route path="devices" element={<DevicesPage />} />
          <Route path="keys" element={<KeysPage />} />
          <Route path="api-key" element={<ApiKeyPage />} />
        </Route>

        <Route path="/settings/appearance" element={<AppearancePage />} />
        <Route path="/settings/emergency-access" element={<EmergencyAccessPage />} />
        <Route path="/settings/emergency-access/:id" element={<EmergencyAccessPage />} />

        {/* 旧路由兼容 */}
        <Route path="/settings/security/device-management" element={<Navigate to="/settings/security/devices" replace />} />
        <Route path="/settings/security/kdf" element={<Navigate to="/settings/security/keys" replace />} />
        <Route path="/settings/security/security-keys" element={<Navigate to="/settings/security/keys" replace />} />
        <Route path="/settings/security/session-timeout" element={<Navigate to="/settings/security/password" replace />} />
        <Route path="/settings/api-key" element={<Navigate to="/settings/security/api-key" replace />} />
        <Route path="/settings/danger" element={<Navigate to="/settings/account" replace />} />
        <Route path="/sends" element={<Navigate to="/settings/account" replace />} />
        <Route path="/sends/:id" element={<Navigate to="/settings/account" replace />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
