import { generatePetName } from "@/core/keyIdentity";
import { createAvatar } from "@modules/unison/avatar";
import type { UnisonActor } from "@modules/unison/types";
import { element } from "@/ui/element";

// -- Byline --------------------------

export function createSubmitterByline(submitter: UnisonActor): HTMLElement {
  const byline = element("span", "unison-byline");
  const name = element("span", "unison-byline__name", submitter.displayName || generatePetName(submitter.keyId));
  byline.append(createAvatar(submitter.avatarUrl, "unison-byline__avatar"), name);
  return byline;
}
