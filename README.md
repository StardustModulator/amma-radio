# 📻 Amma FM · అమ్మ తీయని కథలు & మృదు మధుర పాటలు

_Amma's sweet stories & gentle, melodious songs_

A 1950s valve-radio web app that plays Amma's YouTube songs and stories **like a radio programme**: pick a
language, press POWER, and everything she has made in that language plays one after another, **each from
its very first note**, round and round forever. **Everything she uploads joins by itself**: videos and
Shorts, on all of her channels. Works on phones and computers (keyboard: ← → change station, 1–6 pick from
the open list, Space turns it on/off). Nobody lists songs anywhere. No servers, no database, no cost:
GitHub Actions + GitHub Pages.

**Live:** https://stardustmodulator.github.io/amma-radio/ · **Health:** [`#status`](https://stardustmodulator.github.io/amma-radio/#status)

| Computer                                 | Phone                         |
| ---------------------------------------- | ----------------------------- |
| ![computer](docs/screenshot-desktop.jpg) | ![phone](docs/screenshot.png) |

---

## 📻 The stations

Two lists, like the band switch of an old valve set: **పాటలు · Songs** and **కథలు · Stories**, with one
big ivory key per language. **Whichever language you press, everything in that language plays** (all
its songs, or all its stories) and then repeats, forever. The dial (songs on the left half, stories on
the right), the ◀ ▶ buttons, the TUNING knob and the ← → keys all tune too.

| MHz  | Songs · పాటలు                  | Plays                                                 |
| ---- | ----------------------------- | ----------------------------------------------------- |
| 88.6 | 🙏 భక్తి పాటలు · Bhakti Songs    | every devotional song, any language (default station) |
| 90.2 | 🎵 తెలుగు పాటలు · Telugu Songs  | every Telugu song, bhakti ones included               |
| 91.8 | 🪔 హిందీ పాటలు · Hindi Songs     | every Hindi song                                      |
| 93.4 | 🎶 ఇంగ్లీష్ పాటలు · English Songs | every English song                                    |
| 95.0 | 💃 స్పానిష్ పాటలు · Spanish Songs  | every Spanish song                                    |
| 96.6 | 🥐 ఫ్రెంచ్ పాటలు · French Songs   | every French song                                     |

| MHz   | Stories · కథలు                  | Plays                                                                  |
| ----- | ------------------------------- | ---------------------------------------------------------------------- |
| 99.4  | 📖 తెలుగు కథలు · Telugu Stories  | every Telugu story, comedy skit and serial (_Sri Rama Kadha 1, 2, 3…_) |
| 101.0 | 🏮 హిందీ కథలు · Hindi Stories     | every Hindi story                                                      |
| 102.6 | 📚 ఇంగ్లీష్ కథలు · English Stories | every English story                                                    |
| 104.2 | 🌵 స్పానిష్ కథలు · Spanish Stories  | every Spanish story                                                    |
| 105.8 | 🗼 ఫ్రెంచ్ కథలు · French Stories   | every French story                                                     |

Songs play in a shuffled order that changes each time round; stories play **oldest first**, so serial
episodes stay in sequence. A language with nothing in it yet is a dimmed **త్వరలో · Coming soon** key; it
starts playing by itself on the next hourly run after her first upload in that language.

A link can open a station directly: `…/amma-radio/?station=telugu` (ids: `bhakti telugu hindi english
spanish french stories-te stories-hi stories-en stories-es stories-fr`; old links with `mix` open Bhakti
and `katha` opens Telugu Stories). The radio also remembers the last station on each phone.

### Telling the radio what language a story is in

Everything on the stories channel is a story. A story is **Telugu unless its title or description says
otherwise**, because her Telugu skits often have English titles. For another language, write the language in
the title, or at the start of the description (only its first few lines are read):

| Language | Write (any one)                             |
| -------- | ------------------------------------------- |
| Hindi    | `Hindi`, `हिंदी`, or the title in Devanagari |
| English  | `English`                                   |
| Spanish  | `Spanish`, `español`                        |
| French   | `French`, `français`                        |

