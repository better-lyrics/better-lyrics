import { HOMEPAGE_DOMAIN, HOMEPAGE_ICON_URL, PROVIDER_CONFIGS } from "@constants";
import { parseSvgString, syncTypeColors, syncTypeIcons } from "@modules/ui/lyricsDock/icons";
import { CREDITS_CLASS } from "@braccato/core/constants";
import { type ContributorCreditLabels, createContributorCredit } from "@modules/lyrics/contributorCredit";
import type { LyricContributor } from "@modules/lyrics/providers/shared";

const SOURCE_CLASS = "blyrics-karaoke-source";
const CONTRIBUTOR_CLASS = "blyrics-karaoke-contributor";
const ICON_SIZE_PX = 16;

export function decorateEndCard(
  container: HTMLElement | null,
  providerKey: string | null,
  contributors: readonly LyricContributor[] | undefined,
  contributorLabels: ContributorCreditLabels
): void {
  const credits = container?.querySelector<HTMLElement>(`:scope > .${CREDITS_CLASS}`);
  if (!credits) return;
  credits.querySelector(`.${SOURCE_CLASS}`)?.remove();

  const provider = PROVIDER_CONFIGS.find(config => config.key === providerKey);
  const doc = credits.ownerDocument;
  const source = doc.createElement("span");
  source.className = SOURCE_CLASS;

  const logo = doc.createElement("img");
  logo.src = HOMEPAGE_ICON_URL;
  logo.alt = "Better Lyrics";
  logo.width = ICON_SIZE_PX;
  logo.height = ICON_SIZE_PX;
  source.append(logo, provider?.displayName ?? HOMEPAGE_DOMAIN);

  if (provider) {
    const icon = parseSvgString(syncTypeIcons[provider.syncType]);
    if (icon) {
      icon.style.color = syncTypeColors[provider.syncType];
      source.append(icon);
    }
  }

  const credit = createContributorCredit(doc, contributors, CONTRIBUTOR_CLASS, contributorLabels);
  if (credit.length > 0) {
    const contributorLine = doc.createElement("span");
    contributorLine.append("· ", ...credit);
    source.append(contributorLine);
  }

  credits.append(source);
}
