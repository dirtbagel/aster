# Aster's data sources

Every outside service Aster contacts, whether its terms allow Aster to be sold
or shared, and the credit Aster shows. All need no account, key or login.
Checked 19 December 2026 (identity and limits audited per service). Terms change: check again before each release.

Rule for new features: only add a source whose terms allow commercial use and
redistribution, and add it here and to the credits list in Settings › About (`CREDITS` in main.js).

| Feature | Source | Terms | Credit shown |
|---|---|---|---|
| Weather | [MET Norway](https://api.met.no) locationforecast 2.0 | CC BY 4.0 / NLOD; commercial use allowed. Must send an identifying User-Agent, respect `Expires`, stay under 20 requests/s in total | "Weather data from MET Norway (CC BY 4.0)" on the Weather page; licence link in Settings › About |
| City search, naming your location | [Nominatim](https://nominatim.org) (OpenStreetMap) | ODbL. Max 1 request/s, no search-as-you-type, identifying User-Agent, attribution | "© OpenStreetMap contributors" in Settings |
| Your location | Windows location service | On your PC; nothing sent | – |
| Map under Overhead | [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) | Allowed with attribution, a named User-Agent and 7-day caching (all done). Best effort: OSM can withdraw access | "Map © OpenStreetMap contributors" on the map |
| Aircraft | [adsb.lol](https://www.adsb.lol/docs/open-data/api) | ODbL 1.0, commercial reuse allowed. 500 requests/day per address without a key | "Aircraft data © adsb.lol (ODbL)" |
| Earthquakes | USGS | US public domain | "U.S. Geological Survey" |
| Storms | NOAA National Hurricane Center | US public domain | "NOAA National Hurricane Center" |
| Picture of the day | NASA Image of the Day feed | NASA media guidelines: free to use, credit NASA, no implied endorsement | "Image: NASA" |
| Launches | [Launch Library 2](https://thespacedevs.com/llapi) | Free, 15 requests/hour. **No written terms found** | "Launch Library 2 by The Space Devs" |
| Space station orbit (Sky page and sky alerts) | [CelesTrak](https://celestrak.org) | Free; asks for one download per update. **No written licence found** | "CelesTrak" / "Orbit: CelesTrak" |
| Severe weather alerts (US places only) | [National Weather Service](https://www.weather.gov/documentation/services-web-api) api.weather.gov | US public domain. Must send an identifying User-Agent | "US National Weather Service" in Settings › About |
| Aurora alerts | [NOAA SWPC](https://www.swpc.noaa.gov) planetary Kp forecast | US public domain | "Data: NOAA SWPC" |
| Aurora on the backdrop (1.8) | NOAA SWPC planetary K index, latest reading (`products/noaa-planetary-k-index.json`, falling back to `json/planetary_k_index_1m.json`). Fetched by the Rust side at most once an hour, only at night with the switch on. Endpoints not checked from the build machine (its network couldn't reach them); read defensively in either published shape | US public domain | "NOAA Space Weather Prediction Center" in Settings › About |
| Night-sky stars (1.8) | [Yale Bright Star Catalogue](https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/bsc5p.html), 5th revised edition (Hoffleit and Warren, 1991): the ~500 brightest stars, built into Aster (`src/star-data.js`). Constellation figures drawn for Aster from the catalogue's star names | Public domain (NASA Astronomical Data Center) | "Yale Bright Star Catalogue" in Settings › About |
| Eclipses (1.8) | Built-in table, 2026–2035 (`src/eclipse-data.js`): lunar peak times, and for solar ones the path of the moon's shadow, worked out for Aster with [Astronomy Engine](https://github.com/cosinekitty/astronomy) (MIT, not included in Aster) | Facts, nothing fetched | – |
| Flight origin and destination | adsb.lol routeset API (batched, cached 12 h) | ODbL 1.0; shares the 500 requests/day keyless limit with Aircraft | "© adsb.lol (ODbL)" |
| Route data behind the routeset | [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) | CC0 (repository label) | Listed in Settings |
| Meteor showers (sky alerts and Meteor nights) | Built-in table of peak dates | Facts, no outside source | – |
| Song credits | [MusicBrainz](https://musicbrainz.org) | Core data CC0; 1 request/s | "MusicBrainz" |
| Album covers for players other than Spotify | [Cover Art Archive](https://coverartarchive.org), found through a MusicBrainz search by album and artist | Free, no key. Each cover belongs to its rights holder, as with the covers Windows and Spotify supply | "Cover Art Archive" |
| BPM and key (Song info), energy, mood and tempo (Song mood) | [ReccoBeats](https://reccobeats.com) | [Terms](https://reccobeats.com/docs/documentation/terms-of-service) (read Dec 2026): free for personal and commercial projects; a rate limit it doesn't publish, so one request a song, and Aster waits when told to | "ReccoBeats" |
| News | Feeds the user picks. Defaults: NASA (public domain), The Conversation (CC BY-ND; headline, summary and link only, unchanged) | Each story belongs to its publisher | Source name on every story |
| Spotify | Spotify Web API with the user's own Client ID | Spotify Developer Terms apply to each user's own app | – |
| Key and switch sounds in Retromorphism (2.0.3) | Recordings on Freesound, cut and evened out into `src/audio/keys.ogg`: [Tape Deck Buttons and Switches](https://freesound.org/people/Nekkowe/sounds/403247/) by Nekkowe (a Sony CFD-9) and [On/Off Button](https://freesound.org/people/Fission9/sounds/693859/) by Fission9 (a CRT television). Built in, nothing fetched | CC0 | Not required; listed here |
| Save card sounds on the Shelf in Retromorphism (2.1) | A recording on Freesound, cut into `src/audio/cards.ogg`: [Inserting and Removing GBA Cartridge](https://freesound.org/people/DexD73/sounds/677386/) by DexD73. Built in, nothing fetched | CC0 | Not required; listed here |
| CPU temperature and power (optional add-on) | [PawnIO](https://pawnio.eu) setup 2.2.0, downloaded from its GitHub release only when the add-on is chosen, and its IntelMSR and AMDFamily17 modules 0.2.11, part of Aster | The setup is fetched unmodified and checked against its SHA-256; the modules are LGPL 2.1 (COPYING.modules beside them). Runs on the PC; nothing sent | "PawnIO" in Settings › About |

Removed because their terms forbid commercial use or they need a key:
Open-Meteo (free API is non-commercial only), ipapi.co, airplanes.live and
adsb.fi (personal, non-commercial only), NASA APOD (demo key only; many
pictures are copyrighted), LRCLIB lyrics (lyrics belong to music publishers, and no free source licenses them for paid apps), and the old default news feeds (BBC, NPR, The
Verge, Ars Technica, PC Gamer, Polygon).
