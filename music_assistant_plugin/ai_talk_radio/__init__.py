"""AI Talk Radio Studio MusicProvider for Music Assistant (Infinite AI Radio + Continuous Talk Radio)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator, Callable, Sequence
import copy
import hashlib
import inspect
import json
import os
import random
import re
import time
from typing import TYPE_CHECKING, Any

from music_assistant_models.config_entries import ConfigEntry, ConfigValueOption
from music_assistant_models.enums import (
    ConfigEntryType,
    ContentType,
    EventType,
    ImageType,
    MediaType,
    ProviderFeature,
    QueueOption,
    StreamType,
)
from music_assistant_models.errors import MediaNotFoundError, ProviderUnavailableError
from music_assistant_models.media_items import (
    Artist,
    AudioFormat,
    BrowseFolder,
    MediaItemImage,
    MediaItemType,
    Playlist,
    ProviderMapping,
    Radio,
    SearchResults,
    Track,
)
from music_assistant_models.streamdetails import StreamDetails

from music_assistant.models.music_provider import MusicProvider

from .sources_fetcher import gather_station_research
from .tts_mixer import generate_live_segment_mp3, generate_station_broadcast_mp3

if TYPE_CHECKING:
    from music_assistant.mass import MusicAssistant
    from music_assistant_models.config_entries import ConfigValueType, ProviderConfig
    from music_assistant_models.provider import ProviderManifest

CONF_GEMINI_API_KEY = "gemini_api_key"
CONF_REFRESH_MINUTES = "refresh_minutes"

# Infinite Playlist & On-the-Fly AI Radio Controls (configurable in MA Settings)
CONF_OVERRIDE_PRESETS = "override_presets_with_ma_settings"
CONF_INFINITE_ENABLED = "infinite_enabled"
CONF_MUSIC_SOURCE_MODE = "music_source_mode"
CONF_MUSIC_PROVIDER_FILTER = "music_provider_filter"
CONF_SONGS_BETWEEN_BREAKS = "songs_between_breaks"
CONF_SEGMENT_STYLE = "segment_style"
CONF_INCLUDE_TRACK_COMMENTARY = "include_track_commentary"
CONF_SEED_QUERY = "seed_query"
CONF_NEWS_BG_STYLE = "news_bg_style"
CONF_NEWS_BG_VOLUME = "news_bg_volume"
CONF_DJ_ANY_QUEUE = "dj_over_any_queue"
CONF_DJ_ANY_QUEUE_STATION = "dj_over_any_queue_station"
CONF_DJ_ANY_QUEUE_PLAYER = "dj_over_any_queue_player"

# Quick Custom Station & Global Defaults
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
CONF_STATIONS_JSON = "stations_json"

SUPPORTED_FEATURES = {
    ProviderFeature.BROWSE,
    ProviderFeature.LIBRARY_PLAYLISTS,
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


def _build_config_entries(mass: MusicAssistant | None = None) -> tuple[ConfigEntry, ...]:
    """Build Config entries for AI Talk Radio Studio."""
    music_provider_options = [
        ConfigValueOption("Toți providerii activi (automat, fără piese indisponibile)", ""),
    ]
    if mass is not None:
        try:
            raw_providers = getattr(getattr(mass, "music", None), "providers", None)
            if raw_providers is None:
                raw_providers = getattr(mass, "providers", None)
            prov_iter = raw_providers.values() if isinstance(raw_providers, dict) else (raw_providers or [])
            seen_inst: set[str] = set()
            for p in prov_iter:
                if not isinstance(p, MusicProvider):
                    continue
                p_dom = str(getattr(p, "domain", "") or "")
                p_inst = str(getattr(p, "instance_id", "") or "")
                if not p_inst or p_dom in ("ai_talk_radio", "builtin") or p_inst in seen_inst:
                    continue
                if not getattr(p, "available", True):
                    continue
                seen_inst.add(p_inst)
                p_name = str(getattr(p, "name", None) or p_dom or p_inst)
                music_provider_options.append(ConfigValueOption(f"{p_name} ({p_dom})", p_inst))
        except Exception:
            pass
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
    ambient_options = [
        ConfigValueOption("Buletin Știri (puls moderat)", "news"),
        ConfigValueOption("Ambient calm de studio", "ambient"),
        ConfigValueOption("Lo-Fi Chillhop", "lofi"),
        ConfigValueOption("Party / Club Beat", "party"),
        ConfigValueOption("Matinal Vesel (Funk / Jazz)", "comedy"),
        ConfigValueOption("Fără fundal muzical", "none"),
    ]
    return (
        ConfigEntry(
            key=CONF_GEMINI_API_KEY,
            type=ConfigEntryType.SECURE_STRING,
            label="Gemini API Key",
            default_value="",
            required=True,
            description="Cheia API Google Gemini folosită pentru cercetare live, script, voci TTS și segmente din mers.",
        ),
        ConfigEntry(
            key=CONF_OVERRIDE_PRESETS,
            type=ConfigEntryType.BOOLEAN,
            label="Aplică setările de mai jos peste toate posturile din playlistul infinit",
            default_value=False,
            required=False,
            description="Dacă este bifat, opțiunile de mai jos (sursă muzică, frecvență, tip segmente, fundal) suprascriu presetările din JSON înainte de pornire.",
        ),
        ConfigEntry(
            key=CONF_INFINITE_ENABLED,
            type=ConfigEntryType.BOOLEAN,
            label="Activează modul Playlist Infinit (piese reale + intervenții AI din mers)",
            default_value=True,
            required=False,
        ),
        ConfigEntry(
            key=CONF_MUSIC_SOURCE_MODE,
            type=ConfigEntryType.STRING,
            label="Sursa melodiilor reale în playlistul infinit",
            default_value="all",
            options=[
                ConfigValueOption("Mix din toate (Playlist + Librărie + Similare)", "all"),
                ConfigValueOption("Playlist specific din Music Assistant", "playlist"),
                ConfigValueOption("Shuffle pe toată librăria Music Assistant", "library_shuffle"),
                ConfigValueOption("Radio Mode (piese similare după artist/piesă)", "similar_radio"),
            ],
            required=False,
        ),
        ConfigEntry(
            key=CONF_MUSIC_PROVIDER_FILTER,
            type=ConfigEntryType.STRING,
            label="Provider muzică folosit (gol = toți activi; alege dacă unul din provideri nu redă)",
            default_value="",
            options=music_provider_options,
            required=False,
        ),
        ConfigEntry(
            key=CONF_QUICK_MA_PLAYLIST,
            type=ConfigEntryType.STRING,
            label="Nume Playlist Music Assistant (pentru piese reale / intermezzo)",
            default_value="",
            required=False,
            description="Ex: Muzica Usoara Veche, Favorit, Party Mix. Folosit la sursa 'Playlist specific' sau 'Mix din toate'.",
        ),
        ConfigEntry(
            key=CONF_SEED_QUERY,
            type=ConfigEntryType.STRING,
            label="Seed Artist / Piesă / Gen (pentru Radio Mode)",
            default_value="",
            required=False,
            description="Ex: Delia, Dire Straits, Synthwave, Rock Clasic.",
        ),
        ConfigEntry(
            key=CONF_SONGS_BETWEEN_BREAKS,
            type=ConfigEntryType.INTEGER,
            label="Intervenție AI după câte melodii (1-10)",
            default_value=2,
            required=False,
            description="Ex: 1 = după fiecare piesă, 2 = după fiecare 2 melodii.",
        ),
        ConfigEntry(
            key=CONF_SEGMENT_STYLE,
            type=ConfigEntryType.STRING,
            label="Tip segmente generate din mers între melodii",
            default_value="full_mix",
            options=[
                ConfigValueOption("Mix complet (Știri + Meteo + Comentarii piese + Apelanți)", "full_mix"),
                ConfigValueOption("Buletine scurte Știri & Meteo pe fundal muzical", "news_weather"),
                ConfigValueOption("DJ + Co-Host (glume, trivia despre piese, știri)", "dj_cohost_banter"),
            ],
            required=False,
        ),
        ConfigEntry(
            key=CONF_INCLUDE_TRACK_COMMENTARY,
            type=ConfigEntryType.BOOLEAN,
            label="Comentează melodia anterioară și următoare (+ trivia artist)",
            default_value=True,
            required=False,
        ),
        ConfigEntry(
            key=CONF_NEWS_BG_STYLE,
            type=ConfigEntryType.STRING,
            label="Fundal muzical la știri / intervenții AI",
            default_value="",
            options=[
                ConfigValueOption("Folosește setarea postului (preset)", ""),
                *ambient_options,
            ],
            required=False,
        ),
        ConfigEntry(
            key=CONF_NEWS_BG_VOLUME,
            type=ConfigEntryType.INTEGER,
            label="Volum fundal știri / DJ (% între 0 și 50)",
            default_value=22,
            required=False,
        ),
        ConfigEntry(
            key=CONF_DJ_ANY_QUEUE,
            type=ConfigEntryType.BOOLEAN,
            label="Mod AI DJ peste orice playlist / coadă activă (inclusiv Infinite Mix)",
            default_value=False,
            required=False,
            description="Dacă este activat, AI DJ-ul injectează automat știri, vreme și tranziții în orice playlist sau Infinite Mix pornit pe player.",
        ),
        ConfigEntry(
            key=CONF_DJ_ANY_QUEUE_STATION,
            type=ConfigEntryType.STRING,
            label="Post folosit pentru modul AI DJ peste coadă activă",
            default_value="",
            options=[
                ConfigValueOption("Primul post disponibil (sau Custom rapid)", ""),
                *[
                    ConfigValueOption(f"{st.get('name', st.get('id'))} ({st.get('stationType', 'Show')})", str(st.get("id")))
                    for st in _load_bundled_presets()
                    if st.get("id")
                ],
                ConfigValueOption("Post Custom Rapid (dacă e activ)", "quick-custom-station"),
            ],
            required=False,
            depends_on=CONF_DJ_ANY_QUEUE,
        ),
        ConfigEntry(
            key=CONF_DJ_ANY_QUEUE_PLAYER,
            type=ConfigEntryType.STRING,
            label="Filtru nume player pentru AI DJ peste coadă (gol = toate playerele)",
            default_value="",
            required=False,
            depends_on=CONF_DJ_ANY_QUEUE,
        ),
        ConfigEntry(
            key=CONF_REFRESH_MINUTES,
            type=ConfigEntryType.INTEGER,
            label="Interval cache știri & emisiuni (minute, modificarea setărilor regenerează instant)",
            default_value=15,
            required=False,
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
            label="Tip post custom",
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
            label="Oraș / Comună pentru meteo live (gol = orașul fiecărui post)",
            default_value="",
            required=False,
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
            label="Site-uri sursă extra (separate prin virgulă)",
            default_value="",
            required=False,
        ),
        ConfigEntry(
            key=CONF_QUICK_FACEBOOK,
            type=ConfigEntryType.STRING,
            label="Pagini / Grupuri Facebook extra (separate prin virgulă)",
            default_value="",
            required=False,
        ),
        ConfigEntry(
            key=CONF_QUICK_TOPICS,
            type=ConfigEntryType.STRING,
            label="Subiecte / Prompt editorial extra",
            default_value="Știri locale și muzică bună",
            required=False,
        ),
        ConfigEntry(
            key=CONF_QUICK_AMBIENT,
            type=ConfigEntryType.STRING,
            label="Fundal muzical moderator (post custom)",
            default_value="ambient",
            options=ambient_options,
            required=False,
            depends_on=CONF_QUICK_ENABLED,
        ),
        ConfigEntry(
            key=CONF_QUICK_INTERLUDE,
            type=ConfigEntryType.STRING,
            label="Muzică intermezzo (pentru modul doar Talk Radio)",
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
    del instance_id, action, values
    return _build_config_entries(mass)


class AiTalkRadioProvider(MusicProvider):
    """Configurable AI Talk Radio & Infinite AI DJ Playlist MusicProvider for Music Assistant."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._generation_locks: dict[str, asyncio.Lock] = {}
        self._queue_extend_locks: dict[str, asyncio.Lock] = {}
        self._queue_sessions: dict[str, dict[str, Any]] = {}
        self._segment_contexts: dict[str, dict[str, Any]] = {}
        self._pregen_started: set[str] = set()
        self._research_cache: dict[str, tuple[float, str]] = {}
        self._unsub_events: Callable[[], None] | None = None

    async def get_config_entries(
        self, *args: Any, **kwargs: Any
    ) -> tuple[ConfigEntry, ...]:
        """Return Config entries to configure this provider (MA 2.5+ instance method)."""
        del args, kwargs
        return _build_config_entries(self.mass)

    async def loaded_in_mass(self) -> None:
        """Subscribe to Music Assistant player queue events for background pre-gen & infinite queue extension."""
        await super().loaded_in_mass()
        self._invalidate_cached_audio(static_only=False)
        try:
            self._unsub_events = self.mass.subscribe(
                self._on_mass_event,
                (
                    EventType.QUEUE_ITEMS_UPDATED,
                    EventType.QUEUE_UPDATED,
                    EventType.QUEUE_TIME_UPDATED,
                    EventType.MEDIA_ITEM_PLAYED,
                ),
            )
            self.logger.info("AI Talk Radio Infinite Queue Watcher active.")
        except Exception as err:
            self.logger.warning("Could not subscribe to queue events: %s", err)

    async def unload(self, is_removed: bool = False) -> None:
        """Clean up event subscription on provider unload."""
        if self._unsub_events:
            try:
                self._unsub_events()
            except Exception:
                pass
            self._unsub_events = None
        await super().unload(is_removed)

    @property
    def cache_dir(self) -> str:
        base = getattr(self.mass, "storage_path", "/tmp")
        path = os.path.join(base, "ai_talk_radio_cache")
        os.makedirs(path, exist_ok=True)
        return path

    def _on_mass_event(self, event: Any) -> None:
        """Bridge MA sync/async event dispatch to async queue watcher."""
        queue_id = getattr(event, "object_id", None)
        if not queue_id:
            return
        try:
            self.mass.create_task(self._handle_queue_event(str(queue_id)))
        except Exception:
            try:
                asyncio.get_running_loop().create_task(self._handle_queue_event(str(queue_id)))
            except Exception:
                pass

    def _invalidate_cached_audio(self, static_only: bool = True) -> None:
        """Clear research cache and stale generated MP3 files (on Sync, settings change, or reload)."""
        self._research_cache.clear()
        if not static_only:
            self._pregen_started.clear()
        try:
            for fname in os.listdir(self.cache_dir):
                if not fname.endswith(".mp3"):
                    continue
                if static_only and fname.startswith("seg_"):
                    continue
                try:
                    os.remove(os.path.join(self.cache_dir, fname))
                except OSError:
                    pass
        except OSError:
            pass

    @staticmethod
    def _station_config_hash(station: dict[str, Any]) -> str:
        """Stable hash of station sources, voices, mix, city, and infinite settings."""
        key_payload = {
            "name": station.get("name"),
            "stationType": station.get("stationType"),
            "language": station.get("language"),
            "city": station.get("city"),
            "includeWeather": station.get("includeWeather"),
            "durationMinutes": station.get("durationMinutes"),
            "tone": station.get("tone"),
            "humorLevel": station.get("humorLevel"),
            "jingleIntro": station.get("jingleIntro"),
            "dj": station.get("dj"),
            "coHost": station.get("coHost"),
            "callers": station.get("callers"),
            "sources": station.get("sources"),
            "audioMix": station.get("audioMix"),
            "infiniteMode": station.get("infiniteMode"),
        }
        encoded = json.dumps(key_payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
        return hashlib.sha1(encoded).hexdigest()[:10]

    def _parse_extra_sources(self) -> list[dict[str, Any]]:
        extras: list[dict[str, Any]] = []
        raw_sites = str(self.config.get_value(CONF_QUICK_WEBSITES) or "")
        for i, u in enumerate(re.split(r"[\s,;]+", raw_sites)):
            val = u.strip()
            if val:
                extras.append({"id": f"ma-w-{i}", "type": "website", "label": val, "value": val})
        raw_fb = str(self.config.get_value(CONF_QUICK_FACEBOOK) or "")
        for i, u in enumerate(re.split(r"[\s,;]+", raw_fb)):
            val = u.strip()
            if val:
                extras.append({"id": f"ma-fb-{i}", "type": "facebook", "label": val, "value": val})
        topic_val = str(self.config.get_value(CONF_QUICK_TOPICS) or "").strip()
        if topic_val and topic_val != "Știri locale și muzică bună":
            extras.append({"id": "ma-t-0", "type": "topic", "label": "MA Editorial", "value": topic_val})
        return extras

    def _normalize_station(self, raw_station: dict[str, Any]) -> dict[str, Any]:
        st = copy.deepcopy(raw_station)
        audio_mix = dict(st.get("audioMix") or {})
        inf = dict(st.get("infiniteMode") or {})

        override = bool(self.config.get_value(CONF_OVERRIDE_PRESETS))
        ma_playlist = str(self.config.get_value(CONF_QUICK_MA_PLAYLIST) or "").strip()
        ma_seed = str(self.config.get_value(CONF_SEED_QUERY) or "").strip()
        ma_city = str(self.config.get_value(CONF_QUICK_CITY) or "").strip()
        bg_style = str(self.config.get_value(CONF_NEWS_BG_STYLE) or "").strip()

        default_inf = {
            "enabled": True,
            "musicSourceMode": "all",
            "playlistName": str(audio_mix.get("interludeMaPlaylist") or ""),
            "seedQuery": "",
            "songsBetweenBreaks": 2,
            "segmentStyle": "full_mix",
            "includeTrackCommentary": True,
        }
        inf = {**default_inf, **inf}

        if override:
            inf["enabled"] = bool(self.config.get_value(CONF_INFINITE_ENABLED))
            inf["musicSourceMode"] = str(self.config.get_value(CONF_MUSIC_SOURCE_MODE) or "all")
            inf["songsBetweenBreaks"] = max(1, min(10, int(self.config.get_value(CONF_SONGS_BETWEEN_BREAKS) or 2)))
            inf["segmentStyle"] = str(self.config.get_value(CONF_SEGMENT_STYLE) or "full_mix")
            inf["includeTrackCommentary"] = bool(self.config.get_value(CONF_INCLUDE_TRACK_COMMENTARY))
            bg_vol_pct = self.config.get_value(CONF_NEWS_BG_VOLUME)
            if bg_vol_pct is not None:
                audio_mix["ambientVolume"] = max(0.0, min(0.5, float(bg_vol_pct) / 100.0))

        # Always honor explicit non-empty overrides entered in MA Provider Settings
        if ma_playlist:
            inf["playlistName"] = ma_playlist
            audio_mix["interludeMaPlaylist"] = ma_playlist
        if ma_seed:
            inf["seedQuery"] = ma_seed
        if ma_city:
            st["city"] = ma_city
        if bg_style:
            audio_mix["ambientStyle"] = bg_style

        extra_sources = self._parse_extra_sources()
        if extra_sources:
            existing_vals = {str(s.get("value") or "").strip().lower() for s in (st.get("sources") or [])}
            st_sources = list(st.get("sources") or [])
            for es in extra_sources:
                if es["value"].lower() not in existing_vals:
                    st_sources.append(es)
            st["sources"] = st_sources

        st["audioMix"] = audio_mix
        st["infiniteMode"] = inf
        return st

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
            bg_vol_pct = self.config.get_value(CONF_NEWS_BG_VOLUME)
            amb_vol = max(0.0, min(0.5, float(bg_vol_pct) / 100.0)) if bg_vol_pct is not None else 0.22

            quick_station = {
                "id": "quick-custom-station",
                "name": str(self.config.get_value(CONF_QUICK_NAME) or "Postul Meu AI Radio"),
                "stationType": str(self.config.get_value(CONF_QUICK_TYPE) or "Stiri"),
                "slogan": str(self.config.get_value(CONF_QUICK_TOPICS) or "AI Radio Custom"),
                "language": str(self.config.get_value(CONF_QUICK_LANGUAGE) or "ro-RO"),
                "city": str(self.config.get_value(CONF_QUICK_CITY) or ""),
                "includeWeather": True,
                "durationMinutes": 4,
                "refreshMinutes": int(self.config.get_value(CONF_REFRESH_MINUTES) or 60),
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
                    "ambientStyle": str(self.config.get_value(CONF_QUICK_AMBIENT) or self.config.get_value(CONF_NEWS_BG_STYLE) or "ambient"),
                    "ambientVolume": amb_vol,
                    "interludeStyle": str(self.config.get_value(CONF_QUICK_INTERLUDE) or "romanian_vintage"),
                    "interludeMaPlaylist": str(self.config.get_value(CONF_QUICK_MA_PLAYLIST) or ""),
                    "interludeDurationSec": 8,
                    "callerPhoneFilter": True,
                    "callerAmbience": "street" if self.config.get_value(CONF_QUICK_STREET_AMBIENCE) else "none",
                    "callerAmbienceVolume": 0.44,
                },
                "infiniteMode": {
                    "enabled": bool(self.config.get_value(CONF_INFINITE_ENABLED)),
                    "musicSourceMode": str(self.config.get_value(CONF_MUSIC_SOURCE_MODE) or "all"),
                    "playlistName": str(self.config.get_value(CONF_QUICK_MA_PLAYLIST) or ""),
                    "seedQuery": str(self.config.get_value(CONF_SEED_QUERY) or ""),
                    "songsBetweenBreaks": max(1, min(10, int(self.config.get_value(CONF_SONGS_BETWEEN_BREAKS) or 2))),
                    "segmentStyle": str(self.config.get_value(CONF_SEGMENT_STYLE) or "full_mix"),
                    "includeTrackCommentary": bool(self.config.get_value(CONF_INCLUDE_TRACK_COMMENTARY)),
                },
            }
            stations = [quick_station, *stations]

        return [self._normalize_station(st) for st in stations]

    def _find_station(self, station_id: str) -> dict[str, Any] | None:
        clean_id = station_id[3:] if station_id.startswith("pl:") else station_id
        for st in self._get_stations():
            if str(st.get("id")) == clean_id:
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
                MediaItemImage(
                    type=ImageType.THUMB,
                    path=cover,
                    provider=self.instance_id,
                    remotely_accessible=True,
                )
            ]
        return radio

    def _station_to_playlist(self, station: dict[str, Any]) -> Playlist:
        sid = str(station["id"])
        pl_id = f"pl:{sid}"
        name = str(station.get("name") or sid)
        stype = str(station.get("stationType") or "Show")
        inf = station.get("infiniteMode") or {}
        every_n = max(1, int(inf.get("songsBetweenBreaks") or 2))
        src_mode = str(inf.get("musicSourceMode") or "all")
        slogan = str(station.get("slogan") or "")
        playlist = Playlist(
            item_id=pl_id,
            provider=self.instance_id,
            name=f"{name} — AI Radio Infinit",
            owner=str((station.get("dj") or {}).get("name") or "AI Talk Radio"),
            provider_mappings={
                ProviderMapping(
                    item_id=pl_id,
                    provider_domain=self.domain,
                    provider_instance=self.instance_id,
                )
            },
            is_editable=False,
        )
        playlist.metadata.description = (
            f"Playlist infinit ({src_mode}) cu intervenții AI la fiecare {every_n} piese. {slogan}"
        ).strip()
        playlist.metadata.genres = {stype, "AI Radio", "Infinite"}
        if hasattr(playlist, "cache_checksum"):
            playlist.cache_checksum = self._station_config_hash(station)
        cover = station.get("coverImage")
        if isinstance(cover, str) and cover.startswith("http"):
            playlist.metadata.images = [
                MediaItemImage(
                    type=ImageType.THUMB,
                    path=cover,
                    provider=self.instance_id,
                    remotely_accessible=True,
                )
            ]
        return playlist

    def _make_segment_track(
        self,
        station: dict[str, Any],
        seq: int,
        position: int | None = None,
    ) -> Track:
        sid = str(station["id"])
        item_id = f"seg:{sid}:{seq}"
        name = str(station.get("name") or sid)
        inf = station.get("infiniteMode") or {}
        seg_style = str(inf.get("segmentStyle") or "full_mix")
        include_weather = bool(station.get("includeWeather", True))
        include_trivia = bool(inf.get("includeTrackCommentary", True))

        if seq == 1:
            if seg_style == "dj_cohost_banter":
                title_label = "Intro + DJ & Trivia"
            elif include_weather:
                title_label = "Intro + Vreme + Știri"
            else:
                title_label = "Intro + Știri Live"
        else:
            if seg_style == "news_weather":
                title_label = "Știri Live + Vreme" if include_weather else "Buletin Știri Live"
            elif seg_style == "dj_cohost_banter":
                title_label = "Tranziție + Trivia piesă" if (include_trivia and seq % 2 == 0) else "DJ + Co-Host & Știri"
            else:
                if include_trivia and seq % 3 == 2:
                    title_label = "Tranziție + Trivia piesă"
                elif seq % 3 == 0:
                    title_label = "Știri + Reacții ascultători"
                else:
                    title_label = "Știri Live + Vreme" if include_weather else "Știri Live & DJ"

        dj_name = str((station.get("dj") or {}).get("name") or "AI DJ")
        cohost = station.get("coHost") or {}
        dj_label = (
            f"{dj_name} & {cohost.get('name')}"
            if cohost.get("enabled") and cohost.get("name")
            else dj_name
        )
        artist_label = f"{dj_label} · {name}"
        artist_id = f"artist:{sid}"
        track = Track(
            item_id=item_id,
            provider=self.instance_id,
            name=title_label,
            duration=45,
            provider_mappings={
                ProviderMapping(
                    item_id=item_id,
                    provider_domain=self.domain,
                    provider_instance=self.instance_id,
                    audio_format=AudioFormat(content_type=ContentType.MP3, bit_rate=192),
                )
            },
            artists=[
                Artist(
                    item_id=artist_id,
                    provider=self.instance_id,
                    name=artist_label,
                    provider_mappings={
                        ProviderMapping(
                            item_id=artist_id,
                            provider_domain=self.domain,
                            provider_instance=self.instance_id,
                        )
                    },
                )
            ],
            position=position,
        )
        track.metadata.description = f"Intervenție AI #{seq} ({title_label}) pentru {name}."
        cover = station.get("coverImage")
        if isinstance(cover, str) and cover.startswith("http"):
            track.metadata.images = [
                MediaItemImage(
                    type=ImageType.THUMB,
                    path=cover,
                    provider=self.instance_id,
                    remotely_accessible=True,
                )
            ]
        return track

    def _parse_segment_id(self, item_id: str) -> tuple[str, int] | None:
        """Parse 'seg:<station_id>:<seq>' safely."""
        if not item_id.startswith("seg:"):
            return None
        rest = item_id[4:]
        if ":" not in rest:
            return None
        sid, seq_str = rest.rsplit(":", 1)
        try:
            return sid, max(1, int(seq_str))
        except ValueError:
            return None

    async def get_library_radios(self) -> AsyncGenerator[Radio, None]:
        """Yield all configured AI Radio stations and invalidate stale cached broadcasts on sync."""
        self._invalidate_cached_audio(static_only=True)
        for st in self._get_stations():
            yield self._station_to_radio(st)

    async def get_library_playlists(self) -> AsyncGenerator[Playlist, None]:
        """Yield infinite AI Radio stations as Music Assistant Playlists."""
        for st in self._get_stations():
            inf = st.get("infiniteMode") or {}
            if inf.get("enabled", True):
                yield self._station_to_playlist(st)

    async def get_radio(self, prov_radio_id: str) -> Radio:
        """Retrieve single station metadata."""
        st = self._find_station(prov_radio_id)
        if not st:
            raise MediaNotFoundError(f"Station {prov_radio_id} not found")
        return self._station_to_radio(st)

    async def get_playlist(self, prov_playlist_id: str) -> Playlist:
        """Retrieve single infinite AI Radio playlist metadata."""
        st = self._find_station(prov_playlist_id)
        if not st:
            raise MediaNotFoundError(f"Playlist {prov_playlist_id} not found")
        return self._station_to_playlist(st)

    async def get_track(self, prov_track_id: str) -> Track:
        """Retrieve metadata for a dynamically generated AI radio segment track."""
        parsed = self._parse_segment_id(prov_track_id)
        if not parsed:
            raise MediaNotFoundError(f"Track {prov_track_id} not found")
        sid, seq = parsed
        st = self._find_station(sid)
        if not st:
            raise MediaNotFoundError(f"Station {sid} not found")
        return self._make_segment_track(st, seq)

    def _is_playable_track(self, trk: Any, provider_filter: str = "") -> bool:
        """Verify track is genuinely available and backed by an active MusicProvider (never broken/⚠️)."""
        if getattr(trk, "provider", None) == self.instance_id:
            return False
        if not getattr(trk, "uri", None):
            return False
        if getattr(trk, "available", True) is False:
            return False
        dur = getattr(trk, "duration", None)
        if isinstance(dur, (int, float)) and 0 < dur < 30:
            return False

        filt = provider_filter.strip().lower()
        pms = list(getattr(trk, "provider_mappings", None) or [])
        if pms:
            for pm in pms:
                if getattr(pm, "available", True) is False:
                    continue
                p_dom = str(getattr(pm, "provider_domain", "") or "")
                p_inst = str(getattr(pm, "provider_instance", "") or "")
                if p_dom == self.domain or p_inst == self.instance_id:
                    continue
                if filt and filt not in p_dom.lower() and filt not in p_inst.lower():
                    continue
                prov = self.mass.get_provider(p_inst) if p_inst else None
                if prov is None and p_dom:
                    prov = self.mass.get_provider(p_dom)
                if prov is not None and not getattr(prov, "available", True):
                    continue
                if prov is not None:
                    return True
            return False

        if filt:
            t_prov = str(getattr(trk, "provider", "") or "").lower()
            if filt not in t_prov:
                return False
        return True

    def _resolve_track_uri(self, trk: Any, provider_filter: str = "") -> str | None:
        """Return the safest playable URI (forcing matching provider mapping when filter is active)."""
        filt = provider_filter.strip().lower()
        pms = list(getattr(trk, "provider_mappings", None) or [])
        if filt and pms:
            for pm in pms:
                if getattr(pm, "available", True) is False:
                    continue
                p_dom = str(getattr(pm, "provider_domain", "") or "")
                p_inst = str(getattr(pm, "provider_instance", "") or "")
                pm_id = str(getattr(pm, "item_id", "") or "")
                if (filt in p_dom.lower() or filt in p_inst.lower()) and p_inst and pm_id:
                    return f"{p_inst}://track/{pm_id}"
        return getattr(trk, "uri", None)

    @staticmethod
    def _has_known_artist(trk: Any) -> bool:
        artists = getattr(trk, "artists", None) or []
        for a in artists:
            aname = str(getattr(a, "name", "") or "").strip().lower()
            if aname and aname not in ("[unknown]", "unknown", "unknown artist"):
                return True
        return False

    async def _get_playlist_tracks_from_ma(
        self, playlist_name: str, limit: int = 60, provider_filter: str = ""
    ) -> list[Track]:
        candidates: list[Track] = []
        try:
            if playlist_name:
                playlists = await self.mass.music.playlists.library_items(search=playlist_name, limit=10)
            else:
                playlists = await self.mass.music.playlists.library_items(limit=12)

            for pl in playlists:
                if getattr(pl, "provider", None) == self.instance_id:
                    continue
                if playlist_name and playlist_name.lower() not in (pl.name or "").lower():
                    continue
                pl_tracks = await self.mass.music.playlists.tracks(pl.item_id, pl.provider)
                for trk in pl_tracks:
                    if self._is_playable_track(trk, provider_filter):
                        candidates.append(trk)
                if len(candidates) >= limit:
                    break
        except Exception as err:
            self.logger.debug("Playlist track lookup failed (%s): %s", playlist_name, err)
        return candidates

    async def _get_library_shuffle_tracks(
        self, limit: int = 160, provider_filter: str = ""
    ) -> list[Track]:
        candidates: list[Track] = []
        try:
            try:
                items = await self.mass.music.tracks.library_items(limit=limit, order_by="random")
            except TypeError:
                items = await self.mass.music.tracks.library_items(limit=limit)
            for trk in items:
                if self._is_playable_track(trk, provider_filter):
                    candidates.append(trk)
        except Exception as err:
            self.logger.debug("Library track shuffle lookup failed: %s", err)
        return candidates

    async def _get_similar_radio_tracks(
        self, seed_query: str, limit: int = 50, provider_filter: str = ""
    ) -> list[Track]:
        candidates: list[Track] = []
        seed_track: Track | None = None
        try:
            if seed_query:
                found = await self.mass.music.tracks.library_items(search=seed_query, limit=15)
                for trk in found:
                    if self._is_playable_track(trk, provider_filter):
                        seed_track = trk
                        break
                if not seed_track:
                    res = await self.mass.music.search(
                        search_query=seed_query,
                        media_types=[MediaType.TRACK],
                        limit=10,
                    )
                    for trk in getattr(res, "tracks", None) or []:
                        if self._is_playable_track(trk, provider_filter):
                            seed_track = trk
                            break
            if not seed_track:
                lib = await self._get_library_shuffle_tracks(limit=40, provider_filter=provider_filter)
                if lib:
                    seed_track = random.choice(lib)

            if seed_track:
                candidates.append(seed_track)
                try:
                    similar = await self.mass.music.tracks.similar_tracks(
                        seed_track.item_id,
                        seed_track.provider,
                        limit=limit,
                    )
                    for trk in similar or []:
                        if self._is_playable_track(trk, provider_filter):
                            candidates.append(trk)
                except Exception as sim_err:
                    self.logger.debug("similar_tracks fallback to artist/search: %s", sim_err)
        except Exception as err:
            self.logger.debug("Similar radio lookup failed (%s): %s", seed_query, err)
        return candidates

    async def _pick_real_tracks(
        self,
        station: dict[str, Any],
        count: int,
        exclude_uris: set[str] | None = None,
    ) -> list[Track]:
        inf = station.get("infiniteMode") or {}
        mode = str(inf.get("musicSourceMode") or "all")
        playlist_name = str(
            inf.get("playlistName")
            or (station.get("audioMix") or {}).get("interludeMaPlaylist")
            or ""
        ).strip()
        seed_query = str(inf.get("seedQuery") or "").strip()
        provider_filter = str(self.config.get_value(CONF_MUSIC_PROVIDER_FILTER) or "").strip()
        excluded = exclude_uris or set()

        pool: list[Track] = []
        if mode == "playlist":
            pool = await self._get_playlist_tracks_from_ma(
                playlist_name, limit=max(60, count * 8), provider_filter=provider_filter
            )
        elif mode == "library_shuffle":
            pool = await self._get_library_shuffle_tracks(
                limit=max(160, count * 12), provider_filter=provider_filter
            )
        elif mode == "similar_radio":
            pool = await self._get_similar_radio_tracks(
                seed_query, limit=max(50, count * 6), provider_filter=provider_filter
            )
        else:
            pl_tracks, lib_tracks, sim_tracks = await asyncio.gather(
                self._get_playlist_tracks_from_ma(playlist_name, limit=50, provider_filter=provider_filter),
                self._get_library_shuffle_tracks(limit=160, provider_filter=provider_filter),
                (
                    self._get_similar_radio_tracks(seed_query, limit=30, provider_filter=provider_filter)
                    if seed_query
                    else asyncio.sleep(0, result=[])
                ),
            )
            pool = [*pl_tracks, *lib_tracks, *(sim_tracks or [])]

        # Graceful fallback across modes if chosen pool was empty
        if not pool:
            pool = await self._get_library_shuffle_tracks(limit=180, provider_filter=provider_filter)
        if not pool and provider_filter:
            # Final fallback ignoring provider filter only if user filter yielded zero tracks
            pool = await self._get_library_shuffle_tracks(limit=120, provider_filter="")

        deduped: list[Track] = []
        seen_uris: set[str] = set()
        for trk in pool:
            resolved_uri = self._resolve_track_uri(trk, provider_filter)
            if not resolved_uri or resolved_uri in seen_uris or resolved_uri.startswith(f"{self.instance_id}://"):
                continue
            seen_uris.add(resolved_uri)
            trk_copy = copy.copy(trk)
            trk_copy.uri = resolved_uri
            deduped.append(trk_copy)

        # Prioritize healthy tracks with valid artist metadata over [unknown] items
        known = [t for t in deduped if self._has_known_artist(t)]
        ordered_pool = known if len(known) >= count else deduped

        fresh = [t for t in ordered_pool if t.uri not in excluded]
        if len(fresh) < count:
            remaining = [t for t in ordered_pool if t.uri in excluded]
            random.shuffle(remaining)
            random.shuffle(fresh)
            chosen = [*fresh, *remaining][:count]
        else:
            random.shuffle(fresh)
            chosen = fresh[:count]
        return chosen

    @staticmethod
    def _format_track_label(trk: Any) -> str:
        title = str(getattr(trk, "name", "") or "").strip()
        artists = getattr(trk, "artists", None) or []
        artist_names = ", ".join(str(getattr(a, "name", "")).strip() for a in artists if getattr(a, "name", None))
        if artist_names and title:
            return f"{artist_names} - {title}"
        return title

    async def get_playlist_tracks(self, prov_playlist_id: str, page: int = 0) -> list[Track]:
        """Populate initial MA queue with real songs interleaved with dynamic AI radio breaks."""
        if page > 0:
            return []

        station = self._find_station(prov_playlist_id)
        if not station:
            raise MediaNotFoundError(f"Playlist {prov_playlist_id} not found")

        sid = str(station["id"])
        inf = station.get("infiniteMode") or {}
        every_n = max(1, min(10, int(inf.get("songsBetweenBreaks") or 2)))
        breaks_in_batch = max(3, min(6, max(4, 12 // every_n)))
        initial_track_count = min(20, every_n * breaks_in_batch)

        real_tracks = await self._pick_real_tracks(station, count=initial_track_count)
        if not real_tracks:
            # If user's MA library has no tracks yet, still start with an AI segment
            seg1 = self._make_segment_track(station, 1, position=0)
            self._segment_contexts[seg1.item_id] = {
                "station_id": sid,
                "seq": 1,
                "prev_track": "",
                "next_track": "",
            }
            return [seg1]

        result: list[Track] = []
        pos = 0
        seq = 1
        idx = 0

        while idx < len(real_tracks):
            chunk = real_tracks[idx : idx + every_n]
            for trk in chunk:
                trk_copy = copy.copy(trk)
                trk_copy.position = pos
                result.append(trk_copy)
                pos += 1

            prev_label = self._format_track_label(chunk[-1]) if chunk else ""
            next_idx = idx + every_n
            next_label = self._format_track_label(real_tracks[next_idx]) if next_idx < len(real_tracks) else ""

            seg_track = self._make_segment_track(station, seq, position=pos)
            self._segment_contexts[seg_track.item_id] = {
                "station_id": sid,
                "seq": seq,
                "prev_track": prev_label,
                "next_track": next_label,
            }
            result.append(seg_track)
            pos += 1
            seq += 1
            idx += every_n

        return result

    async def browse(self, path: str) -> Sequence[MediaItemType | BrowseFolder]:
        """Browse configured stations (both Infinite Playlists and Continuous Talk Radios)."""
        stations = self._get_stations()
        parts = [p for p in path.split("://", 1)[-1].split("/") if p]
        if not parts:
            types_seen = sorted({str(st.get("stationType") or "Show") for st in stations})
            items: list[MediaItemType | BrowseFolder] = [
                BrowseFolder(
                    item_id="mode:playlists",
                    provider=self.instance_id,
                    path=f"{self.instance_id}://mode/playlists",
                    name="Playlisturi Infinite (Piese Reale + AI Din Mers)",
                ),
                BrowseFolder(
                    item_id="mode:radios",
                    provider=self.instance_id,
                    path=f"{self.instance_id}://mode/radios",
                    name="Posturi Talk Radio Continue",
                ),
                *[
                    BrowseFolder(
                        item_id=f"type:{t}",
                        provider=self.instance_id,
                        path=f"{self.instance_id}://type/{t}",
                        name=f"Posturi {t}",
                    )
                    for t in types_seen
                ],
            ]
            for st in stations:
                if (st.get("infiniteMode") or {}).get("enabled", True):
                    items.append(self._station_to_playlist(st))
                items.append(self._station_to_radio(st))
            return items

        if len(parts) >= 2 and parts[0] == "mode":
            if parts[1] == "playlists":
                return [self._station_to_playlist(st) for st in stations]
            return [self._station_to_radio(st) for st in stations]

        if len(parts) >= 2 and parts[0] == "type":
            target_type = parts[1]
            out: list[MediaItemType] = []
            for st in stations:
                if str(st.get("stationType") or "Show") == target_type:
                    if (st.get("infiniteMode") or {}).get("enabled", True):
                        out.append(self._station_to_playlist(st))
                    out.append(self._station_to_radio(st))
            return out

        return [self._station_to_playlist(st) for st in stations]

    async def search(
        self, search_query: str, media_types: list[MediaType], limit: int = 5
    ) -> SearchResults:
        """Search configured AI Radio stations and Infinite Playlists."""
        q = search_query.lower().strip()
        q_tokens = [tok for tok in re.split(r"[\s()—\-]+", q) if tok]
        matching_stations: list[dict[str, Any]] = []
        for st in self._get_stations():
            hay = " ".join(
                [
                    str(st.get("name", "")),
                    str(st.get("stationType", "")),
                    str(st.get("slogan", "")),
                    "ai radio infinit",
                ]
            ).lower()
            if not q or q in hay or (q_tokens and all(tok in hay for tok in q_tokens)):
                matching_stations.append(st)
                if len(matching_stations) >= limit:
                    break

        radios = (
            [self._station_to_radio(st) for st in matching_stations]
            if MediaType.RADIO in media_types
            else []
        )
        playlists = (
            [
                self._station_to_playlist(st)
                for st in matching_stations
                if (st.get("infiniteMode") or {}).get("enabled", True)
            ]
            if MediaType.PLAYLIST in media_types
            else []
        )
        return SearchResults(radio=radios, playlists=playlists)

    async def _resolve_ma_playlist_paths(self, playlist_name: str) -> list[str]:
        """Find local track paths from a named Music Assistant playlist for static-radio interludes."""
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

    async def _get_fresh_research(self, station: dict[str, Any]) -> str:
        sid = str(station["id"])
        cached = self._research_cache.get(sid)
        # Re-scrape live websites / weather every 12 minutes during an active infinite session
        if cached and (time.time() - cached[0]) < 720:
            return cached[1]
        research = await gather_station_research(station)
        self._research_cache[sid] = (time.time(), research)
        return research

    async def _ensure_station_mp3(self, station: dict[str, Any]) -> str:
        sid = str(station["id"])
        cfg_hash = self._station_config_hash(station)
        lock = self._generation_locks.setdefault(f"{sid}_{cfg_hash}", asyncio.Lock())
        mp3_path = os.path.join(self.cache_dir, f"{sid}_{cfg_hash}.mp3")
        ma_refresh = self.config.get_value(CONF_REFRESH_MINUTES)
        refresh_mins = int(ma_refresh or station.get("refreshMinutes") or 15)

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

    async def _ensure_segment_mp3(
        self,
        station: dict[str, Any],
        seg_item_id: str,
        queue_id: str | None = None,
    ) -> str:
        parsed = self._parse_segment_id(seg_item_id)
        seq = parsed[1] if parsed else 1
        sid = str(station["id"])
        cfg_hash = self._station_config_hash(station)
        safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", seg_item_id)
        mp3_path = os.path.join(self.cache_dir, f"{safe_id}_{cfg_hash}.mp3")
        lock = self._generation_locks.setdefault(f"{seg_item_id}_{cfg_hash}", asyncio.Lock())

        async with lock:
            if os.path.exists(mp3_path) and os.path.getsize(mp3_path) > 4000:
                age_sec = time.time() - os.path.getmtime(mp3_path)
                if age_sec < 900:
                    return mp3_path

            api_key = str(self.config.get_value(CONF_GEMINI_API_KEY) or "").strip()
            if not api_key:
                raise ProviderUnavailableError("Gemini API Key is required in AI Talk Radio settings.")

            ctx = self._segment_contexts.get(seg_item_id) or {}
            prev_track = str(ctx.get("prev_track") or "")
            next_track = str(ctx.get("next_track") or "")

            session = self._queue_sessions.get(queue_id or "") or self._queue_sessions.get(f"station:{sid}") or {}
            recent_topics: list[str] = list(session.get("recent_topics") or [])

            research_text = await self._get_fresh_research(station)
            _, topic_summary = await generate_live_segment_mp3(
                api_key=api_key,
                station=station,
                research_text=research_text,
                output_mp3_path=mp3_path,
                segment_index=seq,
                prev_track=prev_track,
                next_track=next_track,
                recent_topics=recent_topics,
            )
            if topic_summary:
                if queue_id and queue_id in self._queue_sessions:
                    self._queue_sessions[queue_id].setdefault("recent_topics", []).append(topic_summary)
                else:
                    st_sess = self._queue_sessions.setdefault(f"station:{sid}", {"recent_topics": []})
                    st_sess["recent_topics"].append(topic_summary)
            return mp3_path

    async def _pregenerate_segment_safe(
        self,
        station: dict[str, Any],
        seg_item_id: str,
        queue_id: str,
    ) -> None:
        try:
            await self._ensure_segment_mp3(station, seg_item_id, queue_id=queue_id)
        except Exception as err:
            self.logger.warning("Background pre-generation failed for %s: %s", seg_item_id, err)

    @staticmethod
    def _extract_seg_item_id(qitem: Any) -> str | None:
        uri = str(getattr(qitem, "uri", "") or "").split("?", 1)[0]
        if "/track/seg:" in uri:
            return "seg:" + uri.split("/track/seg:", 1)[1]
        sd = getattr(qitem, "streamdetails", None)
        sd_id = str(getattr(sd, "item_id", "") or "") if sd else ""
        if sd_id.startswith("seg:"):
            return sd_id
        media_item = getattr(qitem, "media_item", None)
        if media_item:
            mid = str(getattr(media_item, "item_id", "") or "")
            if mid.startswith("seg:"):
                return mid
            for pm in getattr(media_item, "provider_mappings", None) or []:
                pm_id = str(getattr(pm, "item_id", "") or "")
                if pm_id.startswith("seg:"):
                    return pm_id
        return None

    def _extract_radio_station_id(self, qitem: Any) -> str | None:
        uri = str(getattr(qitem, "uri", "") or "").split("?", 1)[0]
        if (uri.startswith(f"{self.instance_id}://") or uri.startswith(f"{self.domain}://")) and "/radio/" in uri:
            return uri.split("/radio/", 1)[1]
        sd = getattr(qitem, "streamdetails", None)
        if sd and getattr(sd, "provider", "") == self.instance_id and getattr(sd, "media_type", None) == MediaType.RADIO:
            return str(getattr(sd, "item_id", "") or "") or None
        media_item = getattr(qitem, "media_item", None)
        if media_item and getattr(media_item, "media_type", None) == MediaType.RADIO:
            if getattr(media_item, "provider", "") == self.instance_id:
                return str(getattr(media_item, "item_id", "") or "") or None
            for pm in getattr(media_item, "provider_mappings", None) or []:
                if (
                    getattr(pm, "provider_instance", "") == self.instance_id
                    or getattr(pm, "provider_domain", "") == self.domain
                ):
                    return str(getattr(pm, "item_id", "") or "") or None
        return None

    async def _handle_queue_event(self, queue_id: str) -> None:
        """Watch active queues: pre-generate upcoming AI breaks & append fresh music + breaks infinitely."""
        lock = self._queue_extend_locks.setdefault(queue_id, asyncio.Lock())
        if lock.locked():
            return

        async with lock:
            try:
                queue = self.mass.player_queues.get(queue_id)
                if not queue:
                    return
                raw_items = self.mass.player_queues.items(queue_id)
                if inspect.isawaitable(raw_items):
                    raw_items = await raw_items
                items = list(raw_items or [])
                if not items:
                    return
            except Exception:
                return

            # Identify if this queue belongs to an AI Talk Radio infinite playlist
            detected_sid: str | None = None
            max_seq = 0
            seg_positions: list[tuple[int, str]] = []
            seen_track_uris: list[str] = []

            for idx, qitem in enumerate(items):
                seg_id = self._extract_seg_item_id(qitem)
                if seg_id:
                    parsed = self._parse_segment_id(seg_id)
                    if parsed:
                        detected_sid = parsed[0]
                        max_seq = max(max_seq, parsed[1])
                        seg_positions.append((idx, seg_id))
                else:
                    q_uri = str(getattr(qitem, "uri", "") or "")
                    if q_uri:
                        seen_track_uris.append(q_uri)

            if not detected_sid:
                cur_idx = int(getattr(queue, "current_index", 0) or 0)
                if cur_idx < 0 or cur_idx >= len(items):
                    return
                cur_item = items[cur_idx]
                cur_uri = str(getattr(cur_item, "uri", "") or "")

                # Auto-expand a newly started AI Talk Radio station into a visible Infinite Playlist (UP NEXT)!
                radio_sid = self._extract_radio_station_id(cur_item)
                if radio_sid and len(items) <= 2 and bool(getattr(queue, "active", False)):
                    station = self._find_station(radio_sid)
                    if station and (station.get("infiniteMode") or {}).get("enabled", True):
                        now = time.time()
                        session = self._queue_sessions.setdefault(
                            queue_id,
                            {
                                "station_id": radio_sid,
                                "overlay_mode": False,
                                "next_seq": 2,
                                "recent_uris": [],
                                "recent_topics": [],
                                "last_extend_ts": 0.0,
                                "last_inject_ts": 0.0,
                                "last_inject_after_uri": "",
                                "last_radio_bootstrap_ts": 0.0,
                            },
                        )
                        if (now - float(session.get("last_radio_bootstrap_ts") or 0.0)) >= 8.0:
                            session["last_radio_bootstrap_ts"] = now
                            session["station_id"] = radio_sid
                            session["overlay_mode"] = False
                            inf = station.get("infiniteMode") or {}
                            every_n = max(1, min(10, int(inf.get("songsBetweenBreaks") or 2)))
                            breaks_in_batch = max(3, min(5, max(3, 10 // every_n)))
                            initial_count = min(16, every_n * breaks_in_batch)
                            real_tracks = await self._pick_real_tracks(
                                station,
                                count=initial_count,
                                exclude_uris=set(session.get("recent_uris") or []),
                            )
                            if real_tracks:
                                media_uris: list[str] = []
                                seq = max(2, int(session.get("next_seq") or 2))
                                idx_pos = 0
                                first_seg_id: str | None = None
                                while idx_pos < len(real_tracks):
                                    chunk = real_tracks[idx_pos : idx_pos + every_n]
                                    for trk in chunk:
                                        if getattr(trk, "uri", None):
                                            media_uris.append(trk.uri)
                                    seg_id = f"seg:{radio_sid}:{seq}"
                                    if first_seg_id is None:
                                        first_seg_id = seg_id
                                    prev_lbl = self._format_track_label(chunk[-1]) if chunk else ""
                                    nxt_idx = idx_pos + every_n
                                    nxt_lbl = (
                                        self._format_track_label(real_tracks[nxt_idx])
                                        if nxt_idx < len(real_tracks)
                                        else ""
                                    )
                                    self._segment_contexts[seg_id] = {
                                        "station_id": radio_sid,
                                        "seq": seq,
                                        "prev_track": prev_lbl,
                                        "next_track": nxt_lbl,
                                        "queue_id": queue_id,
                                    }
                                    media_uris.append(f"{self.instance_id}://track/{seg_id}")
                                    seq += 1
                                    idx_pos += every_n
                                session["next_seq"] = seq
                                try:
                                    add_opt = getattr(QueueOption, "ADD", "add")
                                    await self.mass.player_queues.play_media(
                                        queue_id=queue_id,
                                        media=media_uris,
                                        option=add_opt,
                                    )
                                    for trk in real_tracks:
                                        if getattr(trk, "uri", None) and trk.uri not in session["recent_uris"]:
                                            session["recent_uris"].append(trk.uri)
                                    if first_seg_id and first_seg_id not in self._pregen_started:
                                        self._pregen_started.add(first_seg_id)
                                        self.mass.create_task(
                                            self._pregenerate_segment_safe(station, first_seg_id, queue_id)
                                        )
                                except Exception as err:
                                    self.logger.warning(
                                        "Failed to auto-expand radio %s into infinite queue: %s", queue_id, err
                                    )
                    return

                if not self.config.get_value(CONF_DJ_ANY_QUEUE) or not bool(getattr(queue, "active", False)):
                    return
                player_filter = str(self.config.get_value(CONF_DJ_ANY_QUEUE_PLAYER) or "").strip().lower()
                queue_label = str(getattr(queue, "display_name", "") or queue_id).lower()
                if player_filter and player_filter not in queue_label:
                    return

                # Only overlay queues containing tracks (avoid interfering with pure 24/7 radio streams)
                if cur_uri.startswith(f"{self.instance_id}://") or "://radio/" in cur_uri or len(items) < 2:
                    return

                preferred_sid = str(self.config.get_value(CONF_DJ_ANY_QUEUE_STATION) or "").strip()
                station = self._find_station(preferred_sid) if preferred_sid else None
                if not station:
                    all_st = self._get_stations()
                    station = all_st[0] if all_st else None
                if not station:
                    return

                sid = str(station["id"])
                inf = station.get("infiniteMode") or {}
                every_n = max(1, min(10, int(inf.get("songsBetweenBreaks") or 2)))

                # Count tracks since previous AI segment up through cur_idx
                tracks_since_break = 0
                for check_i in range(cur_idx, -1, -1):
                    if self._extract_seg_item_id(items[check_i]):
                        break
                    tracks_since_break += 1

                if tracks_since_break < every_n:
                    return

                # Check if an AI segment is already scheduled next
                upcoming_window = items[cur_idx + 1 : cur_idx + 2]
                if any(self._extract_seg_item_id(u) for u in upcoming_window):
                    return

                session = self._queue_sessions.setdefault(
                    queue_id,
                    {
                        "station_id": sid,
                        "overlay_mode": True,
                        "next_seq": 1,
                        "recent_uris": [],
                        "recent_topics": [],
                        "last_extend_ts": 0.0,
                        "last_inject_ts": 0.0,
                        "last_inject_after_uri": "",
                    },
                )
                session["overlay_mode"] = True
                now = time.time()
                if (now - float(session.get("last_inject_ts") or 0.0)) < 6.0:
                    return
                if cur_uri and cur_uri == session.get("last_inject_after_uri"):
                    return

                next_seq = int(session.get("next_seq") or 1)
                session["next_seq"] = next_seq + 1
                session["last_inject_ts"] = now
                session["last_inject_after_uri"] = cur_uri

                seg_id = f"seg:{sid}:{next_seq}"
                prev_name = self._format_track_label(cur_item) or str(getattr(cur_item, "name", "") or "")
                next_name = (
                    self._format_track_label(items[cur_idx + 1]) or str(getattr(items[cur_idx + 1], "name", "") or "")
                    if cur_idx + 1 < len(items)
                    else ""
                )
                self._segment_contexts[seg_id] = {
                    "station_id": sid,
                    "seq": next_seq,
                    "prev_track": prev_name,
                    "next_track": next_name,
                    "queue_id": queue_id,
                }

                try:
                    next_opt = getattr(QueueOption, "NEXT", "next")
                    await self.mass.player_queues.play_media(
                        queue_id=queue_id,
                        media=[f"{self.instance_id}://track/{seg_id}"],
                        option=next_opt,
                    )
                    if seg_id not in self._pregen_started:
                        self._pregen_started.add(seg_id)
                        self.mass.create_task(self._pregenerate_segment_safe(station, seg_id, queue_id))
                except Exception as err:
                    self.logger.warning("Failed to inject AI DJ break into queue %s: %s", queue_id, err)
                return

            station = self._find_station(detected_sid)
            if not station:
                return

            inf = station.get("infiniteMode") or {}
            every_n = max(1, min(10, int(inf.get("songsBetweenBreaks") or 2)))

            session = self._queue_sessions.setdefault(
                queue_id,
                {
                    "station_id": detected_sid,
                    "overlay_mode": False,
                    "next_seq": max_seq + 1,
                    "recent_uris": [],
                    "recent_topics": [],
                    "last_extend_ts": 0.0,
                    "last_inject_ts": 0.0,
                    "last_inject_after_uri": "",
                },
            )
            session["station_id"] = detected_sid
            if (
                not session.get("overlay_mode")
                and bool(self.config.get_value(CONF_DJ_ANY_QUEUE))
                and seg_positions
                and not self._extract_seg_item_id(items[-1])
                and (len(items) - seg_positions[-1][0] - 1) > every_n
            ):
                session["overlay_mode"] = True

            if max_seq >= session.get("next_seq", 1):
                session["next_seq"] = max_seq + 1
            for u in seen_track_uris[-25:]:
                if u not in session["recent_uris"]:
                    session["recent_uris"].append(u)
            session["recent_uris"] = session["recent_uris"][-40:]

            cur_idx = int(getattr(queue, "current_index", 0) or 0)

            # 1. Pre-generate the next upcoming AI break in background while real music plays
            for idx, seg_id in seg_positions:
                if idx >= cur_idx:
                    prev_name = self._format_track_label(items[idx - 1]) if idx > 0 else ""
                    next_name = self._format_track_label(items[idx + 1]) if idx + 1 < len(items) else ""
                    ctx = self._segment_contexts.setdefault(seg_id, {"station_id": detected_sid})
                    if prev_name:
                        ctx["prev_track"] = prev_name
                    if next_name:
                        ctx["next_track"] = next_name
                    ctx["queue_id"] = queue_id

                    if seg_id not in self._pregen_started:
                        self._pregen_started.add(seg_id)
                        self.mass.create_task(self._pregenerate_segment_safe(station, seg_id, queue_id))
                    break

            is_active = bool(getattr(queue, "active", False))
            if not is_active:
                return

            now = time.time()

            # 1.5. Overlay Mode: inject recurring AI DJ breaks every N tracks into external playlists / Infinite Mix
            if session.get("overlay_mode") and bool(self.config.get_value(CONF_DJ_ANY_QUEUE)):
                player_filter = str(self.config.get_value(CONF_DJ_ANY_QUEUE_PLAYER) or "").strip().lower()
                queue_label = str(getattr(queue, "display_name", "") or queue_id).lower()
                player_matches = not player_filter or player_filter in queue_label
                if player_matches and 0 <= cur_idx < len(items) - 1:
                    cur_item = items[cur_idx]
                    cur_uri = str(getattr(cur_item, "uri", "") or "")
                    if self._extract_seg_item_id(cur_item) is None:
                        tracks_since_break = 0
                        for check_i in range(cur_idx, -1, -1):
                            if self._extract_seg_item_id(items[check_i]):
                                break
                            tracks_since_break += 1

                        upcoming_window = items[cur_idx + 1 : cur_idx + 2]
                        has_next_seg = any(self._extract_seg_item_id(u) for u in upcoming_window)
                        if (
                            tracks_since_break >= every_n
                            and not has_next_seg
                            and (now - float(session.get("last_inject_ts") or 0.0)) >= 6.0
                            and cur_uri != session.get("last_inject_after_uri")
                        ):
                            next_seq = int(session.get("next_seq") or (max_seq + 1))
                            session["next_seq"] = next_seq + 1
                            session["last_inject_ts"] = now
                            session["last_inject_after_uri"] = cur_uri

                            seg_id = f"seg:{detected_sid}:{next_seq}"
                            prev_name = self._format_track_label(cur_item) or str(getattr(cur_item, "name", "") or "")
                            next_name = self._format_track_label(items[cur_idx + 1]) or str(
                                getattr(items[cur_idx + 1], "name", "") or ""
                            )
                            self._segment_contexts[seg_id] = {
                                "station_id": detected_sid,
                                "seq": next_seq,
                                "prev_track": prev_name,
                                "next_track": next_name,
                                "queue_id": queue_id,
                            }
                            try:
                                next_opt = getattr(QueueOption, "NEXT", "next")
                                await self.mass.player_queues.play_media(
                                    queue_id=queue_id,
                                    media=[f"{self.instance_id}://track/{seg_id}"],
                                    option=next_opt,
                                )
                                if seg_id not in self._pregen_started:
                                    self._pregen_started.add(seg_id)
                                    self.mass.create_task(self._pregenerate_segment_safe(station, seg_id, queue_id))
                            except Exception as err:
                                self.logger.warning("Failed to inject recurring AI DJ break into %s: %s", queue_id, err)

            # 2. Infinitely extend queue when remaining items run low
            if not inf.get("enabled", True):
                return

            remaining_after_current = len(items) - cur_idx - 1
            if session.get("overlay_mode"):
                # In overlay mode, only append new tracks when the original playlist itself is almost finished
                if remaining_after_current > 2:
                    return
            else:
                target_runway = max(10, every_n * 3 + 3)
                if remaining_after_current > target_runway:
                    return

            if (now - float(session.get("last_extend_ts") or 0.0)) < 4.0:
                return

            session["last_extend_ts"] = now
            new_tracks = await self._pick_real_tracks(
                station,
                count=every_n,
                exclude_uris=set(session["recent_uris"]),
            )

            next_seq = int(session.get("next_seq") or (max_seq + 1))
            session["next_seq"] = next_seq + 1
            next_seg_id = f"seg:{detected_sid}:{next_seq}"

            prev_label = self._format_track_label(new_tracks[-1]) if new_tracks else ""
            self._segment_contexts[next_seg_id] = {
                "station_id": detected_sid,
                "seq": next_seq,
                "prev_track": prev_label,
                "next_track": "",
                "queue_id": queue_id,
            }

            media_uris = [t.uri for t in new_tracks if getattr(t, "uri", None)]
            media_uris.append(f"{self.instance_id}://track/{next_seg_id}")

            try:
                add_opt = getattr(QueueOption, "ADD", "add")
                await self.mass.player_queues.play_media(
                    queue_id=queue_id,
                    media=media_uris,
                    option=add_opt,
                )
                for u in media_uris[:-1]:
                    if u not in session["recent_uris"]:
                        session["recent_uris"].append(u)
                # Kick off background pre-generation immediately if there's only 1 song or short runway
                if next_seg_id not in self._pregen_started and len(new_tracks) <= 1:
                    self._pregen_started.add(next_seg_id)
                    self.mass.create_task(self._pregenerate_segment_safe(station, next_seg_id, queue_id))
            except Exception as err:
                self.logger.warning("Failed to extend infinite queue %s: %s", queue_id, err)

    async def get_stream_details(self, item_id: str, media_type: MediaType) -> StreamDetails:
        """Return StreamDetails pointing to dynamically generated MP3 (Radio broadcast or Live Segment Track)."""
        if item_id.startswith("seg:") or media_type == MediaType.TRACK:
            parsed = self._parse_segment_id(item_id)
            if not parsed:
                raise MediaNotFoundError(f"Segment {item_id} not found")
            sid, _ = parsed
            station = self._find_station(sid)
            if not station:
                raise MediaNotFoundError(f"Station {sid} not found")
            ctx = self._segment_contexts.get(item_id) or {}
            mp3_path = await self._ensure_segment_mp3(
                station,
                item_id,
                queue_id=ctx.get("queue_id"),
            )
            return StreamDetails(
                provider=self.instance_id,
                item_id=item_id,
                audio_format=AudioFormat(content_type=ContentType.MP3, bit_rate=192),
                media_type=MediaType.TRACK,
                stream_type=StreamType.CUSTOM,
                path=mp3_path,
                can_seek=True,
                allow_seek=True,
            )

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
        """Stream MP3 audio bytes from the cached broadcast or live segment file."""
        del seek_position
        mp3_path = streamdetails.path
        if not mp3_path or not os.path.exists(mp3_path):
            raise MediaNotFoundError(f"Audio file missing for {streamdetails.item_id}")

        with open(mp3_path, "rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                yield chunk
                await asyncio.sleep(0)
