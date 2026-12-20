import { t } from "@core/i18n";
import { targetsOldLayout } from "@/options/store/themeBuildResolver";

export function compatibilityMessage(minVersion?: string): string {
  return targetsOldLayout(minVersion) ? t("marketplace_oldLayout") : t("marketplace_requiresVersion", minVersion ?? "");
}
