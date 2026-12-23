# Aster plugins

This describes the plugin folder, what a plugin may ask for, and how a card talks to Aster. Two working examples are in [`examples/plugins`](../examples/plugins): a countdown and a world clock.

A plugin adds cards to Aster, such as a clock, a lyrics view or a scoreboard. Anyone can write one.

## What Aster does and doesn't do

- Aster never downloads, lists, reviews or approves plugins. There is no store. You get a plugin from whoever made it, so only add ones you trust.
- **Settings › Shortcuts and devices › Plugins › Import plugin** copies a folder or a `.zip` into Aster and leaves it **off**. You turn it on yourself.
- Each card runs in a sandboxed frame. It has no file access and can't launch programs.
- Web requests go only to the hosts the plugin lists, and only through Aster: GET only, about 1 MB at most, text or JSON.
- A plugin can run only the commands it lists.
- Each plugin gets up to 64 KB of its own storage.
- Plugins go quiet while you're gaming, in Dull mode and when reduced motion is on.
- If a plugin breaks, Aster turns it off and tells you in plain words.

## Where plugins live

```
%APPDATA%\Aster-player\plugins\<id>\plugin.json
```

The folder name is the plugin's `id`. Card files sit beside `plugin.json`.

## plugin.json

```json
{
  "id": "big-clock",
  "name": "Big clock",
  "version": "1.0.0",
  "author": "Your name",
  "description": "A large clock that shows the song underneath.",
  "minAster": "1.3.0",
  "cards": [
    { "id": "clock", "name": "Clock", "file": "clock.html", "sizes": ["S", "W"] }
  ],
  "access": {
    "nowPlaying": true,
    "weather": false,
    "hosts": ["api.example.com"],
    "commands": ["play-pause", "next"]
  },
  "themes": [
    { "name": "Neon night", "bg": "#0a0a14", "c1": "#c2308a", "c2": "#1f9e8f", "c3": "#5a3fd0", "accent": "#5ff2d6" }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Lowercase letters, digits and hyphens. Must match the folder name. |
| `name`, `version`, `author`, `description` | Shown in Settings › Shortcuts and devices › Plugins. |
| `minAster` | The oldest Aster that can run it, such as `"1.3.0"`. |
| `cards` | The cards it adds. Each has an `id`, a `name`, a `file` (an HTML file in the folder) and the `sizes` it supports. |
| `sizes` | `S` small, `W` wide, `T` tall, `L` large. |
| `access.nowPlaying` | Lets cards read the now-playing fields below. |
| `access.weather` | Lets cards read the weather fields below. |
| `access.hosts` | The only websites the plugin may ask Aster to fetch. Host names only. |
| `access.commands` | The commands it may run. Anything not listed is refused. |
| `themes` | Optional colour presets (see below). |

Anything not under `access` is off. Aster shows what a plugin asks for before you turn it on.

### Colour presets

`themes` (optional, Aster 1.4 or newer) adds colour presets to Settings › Look › Colours › Preset. They need no access and no card: a plugin can be only `themes`, with an empty `cards` list. Aster 1.3 ignores the field, but rejects a plugin with no cards, so set `minAster` to `"1.4.0"` for a themes-only plugin.

- At most 4 presets per plugin.
- `name`: 1 to 40 characters. Settings shows it with the plugin's name, such as "Neon night (Big clock)".
- `bg` (the dark background), `c1`, `c2`, `c3` (the three glow colours) and `accent` (the play button and highlights): each written exactly like `#1a2b3c`. No colour names, short forms or transparency.
- Keep `bg` dark and the glow colours middling (not near white), so white text stays readable over them. Aster picks dark or light text on the accent by itself.
- The presets show only while the plugin is on. If someone is using one and turns the plugin off or removes it, Aster goes back to the first built-in preset; turning the plugin back on brings their pick back.

