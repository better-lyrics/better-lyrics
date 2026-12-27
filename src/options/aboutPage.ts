import {
  ABOUT_BADGE_ARTIST,
  ABOUT_MAKERS,
  BUY_ME_A_COFFEE_URL,
  DISCORD_INVITE_URL,
  GITHUB_REPO_URL,
  GITHUB_SPONSORS_URL,
  HOMEPAGE_URL,
  UNISON_API_BASE_URL,
} from "@constants";
import { t } from "@core/i18n";
import { warnCore } from "@core/logger";
import { fetchWithTimeout } from "@utils";
import type { SupportStage } from "@/options/supportStage";
import type { UnisonApiResponse, UnisonSupporter } from "@modules/unison/types";
import { linkListParts } from "@/ui/linkList";

const LINK_MARKER = "\u2063";

interface Link {
  href: string;
  text: string;
  avatar?: string;
  avatarRound?: boolean;
}

export function linkPlaceholders(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${LINK_MARKER}${i}${LINK_MARKER}`);
}

export function splitLinked(message: string): (string | number)[] {
  return message.split(LINK_MARKER).map((part, i) => (i % 2 === 0 ? part : Number(part)));
}

function createLink({ href, text, avatar, avatarRound }: Link): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  if (avatar) {
    const img = document.createElement("img");
    img.className = avatarRound ? "about__avatar about__avatar--round" : "about__avatar";
    img.loading = "lazy";
    img.src = avatar;
    img.alt = "";
    anchor.append(img);
  }
  anchor.append(text);
  return anchor;
}

function fillLinked(el: HTMLElement, key: string, links: Link[]): void {
  el.replaceChildren(
    ...splitLinked(t(key, linkPlaceholders(links.length))).map(part =>
      typeof part === "string" ? document.createTextNode(part) : createLink(links[part])
    )
  );
}

function fillExternalLink(el: HTMLElement, link: Link): void {
  const anchor = createLink(link);
  const icon = document.createElement("span");
  icon.dataset.icon = "externalLink";
  anchor.append(icon);
  el.replaceChildren(anchor);
}

export function renderAboutLinks(root: ParentNode): void {
  const slots: Record<string, [string, Link[]]> = {
    openSource: ["options_about_openSourceBody", [{ href: GITHUB_REPO_URL, text: t("marketplace_githubBadge") }]],
    discord: ["options_about_communityDiscord", [{ href: DISCORD_INVITE_URL, text: t("options_about_discordLink") }]],
    issue: [
      "options_about_communityIssue",
      [{ href: `${GITHUB_REPO_URL}/issues/new/choose`, text: t("options_about_fileIssue") }],
    ],
    madeBy: ["options_about_madeByBody", ABOUT_MAKERS.map(({ name, ...credit }) => ({ ...credit, text: name }))],
    badges: ["options_about_badgesBody", [{ ...ABOUT_BADGE_ARTIST, text: ABOUT_BADGE_ARTIST.name }]],
  };
  for (const [name, [key, links]] of Object.entries(slots)) {
    const el = root.querySelector<HTMLElement>(`[data-linked="${name}"]`);
    if (el) fillLinked(el, key, links);
  }
  const externalLinks: Record<string, Link> = {
    privacy: { href: `${HOMEPAGE_URL}/privacy`, text: t("options_about_privacyPolicy") },
    terms: { href: `${HOMEPAGE_URL}/terms`, text: t("options_about_termsOfService") },
  };
  for (const [name, link] of Object.entries(externalLinks)) {
    const el = root.querySelector<HTMLElement>(`[data-linked="${name}"]`);
    if (el) fillExternalLink(el, link);
  }
  const supportLinks: Record<string, string> = {
    coffee: BUY_ME_A_COFFEE_URL,
    sponsors: GITHUB_SPONSORS_URL,
    star: GITHUB_REPO_URL,
  };
  for (const [name, href] of Object.entries(supportLinks)) {
    root.querySelector<HTMLAnchorElement>(`[data-support-link="${name}"]`)?.setAttribute("href", href);
  }
}

// -- Supporters --------------------------

function isUnisonProfile(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    return new URL(url).origin === UNISON_API_BASE_URL;
  } catch {
    return false;
  }
}

function supporterLinks(supporters: UnisonSupporter[]): HTMLAnchorElement[] {
  return supporters
    .filter(({ name, url }) => typeof name === "string" && name.trim() && isUnisonProfile(url))
    .map(({ name, url }) => createLink({ href: url, text: name.trim() }));
}

export async function renderSupporters(root: ParentNode): Promise<void> {
  const about = root.querySelector<HTMLElement>("#about-content .about");
  if (!about) return;
  const response = await fetchWithTimeout(`${UNISON_API_BASE_URL}/supporters`);
  if (!response.ok) {
    warnCore("Supporters failed:", response.status);
    return;
  }
  const json: UnisonApiResponse<{ supporters?: UnisonSupporter[] }> = await response.json();
  if (!json.success || !Array.isArray(json.data?.supporters)) return;
  const links = supporterLinks(json.data.supporters);
  if (links.length === 0) return;
  const section = document.createElement("div");
  section.className = "about__section";
  const heading = document.createElement("h3");
  heading.className = "about__heading";
  heading.textContent = t("options_about_supportersHeading");
  const names = document.createElement("p");
  names.className = "about__body";
  names.append(...linkListParts(links));
  section.append(heading, names);
  about.append(section);
}

// -- Support stage --------------------------

export function observeSupportStage(root: ParentNode): void {
  const mount = root.querySelector<HTMLElement>("#support-stage");
  if (!mount) return;
  let stage: Promise<SupportStage> | null = null;
  new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    if (!entry.isIntersecting && !stage) return;
    stage ??= import("@/options/supportStage").then(({ createSupportStage }) => createSupportStage(mount));
    stage
      .then(loaded => (entry.isIntersecting ? loaded.play() : loaded.pause()))
      .catch(error => warnCore("support stage failed:", error));
  }).observe(mount);
}