A story uploaded to one of the song channels is found by its title: _story, katha, kadha, kahani, comedy,
skit, cuento, histoire, conte, కథ, कहानी…_ (unless the title also says _song_, _paata_, _bhajan_…).

Stations live in [`config/stations.json`](config/stations.json) → `stations`. Each one says what it
`match`es (`kind`: song/katha, `lang`: te/hi/en/es/fr, `category`: bhakti/general, optional `channels`),
so adding a station (say, a Shiva-only one later) is a few lines of JSON, no code.

## 🤖 How a new upload reaches the radio (automatic)

Every hour (GitHub runs it a little irregularly) the **Radio — refresh, build & deploy** workflow:

1. reads the **complete** upload list of each channel in `config/stations.json` → `channels`, videos and
   Shorts, plus each video's title and description;
2. decides whether it can play:
   - **Shorts of 60 s or more are songs** and play. Shorter Shorts are teasers/greetings and are skipped
     (on the stories channel every comedy skit plays; that channel has its own `rules`).
   - Numbered serial episodes (_sri rama kadha 3_, _part 2_, _భాగం 4_) always play, as stories.
   - Private, unembeddable, live/premiere and over-an-hour videos wait or are skipped.
   - If YouTube won't say whether a short video is a Short, it is **not** dropped: it waits and is retried
     every run (and shows on the status page).
3. sorts it, from its title first and its description second:
   - **song or story**: everything on the stories channel is a story; numbered serials and titles that say
     _story / katha / comedy / skit / cuento…_ are stories; everything else is a song;
   - **language**: Telugu/Devanagari script, words like _Hindi song_ / _español_ / _chanson_, all-English
     titles (for songs only: stories need the language written, see above); otherwise the channel's
     default (Telugu for the songs and stories channels, English for the English channel, which only ever
     produces English/Spanish/French);
   - **bhakti**: deity names in Telugu, Devanagari or her romanised spellings (_శివ, లలిత, బాలా త్రిపుర,
     narayana, ayyappa, Srikrishnasong…_) or devotional words (_భక్తి, హారతి, శరణు, om namah…_) in the
     title or the first line of the description (she writes e.g. _"Sri Bala Tripura Sundari Devi Bhakthi
     Geetham"_ there);
4. extends every station's 48-hour schedule (new uploads jump the queue), commits `data/`, rebuilds and
   publishes the site;
5. writes a health report and opens a **"Radio needs attention"** GitHub issue if anything has been stuck for
   a day (an upload that hasn't reached the radio, or a channel that couldn't be read); the issue closes
   itself when things are fine again.

Every run re-checks everything, so changing a rule in `config/stations.json` re-sorts old uploads too, and
if she renames a video it is re-sorted on the next run. When a station's definition changes (what it
`match`es, its order), its programme is re-planned from scratch after the 10 minutes already on air.

### Got one wrong?

Each video in `data/catalog.json` has a `why` ("lang: title says es; bhakti: title names devi"). To correct
one, add its video ID to [`config/classification-overrides.json`](config/classification-overrides.json):

```json
{ "VIDEO_ID": { "category": "bhakti", "deity": "devi", "language": "te", "kind": "song" } }
```

Any field may be left out. Overrides beat everything else. `rules.denyVideoIds` never plays a video;
`rules.allowVideoIds` plays one even if it's short.

### The status page

