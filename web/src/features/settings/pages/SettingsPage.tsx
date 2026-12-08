import { useTranslation } from "react-i18next";
import { PageHeader } from "../../../components/common/PageHeader";
import { ComingSoon } from "../../../components/common/ComingSoon";
import { AppShell } from "../../../components/layout/AppShell";

type SettingsPageProps = {
  titleKey: string;
  descriptionKey: string;
};

export function SettingsPage({ titleKey, descriptionKey }: SettingsPageProps) {
  const { t } = useTranslation();
  return (
    <AppShell>
      <PageHeader title={t(titleKey)} description={t(descriptionKey)} />
      <ComingSoon phase="Phase 2–5" />
    </AppShell>
  );
}

export function SendsPage() {
  const { t } = useTranslation();
  return (
    <AppShell>
      <PageHeader title={t("settings.sends")} description={t("settings.sendsDescription")} />
      <ComingSoon phase="Phase 4" />
    </AppShell>
  );
}
