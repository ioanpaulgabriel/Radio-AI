"""AI Talk Radio Studio MusicProvider for Music Assistant."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator, Sequence
import json
import os
import time
from typing import TYPE_CHECKING, Any

from music_assistant_models.config_entries import ConfigEntry, ConfigValueOption
from music_assistant_models.enums import (
    ConfigEntryType,
    ContentType,
    ImageType,
    MediaType,
    ProviderFeature,
    StreamType,
)
from music_assistant_models.errors import MediaNotFoundError, ProviderUnavailableError
from music_assistant_models.media_items import (
    AudioFormat,
    BrowseFolder,
    MediaItemImage,
    MediaItemType,
    ProviderMapping,
    Radio,
    SearchResults,
)
from music_assistant_models.streamdetails import StreamDetails

from music_assistant.models.music_provider import MusicProvider

from .sources_fetcher import gather_station_research
from .tts_mixer import generate_station_broadcast_mp3

if TYPE_CHECKING:
    from music_assistant.mass import MusicAssistant
    from music_assistant_models.config_entries import ConfigValueType, ProviderConfig
    from music_assistant_models.provider import ProviderManifest

CONF_GEMINI_API_KEY = "gemini_api_key"
CONF_STATIONS_JSON = "stations_json"
CONF_QUICK_ENABLED = "quick_station_enabled"
CONF_QUICK_NAME = "quick_station_name"
CONF_QUICK_TYPE = "quick_station_type"
CONF_QUICK_LANGUAGE = "quick_station_language"
CONF_QUICK_CITY = "quick_station_city"
CONF_QUICK_DJ_NAME = "quick_dj_name"
CONF_QUICK_DJ_VOICE = "quick_dj_voice"
CONF_QUICK_COHOST_VOICE = "quick_cohost_voice"
CONF_QUICK_WEBSITES = "quick_websites"
CONF_QUICK_FACEBOOK = "quick_facebook_urls"
CONF_QUICK_TOPICS = "quick_topics"
CONF_QUICK_AMBIENT = "quick_ambient_style"
CONF_QUICK_INTERLUDE = "quick_interlude_style"
CONF_QUICK_MA_PLAYLIST = "quick_ma_playlist"
CONF_QUICK_STREET_AMBIENCE = "quick_street_ambience"
CONF_REFRESH_MINUTES = "refresh_minutes"

SUPPORTED_FEATURES = {
    ProviderFeature.BROWSE,
    ProviderFeature.LIBRARY_RADIOS,
    ProviderFeature.SEARCH,
}


def _load_bundled_presets() -> list[dict[str, Any]]:
    presets_path = os.path.join(os.path.dirname(__file__), "stations_presets.json")
    if os.path.exists(presets_path):
        try:
            with open(presets_path, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                return data
        except Exception:
            pass
    return []


async def setup(
    mass: MusicAssistant, manifest: ProviderManifest, config: ProviderConfig
) -> MusicProvider:
    """Initialize provider(s) with given configuration."""
    return AiTalkRadioProvider(mass, manifest, config, SUPPORTED_FEATURES)


def _build_config_entries() -> tuple[ConfigEntry, ...]:
    """Build Config entries for AI Talk Radio Studio."""
    voice_options = [
        ConfigValueOption("Orus (Masculin - Studio)", "Orus"),
        ConfigValueOption("Charon (Masculin - Grav)", "Charon"),
        ConfigValueOption("Fenrir (Masculin - Energic)", "Fenrir"),
        ConfigValueOption("Kore (Feminin - Clar)", "Kore"),
        ConfigValueOption("Aoede (Feminin - Cald)", "Aoede"),
        ConfigValueOption("Leda (Feminin - Radio)", "Leda"),
        ConfigValueOption("Zephyr (Feminin - Energic)", "Zephyr"),
    ]
    station_types = [
        ConfigValueOption("Știri & Comunitate", "Stiri"),
        ConfigValueOption("Music & Stories", "Music"),
        ConfigValueOption("Talk Show & Dezbatere", "Show"),
        ConfigValueOption("Umoristic & Satiră", "Umoristic"),
        ConfigValueOption("Party & Dance", "Party"),
        ConfigValueOption("Chill & Ambient", "Chill"),
        ConfigValueOption("Sport", "Sport"),
        ConfigValueOption("Tech & Science", "Tech"),
    ]
    return (
        ConfigEntry(
            key=CONF_GEMINI_API_KEY,
            type=ConfigEntryType.SECURE_STRING,
            label="Gemini API Key",
            default_value="",
            required=True,
            description="Cheia API Google Gemini folosită pentru cercetare, script, voci TTS și muzică.",
        ),
        ConfigEntry(
            key=CONF_REFRESH_MINUTES,
            type=ConfigEntryType.INTEGER,
            label="Interval regenerare emisiune (minute)",
            default_value=120,
            required=False,
            description="Cât timp este păstrată în cache o emisiune generată înainte de a crea o ediție nouă.",
        ),
        ConfigEntry(
            key=CONF_QUICK_ENABLED,
            type=ConfigEntryType.BOOLEAN,
            label="Activează post custom rapid în MA",
            default_value=False,
            required=False,
        ),
        ConfigEntry(
            key=CONF_QUICK_NAME,
            type=ConfigEntryType.STRING,
            label="Nume post custom",
            default_value="Postul Meu AI Radio",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_TYPE,
            type=ConfigEntryType.STRING,
            label="Tip post",
            default_value="Stiri",
            options=station_types,
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_LANGUAGE,
            type=ConfigEntryType.STRING,
            label="Limbă",
            default_value="ro-RO",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_CITY,
            type=ConfigEntryType.STRING,
            label="Oraș / Comună (pentru meteo live)",
            default_value="Miroslava, Iasi",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_DJ_NAME,
            type=ConfigEntryType.STRING,
            label="Nume DJ / Moderator",
            default_value="Paul",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_DJ_VOICE,
            type=ConfigEntryType.STRING,
            label="Voce DJ / Moderator",
            default_value="Orus",
            options=voice_options,
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_COHOST_VOICE,
            type=ConfigEntryType.STRING,
            label="Voce Co-Host (opțional)",
            default_value="",
            options=[ConfigValueOption("Fără Co-Host", ""), *voice_options],
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_WEBSITES,
            type=ConfigEntryType.STRING,
            label="Site-uri sursă (separate prin virgulă)",
            default_value="",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_FACEBOOK,
            type=ConfigEntryType.STRING,
            label="Pagini / Grupuri Facebook (separate prin virgulă)",
            default_value="",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_TOPICS,
            type=ConfigEntryType.STRING,
            label="Subiecte / Prompt editorial",
            default_value="Știri locale și muzică bună",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_AMBIENT,
            type=ConfigEntryType.STRING,
            label="Fundal muzical moderator",
            default_value="ambient",
            options=[
                ConfigValueOption("Ambient calm", "ambient"),
                ConfigValueOption("Știri / News Bed", "news"),
                ConfigValueOption("Lo-Fi Chill", "lofi"),
                ConfigValueOption("Party House", "party"),
                ConfigValueOption("Comedie", "comedy"),
                ConfigValueOption("Fără fundal", "none"),
            ],
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_INTERLUDE,
            type=ConfigEntryType.STRING,
            label="Muzică între știri / segmente",
            default_value="romanian_vintage",
            options=[
                ConfigValueOption("Muzică ușoară românească veche", "romanian_vintage"),
                ConfigValueOption("Retro 80s / 90s", "retro_80s"),
                ConfigValueOption("Party Dance", "party_dance"),
                ConfigValueOption("Jazz & Lounge", "jazz_lounge"),
                ConfigValueOption("Fără intermezzo", "none"),
            ],
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_MA_PLAYLIST,
            type=ConfigEntryType.STRING,
            label="Playlist Music Assistant pentru intermezzo (opțional)",
            default_value="",
            required=False,
            depends_on=CONF_QUICK_ENABLED,
            description="Numele exact al unui playlist din Music Assistant (ex. Muzica Usoara Veche).",
        ),
        ConfigEntry(
            key=CONF_QUICK_STREET_AMBIENCE,
            type=ConfigEntryType.BOOLEAN,
            label="Zgomot de stradă la interlocutori",
            default_value=True,
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_STATIONS_JSON,
            type=ConfigEntryType.STRING,
            label="JSON posturi exportate (opțional, suprascrie stations_presets.json)",
            default_value="",
            required=False,
            advanced=True,
            description="Lipește aici JSON-ul exportat din AI Talk Radio Studio dacă nu editezi direct stations_presets.json.",
        ),
    )


async def get_config_entries(
    mass: MusicAssistant,
    instance_id: str | None = None,
    action: str | None = None,
    values: dict[str, ConfigValueType] | None = None,
) -> tuple[ConfigEntry, ...]:
    """Return Config entries to configure this provider (module-level compatibility)."""
    del mass, instance_id, action, values
    return _build_config_entries()


class AiTalkRadioProvider(MusicProvider):
    """Configurable AI Talk Radio MusicProvider for Music Assistant."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._generation_locks: dict[str, asyncio.Lock] = {}

    async def get_config_entries(
        self, *args: Any, **kwargs: Any
    ) -> tuple[ConfigEntry, ...]:
        """Return Config entries to configure this provider (MA 2.5+ instance method)."""
        del args, kwargs
        return _build_config_entries()

    @property
    def cache_dir(self) -> str:
        base = getattr(self.mass, "storage_path", "/tmp")
        path = os.path.join(base, "ai_talk_radio_cache")
        os.makedirs(path, exist_ok=True)
        return path

    def _get_stations(self) -> list[dict[str, Any]]:
        stations: list[dict[str, Any]] = []
        raw_json = str(self.config.get_value(CONF_STATIONS_JSON) or "").strip()
        if raw_json:
            try:
                parsed = json.loads(raw_json)
                if isinstance(parsed, list):
                    stations = parsed
            except Exception as err:
                self.logger.warning("Invalid stations_json config: %s", err)

        if not stations:
            stations = _load_bundled_presets()

        if self.config.get_value(CONF_QUICK_ENABLED):
            websites = [
                {"id": f"w-{i}", "type": "website", "label": u.strip(), "value": u.strip()}
                for i, u in enumerate(str(self.config.get_value(CONF_QUICK_WEBSITES) or "").split(","))
                if u.strip()
            ]
            fb_urls = [
                {"id": f"fb-{i}", "type": "facebook", "label": u.strip(), "value": u.strip()}
                for i, u in enumerate(str(self.config.get_value(CONF_QUICK_FACEBOOK) or "").split(","))
                if u.strip()
            ]
            topics = [
                {
                    "id": "t-0",
                    "type": "topic",
                    "label": "Editorial",
                    "value": str(self.config.get_value(CONF_QUICK_TOPICS) or ""),
                }
            ]
            cohost_voice = str(self.config.get_value(CONF_QUICK_COHOST_VOICE) or "").strip()
            dj_voice = str(self.config.get_value(CONF_QUICK_DJ_VOICE) or "Orus")
            dj_gender = "Female" if dj_voice in ("Kore", "Aoede", "Leda", "Zephyr") else "Male"

            quick_station = {
                "id": "quick-custom-station",
                "name": str(self.config.get_value(CONF_QUICK_NAME) or "Postul Meu AI Radio"),
                "stationType": str(self.config.get_value(CONF_QUICK_TYPE) or "Stiri"),
                "slogan": str(self.config.get_value(CONF_QUICK_TOPICS) or "AI Radio Custom"),
                "language": str(self.config.get_value(CONF_QUICK_LANGUAGE) or "ro-RO"),
                "city": str(self.config.get_value(CONF_QUICK_CITY) or ""),
                "includeWeather": True,
                "durationMinutes": 4,
                "refreshMinutes": int(self.config.get_value(CONF_REFRESH_MINUTES) or 120),
                "dj": {
                    "name": str(self.config.get_value(CONF_QUICK_DJ_NAME) or "Paul"),
                    "gender": dj_gender,
                    "voice": dj_voice,
                    "style": "Prezentator radio adaptat stilului postului",
                },
                "coHost": {
                    "enabled": bool(cohost_voice),
                    "name": "Ioana" if cohost_voice in ("Kore", "Aoede", "Leda", "Zephyr") else "Andrei",
                    "gender": "Female" if cohost_voice in ("Kore", "Aoede", "Leda", "Zephyr") else "Male",
                    "voice": cohost_voice or "Kore",
                },
                "callers": {"enabled": True, "count": 3, "genderMix": "balanced", "names": ["Mihai", "Elena", "Vasile"]},
                "sources": [*websites, *fb_urls, *topics],
                "audioMix": {
                    "ambientStyle": str(self.config.get_value(CONF_QUICK_AMBIENT) or "ambient"),
                    "ambientVolume": 0.2,
                    "interludeStyle": str(self.config.get_value(CONF_QUICK_INTERLUDE) or "romanian_vintage"),
                    "interludeMaPlaylist": str(self.config.get_value(CONF_QUICK_MA_PLAYLIST) or ""),
                    "interludeDurationSec": 8,
                    "callerPhoneFilter": True,
                    "callerAmbience": "street" if self.config.get_value(CONF_QUICK_STREET_AMBIENCE) else "none",
                    "callerAmbienceVolume": 0.44,
                },
            }
            stations = [quick_station, *stations]

        return stations

    def _find_station(self, station_id: str) -> dict[str, Any] | None:
        for st in self._get_stations():
            if str(st.get("id")) == station_id:
                return st
        return None

    def _station_to_radio(self, station: dict[str, Any]) -> Radio:
        sid = str(station["id"])
        name = str(station.get("name") or sid)
        stype = str(station.get("stationType") or "Show")
        slogan = str(station.get("slogan") or "")
        radio = Radio(
            item_id=sid,
            provider=self.instance_id,
            name=f"{name} ({stype})",
            provider_mappings={
                ProviderMapping(
                    item_id=sid,
                    provider_domain=self.domain,
                    provider_instance=self.instance_id,
                )
            },
        )
        radio.metadata.description = f"[{stype}] {slogan}".strip()
        radio.metadata.genres = {stype, "AI Radio"}
        cover = station.get("coverImage")
        if isinstance(cover, str) and cover.startswith("http"):
            radio.metadata.images = [
                MediaItemImage(type=ImageType.THUMB, path=cover, provider=self.instance_id)
            ]
        return radio

    async def get_library_radios(self) -> AsyncGenerator[Radio, None]:
        """Yield all configured AI Radio stations into Music Assistant's Radio library."""
        for st in self._get_stations():
            yield self._station_to_radio(st)

    async def get_radio(self, prov_radio_id: str) -> Radio:
        """Retrieve single station metadata."""
        st = self._find_station(prov_radio_id)
        if not st:
            raise MediaNotFoundError(f"Station {prov_radio_id} not found")
        return self._station_to_radio(st)

    async def browse(self, path: str) -> Sequence[MediaItemType | BrowseFolder]:
        """Browse configured stations grouped by type."""
        stations = self._get_stations()
        parts = [p for p in path.split("://", 1)[-1].split("/") if p]
        if not parts:
            types_seen = sorted({str(st.get("stationType") or "Show") for st in stations})
            items: list[MediaItemType | BrowseFolder] = [
                BrowseFolder(
                    item_id=f"type:{t}",
                    provider=self.instance_id,
                    path=f"{self.instance_id}://type/{t}",
                    name=f"Posturi {t}",
                )
                for t in types_seen
            ]
            items.extend(self._station_to_radio(st) for st in stations)
            return items

        if len(parts) >= 2 and parts[0] == "type":
            target_type = parts[1]
            return [
                self._station_to_radio(st)
                for st in stations
                if str(st.get("stationType") or "Show") == target_type
            ]
        return [self._station_to_radio(st) for st in stations]

    async def search(
        self, search_query: str, media_types: list[MediaType], limit: int = 5
    ) -> SearchResults:
        """Search configured AI Radio stations."""
        if MediaType.RADIO not in media_types:
            return SearchResults()
        q = search_query.lower().strip()
        matches = [
            self._station_to_radio(st)
            for st in self._get_stations()
            if q in str(st.get("name", "")).lower()
            or q in str(st.get("stationType", "")).lower()
            or q in str(st.get("slogan", "")).lower()
        ][:limit]
        return SearchResults(radios=matches)

    async def _resolve_ma_playlist_paths(self, playlist_name: str) -> list[str]:
        """Find local/HTTP track paths from a named Music Assistant playlist for interludes."""
        if not playlist_name:
            return []
        try:
            playlists = await self.mass.music.playlists.library_items(search=playlist_name, limit=3)
            for pl in playlists:
                if playlist_name.lower() in (pl.name or "").lower():
                    tracks = await self.mass.music.playlists.tracks(pl.item_id, pl.provider)
                    paths: list[str] = []
                    for trk in tracks[:6]:
                        for pm in trk.provider_mappings:
                            if isinstance(pm.item_id, str) and os.path.exists(pm.item_id):
                                paths.append(pm.item_id)
                                break
                    if paths:
                        return paths
        except Exception as err:
            self.logger.debug("Optional MA playlist interlude lookup skipped: %s", err)
        return []

    async def _ensure_station_mp3(self, station: dict[str, Any]) -> str:
        sid = str(station["id"])
        lock = self._generation_locks.setdefault(sid, asyncio.Lock())
        mp3_path = os.path.join(self.cache_dir, f"{sid}.mp3")
        refresh_mins = int(
            station.get("refreshMinutes") or self.config.get_value(CONF_REFRESH_MINUTES) or 120
        )

        async with lock:
            if os.path.exists(mp3_path):
                age_sec = time.time() - os.path.getmtime(mp3_path)
                if age_sec < max(60, refresh_mins * 60) and os.path.getsize(mp3_path) > 10000:
                    return mp3_path

            api_key = str(self.config.get_value(CONF_GEMINI_API_KEY) or "").strip()
            if not api_key:
                raise ProviderUnavailableError("Gemini API Key is required in AI Talk Radio settings.")

            research_text = await gather_station_research(station)
            playlist_name = str((station.get("audioMix") or {}).get("interludeMaPlaylist") or "").strip()
            ma_tracks = await self._resolve_ma_playlist_paths(playlist_name)

            await generate_station_broadcast_mp3(
                api_key=api_key,
                station=station,
                research_text=research_text,
                output_mp3_path=mp3_path,
                extra_interlude_files=ma_tracks,
            )
            return mp3_path

    async def get_stream_details(self, item_id: str, media_type: MediaType) -> StreamDetails:
        """Return StreamDetails pointing to the dynamically generated MP3 broadcast."""
        del media_type
        station = self._find_station(item_id)
        if not station:
            raise MediaNotFoundError(f"Station {item_id} not found")

        mp3_path = await self._ensure_station_mp3(station)
        return StreamDetails(
            provider=self.instance_id,
            item_id=item_id,
            audio_format=AudioFormat(content_type=ContentType.MP3, bit_rate=192),
            media_type=MediaType.RADIO,
            stream_type=StreamType.CUSTOM,
            path=mp3_path,
            can_seek=True,
            allow_seek=True,
        )

    async def get_audio_stream(
        self, streamdetails: StreamDetails, seek_position: int = 0
    ) -> AsyncGenerator[bytes, None]:
        """Stream MP3 audio bytes from the cached broadcast file."""
        del seek_position
        mp3_path = streamdetails.path
        if not mp3_path or not os.path.exists(mp3_path):
            raise MediaNotFoundError(f"Audio broadcast file missing for {streamdetails.item_id}")

        with open(mp3_path, "rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                yield chunk
                await asyncio.sleep(0)
