# Aster plugins (draft)

> **Draft for Aster 1.3.** This describes the plugin folder and what a plugin may ask for. The message API a card uses to talk to Aster arrives in Phase 2, so details may change until then.

A plugin adds cards to Aster, such as a clock, a lyrics view or a scoreboard. Anyone can write one.

## What Aster does and doesn't do

- Aster never downloads, lists, reviews or approves plugins. There is no store. You get a plugin from whoever made it, so only add ones you trust.
- **Settings › Plugins › Import plugin** copies a folder or a `.zip` into Aster and leaves it **off**. You turn it on yourself.
- Each card runs in a sandboxed frame. It has no file access and can't launch programs.
- Web requests go only to the hosts the plugin lists, and only through Aster: GET only, about 1 MB at most, text or JSON.
- A plugin can run only the commands it lists.
- Each plugin gets up to 64 KB of its own storage.
- Plugins go quiet while you're gaming, in Dull mode and when reduced motion is on.
- If a plugin breaks, Aster turns it off and tells you in plain words.

## Where plugins live

```
%APPDATA%\com.ambientplayer.app\plugins\<id>\plugin.json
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
  }
}
```

| Field | Meaning |
| --- | --- |
| `id` | Lowercase letters, digits and hyphens. Must match the folder name. |
| `name`, `version`, `author`, `description` | Shown in Settings › Plugins. |
| `minAster` | The oldest Aster that can run it, such as `"1.3.0"`. |
| `cards` | The cards it adds. Each has an `id`, a `name`, a `file` (an HTML file in the folder) and the `sizes` it supports. |
| `sizes` | `S` small, `W` wide, `T` tall, `L` large. |
| `access.nowPlaying` | Lets cards read the now-playing fields below. |
| `access.weather` | Lets cards read the weather fields below. |
| `access.hosts` | The only websites the plugin may ask Aster to fetch. Host names only. |
| `access.commands` | The commands it may run. Anything not listed is refused. |

Anything not under `access` is off. Aster shows what a plugin asks for before you turn it on.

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
| `volume-set` | `level`: 0 to 100 | Sets the volume. |
| `mute` | `state`: `on`, `off` or `toggle` (default) | Mutes or unmutes. |
| `like` | `state`: `on`, `off` or `toggle` (default) | Saves the current song to Spotify Liked Songs, or removes it. Needs Spotify connected. |
| `open-page` | `page`: `music`, `weather`, `pc`, `apps`, `notes`, `news`, `world`, `mine` or `settings` | Opens that page. |
| `dull` | `state`: `on`, `off` or `toggle` (default) | Turns Dull mode on or off. |
| `dashboard` | `state`: `on`, `off` or `toggle` (default) | Opens or closes the dashboard. |
| `keep-on-top` | `state`: `on`, `off` or `toggle` (default) | Keeps Aster above other windows. |
| `show-hide` | `state`: `show`, `hide` or `toggle` (default) | Shows Aster, or hides it by minimising. |

Numbers outside their range are brought back into range. Unknown commands and values are refused.

## What a plugin can read

**Now playing** (needs `access.nowPlaying`):

`title`, `artist`, `album`, `app` (the player's name), `playing`, `positionMs`, `durationMs`, `canNext`, `canPrevious`, `liked` (`null` if unknown or not Spotify), `volume` (`level` 0 to 100 and `muted`), `page` (the page showing), `dull`, `onTop` and `dashboard`.

The cover picture arrives separately. Nothing private is shared: no Spotify account details, no file paths.

**Weather** (needs `access.weather`):

`place` (the name you chose), `temp`, `condition` (such as "Light rain"), `high`, `low`, `sunrise` and `sunset`. It is empty if you haven't set a place.

## Coming in Phase 2

How a card sends these requests and receives updates (the message API). Until then this page is a plan, not a promise.
