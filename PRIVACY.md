# Privacy Policy for Better Lyrics

**Last updated December 27, 2026**

This policy covers how we handle information through the Better Lyrics extension and the services we operate, including Unison and the Theme Marketplace. Our [Terms of Service](TERMS.md) describe the rules for using these services.

You can use Better Lyrics without an email address or password. **We never have and never will sell or monetize your personal data.** We do not rent or lease it to anyone.

## When you listen

Better Lyrics reads the current song on YouTube Music™ and sends song details, such as the title, artist, and video ID, to our services to find lyrics. We may check several lyrics providers for the same song, even if you only see one result.

**Animated album art is on by default.** In Song mode, your browser sends the song title, artist, album and duration to artwork.boidu.dev to look for an animated cover. When a cover is available, your browser loads it from mvod.itunes.apple.com. Better Lyrics caches the lookup result locally for seven days, including when no cover is found. You can turn this off under **Display → Background → Animated album art**.

**Beat response is on by default.** Better Lyrics analyzes bass levels from the YouTube Music player on your device to move the animated background. It does not record or upload audio. You can turn it off under **Display → Background → Background settings → Audio**. Exporting the animated artwork cache saves artist and album names, cover links and lookup results in a file you choose.

The extension creates an identity in your browser. When it checks Unison, our community lyrics service, it sends a persistent ID with the song details, even if you have never contributed. This lets Unison recognize your requests across songs and sessions, select lyrics, and show your previous votes. Opening settings can create a Unison profile for that ID.

## Optional features

- **Translation and romanization** are off by default. If you enable them, Unison and Google may receive lyrics and language preferences to process your request.
- **Community contributions** such as submissions, edits, requests, votes, and reports are linked to your identity for attribution, ranking, and moderation. Your profile and contributions can be public. Avoid posting personal information. Others may keep copies of public lyrics and requests even after we remove the originals.
- **Sign-in** lets Unison and [supported community sites](manifest.json) verify your identity. The prompt names the site. If you approve, it receives your public key, ID, and a signed message. You can let the extension remember your approval for 24 hours. If you link Discord, Unison stores your Discord account and profile details. You can disconnect it from your profile.
- **Themes** use the same ID to count installs and manage ratings. The Theme Marketplace can check for updates automatically.

## Who receives information

- Our servers may share song details with YouTube, LRCLIB, BiniLyrics, lrc.red, Apple Music, Spotify, Spicy Lyrics, QQ Music, and Kugou to find lyrics. We exclude your IP address and Better Lyrics ID from the song data we send to these providers. Unison may send song details and lyric edits to TypeSafe for matching and moderation.
- [Cloudflare](https://www.cloudflare.com/privacypolicy/) and Railway help host and protect our services. Your browser may contact GitHub for updates and themes, and YouTube, Discord, Google, Placehold.co, or other sites for images and theme assets.
- Google Fonts and other [approved font providers](STYLING.md#fonts-and-bidirectional-text) receive your IP address and the requested file path when the extension downloads fonts. File names can reveal the writing system and character ranges used in a song. The extension selects fonts locally and sends no lyrics, song title, video ID, credentials, or referrer with these requests. It caches up to 48 MiB of font data locally.
- If you click the Genius search link, your browser sends the song title and artist to DuckDuckGo.

Independent sites you visit and third-party versions of the extension have their own privacy practices. If a modified version connects to our servers, this policy still covers how we handle those requests.

We may disclose information when required by law, such as in response to a binding court order.

## Storage and retention

Services your browser contacts receive your IP address and may receive browser details. We use this information to deliver lyrics, prevent abuse, and troubleshoot problems. We take reasonable measures to protect your information, but no method of transmission or storage is completely secure.

**We keep API request logs for at most 7 days.** After that, we retain only aggregated, anonymized statistics from those logs.

Other records have separate lifetimes. The Theme Marketplace may keep IP addresses after a rate limit expires. We may cache lyrics and translations for years. Profiles, contributions, moderation records, theme installs, and ratings can remain on our servers indefinitely.

## Your choices

You can clear cached lyrics in settings, change which sources you see, and turn off language features. Clearing the cache or uninstalling the extension leaves server records in place.

Your browser stores your identity, themes, and cached lyrics locally. It may sync preferences and custom styles across devices. **Your private key stays in your browser unless you export it.** Keep your identity backup private. Anyone with the file can use your identity.

Depending on where you live, you may have rights to access, correct, or delete your personal data. For questions or requests, contact <better-lyrics@boidu.dev>. We may ask you to verify that the information belongs to you. Never send your private key or backup.

## Children's privacy

Better Lyrics is not intended for children under 13. We do not knowingly collect their personal information. If we learn that we have, we will take steps to delete it.

## Changes to this policy

We will post changes here and update the date above.
