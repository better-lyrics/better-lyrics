import { t, uiLocale } from "@core/i18n";
import {
  type DeviceKeyStatus,
  type DeviceList,
  getDeviceKeyStatus,
  type IdentityDevice,
  listDevices,
  maintainIdentity,
  onDeviceKeyStatusChanged,
  revokeDevice,
} from "@core/keyIdentity";
import { errorCore, warnCore } from "@core/logger";
import { formatTimeAgo } from "@core/relativeTime";
import { showModal } from "@/options/editor/ui/feedback";
import { toast } from "@/ui/toast";

// -- Setup --------------------------

/** The Identity tab's device key notice and its Devices list. */
export function initIdentityDevices(): void {
  const tab = document.getElementById("identity-devices-tab");
  void renderNotice();
  document.getElementById("device-key-retry-btn")?.addEventListener("click", retryDeviceKey);

  let listed = false;
  const loadIfShown = (): void => {
    if (tab?.getAttribute("aria-selected") !== "true") return;
    listed = true;
    void renderDevices();
  };
  if (tab) new MutationObserver(loadIfShown).observe(tab, { attributeFilter: ["aria-selected"] });
  loadIfShown();

  onDeviceKeyStatusChanged(() => {
    void renderNotice();
    if (listed) void renderDevices();
  });
}

// -- Notice --------------------------

async function renderNotice(): Promise<void> {
  const notice = document.getElementById("device-key-notice");
  const title = document.getElementById("device-key-notice-title");
  const text = document.getElementById("device-key-notice-text");
  const retry = document.getElementById("device-key-retry-btn");
  if (!notice || !title || !text || !retry) return;

  let status: DeviceKeyStatus;
  try {
    status = await getDeviceKeyStatus();
  } catch (error) {
    warnCore("Couldn't read the device key status:", error);
    return;
  }

  const copy = noticeCopy(status);
  notice.hidden = !copy;
  if (!copy) return;
  notice.classList.toggle("ui-callout--danger", status.state === "revoked");
  notice.classList.toggle("ui-callout--warning", status.state !== "revoked");
  title.textContent = copy.title;
  text.textContent = copy.text;
  retry.hidden = status.state !== "refused";
}

function noticeCopy(status: DeviceKeyStatus): { title: string; text: string } | null {
  switch (status.state) {
    case "revoked":
      return { title: t("options_deviceKey_revokedTitle"), text: t("options_deviceKey_revokedBody") };
    case "refused":
      if (status.code === "DEVICE_LIMIT") {
        return { title: t("options_deviceKey_limitTitle"), text: t("options_deviceKey_limitBody") };
      }
      return { title: t("options_deviceKey_refusedTitle"), text: t("options_deviceKey_refusedBody", status.code) };
    default:
      return null;
  }
}

async function retryDeviceKey(event: Event): Promise<void> {
  const button = event.currentTarget as HTMLButtonElement;
  button.disabled = true;
  try {
    await maintainIdentity(true);
  } catch (error) {
    warnCore("Retrying the device key failed:", error);
  } finally {
    button.disabled = false;
    await renderNotice();
  }
}

// -- Devices List --------------------------

let devicesRender = 0;

async function renderDevices(): Promise<void> {
  const list = document.getElementById("devices-list");
  const status = document.getElementById("devices-status");
  const hint = document.getElementById("devices-revoke-hint");
  if (!list || !status || !hint) return;
  const render = ++devicesRender;
  if (list.hidden) status.textContent = t("options_devices_loading");

  let result: DeviceList;
  try {
    result = await listDevices();
  } catch (error) {
    if (render !== devicesRender) return;
    errorCore("Failed to list devices:", error);
    list.hidden = true;
    status.hidden = false;
    status.textContent = t("options_devices_loadError");
    return;
  }
  if (render !== devicesRender) return;

  const active = sortDevices(
    result.devices.filter(device => device.revokedAt === null),
    result.currentDeviceKeyId
  );
  const canRevoke = result.currentDeviceKeyId !== null;
  hint.hidden = canRevoke || active.length === 0;
  status.hidden = active.length > 0;
  status.textContent = t("options_devices_empty");
  list.hidden = active.length === 0;
  list.replaceChildren(...active.map(device => deviceRow(device, result.currentDeviceKeyId, canRevoke)));
}

/** This browser first, then browsers by last use, then export keys. */
function sortDevices(devices: IdentityDevice[], current: string | null): IdentityDevice[] {
  const rank = (device: IdentityDevice): number => {
    if (device.deviceKeyId === current) return 0;
    return device.kind === "device" ? 1 : 2;
  };
  const recency = (device: IdentityDevice): number => device.lastUsedAt ?? device.boundAt;
  return [...devices].sort((a, b) => rank(a) - rank(b) || recency(b) - recency(a));
}

function deviceName(device: IdentityDevice): string {
  if (device.kind !== "export") return device.label || t("options_devices_unnamed");
  // Older builds persisted the generated English name. Preserve custom labels from other clients.
  if (device.label && !/^Identity file, \d{4}-\d{2}-\d{2}$/.test(device.label)) return device.label;
  const date = new Date(device.boundAt).toLocaleDateString(uiLocale(), { dateStyle: "medium" });
  return t("options_devices_exportFile", date);
}

function deviceRow(device: IdentityDevice, current: string | null, canRevoke: boolean): HTMLLIElement {
  const row = document.createElement("li");
  row.className = "ui-row";

  const deviceDetails = document.createElement("div");
  deviceDetails.className = "devices__info";
  const label = document.createElement("span");
  label.className = "ui-row__label";
  const name = document.createElement("span");
  name.className = "devices__name";
  name.textContent = deviceName(device);
  label.append(name);
  if (device.deviceKeyId === current) label.append(badge(t("options_devices_thisBrowser"), "ui-badge--accent"));
  if (device.kind === "export") label.append(badge(t("options_devices_exportKey"), "ui-badge--muted"));

  const sub = document.createElement("span");
  sub.className = "ui-row__sub";
  const added = formatTimeAgo(device.boundAt);
  sub.textContent =
    device.lastUsedAt === null
      ? t("options_devices_added", added)
      : t("options_devices_lastUsed", [added, formatTimeAgo(device.lastUsedAt)]);
  deviceDetails.append(label, sub);
  row.append(deviceDetails);

  if (canRevoke && device.deviceKeyId !== current) {
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.className = "ui-button ui-button--compact ui-button--danger-tint";
    revoke.textContent = t("options_devices_revoke");
    revoke.addEventListener("click", () => void confirmRevoke(device, revoke));
    row.append(revoke);
  }
  return row;
}

function badge(text: string, tone: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = `ui-badge ${tone}`;
  el.textContent = text;
  return el;
}

async function confirmRevoke(device: IdentityDevice, button: HTMLButtonElement): Promise<void> {
  const confirmed = await showModal({
    title: t("options_devices_revokeTitle", deviceName(device)),
    message: t(
      device.kind === "export" ? "options_devices_revokeExportMessage" : "options_devices_revokeDeviceMessage"
    ),
    confirmText: t("options_devices_revoke"),
    confirmDanger: true,
  });
  if (confirmed === null) return;

  button.disabled = true;
  try {
    const code = await revokeDevice(device.deviceKeyId);
    if (code) {
      toast.error(t("options_devices_revokeFailed", code));
      button.disabled = false;
      return;
    }
    toast.success(t("options_devices_revoked"));
  } catch (error) {
    errorCore("Failed to revoke a device:", error);
    toast.error(t("options_devices_revokeFailed", "NETWORK"));
    button.disabled = false;
    return;
  }
  await renderDevices();
}
