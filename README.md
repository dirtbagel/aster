<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="128" alt="Aster icon"></p>

<p align="center"><a href="https://github.com/dirtbagel/aster/releases/latest/download/Aster-Setup.exe"><b>Download Aster for Windows</b></a> · <a href="https://github.com/dirtbagel/aster/releases/latest">Latest release</a></p>

<h1 align="center">Aster</h1>

<p align="center">A now-playing window for your second screen, wrapped in light from the album art.</p>

> [!NOTE]
> **Aster is feature complete and in maintenance mode.**
>
> The feature set is finished, and I intend to leave it as it is. Aster still gets security
> updates, bug fixes and general maintenance, but these arrive **eventually, not immediately**.
>
> No new features are planned. One *could* be added if enough people ask for the same thing, so
> you're welcome to [request a feature](https://github.com/dirtbagel/aster/issues/new?template=feature.yml)
> or add a 👍 to [one already there](https://github.com/dirtbagel/aster/issues?q=is%3Aissue%20label%3Aenhancement%20sort%3Areactions-%2B1-desc).
> Found a bug? [Report it](https://github.com/dirtbagel/aster/issues/new?template=bug.yml).
> Found a security problem? Please [report it privately](SECURITY.md).

Aster is a compact, always-available player window. The background takes its colours
from the current album art, under frosted-glass controls, and a visualizer glows around
the art in time with the music.

It reads and controls playback through Windows' media controls (the same feed as the
volume flyout), so it works with Spotify, browsers (YouTube Music, SoundCloud…),
Apple Music, Media Player and most other apps, with no accounts or sign-in.

What changed in each version is on the [releases page](https://github.com/dirtbagel/aster/releases).

## Run

```powershell
npm install
npm run tauri dev      # development, with hot reload
npm run tauri build    # installer under <target-dir>/release/bundle/nsis
```

**Test builds.** `npm run tauri build -- --config src-tauri/tauri.sunrise.conf.json` builds
**Aster Sunrise**: the same app under another name and id, so it installs beside your
everyday Aster with its own settings and Spotify connection, and doesn't open at login.
Every pull request builds it on GitHub (the *Build* check), with the installer attached
to the run under *Artifacts*.

Needs Windows 10 or 11 (WebView2 is built into Windows 11), Node.js and Rust. If your
project path is very deep and the Windows linker hits its path-length limit, point Cargo
at a shorter build folder, for example with `src-tauri/.cargo/config.toml`:

```toml
[build]
target-dir = "C:/build/aster"
```

## Updates and releases

Aster updates itself. Shortly after it starts, and twice a day, it looks at the newest
release here for a newer version. With **Update automatically** on (Settings › About, the
default), one found at start-up installs straight away; one found later shows a small
notice to click when it suits you, so Aster never restarts mid-song. Installing closes
Aster, shows a small progress bar and opens it again. **Check for updates** and
**Update now** are under Settings › About.

- **A version tag publishes an update.** Set the version in all five of `package.json`,
  `package-lock.json` (both top-level entries), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`
  (the `aster` entry) and `src-tauri/tauri.conf.json` (and keep Aster Link's own `src-tauri/link/Cargo.toml` and
  `src-tauri/link/Cargo.lock` in step), merge, then tag that commit
  (`git tag v1.2.0`, `git push origin v1.2.0`). The build checks the tag matches the
  version, signs the installer, and publishes it as the latest release with `latest.json`,
  the file installed copies read. The download link above always gets this release.
- **Refresh the licence list before a release** if any dependency changed:
  `cargo install cargo-about --locked --features cli` once, then `node scripts/notices.mjs`.
  It rewrites `src-tauri/THIRD-PARTY-NOTICES.txt`, which installs beside Aster.
- **The main branch publishes previews** ("Aster (build N)", marked pre-release) for trying
  out what's been merged. They never reach anyone on their own.
- **Updates are signed.** Each copy of Aster knows the public half of the update key and
  refuses an update that isn't signed with the private half, or whose signature names a
  different version than `latest.json` announces (so an old installer can't pose as a new one). The keys are set up once in the
  repository's *Settings › Secrets and variables › Actions*: the variable `UPDATER_PUBKEY`
  (the public key) and the secrets `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (made with `npx tauri signer generate`). Keep a copy of
  the private key and its password somewhere safe: without them, installed copies can't be
  updated and people would have to reinstall by hand.
- Test builds (Aster Sunrise) and copies built on your own PC don't have the key: they say
  when a new version is out and link to the download page.

### Version numbers

Each part of a version number says how big the change is:

- **vX** (v1 → v2): major visual and functionality changes. You will notice these and
  hopefully use them, and they may take some time and some settings changes before they
  feel second nature.
- **vX.X** (v1.1 → v1.2): major or minor visual *or* functionality changes. You may or may
  not notice them, but they are visible and apparent, just not in your face and not
  overhauls.
- **vX.X.X** (v1.1.6 → v1.1.7): bug fixes and general clean-up. You probably won't notice
  these, but you will feel them. Temporary visuals or functionality, things that depend on
  other features, and things not every user sees usually land here too.

Anything smaller than these (a README edit, a comment, a build tweak) doesn't get a version
of its own. Merge it to main and it ships with the next numbered build: tag that release on
a commit that includes it. A tag only carries what was merged before the commit it's on.

## Using it

- Drag the window by its top bar, its buttons included: press one and move, and the window comes with you; a plain click still works the button. Hover to show pin (keep on top), dashboard, full screen, minimise and close. The top bar's clock shows the time and the date (the date steps aside in a narrow window); click it to open the [desk clock](#desk-clock).
- **Style** (Settings › Look › Style and theme): what Aster is made of. Every style has the same pages, buttons and layouts in the same places.
  - **Aster Core** (the default): the look Aster has always had, lit by the album cover, with the sky and the weather behind it.
  - **Retromorphism**: a modern machine that remembers early home electronics, in Dark or Light. Plastic holds things, screens show live readings (the song, the time, the weather, your PC), and keys are for pressing. The player is built into the front of the case, the pages in the sidebar are keys that stay down, and the cards are parts screwed to it, all lit by one lamp above and to the left. It has no sky, weather or album glow. Its own **visualizer** is part of the main screen, in every layout: a Spectrum, two Needles or a Trace. Click it for the next one, or choose in Settings › Music › Visualizer, where it also turns off. In Dull mode the screens go dim and unlit and nothing glows.
  - **Retromorphism colours** (shown while that style is on): twelve ready-made themes (Sunset, Garage, Cherry, Bubblegum, Grape, Cobalt, Lagoon, Phosphor, Avocado, Mustard, Walnut and Platinum), each with a dark and a light version. Or pick **Your main colour** and Aster fills in the screens, the stripes and a tint for the plastic with darker, lighter, stronger and softer shades of it. **Colour by colour** still sets the main keys and lights, the screens and each of the four stripes one at a time, on top of the theme. Everything changes as you pick, in the dashboard too, and writing and icons are made lighter or darker where they need it, so they stay readable.
  - **Wear** (shown while that style is on): how many years the machine has had. **Clean** is fresh from the box, **Loved** has fine marks and keys gone smooth, **Used** is scratched and scuffed, and **Vintage** has yellowed, with rusty screws and faded stripes.
  - Retromorphism has movements and sounds of its own. A new cover tunes in like a picture tube, menus open with an outline that runs from the button, a new title is typed out, keys and switches press down with a knock, and the visualizer's caps hang for a moment before they fall. With Soft sounds on you hear each key go down as you press and come back up as you let go. They are quiet recordings of real ones (the tape keys of a boombox, heavier for play and skip than for small buttons, and an old television's power button for switches) over a soft knock. With Windows' animation effects off, or while a game runs, those movements stop.
  - The settings that belong to the sky, the visualizers, the background colours and the theme editor only show while Aster Core is on, and are kept for when you switch back. The overlay ticker and the phone page always use Aster Core's look.
- **Theme** (Settings › Look): Dark or Light. The side menu and the cards always match: in Dark the cards take the side menu's dark glass, in Light the side menu takes the cards' light glass, tinted with the page's colour.
- **Background colour** (Settings › Look › Colours): the colours can come from the album, the game you're playing, today's space photo or a preset. The presets include Winter, Spring, Summer and Autumn, you can save an album's colours as your own, and plugins can bring a few more (they go away when the plugin is turned off).
- **Theme editor** (Settings › Look › Colours): make Aster yours without touching the colours behind it.
  - **Accent**: "From the colours" (the play button follows the cover, as before) or "My colour", picked with a colour picker. The icon on top switches between dark and light so it stays readable, and Settings warns you if the colour is too faint against the background. Your accent shows in Dull mode too.
  - **Glass**: Clear, Normal or Frosted sets how much of the colours show through the cards and the side menu.
  - **Corners**: Square, Soft or Round (the usual look) for the cards and panels.
  - **Text size**: Small, Normal or Large scales everything in the main window.
  - The defaults (From the colours, Normal, Round, Normal) look exactly like before.
- **Settings** has eleven categories, most with topics inside. The search box finds a setting by its name or by other words for it ("color", "backup", "startup"), says where it lives and lets you change it right there. It comes back on the page you left it on, so you can hop out to see what a setting does and straight back in. After five minutes away it opens at the start again.
- The source chip picks which app to control, or "Follow what's playing".
- **Set-up page**: on the first start, and once after each update, one sheet with the settings most people pick first: style, theme, Dull mode, the visualizer, ignored apps, opening at login, keeping on top and sounds. It starts from what is set now and changes nothing by itself; it waits while a game runs. Settings › General shows it again.
- **Ignored apps** (Settings › Music): one switch ignores every web browser, or pick the apps the player should leave alone, so a video in a browser doesn't take over from your music. Every app that has played something is listed. An ignored app is never shown, its sound doesn't move the visualizer and it doesn't count as listening. (Browsers never count as [listening](#sky-and-today), ignored or not.) Windows only says which app plays, not which web page, so ignoring a browser ignores everything in it.
- **Apple Music** (the Windows app) shows its song, artist, album and cover, with its own volume and the visualizer. **YouTube in a browser** shows the video's title, channel and whole picture. Neither shares its queue, likes or tempo with Windows, so Up next, Like and BPM stay with Spotify.
- Space toggles play/pause while the window has focus.
- "Dull mode" in Settings › Look (or the D key) turns off the page colours, the album wash and the glow for a plain, low-key look (remembered). "Dull while gaming" does the same on its own while a game runs (off by default).
- **Breathing light** (Settings, on by default): the glow behind the player slowly swells and drifts while music plays. It stops when music pauses, when Aster is hidden or covered, while a game is running, and when Windows' animation effects are off. Only the graphics card moves it, so nothing is redrawn. New songs cross-fade their colours over 1.5 seconds.
- **Cover motion** (Settings › Music › Effects, off by default): the album cover drifts and zooms very slowly on the Music page, and cross-fades softly into the next song's cover. It stops while a game runs, in Dull mode, when Aster is hidden or covered, and when Windows' animation effects are off.
- **Song mood** (Settings › Music › Effects, off by default): Aster works out how lively each song is, and how dark or bright it sounds, and lets that set the pace of the sky. For a calm song the stars on the Music page and the sidebar drift at about 0.6 times their usual speed, the Dust visualizer drifts slowly with soft swells, long fades and fewer bright specks, and the glow breathes about once every 12 seconds. For a lively song the stars move about 1.5 times faster, the dust rises quicker, lifts sharply on the beat and sparkles more, and the glow breathes about every 5 seconds. Dark songs cool the dust and the glow slightly and bright songs warm them; the album's colours stay in charge. With Spotify connected, Aster uses the song's energy, mood and tempo from ReccoBeats (the same numbers as Song info). Without it, Aster makes a rougher guess from what the visualizer already hears during the first 18 seconds or so of a song (how often the kick drum hits, how loud it is, how much treble), so the visualizer needs to be on and the Music page open. A new song eases in over about 14 seconds, nothing changes while music is paused, and each song's mood is remembered on this PC (the last 400 songs) so a song you've heard before sets its mood at once; clearing the listening history (Settings › Music › Listening history) forgets them too. Speeds change smoothly without restarting anything. Song mood changes nothing while a game runs or in Dull mode, and with Windows' animation effects off it changes nothing that moves.
- **Stars when paused** (Settings › Background › Stars and sky): **No change** (the default) leaves the stars drifting when the music pauses; **Slow, then stop** eases them to a standstill over about six seconds, and they set off again when it plays.
- **The real sky** (Settings › Background). Each of these has its own switch and starts off. They use your weather place (Settings › Weather and alerts › Place) and the time on your PC; only the aurora fetches anything. None of them shows in Dull mode or while a game runs, and anything that moves pauses when Aster is hidden or covered and holds still when Windows' animation effects are off.
  - **Real constellations:** at night the stars behind the Music page are the bright stars really above your place (about 500 of them, from the public-domain Yale Bright Star Catalogue built into Aster), facing south (north if you live south of the equator), with faint lines joining 28 of the main constellations. They are worked out every four minutes and fade across, so they turn slowly with the real sky; the brightest twinkle gently. On World › Sky view the same stars and figures appear, and hovering a figure (or tabbing to it) shows its name.
  - **Moon in the night sky:** the moon at its real phase, on the side of the sky it is in and higher as it climbs, while it is up at night (Music page), with its grey seas and a soft edge between its light and dark sides. It keeps clear of the cover, the song's name and the top bar, whatever the window's shape.
  - **Real-time sky** (under Living background): instead of four looks, the backdrop moves smoothly through the whole day from where the sun really is: night, blue hour, dawn, sunrise, morning, midday, afternoon, golden hour, dusk, with a soft glow low on the side the sun is on. Mornings lean rose and gold, evenings orange and violet. It changes a little at most once a minute.
  - **Meteor nights:** a falling star now and then on clear nights, and one every 15 to 45 seconds on the nights of the big yearly showers (Quadrantids, Lyrids, Eta Aquariids, Perseids, Orionids, Leonids, Geminids, Ursids and others, from a built-in list of peak dates). On those nights the Weather page names the shower.
  - **Aurora:** when the planetary K index is high enough for the northern or southern lights to reach your latitude, soft green and violet curtains, folded and brightest along their lower edge, sway slowly across the top of the backdrop at night. Aster asks NOAA's Space Weather Prediction Center (public domain, no account) for the latest K index at most once an hour, and only at night while the switch is on.
  - **Eclipses:** on the day of a solar or lunar eclipse you can see from your place, World › Sky view and the desk clock say so, with the time it peaks. Aster carries every solar and lunar eclipse from 2026 to 2035, except the faint penumbral lunar ones that hardly show. A lunar eclipse counts when the moon is up where you are at its peak. A solar one is worked out for your own place: the time is when most of the sun is covered there, and it's called partial, annular or total by what you'll see. The times are good to about a minute, but near the edge of a total eclipse's path use a proper map, and never look at the sun without eclipse glasses.
  - **Weather moves with the wind** (under Living background): rain and snow, behind the pages and down the sidebar, slant with the real wind where you are (direction and speed from MET Norway, already in the forecast).
  - **Storm glow** (under Living background): during thunder the sky glows softly now and then, swelling and fading over a few seconds. Never a flash or a flicker.
  - **Frost** (under Living background): below freezing, faint fern-like frost creeps in from the corners of the window, more the colder it is, and melts away when it warms up.
- **Live preview** (top of Settings › Background, off until you switch it on): a small picture of the player and background with your current choices: the sky, stars, moon, glow, Song mood, visualizer style, clock face and theme. The **Time of day** slider shows how the sky looks at any hour (with Real-time sky on, the exact colours) without changing the real window; **Now** goes back to the present. Only its little visualizer moves, about 12 times a second, while you can see it; it holds still in a game or with animation effects off, and stops when you leave Settings.
- **Soft sounds** (Settings › General › Sounds, off by default): small clicks when you switch pages, tabs and switches, made to sound like a real switch (a quick snap and a soft release, a little different each time), and short chimes for menus and timers. **Welcome sound** (on once Soft sounds is on) plays a soft shimmer of light, about three seconds, when Aster starts. These are made on the spot by Aster itself, with no sound files (Retromorphism's keys are recordings). Every sound stays quiet while a game runs, in Dull mode and while Aster is hidden. 
- The play button takes its colour from the cover.
- **Album art** shows the sharpest cover it can find: Spotify's largest when Spotify is connected, otherwise the Cover Art Archive's (looked up by album and artist), otherwise Windows' own. A cover too small to fill the frame sharply is shown at up to 1.5 times its size on a soft, blurred fill of itself instead of being stretched.
- When something Aster relies on isn't available (the internet, a news feed, the weather service), the card says so with a small coloured dot and a word (Offline, not answering, not set up), keeps the last data dimmed, and offers Try again. Weather updates every 10 minutes, or every 30 while a game runs.
- Shuffle and repeat are greyed out when the app doesn't let Windows change them.

## Up next (Spotify)

Windows doesn't expose any app's queue. For Spotify, connect your account once, with a
Spotify developer app of your own (Aster doesn't share one). Spotify asks for a Premium
account to make one, allows one such app per account, and lets up to five people sign in to it:

1. Create an app at https://developer.spotify.com/dashboard (tick Web API).
2. Add the redirect URI `http://127.0.0.1:43821/callback`.
3. In the player, click **Connect Spotify** (or Settings) and paste the Client ID.

Once connected, the heart saves the current song to Liked Songs and the ⊕ button
adds it to one of your playlists (your own and collaborative ones).

It uses Authorization Code with PKCE (no client secret) with playback-state,
library and playlist scopes. Accounts connected before like/playlist support are
asked to approve the extra access once, the first time either button is used. Tokens are kept in
`%APPDATA%\Aster-player\spotify.json`, encrypted by Windows for your account (since 2.3.1); "Disconnect Spotify account" in the
Settings page deletes them. The queue refreshes on each track change, every minute while music plays and every 5 minutes while
it's paused. Spotify limits how many requests each developer account can make and doesn't publish the
numbers. When a limit is reached, Aster says how long Spotify wants it to wait and asks nothing until then.
Other apps show "Not available".

## Sky and today

Each of these can be turned off under Settings › Weather and alerts.

- **Planes overhead.** When a plane is about to pass over you, a card slides in at the top right with where it's flying from and to, its height and speed. Aster checks the aircraft near you every 3 minutes while it's on screen and times the card for when the plane is closest. Aircraft and routes come from [adsb.lol](https://adsb.lol) (ODbL); routes are kept for 12 hours. "Plane distance" sets how close counts (about 3, 5 or 10 km).
- **Sky alerts.** A notice 10 minutes before the space station passes over in the dark (orbit from CelesTrak), on the night a major meteor shower peaks (a built-in list, nothing downloaded), and when an aurora is likely where you are (NOAA SWPC's Kp forecast, public domain, checked every 3 hours at most). Each kind has its own switch.
- **Morning card.** Once a day, the first time Aster is on screen after the hour you pick (7 AM by default): the weather, NASA's image of the day, the first song you played and how long the day is. Settings › Weather and alerts › Morning card › "Show the morning card now" opens it any time. It's also a My page card.
- **Listening heat map** (My page › Music): when you listen, by day of the week and hour, over the last 4 or 12 weeks. Only apps made for music count: Spotify, Apple Music, iTunes, TIDAL, Deezer, Amazon Music, Qobuz, Pandora, SoundCloud, YouTube Music's desktop apps, foobar2000, MusicBee, Winamp, AIMP, MediaMonkey, Plexamp, Cider and Roon. Browsers, Discord and video players never do (before 2.3 they did, and what was counted then can't be told apart, so it stays until it ages out or you clear it). The minutes played per hour and each day's first song are kept only on this PC; "Keep listening history" turns it off and "Clear listening history" deletes it.
- **Listening recap** (My page › Music): this week or this month (the switch on the card) in music: how long you listened, your busiest day, and your top 5 songs, artists and albums. It counts the same music apps as the heat map. Time per song is kept for 13 months, only on this PC, under the same "Keep listening history" switch and Clear button.
- Alerts and the Overhead card wait while a game is running, unless "Alerts while gaming" is on.

## Volume and links

- **Volume** under the controls sets the playing app's own volume (its slider in the Windows volume mixer), not the whole system's and not through Spotify's API. It never touches the PC's main volume: with nothing playing, or an app that has made no sound yet, the slider is greyed out. Scroll over it to nudge it; the speaker icon mutes. Changes made elsewhere show up here too.
- **Open in Spotify:** with Spotify playing, the title, artist and album open that page in the Spotify app (a search if your account isn't connected).
- **Up next:** click a song to skip ahead to it.
- **Wide layout:** stretch the window wider than it is tall and the art moves left, with the player and Up next on the right.
- **Sleep timer:** the small moon at the end of the volume bar pauses the music after 15, 30, 60 or 90 minutes, or at the end of this song. While it runs the moon is lit, and hovering it shows the minutes left. In the last 30 seconds the music app's volume fades down; once paused, the volume goes back to where it was, so the next play isn't silent. If Aster can only reach the PC's master volume, it just pauses at the time with no fade. Moving the volume during the fade stops the fade. The same choices are in Settings › Clock and timers › Sleep timer, and the timer stops if Aster closes.
- **Wake-up** (Settings › Clock and timers › Wake-up, off by default): pick a time and the days (weekdays to start with). At that time, if nothing is playing, Aster presses play on the music app Windows last reported and fades its volume up from low to where it was over about a minute. If there's no music app to start, a quiet notice says so. Aster has to be running and the PC awake; if the PC was asleep at the time, it still wakes you if it comes back within 5 minutes. It skips a morning while a game is running.

## Limits

- Clicking a queued song skips forward to it, so it only works for songs in the next few spots and needs the app to allow skipping.
- Some apps update their position rarely; the bar extrapolates between updates.

## Layout

- `docs/design-spec.md`: the design spec. How Aster looks and behaves, with every surface and status value; changes are designed against it.

- `src-tauri/src/media.rs`: bridge to Windows media sessions (Windows says when something
  changes; emits `media` and `art` events, takes commands via `media_command`).
- `src-tauri/src/spotify.rs`: optional Spotify account (`spotify/sign_in.rs`, `spotify/library.rs`).
- `src-tauri/src/sys.rs`: PC stats and the game check (`sys/`), asleep unless something shows them.
- `src/main.js`: starts the window; `src/player.js`: the player; `src/color.js`: palette extraction from the cover.
- `src/settings.js`: the Settings page. `src/set-map.js` is its map (categories, topics, search words), and `src/set-panes.js` holds what each topic shows.
- `src/styles/`: the main window's styles, loaded in the order `main.js` lists them.
- `npm run check` (after `npm run build`) opens the built pages in a hidden Edge window with a stand-in for
  Windows and fails if Aster doesn't start or a page or Settings topic doesn't open. Every build on GitHub runs it.
- `npm run check:fixes` (after `npm run build`) does what used to go wrong in bugs that were fixed, so none of
  them comes back unnoticed. The build runs it too. `node scripts/check-fixes.mjs "seek bar"` runs just one.

## Music page layouts

- **Layout** (Settings › Music › Page layout) picks how the Music page is arranged. Other pages keep the small player as before.
  - **Classic** (the default): the layout Aster has always had.
  - **Big art**: the cover as large as the window allows, with a smaller player beside or under it.
  - **Minimal**: just the cover and the song. The seek bar, the buttons and the volume appear when the pointer is over the player or you move to it with the keyboard.
  - **Strip**: one slim row with a small cover, the song and the buttons, for short or very wide windows. Up next is hidden.
  - **Across the room**: a very large cover and title for reading from a distance. The buttons and the side menu (with its stars, rain and snow) fade away after about three seconds with the mouse still, and come back when it moves or you press a key. Turn off **Hide the sidebar too** (under the layouts, shown when Across the room is picked) to keep the side menu on screen while the buttons fade.
  - **Custom**: pick the art size (Small, Medium or Large), the controls under or beside the art, and Up next shown or hidden. Beside the art needs a window wider than it is tall; in a narrow one the controls go under the art.
  - Every layout follows the window as you resize it. With Windows' animation effects off, things show and hide without fading. The dashboard follows Minimal and Across the room too: its buttons and progress line show only under the pointer.

## Desk clock

Settings › Clock and timers › **Clock and idle screen** picks how the clock looks wherever Aster shows it large: the idle screen, the dashboard's Desk clock and My page's Clock card. Each face is shown as a small live preview, ticking with the real time in your colours, so you can see them all before picking.

- **Minimal** (the default): the time and the date, large and plain.
- **Flip**: split-flap cards that fold over when the minute (or hour) changes.
- **Analogue**: a clean round face with thin hands, tinted with the album's colours. The hands glide to their next place once a minute. With seconds on, **Smooth seconds hand** (off by default) makes the seconds hand sweep instead of tick.
- **Orbit**: the day as a ring, noon at the top and midnight at the bottom, with daylight as the brighter arc. A small sun (or the moon, after dark) travels round it at the real time of day, from your place's sunrise and sunset, and the next one is written under the time.
- **Words**: the time written out, "twenty past nine", in large light type, fading from one minute to the next.
- **Hours** (12 or 24, following Windows until you pick), **Show the date** (on), **Show seconds** (off) and **Show what's playing** (on: the song as one quiet line under the clock).
- **Idle screen** (off by default): after 5, 15 or 30 minutes with nothing playing on the Music page, the clock fills the window. Music starting, a click or any key brings the player back. Clicking the time in the top bar brings it up straight away, and so do **Show it now** in Settings and the **Show desk clock** global shortcut or Stream Deck key (the `desk-clock` command); a clock you asked for stays up when music starts, and closing it takes you back to the page you opened it from. It never shows while a game runs, and nothing on the Music page is drawn or listened for under it.
- **Background**: **NASA** (the default, NASA's picture of the day, credited small at the bottom; the page colours show if it can't be loaded), **Plain** (your page colours) or **Album** (the last album cover, softly blurred; drawn once as a still picture, so it costs nothing while it shows).
- Night dimming dims the clock too. In Dull mode every face drops its coloured glow, and the album background loses its colour. With Windows' animation effects off, the flip cards change without folding and the seconds hand ticks.
- The clock wakes once a minute (once a second while seconds show), and only a clock on screen is redrawn.

## Song info, visualizer, window

- **Song info:** click the album art (or press I) and it turns over to show the song's BPM, key (with its Camelot code), release date, length and track number, how energetic, danceable, bright and acoustic it is, the writing, production and engineering credits, and the label line. Click the card or the ↺ button to turn it back. BPM, key and feel come from ReccoBeats and need Spotify connected; credits come from MusicBrainz and work for any app, though not every song has them listed. Aster looks them up once a song has played for 5 seconds (paused time doesn't count, and never while it's hidden or a game runs, nor for a browser's videos), so the card is ready before you turn it. Settings › Music › Song details turns that off (then only turning the card looks a song up), sets how long songs are remembered on this PC (1, 7, 14 or 30 days, 30 to start with; about half a kilobyte a song) and clears them now.
- **Visualizer:** bars of light around the art move with the music, in the album's colour. It hears only the app the player is showing (Spotify, a browser…), not other sounds, calls or games. It listens only while music is playing and the window is visible, and nothing is recorded. In Settings you can switch it off, pick **Bars**, **Wave** (a smooth line around the art), **Aurora** (two soft curtains of light around the cover in the album's colours, flowing slowly under a few very faint stars; they follow how full the music is, not the beat), **Constellation** (a field of small stars floating round the cover, joined by thin lines that come and go as they pass each other; the bass spreads them out, a drum hit nudges them and lights the lines, and each star glows with its own part of the sound), **Rings** (soft rings that pulse out from the cover on each kick drum; they follow only the deep bass below about 60 Hz, so guitars and synths don't set them off) or **Dust** (fine grains drifting up and away from the cover that the beat gently lifts and brightens, fading softly at the edges; now and then one turns and catches the light with a small glint, more often in bright music), and turn **Gradient colours** on or off: on, it uses several colours from the album art and slowly rotates them around the art; off, just the accent colour. With Windows' animation effects off you get a calm version of each: Bars and Wave swell slowly with how loud the music is, the others stay where they are and only brighten, the colours don't turn and the glow doesn't pulse.
- **Keep on top:** the pin button keeps the player above other windows. If Windows takes "on top" away (some programs and full-screen apps do), Aster puts it back within a second, but never in front of a full-screen game or app.
- **Lock position and size** (Settings): the window can't be dragged or resized, so it stays put on your second screen.
- **Open at login** (Settings): the installed app turns this on the first time it runs. The player reopens on the same screen, at the same place and size, as when you closed it.

## Night dimming and visualizer intensity

- **Dim at night** (Settings): between the hours you pick (11pm to 7am to start), the whole player dims. Moving the mouse over it or pressing a key lights it back up for a minute.
- **Intensity** (Settings): Subtle, Normal or Bold sets how far the visualizer's bars, wave, rings, dust, aurora or constellation reach and how bright they are.

## Pages

A side menu switches pages: click one, or press 1–9. Under 900 px wide it's an icon rail;
wider, it shows the page names too.

1. **Music**: the big album art, the player, and Up next.
2. **Weather**: the temperature, the next 6 hours, the next 5 days, and chance of rain, humidity, sunrise and sunset.
3. **PC stats**: how long the PC has been on, rings for CPU, GPU (with video memory), memory and drive space, and a network card with a 60-second download and upload graph, ping and jitter. CPU and GPU temperature, power and clocks, the GPU fan and drive temperatures show too. CPU readings need the free PC sensors add-on, which the installer offers (Settings › PC stats adds or removes it later): PawnIO, a signed driver from pawnio.eu that Aster downloads and checks only when you choose the add-on (about 3 MB), and Aster's sensor helper, a small service that only reads the sensors and passes them to Aster over a local pipe. PawnIO only works for administrators, so the helper does that one job and Aster itself never runs as one. Without the add-on the CPU shows as unknown.
4. **Launcher**: a big card for the game you're playing or played last (with a Play button), your installed games as a grid of covers, each with how long you played it this week (from Monday) in its corner, and Apps (quick launch).
5. **Shelf**: files you'll want soon. Drop files or folders on it (hold them over Shelf in the side menu and the page opens), then drag them out to any app later, press one to open it, or take it off. It holds 12 and only remembers where each file is: nothing is copied, moved or deleted, and a file that has moved or been deleted says so. **Latest downloads** lists the five newest files in your Downloads folder, read when the page opens; **Add to shelf** puts one up. In Retromorphism each file is a save card in a slot, with an eject key and the sound of a real cartridge (with Soft sounds on).
6. **Activity**: everything at once, for this week or this month: the listening heat map (last 4 weeks), gaming time per day with your top games, the listening recap, and average CPU, GPU and memory use, while gaming and the rest of the time.
7. **World**: six views. **News** has headlines from RSS or Atom feeds, newest first, with topic chips (All, Tech, Games, World to start). **Sources** lists the feeds: remove one with ×, or paste a feed address and a topic to add one. Click a story to open it in your browser. Feeds are only fetched while News is open (on opening if older than 15 minutes, and every 15 minutes while it stays open); Aster downloads the feeds and pictures itself. **Sky** draws where the sun, moon and space station are over your place right now, with the moon phase, the next space station pass, sunrise or sunset and the next full moon. **Live Earth** lists this week's earthquakes (4.5 and stronger, USGS) and active hurricanes (NHC). **Window** is NASA's Image of the Day (the day before's, if today's is too big to load). **Launches** shows upcoming rocket launches in your time (The Space Devs). **Overhead** shows aircraft within about 60 miles (adsb.lol; no account needed). Data is only fetched while World is open; the sky and aircraft refresh every 90 seconds.
8. **My page**: the player at the top, with the album light shining from behind the cover, then cards you pick from the other pages: weather (now, next hours, 5 days), PC stats (CPU and GPU, network, memory and drive), last played game with Play, play time this week, the listening heat map and recap, the top story or headlines, World cards (moon, space station, next launch, earthquakes, planes overhead), and a **Clock** in your chosen face (click it to open the desk clock; closing that brings you back to My page). Choose **Edit** to drag cards into a new order, give each a size (Small, Wide, Tall or Large), remove one with ×, or add more from the panel. The bar at the top while you edit sets the **player size** (Small, Medium or Large), its **place** (above or below the cards) and the **page width** (Wide fills a big window, with more cards in a row); **Reset My page** puts everything back. Click a card to open its page.
9. **Settings** (key 9): every switch: look, visualizer, weather place, window, Spotify account, and the keyboard shortcuts.

Aster had a **Notes** page before 2.1. The first start of 2.1 saves each note, with its checklist, as a text file in Documents › Aster notes and tells you so; Aster's own copy is cleared only once every file is written.

**Dashboard** (the top bar's dashboard button, or M): a second window for another screen, with the song and the panels you pick: **Today** (time, weather, next hours and any weather alert), **Your PC** (CPU, GPU, memory, drive, fan and network), **Focus timer**, **Week in music**, **Play time** and plugin cards. Compact fits two panels, Wide three and Two rows four. Right-click it to choose; the choices take the song's place while you do, so you see each one land. Hover for its buttons. It is see-through and painted in the album's colours, or your theme's when you've picked one (plain grey in Dull mode). Its X, or Esc, brings full Aster back; the main window's own X closes Aster. It is closed, not hidden, when off. The **Desk clock** layout turns the whole dashboard into a clock for a second screen or a bedside monitor, in the face picked in Settings › Clock and timers › Clock and idle screen, with the weather and the song as small lines underneath (either can be hidden in the dashboard's chooser: right-click it). Double-click the clock, or press F11, to fill the screen, and Esc to leave. The bar fades away until the pointer comes near, and Dim at night dims it during your night hours.

**Debug** (Settings › About › Test tools) is for seeing what Aster can look like. **Window size** sets the main window's size by hand: in pixels, in inches, or by aspect ratio (a ready-made shape or your own, keeping the width or the height). Inches use the size your screen gives Windows, which you can correct there. The window stays on the screen and never gets too small for its pages. For the sky, pick a weather (clear, partly cloudy, cloudy, fog, rain, snow or storm) and a wind, and it stands in for the real sky everywhere: the backdrop, the sidebar, the Weather page, the dashboard and the phone. **Show every weather effect** shows them all while you test, whatever you have switched on. The moon can be set by hand too: its phase, and where it stands. A "Test weather" note on the player says when it's on, and a test sky isn't saved: **Reset**, or closing Aster, brings the real sky back.

On every page but Music, the player stays docked at the bottom. While music plays elsewhere,
the Music item shows a dot.

- **Weather** comes from MET Norway, in °F. Until you pick a city (Settings › Weather and alerts › Place), it uses Windows' location service; if that is off, it asks you to pick a city.
- **Game tracker** spots a running program installed in a Steam, Epic, Xbox, Riot, GOG, EA or Ubisoft games folder, and times it from when it started. Right-click the game card if it found something that isn't a game.
- **Play time**: while the game tracker sees a game running, Aster counts how long you play it each day (a sleeping PC doesn't count). It is kept for 400 days, only on this PC. The Games heading sorts by **Recently played**, **Most played** or **A to Z** (the default), and My page › Launcher has a **Play time** card with this week's total and your top games. Each game's tile shows its own minutes for the week, once there are any. Settings › Gaming › Play time turns it off ("Keep play time") or clears it.
- **Average PC stats**: Aster adds up CPU and memory use every 5 seconds and GPU use once a minute, also while it's hidden, and keeps one total per day for gaming and one for the rest of the time (never single readings, never temperatures). They are kept only on this PC and never go into a settings code. Settings › PC stats turns them off ("Keep average PC stats", on by default) or clears them.
- **Games**: the games installed on this PC from Steam, Epic, Riot, Battle.net, Rockstar, EA, Ubisoft Connect, GOG and the Xbox app / PC Game Pass (asked of Windows each time the page opens). Steam games show their cover from Steam's own picture cache and Xbox games their own logo (nothing is downloaded); others get a cover made from their icon. Click one to start it. Aster only starts games it found itself.
- **Quick launch**: + opens a searchable list of your Steam games and Start menu programs (Windows tools, SDK shortcuts, readmes and uninstallers are left out), or browse for any file; each tile shows its own icon. Aster keeps the pinned list itself and opens only what's on it. Right-click a tile (or press Delete on it) to remove it.
- **Ping and jitter** are measured to 1.1.1.1 every two seconds, only while PC stats is open. Full stats are only sampled then too; while Aster is on screen with another page open, only CPU, GPU and network load are kept for the graphs, and nothing while it's hidden or a game runs.

## Global shortcuts and controllers

Settings › Shortcuts and devices › **Shortcuts anywhere** lets you give play or pause, next, previous, volume, mute, like, show or hide, the desk clock and the sleep timer (15, 30 or 60 minutes, end of song, cancel) their own keys, which work from any app. Pick a row, press the keys (Ctrl, Alt or Win plus a key; Shift goes with those or an F key; F13 to F24 work alone). Esc, or clicking anywhere else, cancels. Keys every app needs, such as Ctrl+C, can't be chosen. They are off until you set them, and let go while a game is in front so the game keeps its keys.

Two commands are for the phone link: **phone link off** and **disconnect all phones**. There is no command to turn it on.

**Stream Deck and other controllers** (same page) is off by default. Turn it on to let a controller on this PC run Aster's commands and see what's playing. Pair each one with a code from Aster. The connection never leaves your PC. Along with what's playing, controllers and plugins that can read it also see this week's minutes of music (`listenWeekMinutes`), your top artist this week (`topArtistWeek`) and minutes of play time (`playWeekMinutes`); they are 0 or empty when the history is off. **Stream Deck guide** explains how plugin makers connect. The album cover sent to controllers is 288 × 288, sharp on any key.

## Aster on your phone (network access)

Settings › Shortcuts and devices › **Phone link** can show Aster on your phone over your home Wi-Fi, in the phone's browser: no app, no account, and nothing through the internet. It is **off, and unable to connect**, until you install it and switch it on.

- **Install first.** The phone link is a small separate program, **Aster Link**, the only part of Aster that listens beyond your PC. It isn't on your PC until you choose it: the installer offers it after a fresh install (the answer defaults to No), or press **Install…** in Settings › Shortcuts and devices › Phone link. Either way you see this first, and Install stays greyed out until you tick **I understand the risk**: *"Turning this on lets data leave Aster to devices on your home network, which carries a security risk."* *"You use it at your own risk: Aster and its developer are not liable for anything that happens through its use."* Cancel installs nothing, and installing never turns it on. Updates only update Aster Link where it's already installed; they never add it.
- **Let my phone connect** is the switch, and the only way to turn the link on: a click in Settings. Keys, Stream Deck, plugins and the phone itself can turn it off or disconnect everyone, never on. Switching on starts Aster Link and adds a Windows Firewall rule for it (private networks and your local subnet only, its own ports only), so Windows asks for permission; switching off stops it and removes the rule, and Windows asks again. It stays as you left it after a restart or update, and turns itself off on a network Windows calls **Public** (a café or hotel), then asks Windows to remove the rule.
- **Pairing.** Switching on shows a QR code and a six-digit code (made on your PC). Scan the QR code with the phone's camera, or open the address shown and type the code. A code works for ten minutes; three wrong tries make that phone wait a minute, and ten wrong tries retire the code. A paired phone keeps a long random key and comes back by itself; your PC keeps only a fingerprint (hash) of it. Only phones on your home network get in: anything from the internet is refused before it's read.
- **Connected devices** lists each paired phone with when it was last seen and whether it reconnects by itself; **Forget** shuts one out at once. **Disconnect all and new codes** drops and forgets every phone and shows a new code. **Remove network access** deletes Aster Link, its firewall rule and every pairing.
- **Phone link off while gaming** (off by default) closes Aster Link while a game runs and opens it again after. Otherwise phones stay connected and show just the song and controls during a game. The **Phone** group sets the phone's effects and frame rate; every setting stays on your PC.
- **The status light.** While the switch is on, a phone appears in the top bar: an outline while no phone is connected, filled (with a count) when one is, and a small "auto" when a phone reconnected by itself. Hover it to see which phones; click it to turn the link off or disconnect all.
- **The watchdog.** While Aster runs, and as it starts, it checks every few seconds for Aster Link running, its port open or its firewall rule present while the switch is off. A running copy is stopped at once, and the window fills with **"Data is able to leave Aster"** (even during a game), asking whether you turned it on. Removing a firewall rule needs your permission, so Windows asks a few seconds later, and the alert says how it went: if you said no, it says the rule is still there and lets you try again. **No, keep it off** shows what it found and when; **Yes, it was me** opens Settings. Each alert is kept in the **Alert log** in Settings › Shortcuts and devices › Phone link, even if Aster Link isn't installed.
- **Honest limit.** The phone link can only keep itself in check: malware already on your PC could run a server of its own, and nothing in Aster can prevent that.

### Using Aster on your phone

1. On the PC, open Settings › Shortcuts and devices › **Phone link**, install Aster Link if you haven't, and switch on **Let my phone connect**. Windows asks once for the firewall rule.
2. On the phone (on the same Wi-Fi), scan the QR code with the camera and open the link. Or type the address shown into the phone's browser and enter the six-digit code.
3. That's it: the phone shows **Aster**. Next time, open the same address (or the home-screen icon) and it signs in by itself.

What you get is a small Aster in the same look as on your PC: the album colours, the glow behind the player and its breathing, the stars, the living background and Song mood, with your PC's theme, accent, glass, corners and Dull mode.

- **Upright**, a bar along the bottom holds **Music**, **My page**, **Weather**, **PC stats** and **More** (Launcher, World, the desk clock and Now playing). Each page scrolls on its own. **Wide** (the phone on its side, or a tablet), a menu runs down the side like on your PC, the cover sits beside the player and My page has two columns.
- **Music** has play or pause, previous, next, like (Spotify), the sleep timer, volume, the position in the song, the song's details and Up next, and the visualizer you picked on your PC (Bars, Wave, Rings, Dust, Aurora or Constellation) around the cover, drawn from the music your PC hears.
- **My page** shows the player and cards in the order you set on your PC's My page (the kinds the phone can show). Tap a card to open its page.
- **Weather**, **PC stats** and **World** show what your PC already has; the phone itself never goes on the internet. World's News shows headlines and summaries; read the whole story on your PC.
- **Launcher** lists your games. Tap one, then **Start**, and it starts on your PC.
- **Desk clock** shows the clock face you chose on your PC full screen, for a phone on a stand. **Now playing** shows a big cover, the song and the visualizer. Tap to see the close button.
- Small **notices** appear when the sleep timer ends or your PC runs hot (90 °C or more).
- **Add to home screen** (in the browser's menu) gives Aster its own icon and opens it full screen.
- There is no Settings page on the phone: every choice stays on your PC. While a game runs, the phone shows just the song and its controls; the other pages come back when the game ends.

To save battery, the phone draws at the frame rate set in Settings › Shortcuts and devices › Phone link › **Phone** (effects can be turned off there too), stops drawing while its screen is off or you're in another app, and drops the moving effects (keeping a calm visualizer) if the phone's own *Reduce motion* is on. Things to know:

- The visualizer can trail the music a little on a busy Wi-Fi network.
- Phones only let a page keep the screen on over a secure (https) connection, which a page from your own PC usually isn't. If the desk clock dims, set the phone's screen timeout to its longest while it stands. For the same reason Aster on your phone doesn't work offline.
- Full screen from the home-screen icon depends on the phone: iPhones open it without the browser's bars; some Android browsers keep them.

## Where Aster keeps your things

Settings and history live in two folders under your Windows account: `%APPDATA%\Aster-player` and `%LOCALAPPDATA%\Aster-player`. Before 1.5.2 they were called `com.ambientplayer.app`; the first time 1.5.2 or newer starts, it moves them over to the new names, so nothing is lost. Uninstalling with **Delete the application data** ticked removes both.

## Plugins

Plugins add cards to My page, such as a countdown or a clock, and can add colour presets to Settings › Look › Colours. Anyone can write one: a folder with a `plugin.json` and some HTML and JavaScript. Aster never downloads, lists, reviews or approves plugins, so only add ones you trust.

- Settings › Shortcuts and devices › Plugins imports a folder or `.zip`. A new plugin starts **off**; Settings shows what it may use (what's playing, the weather, certain websites, certain commands) and you switch it on yourself.
- Each card runs in a sandboxed frame with no file access. If a plugin stops responding, Aster turns it off and says so.
- Turned-on plugins' cards show up in My page › Edit under "Plugins".
- How to write one, and the full message API, is in [docs/PLUGINS.md](docs/PLUGINS.md). Two small working examples are in [examples/plugins](examples/plugins): a countdown and a world clock.

## Back up and share settings

Settings › About › **Back up and share** turns your settings into one line of text, a settings code, starting `ASTER1-`.

- **Copy settings code** puts it on the clipboard. Paste it into Aster on another PC, keep it somewhere safe, or send it to a friend. **Save to file** and **Load from file** do the same with a small `.aster-settings` file.
- **Use a settings code**: paste one and Aster checks it first. A code that was cut off or mistyped says "This code isn't complete" and changes nothing. Otherwise you see how many settings will change and which, then **Apply** or **Cancel**. Applying reloads Aster with the new settings; **Undo the last code** puts your old ones back. If part of a code is damaged, Aster says which and leaves those settings as you have them; if Aster can't start with a code's settings, it puts your old ones back by itself.
- A code carries your look and how Aster behaves: theme, visualizer, effects, sidebar, My page, dashboard, shortcuts, news sources and the rest, including settings added in later versions. Settings the code doesn't have go back to their defaults, so you get the same setup as the PC it came from.
- It never carries anything Spotify (your connection or Client ID), pinned apps, listening or game history, per-game moods, plugin and controller pairing, window positions or saved downloads. Your weather place is only included if you switch on **Include my weather place**.
- A code from a newer Aster still works; you'll be told that some of its settings may not apply here. Nothing is sent anywhere: codes only go where you paste them.

## Staying light

The player is meant to sit on a second screen all day, so it avoids redrawing when nothing changed, and keeps what it must redraw small:

- The background blobs are soft radial gradients (no live blur). They drift in small steps every two seconds, set from script rather than a CSS animation: any animation makes each blob its own layer, and those layers were re-blended under every visualizer frame. Set from script they paint flat with the page, once per step.
- Cards and bars that stay on screen have no background blur (the costliest effect for a window over a game); only menus that open for a moment are blurred.
- While a game runs: colours snap instead of fading, the drift stops, the breathing light stops, page animations are skipped and the visualizer draws 15 times a second.
- The song clock updates once a second (four times a second while you drag the bar) and not at all while the window is hidden.
- The visualizer draws 30 times a second (as often as levels arrive), whatever the screen's refresh rate; its easing is time-based so it looks the same at any rate.
- To look smoother at 30 frames a second, each frame also draws the last two frames faintly underneath (a short motion trail, without glow), and a rise eases in over two or three frames instead of jumping. The trail settles onto the line when the music holds, so a held note shows no smear.
- It draws into four thin canvases around the art instead of one canvas covering the whole area, so less of the window is redrawn each frame.
- In bars style, each bar's glow is blurred once per length and reused (with the bar's sub-pixel offset, so it lands on the same pixels) instead of blurring ~300 bars every frame.
- Silence is sent from the audio thread once, not 30 times a second, and the visualizer stops drawing once it has faded out.
- Dials jump to new values instead of easing; the playing dot pulses a few times, not forever; the progress bar, clocks and dials only write to the page when what they show changed.
- When nothing would look different, it doesn't draw: if every point of the wave (or every bar) is within half a pixel of the last frame, and the look and gradient angle are unchanged, the frame is skipped. Held notes and quiet passages cost almost nothing.
- When no one can see it, it stops: if the displays are off, the session is locked, the screensaver is running, or another window fully covers the player, the visualizer and the system dials pause and the blobs stop drifting. A light background thread checks this once a second and picks up where it left off as soon as the player is visible again.
- The card's turn-over 3D setup (perspective, the hidden back face) is only applied while it is turning, so the front face is a plain layer the rest of the time.
- After the pointer has been away from the window for 10 seconds, it asks WebView2 to keep its memory low (`memory_low`), and goes back to normal as soon as the pointer returns.
- The stars, snow and rain pause along with everything else when no one can see the player (covered, locked or displays off), not only when it's minimised.
- The slow, window-sized effects move in small steps rather than at every screen refresh: the Music page's stars drift in half-pixel steps and twinkle about 16 times a second, and snow on the backdrop falls in half-pixel steps. Each step is too small to see, but the window is redrawn far less often (especially on 120 and 144 Hz screens). Rain and the sidebar's particles stay fully smooth.
- The desk clock wakes once a minute (once a second only while a clock on screen shows seconds), and a clock out of sight isn't drawn at all; it catches up the moment it shows. The flip cards' fold and the smooth seconds hand only move a ready-made layer. The album background is blurred once into a small picture, never live.
- Song mood changes the pace of animations that already run, at most four times a second for about 8 seconds after a song changes, and not at all in between. Its guess without Spotify reads the levels the visualizer already has, adding no listening of its own.
- The Music page's stars leave the page once they have faded out, so they hold no memory and cost nothing on the other pages.
- The stars, snow and rain are drawn once as a picture cut to the size of the window (and of the side menu), so the same stars never repeat side by side, even in full screen. The picture is redrawn only when the window's size changes by a step of 256 pixels.
- The weather is only redrawn when a new forecast arrives; the checks in between (once a minute) only update the "Updated … ago" line.
- Aster waits for Windows to say when something changes (the song, the volume, the firewall rule) instead of asking several times a second. A slow check behind each one, every few seconds to a minute, catches anything Windows misses. With no page showing PC readings, the reading loop sleeps between game checks.
- Settings builds only the topic you open, and all of them only while you search.
- The game check (every 5 seconds) remembers where each running program lives, so it only looks up programs that started since the last check.
- The PC stats history that fills in while you're on other pages reads the graphics card every 4 seconds instead of every 2 (that reading lists every program's use of the card, the costliest one Aster makes). The PC stats page itself still reads it every other second.
- The 1.8 sky effects are worked out on a timer, not per frame: the real stars every four minutes (one picture, faded in over the last), the moon, sky colours and frost at most once a minute and only written to the page when they changed. The aurora, storm glow and twinkle are stepped CSS layers that move only by transform and opacity; frost and the moon don't move at all. Falling stars are one short animation every few minutes (every 15 to 45 seconds on shower nights). The Aurora visualizer paints its curtains on a tiny picture about 15 times a second and stretches it, so it needs no blur; Constellation only works out a few dozen points a frame. With every effect from 1.6 to 1.8 switched on, a five-second sample in a test browser did no more main-thread work than with them all off (and less while playing with the Constellation style than with Bars), with no long tasks and nothing running while covered.
- The phone link costs nothing while it's off (Aster Link isn't running). While a phone is connected, the PC prepares only what that phone shows: the visualizer's levels only while its visualizer is on screen, the look checked every 2 seconds and sent only when it changed, and PC stats read only while the phone shows them. The phone lets go of the link while its screen is off or you're in another app.

Aster 1.9.0 measured on Windows 11 with an RTX 5060, in a 646 × 1080 window with the stars and the visualizer on and real music playing. Each figure is the average of a minute for the whole app, all its WebView2 processes included; memory is the private working set:

| State | CPU | GPU | Memory |
|---|---|---|---|
| Music page, playing | 2.7% | 3.3% | 219 MB |
| Music page, paused | 1.7% | 2.3% | 141 MB |
| PC stats page, playing | 1.6% | 1.7% | 113 MB |
| Minimised, playing | 0.1% | <0.1% | 144 MB |

Of that memory, Aster's own program uses about 15 MB; the rest is WebView2. The GPU figure is its busy share and depends on its clock and the screen's refresh rate, so compare figures only within one session. Much of what remains is WebView2's fixed cost per frame, so savings come from drawing fewer frames rather than smaller ones: the visualizer skips any frame that would move nothing by more than half a pixel.

## Credits

- Built with [Tauri](https://tauri.app) and plain HTML, CSS and JavaScript.
- Fonts: [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque), [Instrument Sans](https://fonts.google.com/specimen/Instrument+Sans), [Geist Mono](https://github.com/vercel/geist-font) and [IBM Plex Mono](https://github.com/IBM/plex) (in Retromorphism), all under the SIL Open Font License 1.1, bundled through [Fontsource](https://fontsource.org).
- Online services, none of which need an account: [MusicBrainz](https://musicbrainz.org) for credits, the [Cover Art Archive](https://coverartarchive.org) for album covers, [ReccoBeats](https://reccobeats.com) for tempo and key, [MET Norway](https://api.met.no) for weather, and [OpenStreetMap Nominatim](https://nominatim.org) for city search. Every outside source, its licence and the credit Aster shows are listed in [SOURCES.md](SOURCES.md). The optional Spotify features use the [Spotify Web API](https://developer.spotify.com) with your own app's Client ID.
- Not affiliated with Spotify or any other player it controls.

## Privacy

Aster has no account, no server of its own and no tracking: your settings and history stay on
your PC. [PRIVACY.md](PRIVACY.md) lists every service it talks to and what each one gets.
The installer shows it before installing, and Settings › About opens it.

The phone link only ever sends to phones you paired, on your home network, and only while
you've switched it on; nothing goes to a server. Connecting features (controllers, Stream
Deck and other plugins, and the phone link) are used at your own risk: Aster's developer is
not liable for anything that happens when using them.

## License

MIT. See [LICENSE](LICENSE). The licences of everything Aster includes (Rust crates, npm
packages, fonts and the PawnIO add-on) are in
[THIRD-PARTY-NOTICES.txt](src-tauri/THIRD-PARTY-NOTICES.txt), installed beside Aster and
opened from Settings › About.
