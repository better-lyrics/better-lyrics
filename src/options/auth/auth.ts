import { AUTH_PORT_NAME_PREFIX } from "@constants";
import { initI18n, loadLocaleOverride, t } from "@core/i18n";
import { getDisplayName } from "@core/keyIdentity";
import { type AuthPartner, getAuthPartnerByOrigin } from "@modules/auth/partners";
import { logAuth, warnAuth } from "@core/logger";
import { element } from "@/ui/element";

const IS_DEV = (() => {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return false;
  }
})();

const DEV_STUB_PARTNER: AuthPartner = {
  id: "dev-boidu",
  origin: "https://boidu.dev",
  iconUrl: "https://boidu.dev/logo.jpg",
};

function originLabel(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function renderLogos(partner: AuthPartner | undefined): void {
  const logo = document.getElementById("auth-logo") as HTMLImageElement | null;
  if (logo) logo.src = chrome.runtime.getURL("images/icons/icon-512.png");

  const pulse = document.getElementById("auth-pulse");
  const partnerLogo = document.getElementById("auth-partner-logo") as HTMLImageElement | null;
  if (!pulse || !partnerLogo) return;

  const iconUrl = partner?.iconUrl;
  pulse.hidden = iconUrl == null;
  partnerLogo.hidden = iconUrl == null;
  if (iconUrl != null) partnerLogo.src = iconUrl;
}

const STATUS_ICON_MARKUP = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" width="14" height="14" aria-hidden="true"><path fill-rule="evenodd" d="M6.701 2.252a1.5 1.5 0 0 1 2.598 0l5.196 9.001A1.5 1.5 0 0 1 13.196 13.5H2.804a1.5 1.5 0 0 1-1.299-2.247l5.196-9.001ZM8 5.5a.75.75 0 0 1 .75.75v3a.75.75 0 0 1-1.5 0v-3A.75.75 0 0 1 8 5.5Zm0 6.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z" clip-rule="evenodd"/></svg>`;

function showError(messageKey: string): void {
  const error = document.getElementById("auth-error");
  if (!error) return;
  const callout = element("div", "ui-callout ui-callout--danger");
  const icon = element("span", "ui-callout__icon");
  icon.append(new DOMParser().parseFromString(STATUS_ICON_MARKUP, "image/svg+xml").documentElement);
  callout.append(icon, element("span", "ui-callout__text", t(messageKey)));
  error.replaceChildren(callout);
}

async function bindDynamicText(origin: string): Promise<void> {
  const headingEl = document.getElementById("auth-title");
  if (headingEl) headingEl.textContent = t("auth_consentHeading", originLabel(origin));

  const subtitle = document.getElementById("auth-subtitle");
  if (subtitle) {
    try {
      const displayName = await getDisplayName();
      subtitle.textContent = t("auth_consentSubheading", displayName);
    } catch (err) {
      warnAuth("identity load failed", err);
      subtitle.textContent = t("auth_consentSubheading", "");
    }
    subtitle.dataset.ready = "true";
  }
}

async function main(): Promise<void> {
  await loadLocaleOverride();
  initI18n();

  const approve = document.getElementById("auth-approve") as HTMLButtonElement | null;
  const cancel = document.getElementById("auth-cancel") as HTMLButtonElement | null;
  const disableActions = (): void => {
    if (approve) approve.disabled = true;
    if (cancel) cancel.disabled = true;
  };

  const params = new URLSearchParams(window.location.search);
  const requestId = params.get("requestId");
  const origin = params.get("origin");
  if (!requestId || !params.get("nonce") || !origin) {
    if (!IS_DEV) {
      renderLogos(undefined);
      showError("auth_invalidRequest");
      disableActions();
      return;
    }

    renderLogos(DEV_STUB_PARTNER);
    await bindDynamicText(DEV_STUB_PARTNER.origin);
    approve?.addEventListener("click", () => logAuth("[dev] approve clicked"));
    cancel?.addEventListener("click", () => logAuth("[dev] cancel clicked"));
    return;
  }

  renderLogos(getAuthPartnerByOrigin(origin));

  const port = chrome.runtime.connect({ name: `${AUTH_PORT_NAME_PREFIX}${requestId}` });

  const heartbeat = window.setInterval(() => {
    try {
      port.postMessage({ type: "heartbeat" });
    } catch {
      window.clearInterval(heartbeat);
    }
  }, 15_000);

  port.onDisconnect.addListener(() => {
    window.clearInterval(heartbeat);
    showError("auth_sessionExpired");
    disableActions();
  });

  await bindDynamicText(origin);
  const remember = document.getElementById("auth-remember") as HTMLInputElement | null;
  const respond = (result: "approve" | "cancel"): void => {
    disableActions();
    try {
      port.postMessage(result === "approve" ? { result, remember: remember?.checked === true } : { result });
    } catch (err) {
      warnAuth(`${result} post failed`, err);
      showError("auth_sessionExpired");
    }
  };
  approve?.addEventListener("click", () => respond("approve"));
  cancel?.addEventListener("click", () => respond("cancel"));
}

document.addEventListener("DOMContentLoaded", () => {
  void main();
});