[`#status`](https://stardustmodulator.github.io/amma-radio/#status) shows the last check, every station's
song count, and per channel: how it was read, what's on YouTube vs. on the radio, the newest upload and
whether it's on air, what was skipped and why, and anything still waiting.

## 🔑 The YouTube API key

The workflow reads the key from the secret **`Youtube_API_Key`** in the GitHub **environment**
**`Youtube_API_Key`** (Settings → Environments). With the key every run reads exact durations, dates and
descriptions from the official YouTube Data API (about 5 of the 10,000 free daily quota units per channel
per run). The key is only used by the workflow; it never reaches the website (CI fails if it would).

Without a key the job falls back to a keyless listing (yt-dlp `--flat-playlist` + RSS + oEmbed). That
works for most videos, but YouTube often asks cloud servers to "confirm you're not a bot", so new Shorts
can wait until the key works. The status page says which one is in use ("Read via: YouTube Data API ✅").

To check it works: **Actions → Radio — refresh, build & deploy → latest run → "Which YouTube source?"**
should say _Using the YouTube Data API key ✅_.

### Force a refresh

**Actions → Radio — refresh, build & deploy → Run workflow** (tick _Re-check every upload_ for a full
re-crawl). Something outside GitHub can also trigger it: `POST /repos/{owner}/{repo}/dispatches` with
`{"event_type":"refresh"}`. That's the hook for a future instant "she just uploaded" notifier.

## 🎙️ Later: Amma's own voice

The design leaves room for a station ID in her voice ("You're listening to Amma FM…") played
between songs. It isn't built yet: when she records one, it gets added as a short jingle slot in the
schedule.

---

## Point `radio.<her-domain>` at it (later)

1. At the domain registrar's DNS page add: **Type `CNAME`, Name/Host `radio`, Value `stardustmodulator.github.io.`**
2. GitHub → this repo → **Settings → Pages → Custom domain** → `radio.<her-domain>` → **Save**.
   Wait for the DNS check ✅, then tick **Enforce HTTPS**.
   (With GitHub-Actions deploys the domain lives in Settings; a `CNAME` file isn't needed. If you want one
   anyway, put `public/CNAME` containing `radio.<her-domain>`.)
3. **Settings → Secrets and variables → Actions → Variables → New variable**: `PAGES_BASE` = `/`
   (the site then lives at the domain root instead of `/amma-radio/`). Re-run the workflow.
4. Update `siteUrl` in `config/stations.json`.
5. Recommended: verify the domain under your GitHub account → **Settings → Pages → Verified domains** to prevent takeover.

---

## How the schedule and playback work

```
time ─────────────────────────────────────────────────────────────────────▶
       │ song A (237 s) │ song B (207 s) │ song C (240 s) │ NEW upload │ …
       ▲ start=1795100000000   ▲ start = A.start + 237 000 ms      ▲ inserted after the 10-min lock
                 you open the radio here → B plays from 0:00, then C from 0:00, …
```

**Two ways to listen.** The station's programme (what plays, in which order) is the same for everyone.

- **Default: every song from its first note.** Turning the radio on (or changing station) starts the song
  that's on air _from the beginning_; when it ends, the next one starts from 0:00. Ads, buffering and
  pauses delay your programme a little instead of cutting into the song.
- **`?mode=live`** (e.g. `…/amma-radio/?mode=live`): strict "real radio". Every listener hears the same
  second, so you join the song in progress (at 0:50, 1:21, …) and after an ad the song jumps ahead to
  where everyone else is. The rest of this section describes this mode's clock sync.

- The job writes **absolute start times** (unix ms) 48 h ahead. Adding songs never shifts what's playing.
- Each full pass is a **seeded shuffle** (same order for everyone), no immediate repeats across passes.
- New uploads (published and first seen < 7 days ago) play next, right after the locked next-10-minutes.
  Stations marked `"order": "oldest-first"` (all the story stations) play in upload order instead, so
  serial episodes stay in sequence.
- The browser calibrates its clock from the HTTP `Date` header (3 samples, lowest round-trip), then every
  500 ms re-seeks if it drifts > 2 s. Ads (player duration ≠ song duration) pause the correction.
- A video that errors (blocked/removed) is replaced for the rest of its slot by a **deterministic filler**
  that every listener computes identically; the next job run removes it from the schedule.
- If the job stops for days, the radio keeps playing in **fallback mode** (modulo over a stable order).
  Re-enable: **Actions** → the workflow → **Enable workflow** (GitHub pauses crons in repos with no
  activity for 60 days; the hourly data commits normally prevent that).

## YouTube rules we follow

- Audio only via the official IFrame player; never downloaded, proxied or re-streamed.
- The player is always visible (≥ 200×200 "Picture Window"), never covered; **TV** makes it bigger.
- Playback starts only after **POWER** is pressed and the window is at least half on screen.
- Referrer is not suppressed. The API key never reaches the browser (CI checks `grep -r AIza dist`).

## When something doesn't play

A panel under the picture says what is wrong and offers **Try again**. It never starts playback by itself.
See the [offline phone view](docs/offline.png). Dense text uses locally bundled Roboto
([Apache 2.0](public/fonts/Roboto-LICENSE.txt)) with script-specific fallback.

| What happened                                              | What she is offered                                       |
| ---------------------------------------------------------- | --------------------------------------------------------- |
| No internet, or the station list didn't load               | Try again                                                 |
| The YouTube player didn't open (error, or 20 s of nothing) | Try again, or her channels on YouTube                     |
| 3 errors in a row, or 45 s with no progress                | Try again, or up to 4 other stations that have programmes |

With the radio off, Try again only reconnects. The automatic skipping and waiting described above is
unchanged. The panel is an [OpenUI](https://github.com/thesysdev/openui) program built from a fixed template
(`src/lib/recovery.ts`) and rendered by `src/components/StationRecovery.tsx`; no AI model is involved.

## Known limitations

- **Phones:** YouTube usually stops when the screen locks or the browser goes to the background. Lock-screen
  controls may not appear on every device. That's a platform limit, not a bug.
- YouTube may show ads on monetized videos; the radio waits them out (the song starts after the ad).
- GitHub's hourly schedule is best-effort: a new upload usually reaches the radio within 1–3 hours (a new
  song plays next; a new story joins the end of the current round of stories).
- In `?mode=live`, listeners are in sync to about ±1–2 s (HTTP `Date` header has 1-second resolution).

## Troubleshooting

| Symptom                                           | Check                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A song is on the wrong station                    | `data/catalog.json` → its `why`; add it to `config/classification-overrides.json`.                        |
| A new upload isn't on the radio                   | `#status` → the channel's _Not played_ / _Waiting_ lists say why (`short`, `private`, `not_embeddable`…). |
| A real song under a minute is skipped             | Add its ID to `rules.allowVideoIds`, or lower `rules.shortsSongMinSeconds`.                               |
| Status says "keyless listing"                     | The API key isn't reaching the workflow: check the `Youtube_API_Key` environment and its secret.          |
| A "Radio needs attention" issue opened            | It lists exactly what is stuck; it closes itself once fixed.                                              |
| Site shows old songs only / "Playing from memory" | The hourly job stopped: Actions → enable the workflow / Run workflow.                                     |
| Custom domain 404                                 | Did you set the `PAGES_BASE` variable to `/` and re-run?                                                  |

## Development

```bash
npm ci
npm run dev            # http://localhost:5173/amma-radio/
npm run refresh        # run the job locally (needs YOUTUBE_API_KEY in env, or yt-dlp on PATH)
OFFLINE=1 npm run refresh   # re-sort + re-schedule the stored catalogue only (after editing stations or rules)
npm run lint && npm run typecheck && npm test
npm run build && npx playwright install chromium && npm run test:e2e
```

Stack: Vite + React 18 + TypeScript (strict), plain CSS + inline SVG, Vitest, Playwright, ESLint, Prettier.
See [`docs/PLAN.md`](docs/PLAN.md) for the architecture.

## Credits

- Sync approach (clock calibration from the lowest-RTT sample, drift re-seek, ad detection) inspired by
  [tahsingibi/orbitcast](https://github.com/tahsingibi/orbitcast) (MIT) — re-implemented here.
- Schedule-as-static-JSON idea from [hfactor/cinema-radio](https://github.com/hfactor/cinema-radio) (idea only).
- Knobs: [react-knob-headless](https://github.com/satelllte/react-knob-headless) (MIT).
- Fonts: Dune Rise by Fontswan (bundled, SIL OFL: `public/fonts/License.txt`); Mandali and Noto Sans
  Devanagari (Google Fonts, SIL OFL) for the letters Dune Rise lacks.
- Recovery panel: [OpenUI](https://github.com/thesysdev/openui) (MIT).
- `public/sounds/static.mp3`: generated with ffmpeg for this project (CC0).
- All songs and stories © Aria Amruth. Code: MIT.
