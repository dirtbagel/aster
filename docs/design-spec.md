# Aster design spec

A now-playing window for your second screen, wrapped in light from the album art. This is Aster's design spec: how the window looks and behaves, kept in step with the code. Every later change is designed against it, and a change that departs from it updates this file in the same pull request.

The colours live in `src/look.css`, how each piece uses them in `src/styles/surfaces.css` and `src/styles/polish.css` (Status); the table at the end lists them in one place.

## Styles

Settings › Look › Style and theme picks what Aster is made of. Every style shares one layout: the same pages, controls and order, in Dark and Light. Everything below describes **Aster Core**, the default.

**Retromorphism** (2.0) is a second set of rules over the same pages, in `src/styles/retro/`, loaded only while it is on.

- Three materials, one rule each: **plastic** holds things (rail, cards), **screens** show live readings (the song, time, weather, PC), **keys** are for pressing. A thing never mixes two.
- Type: IBM Plex Mono for menus, labels and text, in capitals on the sidebar's keys, and Aster's own dot type only for readings on a screen, at multiples of 10px so the dots stay even. A title the dot type has no letters for is set in Plex.
- Colours are the tokens in `tokens.css`: `--acc` for the main keys and lights, `--lcd` and `--lcdink` for the screens, four for the stripes. Those are the ones people can change (`src/retro-colours.js`), and that file keeps text readable whatever is picked.
- Themes (`src/retro-themes.js`): twelve ready-made sets, or one main colour that the rest is worked out from. A theme also tints the plastic through `--bh` and `--bt`. A colour picked by itself sits on top of the theme.
- Light is warm cream plastic with pale keys and a green-grey screen, never plain white or cold grey.
- Movement (`src/styles/retro/motion.css`, `src/retro-motion.js`): short and mechanical, in steps or with a knock at the end, once per press. Nothing loops. All of it stops for reduced motion and while a game runs.
- Sounds (`src/sounds-retro.js`): recordings of real keys, kept quiet, with a soft made click under each for body. No beeps. `src/retro-clicks.js` plays them from `src/audio/keys.ogg`, in three weights: small, latching and deck. Pressing and letting go are two sounds (`src/retro-keys.js`). Chimes that call for attention are Core's.
- Progress on a screen is blocks with no handle; the lit edge is the position. Keyboard focus draws a ring round the whole bar.
- No sky, weather, album glow or Core visualizers. Its own (`src/retro-viz.js`) is a strip of the main screen: Spectrum, Needles or Trace. The Spectrum and the song's bar share one grid (`--cell`, `--cell-gap`), a column standing over two of the bar's blocks, in whole pixels of the display at every Windows scaling. Check it at 110%, 125% and 150% (Chromium's `--force-device-scale-factor`, as an emulated scale lays out differently).
- One lamp (`light.css`), above and to the left. Up and left edges are lit, down and right edges shaded, shadows fall down and to the right (about one across for two down), and anything let in is dark at its top left with a lit lip at its bottom right. Cards and screens carry the depth and keys are lighter: a key's own shadow is `--soft`, short and faint. Take `--plate`, `--sink`, `--key-s`, `--frame`, `--thin` or `--float` instead of writing a shadow by hand.
- Hardware (`hardware.css`, `rail.css`): everything is a part of one case. Screens are let into it in a dark frame, keys stand in a well and travel down, cards are screwed on. Nothing floats. The well never moves, only the key in it, so the gaps between keys stay even.
- Wear (`src/retro-wear.js`, `wear.css`): Clean, Loved, Used, Vintage. The marks lie under the words, never over them, are drawn once and don't move. Anything new made of plastic takes `var(--tex)`, a key `var(--wear-key)` and a screen `var(--wear-glass)`.
- Dull mode turns the lights off: grey screens, no glow, grey stripes.
- Aster Core's own rules write white as `rgb(var(--w) / alpha)`, so another style can swap it. New rules should too.

## Content fundamentals

- **Voice.** Plain, short and calm, like a friend telling you what's on. "Nothing playing", "Weather isn't available right now", "Aster tries again by itself every few minutes."
- **Sentence case** for everything: page titles, settings, buttons ("Check for updates", "Keep effects during games").
- **British spelling**, as the code uses: colour, favour, centre.
- Say what happens, not how: "Turns off the page colours, the album wash and the glow", never a technical cause.
- No exclamation marks, no emoji, no jokes in errors. Numbers with units: "12 Mbps down", "3 min".

## Visual foundations

### The window

- **Rail** (left): the Aster mark at the top, one button per page (icon 22px over an 11px label), a gap, then Settings. 76px wide, a labelled menu (272px) from 900px wide. Background `rail` on every page, with a `rail-line` hairline on its right. The rail and the cards are always the same surface.
- **Top bar**: the source chip on the left (`--chip`, pill), the clock and the window buttons on the right. Window buttons (30px, `r-sm` 8px) hide until the pointer is over the window; a pinned window keeps its pin showing. Close turns `--close-hover` on hover.
- **Pages**: a page title in `large-title`, then cards. Each page has its own colour (`--page-*`): it lights its rail item, tints its backdrop gradient and, in the Light theme, is mixed at 12% into the shared surface. Music takes the album's accent.
- **Player**: on Music, big art with the visualizer around it and the glass panel below; on other pages it docks at the bottom, or at the foot of the labelled menu in windows 900px wide or more. On My page it is part of the page, in one of three sizes: Small (76px cover, one row), Medium (196px, the default) or Large (300px, on top of the song when there's no room beside it).
- **My page**: cards on a grid of four columns (two in a narrow window, one in a very narrow one; six or eight when the page is set to Wide). While editing, its layout choices sit in one bar under the title, not in Settings.
- **Backdrop**: three soft blobs in the album colours (`album-c1..3`) under a vignette and fine grain. New songs cross-fade colours over 1.5s.

### Surfaces: one scale, used everywhere

| Layer | Token | Where |
| --- | --- | --- |
| Ground | `bg` | Window |
| Rail and cards | `rail` (= `surface-1`) + `rail-line` | Left rail, every card on every page, Settings groups, My page cards, docked player bar |
| Inset | `surface-2` | Rows and tiles inside a card or page surface |
| Hover | `surface-hover` | Cards, rows, menu items |
| Divider | `hairline` | Between rows in a list or group |
| Popover | `popover` + `popover-line`, blur 40px, `shadow-popover` | Menus, source menu, playlists, app picker, toast, setup card |

Rules:

1. **The rail and the cards always match.** That is the theme setting (Settings › Look › Style and theme):
    - **Dark**: the cards take the rail's dark glass, `rgba(10,10,16,0.42)`.
    - **Light**: the rail takes the cards' light tinted glass, white at 8% with the page colour mixed in at 12%. Text stays white; card labels use the page colour mixed 22% with white so they keep 4.5:1.
    Either way the page backdrop gradients stay as they are.
2. **No card on a card.** Something inside a card or a page surface is an inset (`surface-2`) or a row with dividers, never a second tinted card.
3. **One value per layer per theme.** A page never chooses its own card alpha.
4. **Cards have no drop shadow**, only the `rail-line` hairline; depth comes from the layer order. Only popovers and the art carry a shadow.
5. **No gradient under a see-through border.** The gradient starts again there and shows as a pale line along the edge. Leave the border out.
6. **Dull mode** works with either theme and keeps the same layers: it drops the tints, the backdrop and the glow, swaps the page colours to `#9a9aa6`, and the shared surface becomes flat grey (`#1a1a20` dark, `#2c2c33` light).

### Corners

`--r-lg` 24 for panels, `--r-md` 18 for cards, `--r-sm` 12 for rows and small tiles. Something that needs a radius between those writes `calc(9px * var(--rk, 1))`, so it still follows Settings › Look › Corners. Pills and round buttons stay fully round.

### Labels on pictures

A short fact on a cover (a game's minutes this week) sits in its bottom right corner on `rgba(10,10,16,.78)`, 11px semibold white, and isn't shown when there's nothing to say.

### Set-up page

One sheet over the window (`src/setup-page.js`): a heading, Settings' own rows in inset groups that scroll, and the buttons always in reach below. It shows on the first start and once after each update, always from the current choices. A row belongs on it only if most people would pick it on day one.

### Type

- **Bricolage Grotesque** (display): page titles, big numbers (temperature, ring values), the clock.
- **Instrument Sans** (text): everything else.
- **Geist Mono**: small figures such as elapsed time.
- Scale: large title 34, title 20, headline 16 semibold, body 14, card label 12.5 semibold, caption 12, rail label 11. Nothing under 11px.

### The clock

The clock sits at the right of the top bar, before the window buttons. It is set in `clock` style (Bricolage Grotesque 600, 22px, tabular figures, `-0.02em`) in `text-1`, with the day and date beside it in `caption` at `text-3` (Windows' short date, e.g. "Fri, Dec 18"). It follows the Windows 12 or 24 hour setting, never shows seconds, and the date drops out first when the top bar is narrow (under 440px). It is part of the drag region.

### Status: when a service isn't available

One pattern everywhere a page relies on something outside Aster (internet, Spotify, an outside service, a sensor Windows can't read):

- **On a card**: a status mark in the card's header, a 7px `status-unavailable` dot plus a 12px `text-2` label ("Offline", "Not connected", "Can't read"), with the last known data kept and dimmed to 60%, and "Updated 12 min ago" in `caption`.
- **On a page with nothing to show**: the empty state, a 28px stroke icon, a `headline` line saying what isn't available, one `body` line saying what Aster does about it ("Aster tries again by itself every few minutes") and at most one button ("Try again", "Connect Spotify").
- **Errors** that need the person use `status-error`; a recovery shows `status-ok` for a few seconds, then the mark goes.
- **Kinds** (`st-*` classes, `statusLine()` in `util.js`): offline (amber, no internet: old data stays, dimmed, with the time it is from), down (red, one service isn't answering: name it), setup (grey, needs an account or this PC lacks it: offer the one step that fixes it, or say why not) and ok (green, "Updated just now").
- **Weather** checks every 10 minutes while Aster is on screen and every 30 minutes while a game runs, and after a failure tries again every 2 minutes. The Updated pill on the Weather page shows how fresh it is and checks now when clicked.
- Never colour alone: the label is always there.

### Album art

Show the largest cover available: Spotify's 640px image when Spotify is connected, else the Cover Art Archive (500px, or 1200px for big windows), else Windows' thumbnail. A cover smaller than its box is never enlarged past 1.5x: it sits at that size on a blurred, darkened fill of itself, so it never looks soft.

## Iconography

Inline SVG, 24px grid, stroke 2 (1.75 in the rail and settings headers), round caps and joins, `currentColor`. Rail icons 22px, window buttons 15px. No icon fonts, no emoji, no filled glyphs except the play button, the liked heart and status dots.

## Motion and quiet rules

- Easing `cubic-bezier(.2,.7,.2,1)`; small pops (a button let go, a card added) overshoot a little with `cubic-bezier(.3,1.45,.5,1)`. Hover 200ms, state changes 350ms, page colour 600ms, album colour cross-fade 1.5s.
- Only `transform` and `opacity` animate. The backdrop drifts in 2-second steps set from script, never a continuous animation.
- **Quiet**: while a game or full-screen app runs (unless Settings › Gaming › While you play › Keep effects during games is on), in Dull mode and while the window is hidden or covered, stars, snow, rain, the moving backdrop and the breathing light stop.
- With Windows animation effects off, stars and snow keep a slow drift; twinkle, sway and the breathing light stop.

## Values

| Token | Dark | Light | Dull, dark | Dull, light |
| --- | --- | --- | --- | --- |
| `--surface` (rail, cards, player bar, Settings groups) | `rgba(10,10,16,.42)` | page colour 12% into `rgba(255,255,255,.08)` | `#1a1a20` | `#2c2c33` |
| `--surface-line` | `rgba(255,255,255,.06)` | `rgba(255,255,255,.12)` | `rgba(255,255,255,.06)` | `rgba(255,255,255,.1)` |
| `--inset` (rows and tiles inside a surface) | `rgba(255,255,255,.04)` | `rgba(255,255,255,.06)` | `rgba(255,255,255,.04)` | `rgba(255,255,255,.06)` |
| `--surface-hover` (laid over the surface) | `rgba(255,255,255,.05)` | same | same | same |
| `--hairline` (dividers) | `rgba(255,255,255,.07)` | same | same | same |
| `--popover` (menus, toast, sheets) | `rgba(14,14,20,.94)` | `rgba(58,62,80,.96)` | `rgba(18,18,22,.96)` | `rgba(52,52,60,.97)` |
| `--popover-line` | `rgba(255,255,255,.14)` | same | same | same |
| `--label-mix` (page colour in card labels) | 55% | 22% | 55% | 22% |
| Status dots | offline `#f2a33a`, down `#ff6b6b`, ok `#3ddc97`, setup `rgba(255,255,255,.3)` | | | |

Page colours: Weather `#4f8fe0`, PC stats `#1fb894`, Launcher `#d8409c`, Shelf `#e0a83a`, Activity `#ff6b4a`, World `#7b8cff`, My page `#4fd1c5`, Settings `#8a93d0`; Music takes the album's accent; Dull mode uses `#9a9aa6` for all.