A plugin whose `themes` break any of these rules can't be turned on, and Settings › Shortcuts and devices › Plugins says why.

## Commands

Each command returns success, or a plain sentence saying why it didn't run (for example "Nothing is playing.").

| Command | Settings | What it does |
| --- | --- | --- |
| `play-pause` | none | Plays if paused, pauses if playing. |
| `play` | none | Starts playing. Does nothing if already playing. |
| `pause` | none | Pauses. Does nothing if already paused. |
| `next` | none | Skips to the next song. |
| `previous` | none | Goes back to the previous song. |
| `volume-up` | `step`: 1 to 20, default 5 | Raises the volume. |
| `volume-down` | `step`: 1 to 20, default 5 | Lowers the volume. |
| `volume-set` | `level`: 0 to 100 | Sets the playing app's volume. |
| `mute` | `state`: `on`, `off` or `toggle` (default) | Mutes or unmutes. |
| `like` | `state`: `on`, `off` or `toggle` (default) | Saves the current song to Spotify Liked Songs, or removes it. Needs Spotify connected. |
| `open-page` | `page`: `music`, `weather`, `pc`, `apps`, `shelf`, `activity`, `world`, `news`, `mine` or `settings` | Opens that page (`news` is World's News). |
| `dull` | `state`: `on`, `off` or `toggle` (default) | Turns Dull mode on or off. |
| `dashboard` | `state`: `on`, `off` or `toggle` (default) | Opens or closes the dashboard. |
| `keep-on-top` | `state`: `on`, `off` or `toggle` (default) | Keeps Aster above other windows. |
| `sleep-15` | none | Starts the sleep timer: pauses the music in 15 minutes. |
| `sleep-30` | none | Starts the sleep timer: pauses the music in 30 minutes. |
| `sleep-60` | none | Starts the sleep timer: pauses the music in 60 minutes. |
| `sleep-end-of-song` | none | Pauses the music when this song ends. |
| `sleep-cancel` | none | Stops the sleep timer. |
| `show-hide` | `state`: `show`, `hide` or `toggle` (default) | Shows Aster, or hides it by minimising. |
| `desk-clock` | `state`: `show` (default), `hide` or `toggle` | Brings Aster forward with the desk clock filling the window, or closes it. Refused while a game is running. |
| `phone-link-off` | none | Turns the phone link off. There is no command to turn it on: only its switch in Settings › Shortcuts and devices › Phone link can. |
| `phone-link-reset` | none | Disconnects every phone, forgets their pairings and shows a new code. Refused while the phone link is off. |

Numbers outside their range are brought back into range. Unknown commands and values are refused.

## What a plugin can read

**Now playing** (needs `access.nowPlaying`):

`title`, `artist`, `album`, `app` (the player's name), `playing`, `positionMs`, `durationMs`, `canNext`, `canPrevious`, `canSeek`, `liked` (`null` if unknown or not Spotify), `volume` (`level` 0 to 100, `muted`, and `available`, `false` when no app is playing whose volume could be set), `page` (the page showing), `dull`, `onTop`, `dashboard` and `sleep` (`null` when the sleep timer is off, otherwise `minutesLeft`, or `null` when it waits for the end of the song, and `endOfSong`).

Read-only totals for this week (from Monday), kept only on the person's PC: `listenWeekMinutes` (minutes of music), `topArtistWeek` (the artist they listened to most, or `""`) and `playWeekMinutes` (minutes of games played). They are `0` or `""` when the person has turned the listening history or play time off. They are worked out at most every 30 seconds and arrive with the next status change, so they can lag a little.

The cover picture arrives separately. Nothing private is shared: no Spotify account details, no file paths, and from the listening history and play time only the three weekly totals above.

**Weather** (needs `access.weather`):

`place` (the name you chose), `temp`, `condition` (such as "Light rain"), `high`, `low`, `sunrise` and `sunset`. It is empty if you haven't set a place.

## Writing a card

A card is an HTML page in your plugin folder. Aster shows it in a sandboxed frame on My page (Edit › Plugins), served from `http://asterplugin.localhost/<id>/<file>`.

- Scripts and styles must come from files in your folder (or inline styles). Inline `<script>` is blocked.
- Images and fonts must be in your folder or `data:` images. The card can't use the network itself: use `Aster.fetch`.
- The card has no access to Aster's page, files or other plugins. It only has the messages below.
- Keep the background transparent so the card matches Aster's look.
- Say `hello` within 10 seconds of loading. A card that doesn't, or that sends more than 60 messages in a second, is counted as broken: Aster turns the plugin off and its cards show "<Name> stopped working and was turned off."

### The helper

Copy [`aster-plugin.js`](../examples/plugins/countdown/aster-plugin.js) next to your card and load it with a plain `<script src="aster-plugin.js"></script>`. It sends `hello` for you.

```js
Aster.on('init', (m) => {});     // m.plugin, m.card, m.size, m.access, m.look
Aster.on('status', (m) => {});   // m.nowPlaying (needs access.nowPlaying)
Aster.on('weather', (m) => {});  // m.brief, or null if no place is set (needs access.weather)
Aster.on('look', (m) => {});     // m.dull, m.calm, m.gaming, m.theme
Aster.command('next');           // promise; rejects with a plain sentence if refused
Aster.command('volume-set', { level: 30 });
Aster.fetch('https://api.example.com/x.json'); // promise of { status, contentType, body }
Aster.storage.get();             // promise of what you saved, or null
Aster.storage.set({ any: 'json' });  // up to 64 KB
```

`Aster.on` runs the function straight away if that message has already arrived.

### The messages

Every message is an object with `aster: 1` and a `type`. Requests carry a `reqId` and get a `reply` with the same `reqId`. Aster decides which plugin sent a message from the frame it came from, so an `id` written in a message is never trusted.

| Card → Aster | Fields | Reply `data` |
| --- | --- | --- |
| `hello` | none | none, but Aster sends `init` and the first updates |
| `command` | `name`, `args` | none. `ok: false` with a `reason` if refused or it couldn't run |
| `fetch` | `url` | `{ status, contentType, body }` |
| `storage-get` | none | the saved value, or `null` |
| `storage-set` | `value` | none |

| Aster → card | Fields | When |
| --- | --- | --- |
| `init` | `plugin`, `card`, `size`, `access`, `look` | after `hello` |
| `status` | `nowPlaying` (the fields above, no cover) | on change, at most four times a second; only with `access.nowPlaying` |
| `weather` | `brief` | when the weather updates; only with `access.weather` |
| `look` | `dull`, `calm`, `gaming`, `theme` | when any of them changes |
| `reply` | `reqId`, `ok`, `reason?`, `data?` | after each request |

`look.calm` is true when the person has reduced motion on. `look.gaming` is true while a game runs, unless they chose to keep effects during games. In Dull mode, with reduced motion, or while gaming, **don't animate**. While `look.gaming` is true Aster also stops sending `status` and `weather`, and sends fresh ones when the game ends.

`fetch` only works for `https` addresses on a host in `access.hosts` (exact match), once the plugin is turned on. It is limited to 30 requests a minute, and it returns text and JSON up to about 1 MB.

My page only shows a card while it's on screen: when the person leaves My page the frames are removed, and load again (with a new `hello`) when they come back. Keep your state in storage, not in the page. Cards can also be added as panels in the dashboard (Settings › Pages and dashboard › Dashboard, under Plugins, or the dashboard's own chooser). They use the same messages. The dashboard relays commands to the main Aster window, which checks `access.commands` again before running them, and it only receives now playing or weather for the plugins it shows. A panel is hidden, not forgotten, while its plugin is off. The panel is the card's `S` size if it has one, and always dark (`look.theme` is `dark`).
