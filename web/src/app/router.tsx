import { Navigate, Route, Routes } from "react-router-dom";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { FinishSignupPage } from "../features/auth/pages/FinishSignupPage";
import { VerifyEmailPage } from "../features/auth/pages/VerifyEmailPage";
import { RecoverTwoFactorPage } from "../features/auth/pages/RecoverTwoFactorPage";
import { NotFoundPage, PlaceholderPage } from "../features/public/pages/PlaceholderPage";
import { SendsPage } from "../features/sends/pages/SendsPage";
import { SendAccessPage } from "../features/sends/pages/SendAccessPage";
import { EmergencyAccessPage } from "../features/emergency/pages/EmergencyAccessPage";
import { AcceptEmergencyPage } from "../features/emergency/pages/AcceptEmergencyPage";
import { AccountPage } from "../features/settings/pages/AccountPage";
import { PasswordPage } from "../features/settings/pages/PasswordPage";
import { KdfPage } from "../features/settings/pages/KdfPage";
import { TwoFactorPage } from "../features/settings/pages/TwoFactorPage";
import { DevicesPage } from "../features/settings/pages/DevicesPage";
import { ApiKeyPage } from "../features/settings/pages/ApiKeyPage";
import { DangerPage } from "../features/settings/pages/DangerPage";
import { AppearancePage } from "../features/settings/pages/AppearancePage";
import { AnonymousRoute, ProtectedRoute } from "./guards";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<AnonymousRoute><LoginPage /></AnonymousRoute>} />
      <Route path="/two-factor" element={<AnonymousRoute><LoginPage /></AnonymousRoute>} />
      <Route path="/finish-signup" element={<FinishSignupPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/signup-link-expired" element={<PlaceholderPage titleKey="public.expiredTitle" />} />
      <Route path="/password-hint" element={<PlaceholderPage titleKey="public.hintTitle" />} />
      <Route path="/recover-2fa" element={<RecoverTwoFactorPage />} />
      <Route path="/recover-delete" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/verify-recover-delete" element={<PlaceholderPage titleKey="public.recoverTitle" />} />
      <Route path="/accept-emergency" element={<AcceptEmergencyPage />} />
      <Route path="/send/:sendId/:key" element={<SendAccessPage />} />
      <Route path="/send/:sendId" element={<SendAccessPage />} />
      <Route path="/login-with-device" element={<PlaceholderPage titleKey="public.loginTitle" />} />

      <Route path="/settings" element={<Navigate to="/settings/account" replace />} />
      <Route path="/settings/account" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
      <Route path="/settings/security" element={<Navigate to="/settings/security/session-timeout" replace />} />
      <Route path="/settings/security/password" element={<ProtectedRoute><PasswordPage /></ProtectedRoute>} />
      <Route path="/settings/security/kdf" element={<ProtectedRoute><KdfPage /></ProtectedRoute>} />
      <Route path="/settings/security/two-factor" element={<ProtectedRoute><TwoFactorPage /></ProtectedRoute>} />
      <Route path="/settings/security/device-management" element={<ProtectedRoute><DevicesPage /></ProtectedRoute>} />
      <Route path="/settings/security/session-timeout" element={<PlaceholderPage titleKey="settings.security" />} />
      <Route path="/settings/security/security-keys" element={<PlaceholderPage titleKey="settings.security" />} />
      <Route path="/settings/api-key" element={<ProtectedRoute><ApiKeyPage /></ProtectedRoute>} />
      <Route path="/settings/danger" element={<ProtectedRoute><DangerPage /></ProtectedRoute>} />
      <Route path="/settings/appearance" element={<ProtectedRoute><AppearancePage /></ProtectedRoute>} />
      <Route path="/settings/emergency-access" element={<ProtectedRoute><EmergencyAccessPage /></ProtectedRoute>} />
      <Route path="/settings/emergency-access/:id" element={<ProtectedRoute><EmergencyAccessPage /></ProtectedRoute>} />
      <Route path="/sends" element={<ProtectedRoute><SendsPage /></ProtectedRoute>} />
      <Route path="/sends/:id" element={<ProtectedRoute><SendsPage /></ProtectedRoute>} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
