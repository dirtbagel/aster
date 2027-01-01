# Aster privacy policy

Last updated: 31 December 2026

Aster is a now-playing and desktop companion app for Windows. This policy says
what it keeps, what it sends and to whom. In short: Aster has no account, no
server of its own and no tracking. What you put in it stays on your PC.

## What stays on your PC

- Your settings, history, pinned apps, My page layout, news sources and
  dashboard choices. They are kept in Aster's own folders under your Windows
  user account (%APPDATA% and %LOCALAPPDATA%\Aster-player).
- If you connect Spotify, its sign-in (access and refresh tokens) is kept in
  %APPDATA%\Aster-player\spotify.json, encrypted by Windows so that only your
  Windows account on this PC can read it. "Disconnect Spotify account" in
  Settings deletes it.
- The game tracker, play times, listening history and PC stats are worked out
  and kept on your PC. Aster never reads your clipboard.
- The Shelf keeps where its files are in %APPDATA%\Aster-player\shelf.json, and
  lists the five newest files in your Downloads folder while you look at it.
  It never copies, changes or sends a file.
- Average PC stats (on by default): one total a day for CPU, GPU and memory
  use, kept in %APPDATA%\Aster-player\averages.json. Settings › PC stats turns
  them off or clears them.
- The PC sensors add-on (PawnIO, and Aster's small sensor service) reads the
  CPU's temperature and power. It runs on your PC, passes the numbers to Aster
  over a local connection that other computers can't reach, and sends nothing
  anywhere. Adding it downloads PawnIO's setup from GitHub once.

- Controllers (off by default): if you turn on "Let controllers on this PC control
  Aster", Aster listens on this PC only (127.0.0.1) so a Stream Deck plugin or similar
  tool can send commands and read what's playing. The connection never leaves
  your PC. Paired controllers are kept as a hashed token in
  %APPDATA%\Aster-player\controllers.json; Remove deletes one.

- Phone link (off, and not even installed, by default): see "Aster on your phone" below.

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
- Song details and covers (MusicBrainz, Cover Art Archive, ReccoBeats): the title,
  artist, album and length of the song playing, and with Spotify connected its ISRC
  and Spotify id, to find credits, a cover, tempo, key and feel. Details are looked
  up once a song has played for 5 seconds, not while Aster is hidden or a game runs.
  A video in a browser is only looked up if you turn its picture over yourself.
  To look them up only when you turn the album cover over, switch off "Look up songs
  as they play" (Settings > Music > Song details). Aster remembers the answers in
  %APPDATA%\Aster-player\song-details.json for 1, 7, 14 or 30 days (30 unless you
  change it), so a song heard again is not sent again. "Clear now" deletes them.
- Song mood (ReccoBeats, only while Song mood is on and Spotify is connected): the
  Spotify id of the song playing, for its energy, mood and tempo, on the same terms.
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
- Plugins (only ones you add and turn on yourself): a plugin can ask Aster to fetch web pages, but only from the hosts its plugin.json lists, shown in Settings › Shortcuts and devices › Plugins. Those sites see your IP address and the address requested. A plugin that can read what's playing or the weather can use that in its requests. Aster never downloads plugins or sends anything about them.
- Links you click (a story, a credit, a store page) open in your own browser.

## Aster on your phone (the phone link)

The phone link shows Aster on your own phone over your home network. It is a
separate small program, Aster Link, that is only on your PC if you install it
(Settings › Shortcuts and devices › Phone link, or the installer's question, which defaults to No),
and only runs while you have switched it on in Settings. While it's off, nothing
listens and nothing can connect: no program runs, no port is open and there is
no firewall rule.

- What it sends: only to phones you paired, and only on your home network
  (private addresses; anything else is refused unread). It sends what Aster shows:
  the song playing, its cover, the visualizer's levels, Aster's colours and look
  (with your clock face and the order of your My page cards), small notices (the
  sleep timer ended, the PC is running hot), and, when the
  phone asks, what the PC already has for Up next, Weather, News (headlines and
  summaries, no pictures or links), World, PC stats and the Launcher's game
  names. It never sends file paths,
  your Spotify sign-in, or anything to a server or the internet; phones fetch
  nothing online through it.
- It isn't encrypted on the way: it travels as plain http over your own network,
  so someone already on your network, and able to listen in on it, could read what
  is sent and copy a phone's pairing key. Use it only on a network you trust.
- What it keeps: each paired phone's name, when it was last seen, and a hash of
  its pairing key, in %APPDATA%\Aster-player\link-devices.json. The key itself
  is only on the phone. Forget (or "Disconnect all and new codes") shuts a phone
  out at once. The alert log is kept in link-log.json beside it.
- The firewall rule Aster adds allows only Aster Link, only on private networks,
  only from your local subnet and only on its own ports. The link turns itself
  off on a Public network.
- Remove network access (Settings › Shortcuts and devices › Phone link) deletes Aster Link, its
  firewall rule and every pairing. Uninstalling Aster deletes Aster Link and its
  firewall rule; tick "Delete the application data" to delete the pairings too.

## At your own risk

Connecting features, meaning controllers, Stream Deck and other plugins, and the
phone link, are used at your own risk. Aster and its developer are not liable for
anything that happens when using them. Turning on the phone link lets data leave
Aster to devices on your home network, which carries a security risk.

## Your choices

- Most features can be turned off in Settings; then their data isn't fetched.
- You can disconnect Spotify at any time in Settings.
- Uninstalling Aster from Windows Settings removes the app; tick "Delete the
  application data" in the uninstaller to remove your settings and history too.
- The phone link can be switched off, or removed, in Settings > Shortcuts and devices › Phone link.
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
