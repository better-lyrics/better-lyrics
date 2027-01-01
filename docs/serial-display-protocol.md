# External display over a serial port

Better Lyrics can show what is playing on an external display: a small screen on the desk, a
microcontroller with a panel, another program on a virtual serial port. The display gets the track,
the playback position, the lyrics with their word timing, the album art and the theme's style
tokens, and can send a few transport controls back.

The feature is off by default. It is switched on in the options under **Display → Lyrics → External
display**, which adds a connect button to the lyrics dock. It uses the browser's
[Web Serial API](https://developer.mozilla.org/docs/Web/API/Web_Serial_API), so it exists only in
browsers that have it (Chromium-based ones today); elsewhere neither the setting nor the button is
shown. Nothing is sent anywhere but to the port the user picks.

This page is for contributors and for anyone building a display. It has three parts: where the code
lives, the wire protocol, and how Better Lyrics fills it in.

## Where the code lives

Everything is in `src/modules/serialDisplay/`.

| file | what it does | touches |
|---|---|---|
| `protocol.ts` | The wire format: reading a device's lines, writing the host's. | nothing |
| `lyricsBlock.ts` | Turns the lyrics model (`Lyric`, `LyricPart`) into `line` messages. | nothing |
| `session.ts` | The handshake as a state machine. | nothing |
| `writeQueue.ts` | What is waiting to be written, by priority, with the `state` rate limit. | nothing |
| `serialLink.ts` | An open port: lines in, lines out, back-pressure, clean close. | a port object |
| `connection.ts` | Opening, greeting, writing the queue, reconnecting. | a port source, timers |
| `serialDisplay.ts` | The glue: follows the player and the lyrics, runs the device's commands. | the page |
| `artwork.ts` | Fetches, scales and encodes the cover. | `fetch`, canvas |
| `themeTokens.ts` | Resolves the style tokens to plain values. | computed styles |

The first four are pure. `protocol.ts`, `lyricsBlock.ts` and `writeQueue.ts` have self-checks beside
them. `serialLink.ts` and `connection.ts` take the port (anything with `readable`, `writable`,
`open()` and `close()`) and the port source as arguments, so `connection.selfcheck.ts` drives the
handshake and the rest of the host side through a stand-in port without a browser. The same trick
works for trying a real device from a Node script.

Hooks into the rest of the extension:

* `publishSecondaryViews()` and `isLyricsWantedOffTab()` in `src/modules/ui/secondaryViews.ts`: the
  display is one more view of the current lyrics, and a connected display that wants lyrics keeps
  them loading while the lyrics tab is closed.
* `applyAlbumColors()` in `src/modules/ui/styleInjector.ts`, for themes whose colours follow the cover.
* `applyPlaybackSettings()` in `src/modules/settings/settings.ts` for the two settings.
* `buildControlsSegment()` in `src/modules/ui/lyricsDock/controls.ts` for the connect button.

Playback comes from the page's player bridge (`public/script.js`), the same `blyrics-send-player-time`
snapshots every other view uses. Because Chrome throttles timers and stops animation frames in a
hidden tab, nothing here polls: a device's `ping` makes the extension ask the bridge for a fresh
snapshot, and the answer is written at once.

## The protocol: now-playing over serial, version 1

A small protocol for showing what a music player is playing on an external display connected over a
serial port, and for letting that display send a few transport controls back. It is not specific to
any device. Anything that can read lines of JSON from a serial port can be a receiver.

Terms: the **host** is the computer running the player (here, Better Lyrics). The **device** is the
display.

### 1. Transport and framing

* Any serial byte stream. On USB CDC-ACM the baud rate is ignored; on a real UART both ends must
  agree on it (115200 8N1 is the default, and the options offer others).
* UTF-8 text. One JSON object per line, terminated by `\n`. No pretty-printing.
* A receiver must ignore empty lines, lines that do not start with `{`, lines that are not valid
  JSON, messages whose `type` it does not know, and fields it does not know. That is the whole
  forward-compatibility story.
* A sender should keep lines under 8 KiB. A receiver must accept at least 16 KiB per line.
* All times are integers in **milliseconds**.
* Every message has a string `type`.
* The host writes messages one after another and waits for each write to be accepted, so a slow
  device applies back-pressure instead of losing data.

### 2. Session

```
host                                        device
 |  hello {session:"k3f9"}  ------------->   |
 |  <-------------  hello {session:"k3f9", want:{...}}
 |  track, state, lyrics..., artwork..., theme   (the snapshot)
 |  ...                                      |
 |  <-------------  ping                     |   every ~2 s
 |  state  ------------------------------>   |   answered at once
 |  <-------------  command {action:"playPause"}
 |  state  ------------------------------>   |
```

1. After opening the port the host sends `hello` with a fresh random `session`.
2. The device answers with its own `hello`, echoing `session` and saying what it wants (section 5).
   If nothing comes back the host repeats its `hello` every 2 seconds for as long as the port is
   open.
3. The host sends a snapshot of everything it knows: `track`, `state`, then lyrics, artwork and
   theme as the device asked for them.
4. From then on the host sends a message whenever the thing it describes changes. It never needs a
   timer of its own.
5. While it believes a host is there, the device sends `ping` about every two seconds. The host
   answers **immediately** with `state` (or `pong` when no track is loaded). This keeps the device's
   clock honest, tells it the host is alive, and, because the reply is triggered by incoming data
   rather than by a timer, keeps working when the sender is a background browser tab whose timers
   are throttled.
6. A device that has heard nothing for about 7 seconds treats the host as gone, shows its idle
   screen and stops pinging. A device that does not need a liveness check or resyncs may simply
   never ping.

Restarts:

* A device `hello` **without** `session` means "I just started and know nothing". The host begins
  again at step 1 with a new session id.
* A device `hello` whose `session` is not the host's current one is stale and is ignored.
* The host ignores every `command` that arrives before the device has acknowledged the current
  session. Bytes can sit in a serial buffer for a long time; a button press from an hour ago must
  not pause the music now. For the same reason a device should not send commands while it believes
  the host is gone.

### 3. Host → device

#### `hello`

| field | type | |
|---|---|---|
| `protocol` | integer | `1` |
| `app` | string | sender name: `"better-lyrics"` |
| `version` | string | sender version |
| `session` | string | random, new for every attempt |

#### `track`

Sent when the track changes. Everything received earlier for another track (lyrics, artwork, state)
is void once this arrives.

| field | type | |
|---|---|---|
| `id` | string | Opaque and unique per track. The YouTube video id on YouTube Music. |
| `title` | string | |
| `artist` | string | |
| `album` | string, optional | |
| `duration` | integer | 0 if unknown |
| `artworkUrl` | string, optional | For devices that prefer to fetch the cover themselves. |

#### `state`

Sent on play, pause, seek, rate, volume or mute changes, and as the answer to every `ping`. The
device extrapolates the position between messages.

| field | type | |
|---|---|---|
| `id` | string | track this state belongs to |
| `playing` | boolean | false while paused **or buffering** |
| `position` | integer | playback position when the message was written |
| `rate` | number, optional | playback rate, default 1 |
| `volume` | integer, optional | player volume, 0–100 |
| `muted` | boolean, optional | |

#### `lyrics`, `line`, `lyrics_end`

A block of lyrics: one `lyrics` header, then, when `status` is `"ok"`, `count` `line` messages and a
closing `lyrics_end`. A new `lyrics` header replaces whatever was sent before for that track: the
host resends the whole block when a better source, a translation or a romanisation turns up.

`lyrics`:

| field | type | |
|---|---|---|
| `id` | string | track id |
| `status` | string | `"loading"` (still looking), `"ok"`, `"none"` (this track has none), `"error"` |
| `sync` | string | `"word"`, `"line"` or `"none"` (plain text without timing) |
| `count` | integer | number of `line` messages that follow |
| `source` | string, optional | where the lyrics came from, for display |
| `language` | string, optional | BCP 47 tag |
| `rtl` | boolean, optional | default direction of the lines |

`line`:

| field | type | |
|---|---|---|
| `index` | integer | 0-based position in the block |
| `start`, `end` | integer | the line's own times; absent or 0 when `sync` is `"none"`. `end` is when this line stops being sung, background vocals included, not when the next line starts. |
| `text` | string | the full line |
| `words` | array, optional | `[startMs, durationMs, "text"]` per word or syllable, in the order they appear in `text`. Each entry carries its own trailing space, so joining the texts gives `text`. A fourth element marks a background vocal: `1` for the line's first group of background vocals, `2` for its second, and so on. Only sent to devices that asked for `"words"`. |
| `translation` | string, optional | |
| `romanization` | string, optional | |
| `agent` | string, optional | singer, as in TTML: `"v1"`, `"v2"`, `"v3"`, `"v1000"` (group). Displays conventionally put `v2`/`v3` on the opposite side. |
| `background` | boolean, optional | the whole line is a background vocal |
| `instrumental` | boolean, optional | no words: an instrumental break from `start` to `end` |
| `rtl` | boolean, optional | overrides the block default |

`lyrics_end`: `{ "type": "lyrics_end", "id": "<track id>" }`.

Lines are sent in order of `start`. They may overlap: when a line starts before the previous one has
ended, both are being sung, and a display shows both as active rather than cutting the first one
short. A line is active from its `start` until the next line's `start` or its own `end`, whichever
is later.

Background vocals are timed on their own. They are often sung over the lead vocal rather than after
it, and may run past the end of the lead, so a display should not assume the entries of `words`
follow one another in time: it tracks the lead words and each background group separately. Better
Lyrics shows each background group on its own smaller row under the line.

Two lines that overlap, the first with an echo that begins under its last lead word and outlasts it:

```
{"type":"line","index":0,"start":2000,"end":5600,"text":"First voice here (echo)","words":[[2000,398,"First "],[2432,398,"voice "],[4854,318,"here "],[4300,1196,"(echo)",1]]}
{"type":"line","index":1,"start":5000,"end":8600,"text":"Second line starts","words":[[5000,485,"Second "],[5527,323,"line "],[5878,485,"starts"]]}
```

#### `artwork`, `artwork_chunk`

Only sent to devices that asked for artwork. The image is scaled by the host to fit the requested
size and encoded in the requested format.

`artwork`:

| field | type | |
|---|---|---|
| `id` | string | track id |
| `mime` | string | e.g. `"image/jpeg"` |
| `width`, `height` | integer, optional | pixels |
| `size` | integer | bytes of the encoded image; `0` means "this track has no artwork" |
| `chunks` | integer | number of `artwork_chunk` messages that follow |

`artwork_chunk`: `{ "type": "artwork_chunk", "seq": 0, "data": "<base64>" }`, `seq` counting from 0.
Standard base64 with padding; the decoded chunks concatenated in order are the image file. Other
messages (a `state`, say) may appear between chunks. A new `artwork` header abandons an unfinished
transfer.

#### `theme`

Only sent to devices that asked for it, at the start of a session and whenever the user changes
theme.

| field | type | |
|---|---|---|
| `name` | string, optional | |
| `vars` | object | Style tokens: CSS custom property names and their **resolved** values. A device uses the ones it understands and ignores the rest. |

Values are resolved by the host so that a device needs no CSS engine, and so that an old one is not
handed syntax it cannot parse: no `var()`, no `calc()`, colours as `rgb()`/`rgba()` in sRGB, lengths
in `px`, times in `ms` or `s`, plain numbers otherwise. Absolute sizes describe the host's own
window, so a device should use them as proportions of each other, not as pixels.

The tokens Better Lyrics sends, under its own variable names:

| token | example | |
|---|---|---|
| `--blyrics-ui-text-color` | `rgba(255, 255, 255, 1)` | title and other interface text |
| `--blyrics-lyric-active-color` | `rgba(255, 255, 255, 1)` | sung text |
| `--blyrics-lyric-inactive-color` | `rgba(255, 255, 255, 0.3)` | text not yet sung |
| `--blyrics-translated-color` | `rgba(255, 255, 255, 0.6)` | translations and romanisations |
| `--blyrics-font-family` | `Satoshi, "Noto Sans", sans-serif` | |
| `--blyrics-font-weight` | `700` | |
| `--blyrics-font-size` | `48px` | |
| `--blyrics-line-height` | `1.333` | |
| `--blyrics-translated-font-size` | `32px` | |
| `--blyrics-translated-font-weight` | `600` | |
| `--blyrics-scale` | `0.95` | size of a line that is not being sung |
| `--blyrics-active-scale` | `1` | size of the line being sung |
| `--blyrics-timing-offset` | `115ms` | lead applied to line-synced lyrics |
| `--blyrics-richsync-timing-offset` | `150ms` | lead applied to word-synced lyrics |
| `--blyrics-scroll-timing-offset` | `500ms` | how far ahead of the lyrics the list scrolls |
| `--blyrics-animate-word-wobble` | `1` | `0` when the theme turns the word wobble off |
| `--blyrics-animate-highlight-glow` | `1` | `0` when the theme turns the glow off |
| `--blyrics-glow-color` | `rgba(255, 255, 255, 0.5)` | colour of the glow around a word as it is sung |
| `--blyrics-highlight-glow-radius-from` | `8px` | the glow's starting blur; it shrinks to nothing. A share of `--blyrics-font-size`, like every size here |

#### `pong`

`{ "type": "pong" }`: the answer to `ping` when there is no track to report.

#### `bye`

`{ "type": "bye" }`: the host is disconnecting on purpose. The device may go idle at once instead of
waiting for its timeout.

### 4. Device → host

#### `hello`

| field | type | |
|---|---|---|
| `protocol` | integer | `1` |
| `device` | string | name shown to the user |
| `firmware` | string, optional | |
| `session` | string | echoed from the host's `hello`; absent in an unsolicited hello |
| `screen` | object, optional | `{ "width": 800, "height": 480 }` |
| `want` | object, optional | see section 5 |

#### `ping`

`{ "type": "ping" }`: see section 2.

#### `command`

| `action` | extra fields | |
|---|---|---|
| `playPause` | | toggle |
| `play`, `pause` | | |
| `next`, `previous` | | |
| `volume` | `delta` (± percent) or `value` (0–100) | changes the **player's** volume, not the system's |
| `seek` | `position` (ms) or `delta` (± ms) | |

The host answers a command that changed something the way it reports any change: with a `state`
message. There is no separate acknowledgement.

### 5. What a device asks for

`want` in the device's `hello`:

| field | values | default | |
|---|---|---|---|
| `lyrics` | `"words"`, `"lines"`, `"none"` | `"lines"` | `"words"` adds the `words` array to each line |
| `artwork` | `false` or `{ "size": 480, "mime": "image/jpeg" }` | `false` | `size` is the longest edge in pixels |
| `theme` | boolean | `false` | |

A device on a slow UART should ask for little: `"lines"` and no artwork is about 3–6 KB per song.
A `state` message is about 90 bytes; word-synced lyrics for a four-minute song 25–60 KB; a 480 px
JPEG cover 25–50 KB (35–70 KB as base64).

### 6. Example

```
→ {"type":"hello","protocol":1,"app":"better-lyrics","version":"3.2.0.4","session":"k3f9x2"}
← {"type":"hello","protocol":1,"device":"Desk display","firmware":"1.0.0","session":"k3f9x2","screen":{"width":800,"height":480},"want":{"lyrics":"words","theme":true,"artwork":{"size":480,"mime":"image/jpeg"}}}
→ {"type":"track","id":"dQw4w9WgXcQ","title":"Never Gonna Give You Up","artist":"Rick Astley","album":"Whenever You Need Somebody","duration":213000}
→ {"type":"state","id":"dQw4w9WgXcQ","playing":true,"position":18250,"rate":1,"volume":70,"muted":false}
→ {"type":"lyrics","id":"dQw4w9WgXcQ","status":"ok","sync":"word","count":58,"source":"Better Lyrics"}
→ {"type":"line","index":0,"start":18800,"end":22100,"text":"We're no strangers to love","words":[[18800,420,"We're "],[19220,310,"no "],[19530,880,"strangers "],[20410,300,"to "],[20710,1390,"love"]]}
→ …
→ {"type":"lyrics_end","id":"dQw4w9WgXcQ"}
→ {"type":"artwork","id":"dQw4w9WgXcQ","mime":"image/jpeg","width":480,"height":480,"size":31337,"chunks":11}
→ {"type":"artwork_chunk","seq":0,"data":"/9j/4AAQSkZJRgABAQ…"}
→ …
← {"type":"ping"}
→ {"type":"state","id":"dQw4w9WgXcQ","playing":true,"position":20260,"rate":1,"volume":70,"muted":false}
← {"type":"command","action":"volume","delta":-4}
→ {"type":"state","id":"dQw4w9WgXcQ","playing":true,"position":20391,"rate":1,"volume":66,"muted":false}
```

## How Better Lyrics fills it in

**Connecting.** The dock button calls `navigator.serial.requestPort()` with no filters: the user may
pick any port. A port that was granted before is reopened without a click on load, when the device is
plugged in (`connect` on `navigator.serial`) and, after a failure, on a retry that backs off from one
second to thirty. Disconnecting with the button sends `bye`, closes the port and gives its permission
back, so it stays closed until the user connects again. Switching the setting off closes the port
but keeps the permission.

**Order and limits.** Messages leave by priority: `hello`/`pong`/`bye`, `track`, `state`, `theme`,
the lyrics block, the artwork. Each kind has one slot, so a newer message replaces the unsent older
one, a `track` for another id drops the lyrics and artwork still queued for the previous one, and
nothing piles up behind a slow device. A `state` is built at the moment it is written. No more than
about ten a second go out, except that the answer to a `ping` and the first `state` of a new track
never wait. The theme is one short line and is ready at once, so it leaves ahead of the lyrics and
the artwork, which follow as they load.

**Track.** `id` is the video id. Title, artist, album and `artworkUrl` come from the queue data
Better Lyrics already reads for its own views, and fall back to what the player reports. If they
arrive after the first `track`, the track is sent again under the same id, followed again by its
lyrics and artwork, because a device is free to start a track over when it hears of it.

**State.** `playing` is the player's own "playing and neither buffering nor seeking". `volume` is the
YouTube Music volume slider, `muted` the video element's flag. During an ad the song is reported
paused where it stood.

**Lyrics.** `"loading"` goes out as soon as the player reports a track whose lyrics are not loaded,
and the block when they are; `"none"` when the search found nothing; `"error"` when a lookup failed,
which lasts until a retry succeeds. The block is sent again whenever what the side panel shows
changes (a better provider, a translation or romanisation arriving, the source being switched, the
sync offset being nudged) and reads differently from the block sent before. The mapping
(`lyricsBlock.ts`):

* Lines are sorted by start. `end` is the line's own `startTimeMs + durationMs`; only a line without
  a duration borrows the start of the next line, or the end of the track.
* One `words` entry per timed part, in the order the line holds them. A part that is only whitespace
  becomes the trailing space of the word before it, a change of voice always gets a space, and the
  line's `text` is the entries joined. Background parts carry `(backgroundGroup ?? 0) + 1` as the
  fourth element.
* Translation and romanisation are the ones the side panel shows for the line, from the provider or
  from the translation service.
* The listener's sync offsets (global, per song, per sync type) are added to every time. The theme's
  own lead is not: it travels as `--blyrics-timing-offset` and `--blyrics-richsync-timing-offset`,
  and applying it is up to the display.
* Unsynced lyrics have `sync: "none"` and times of 0. Instrumental breaks are lines with
  `instrumental: true`.

**Artwork.** The cover is the queue's thumbnail at the size the device asked for, then the video's
own frames. It is scaled to fit the requested size without ever being enlarged, encoded in the
requested type at quality 0.85 and cut into chunks of 3072 bytes. When nothing loads, or the browser
cannot write the requested type, the header says `size: 0, chunks: 0`.

**Theme.** The nineteen tokens above are read where the lyrics are styled and resolved on a hidden
probe element: colours end up as sRGB `rgba()`, lengths as `px`, times as `ms`. A token that does
not resolve is left out. `name` is the applied theme's name when Better Lyrics knows it. The message
is sent again when a theme change, or a new cover under a theme that takes its colours from the
cover, changes the resolved values.

**Commands.** `playPause`, `next` and `previous` go through the same bridge as the extension's own
controls. `play` and `pause` toggle only when the video element is not already in that state.
`volume` moves the YouTube Music slider. `seek` uses the bridge's seek while playing; a paused
player is moved through its video element instead, because the bridge's seek also resumes playback.
