# Plan

**Goal:** Amma FM, a free, server-less "real radio" for Amma's YouTube songs and stories: two lists
(Songs: Bhakti, Telugu, Hindi, English, Spanish, French; Stories: Telugu, Hindi, English, Spanish, French),
and whichever language is pressed plays everything in that language, on repeat. Everyone shares one
programme per station and every song plays from its first note (`?mode=live` keeps strict same-second sync);
**everything she uploads joins by itself** (videos and Shorts, on every channel); vintage
valve-radio look; Telugu first.

## Architecture

1. **Hourly GitHub Action** (`.github/workflows/radio.yml`), job `refresh` in the `Youtube_API_Key`
   environment, runs `scripts/refresh.ts`:
   - **discovers** every upload of every channel: YouTube Data API v3 (uploads playlist `UU…`, Shorts
     playlist `UUSH…`, `videos.list` for every listed video, every run) when the key exists, otherwise the
     keyless path (yt-dlp `--flat-playlist` of the _Videos_ and _Shorts_ tabs, per-Short metadata lookups,
     RSS for dates and descriptions, oEmbed for "can it be embedded?"). Metadata only; no media is
     downloaded;
   - decides **eligibility** (`src/lib/eligibility.ts`): Shorts ≥ `shortsSongMinSeconds` are songs, shorter
     ones are teasers, serial episodes always play, "can't tell yet" is `pending` and retried;
   - **classifies** (`src/lib/classify.ts`): kind (song/katha), language, bhakti + deity, serial; from
     override > playlist > channel > title > description > channel default (a story's language must be
     written; an all-English title alone doesn't make it English);
   - extends an **absolute wall-clock schedule** (`data/schedule.json`) 48 h ahead for every station in
     `config/stations.json` with the pure `buildSchedule()` (seeded shuffle per cycle or upload order for
     `oldest-first` stations, new uploads first, never rewrites the next 10 min; a station whose
     definition changed is re-planned after that lock). `OFFLINE=1` skips YouTube and only re-sorts and
     re-schedules the stored catalogue;
   - writes `data/health.json` + `radio-alert.md` (→ the "Radio needs attention" issue);
   - commits `data/*`, builds the site and uploads the Pages artifact. Job `deploy` (environment
     `github-pages`) publishes it, retrying once.
2. **Static client** (Vite + React + TS) loads `data/schedule.json` and calibrates its clock against the
   HTTP `Date` header. By default each listener has a "listener time" (clock − lag): tuning in starts the
   song on air from 0:00, the next one starts when it ends, and ads/buffering/pauses delay the programme
   instead of cutting songs (after 45 min behind, or past the schedule's history, it rejoins the station).
   Videos that error are skipped for a while (5 min / 1 h) and retried; a real-time watchdog reloads a
   stuck song once, then moves on. `?mode=live` keeps strict same-second sync instead: seek into the
   current slot, re-seek on > 2 s drift, a deterministic filler shared by all listeners for videos that
   error. If the job ever stops, a modulo "fallback mode" over a stable order keeps playing forever.
   `#status` renders `data/health.json`.

## Where the code lives

- Pure, unit-tested logic shared by job + client:
  `src/lib/{classify,eligibility,schedule,stations,shuffle,now-playing,duration,config}.ts`.
- Job: `scripts/{refresh,youtube,io,export-public,check-health}.ts`.
- UI: `src/components/*` (StationKeys, TuningDial, StatusPage…), `src/styles/*`, `src/useRadio.ts`.

## Next

- Phone-first extras: up next / recently played, sleep timer, share button, large-text mode.
- Programme clock (IST: bhakti mornings, deity of the day), festival/season songs.
- Her voice as a station ID between songs (not recorded yet).
- Instant pickup: a small upload notifier (YouTube WebSub) calling the `repository_dispatch` trigger.

## Reference repos

- hfactor/cinema-radio — architecture idea only (no license; no code copied).
- tahsingibi/orbitcast (MIT) — clock calibration / drift-correction approach (re-implemented).
- satelllte/react-knob-headless (MIT) — knob dependency.
- ouestlabs/audio-ui, captbaritone/webamp, masterji-ka-radio — visual inspiration only.
