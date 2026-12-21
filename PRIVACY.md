# Aster privacy policy

Last updated: 19 December 2026

Aster is a now-playing and desktop companion app for Windows. This policy says
what it keeps, what it sends and to whom. In short: Aster has no account, no
server of its own and no tracking. What you put in it stays on your PC.

## What stays on your PC

- Your settings, notes, checklists, pinned apps, My page layout, news sources and
  dashboard choices. They are kept in Aster's own folders under your Windows
  user account (%APPDATA% and %LOCALAPPDATA%\Aster-player).
- If you connect Spotify, its sign-in (access and refresh tokens) is kept in
  %APPDATA%\Aster-player\spotify.json. "Disconnect Spotify account" in
  Settings deletes it.
- The game tracker, play times, listening history and PC stats are worked out
  and kept on your PC. Aster never reads your clipboard.
- The PC sensors add-on (PawnIO, and Aster's small sensor service) reads the
  CPU's temperature and power. It runs on your PC, passes the numbers to Aster
  over a local connection that other computers can't reach, and sends nothing
  anywhere.

- Controllers (off by default): if you turn on "Let controllers on this PC control
  Aster", Aster listens on this PC only (127.0.0.1) so a Stream Deck plugin or similar
  tool can send commands and read what's playing. The connection never leaves
  your PC. Paired controllers are kept as a hashed token in
  %APPDATA%\Aster-player\controllers.json; Remove deletes one.

Aster's developer receives none of this. Aster has no analytics, crash
reporting, advertising or usage tracking of any kind.

## What Aster sends, and to whom

Aster talks to the services below directly from your PC, only for what a page
or feature shows, and mostly only while that page is open. Like any internet
request, each one shows that service your IP address. Each request names the
app as "Aster" with a link to its GitHub page, as these services ask. Each
service handles requests under its own privacy policy.

- Weather (MET Norway) and severe weather alerts (US National Weather Service,
  US places only): the coordinates of your weather place, to 4 decimal places.
- Place search and naming (OpenStreetMap Nominatim): the city you type when you
  search, or your coordinates to name the place Windows found.
- Your location: if you haven't picked a city, Aster asks Windows' location
  service. You can turn that off in Windows, or pick a city instead.
- Song info and covers (MusicBrainz, Cover Art Archive, ReccoBeats): the title,
  artist and album of the song playing, to find credits, a cover, tempo and key.
- Song mood (ReccoBeats, only while Song mood is on and Spotify is connected): the
  Spotify id of the song playing, once per song, for its energy, mood and tempo.
  Without Spotify, Song mood sends nothing; it guesses from what the visualizer hears.
- Spotify (only if you connect it, through your own Spotify developer app): your
  queue, the song playing, and Liked Songs and playlists when you use the heart
  or add-to-playlist buttons.
- Aircraft overhead and the map beneath them (adsb.lol, OpenStreetMap tiles):
  your place's coordinates, and the map tiles around it.
- World page and sky alerts (NASA, USGS, NOAA's National Hurricane Center and
  Space Weather Prediction Center, The Space Devs, CelesTrak): nothing about you;
  Aster downloads public data and works out what's over your place itself.
- News: the feeds you choose, and their pictures.
- Ping: a small network echo to 1.1.1.1 (Cloudflare), or an address you set, every
  two seconds while PC stats or the dashboard shows it.
- Updates (GitHub): shortly after Aster starts and twice a day, it downloads a
  small file from Aster's GitHub releases to see if a new version is out. It
  sends nothing about you.
- Plugins (only ones you add and turn on yourself): a plugin can ask Aster to fetch web pages, but only from the hosts its plugin.json lists, shown in Settings › Plugins. Those sites see your IP address and the address requested. A plugin that can read what's playing or the weather can use that in its requests. Aster never downloads plugins or sends anything about them.
- Links you click (a story, a credit, a store page) open in your own browser.

## Your choices

- Most features can be turned off in Settings; then their data isn't fetched.
- You can disconnect Spotify at any time in Settings.
- Uninstalling Aster from Windows Settings removes the app; tick "Delete the
  application data" in the uninstaller to remove your settings and notes too.
- The PC sensors add-on can be removed in Settings > PC stats. Uninstalling
  Aster removes its sensor service; PawnIO stays (other apps may use it) and can
  be removed from Windows Settings > Apps.

## Children

Aster is a general-purpose desktop app. It collects nothing from anyone, children
included.

## Changes and contact

If what Aster sends changes, this policy changes with it, and the change is noted
in the release notes. Questions or concerns: open an issue at
https://github.com/dirtbagel/aster/issues.

Aster is free software under the MIT licence (see LICENSE). The licences of the
software it includes are in THIRD-PARTY-NOTICES.txt, installed beside Aster.
