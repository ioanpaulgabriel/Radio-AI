# AI Talk Radio Studio — Plugin pentru Music Assistant

Provider complet (`type: "music"`) pentru **Music Assistant Server (v2.x)** care generează posturi de radio AI configurabile:
- **Tipuri de post**: `Stiri`, `Music`, `Show`, `Umoristic`, `Party`, `Chill`, `Sport`, `Tech`, `Kids` (sau orice format personalizat).
- **Surse de conținut**: Site-uri web, pagini/grupuri **Facebook**, fluxuri **RSS/Atom**, teme custom + **meteo & ora locală live** (Open-Meteo, fără cheie API suplimentară).
- **Voci configurabile pentru DJ, Co-Host și Interlocutori**:
  - Masculin: `Orus`, `Charon`, `Fenrir`
  - Feminin: `Kore`, `Aoede`, `Leda`, `Zephyr`
  - Detecție automată a genului după nume (inclusiv nume românești precum *Mihai, Elena, Vasile, Maria*).
- **Mixaj audio pe 3 straturi (`ffmpeg`)**:
  1. Muzică ambientală / beat pe fundalul DJ-ului/moderatorului;
  2. Filtru telefonic (`165Hz–3500Hz`) + zgomot de stradă / cafenea la interlocutori;
  3. Intermezzo-uri între știri/segmente (muzică ușoară românească veche, retro 80s, party dance, jazz) sau **piese reale dintr-un playlist Music Assistant**.

---

## Instalare în Music Assistant (Docker / Home Assistant Add-on)

### 1. Copiază folderul pluginului
Extrage arhiva `ai_talk_radio_ma_plugin.zip` și copiază folderul `ai_talk_radio/` în directorul `providers` al serverului Music Assistant:

- **Docker Compose**: montează folderul în container:
  ```yaml
  volumes:
    - ./custom_providers/ai_talk_radio:/app/venv/lib/python3.12/site-packages/music_assistant/providers/ai_talk_radio
  ```
  *(verifică versiunea de Python din container cu `docker exec music-assistant python3 -c "import music_assistant.providers as p; print(p.__path__)"`)*

- **Home Assistant Music Assistant Add-on**: copiază `ai_talk_radio/` în folderul de provideri custom al instanței MA și asigură-te că `ffmpeg` este prezent (MA îl include deja).

### 2. Repornește Music Assistant și activează providerul
1. Repornește serverul **Music Assistant**.
2. Mergi la **Settings → Providers → Add Music Provider → AI Talk Radio Studio**.
3. Introdu **Gemini API Key** (`gemini_api_key`).
4. Opțional: poți edita direct în fereastra de configurare MA postul rapid (`Quick Station`), sau poți lăsa toate posturile exportate din `stations_presets.json` (sau lipi JSON-ul în câmpul `stations_json`).
5. Salvează! Toate posturile tale vor apărea automat în **Radio** și **Browse → AI Talk Radio Studio** și pot fi redate pe orice player (Home Assistant, Chromecast, Sonos, AirPlay, Web).

---

## Integrare cu Playlist-uri reale din Music Assistant
Dacă completezi câmpul **MA Interlude Playlist** (ex. numele exact al unui playlist din librăria ta Music Assistant, cum ar fi `Muzica Usoara Veche` sau `Party Mix`), pluginul va încerca să extragă scurte fragmente din piesele reale locale/HTTP ale playlist-ului tău între segmentele de știri/vorbire, sau poți folosi modul implicit cu intermezzo-uri muzicale generate automat.
