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
| Flight origin and destination | adsb.lol routeset API (batched, cached 12 h) | ODbL 1.0; shares the 500 requests/day keyless limit with Aircraft | "© adsb.lol (ODbL)" |
| Route data behind the routeset | [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) | CC0 (repository label) | Listed in Settings |
| Meteor showers | Built-in table of peak dates | Facts, no outside source | – |
| Song credits | [MusicBrainz](https://musicbrainz.org) | Core data CC0; 1 request/s | "MusicBrainz" |
| Album covers for players other than Spotify | [Cover Art Archive](https://coverartarchive.org), found through a MusicBrainz search by album and artist | Free, no key. Each cover belongs to its rights holder, as with the covers Windows and Spotify supply | "Cover Art Archive" |
| BPM and key (Song info), energy, mood and tempo (Song mood) | [ReccoBeats](https://reccobeats.com) | **No written terms found** | "ReccoBeats" |
| News | Feeds the user picks. Defaults: NASA (public domain), The Conversation (CC BY-ND; headline, summary and link only, unchanged) | Each story belongs to its publisher | Source name on every story |
| Spotify | Spotify Web API with the user's own Client ID | Spotify Developer Terms apply to each user's own app | – |
| CPU temperature and power (optional add-on) | [PawnIO](https://pawnio.eu) setup 2.2.0 and its IntelMSR and AMDFamily17 modules 0.2.11, bundled with the installer | The setup may be redistributed unmodified; the modules are LGPL 2.1 (COPYING.modules beside them). Runs on the PC; nothing sent | "PawnIO" in Settings › About |

Removed because their terms forbid commercial use or they need a key:
Open-Meteo (free API is non-commercial only), ipapi.co, airplanes.live and
adsb.fi (personal, non-commercial only), NASA APOD (demo key only; many
pictures are copyrighted), LRCLIB lyrics (lyrics belong to music publishers, and no free source licenses them for paid apps), and the old default news feeds (BBC, NPR, The
Verge, Ars Technica, PC Gamer, Polygon).
