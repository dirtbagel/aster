# Aster design spec

A now-playing window for your second screen, wrapped in light from the album art. This is Aster's design spec: how the window looks and behaves, written from the code as it stood at v1.1.7 plus the decisions for 1.2. Every later change is designed against it, and a change that departs from it updates this file in the same pull request.

The values live in `src/style.css` (the Surfaces and Status sections); the table at the end lists them in one place.

## Content fundamentals

- **Voice.** Plain, short and calm, like a friend telling you what's on. "Nothing playing", "Weather isn't available right now", "Aster tries again by itself every few minutes."
- **Sentence case** for everything: page titles, settings, buttons ("Check for updates", "Keep effects during games").
- **British spelling**, as the code uses: colour, favour, centre.
- Say what happens, not how: "Turns off the page colours, the album wash and the glow", never a technical cause.
- No exclamation marks, no emoji, no jokes in errors. Numbers with units: "12 Mbps down", "3 min".

## Visual foundations

### The window

- **Rail** (left): the Aster mark at the top, one button per page (icon 22px over an 11px label), a gap, then Settings. 76px wide, a labelled menu from 900px wide. Background `rail` on every page, with a `rail-line` hairline on its right. The rail and the cards are always the same surface.
- **Top bar**: the source chip on the left (`--chip`, pill), the clock and the window buttons on the right. Window buttons (30px, `r-sm` 8px) hide until the pointer is over the window; a pinned window keeps its pin showing. Close turns `--close-hover` on hover.
- **Pages**: a page title in `large-title`, then cards. Each page has its own colour (`--page-*`): it lights its rail item, tints its backdrop gradient and, in the Light theme, is mixed at 12% into the shared surface. Music takes the album's accent.
- **Player**: on Music, big art with the visualizer around it and the glass panel below; on other pages it docks at the bottom.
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

1. **The rail and the cards always match.** That is the theme setting (Settings › Look › Theme in Phase 1; it moves to Settings › Appearance in Phase 2):
    - **Dark**: the cards take the rail's dark glass, `rgba(10,10,16,0.42)`.
    - **Light**: the rail takes the cards' light tinted glass, white at 8% with the page colour mixed in at 12%. Text stays white; card labels use the page colour mixed 22% with white so they keep 4.5:1.
    Either way the page backdrop gradients stay as they are.
2. **No card on a card.** Something inside a card or a page surface is an inset (`surface-2`) or a row with dividers, never a second tinted card.
3. **One value per layer per theme.** A page never chooses its own card alpha.
4. **Cards have no drop shadow ** in 1.2, only the `rail-line` hairline; depth comes from the layer order. Only popovers and the art carry a shadow.
5. **Dull mode** works with either theme and keeps the same layers: it drops the tints, the backdrop and the glow, swaps the page colours to `#9a9aa6`, and the shared surface becomes flat grey (`#1a1a20` dark, `#2c2c33` light).

### What changed in 1.2

Up to 1.1.7 Aster had no theme setting, and its surfaces didn't agree: on Weather, for example, the cards are a light blue tint while the rail beside them is dark. 1.2 adds a Dark and a Light theme in which the rail and cards always match. What was inconsistent:

- `style.css` sets card backgrounds three times over: `--card` (a dark gradient), then `--tile` (a tinted white), then separate Dull overrides at two alphas (0.035 and 0.04).
- The rail is `rgba(0,0,0,0.18)` while cards are a tinted white, so in Dull mode the rail reads lighter than the cards and in Colour darker.
- Page glass differs page by page: Weather `rgba(111,179,255,0.16)`, Launcher white at 0.09, Settings white at 0.08, others none.
- Menus and popovers use four alphas (0.6, 0.82, 0.9, 0.94) depending on where they open.

1.2 replaces all of these with the table above and removes the earlier layers rather than adding a fourth.

### Type

- **Bricolage Grotesque** (display): page titles, big numbers (temperature, ring values), the clock.
- **Instrument Sans** (text): everything else.
- **Geist Mono**: small figures such as elapsed time.
- Scale: large title 34, title 20, headline 16 semibold, body 14, card label 12.5 semibold, caption 12, rail label 11. Nothing under 11px.

### The clock

The clock sits at the right of the top bar, before the window buttons. In 1.2 it is set in `clock` style (Bricolage Grotesque 600, 22px, tabular figures, `-0.02em`) in `text-1`, with the day and date beside it in `caption` at `text-3` (Windows' short date, e.g. "Fri, Dec 18"). It follows the Windows 12 or 24 hour setting, never shows seconds, and the date drops out first when the top bar is narrow (under 440px). It is part of the drag region.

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

Inline SVG, 24px grid, stroke 2 (1.75 in settings headers), round caps and joins, `currentColor`. Rail icons 22px, window buttons 15px. No icon fonts, no emoji, no filled glyphs except the play button, the liked heart and status dots.

## Motion and quiet rules

- Easing `cubic-bezier(.2,.7,.2,1)`. Hover 200ms, state changes 350ms, page colour 600ms, album colour cross-fade 1.5s.
- Only `transform` and `opacity` animate. The backdrop drifts in 2-second steps set from script, never a continuous animation.
- **Quiet**: while a game or full-screen app runs (unless Settings › Extras › Keep effects during games is on), in Dull mode and while the window is hidden or covered, stars, snow, rain, the moving backdrop and the breathing light stop.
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

Page colours: Weather `#4f8fe0`, PC stats `#1fb894`, Launcher `#d8409c`, Notes `#e0a83a`, News `#ff6b4a`, World `#7b8cff`, My page `#4fd1c5`, Settings `#8a93d0`; Music takes the album's accent; Dull mode uses `#9a9aa6` for all.
