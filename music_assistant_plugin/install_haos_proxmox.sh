#!/bin/sh
set -eu

# AI Talk Radio Studio — Installer automat pentru Home Assistant OS (Proxmox VM) + Music Assistant 2.x Add-on
# Utilizare din GitHub (Consola Proxmox -> ha > -> login):
#   curl -fsSL https://raw.githubusercontent.com/<USER>/<REPO>/main/install_haos_proxmox.sh | sh -s -- <USER>/<REPO> [branch]
# Utilizare locala (din folderul dezarhivat):
#   sh ./install_haos_proxmox.sh

GITHUB_REPO="${1:-}"
GITHUB_BRANCH="${2:-main}"

echo "=== AI Talk Radio Studio — Instalare in Music Assistant (HAOS / Proxmox) ==="

# 1. Determina directorul persistent /config din HAOS (Host root shell vs SSH add-on)
if [ -d "/mnt/data/supervisor/homeassistant" ]; then
  HA_CONFIG_DIR="/mnt/data/supervisor/homeassistant"
elif [ -d "/config" ]; then
  HA_CONFIG_DIR="/config"
else
  echo "EROARE: Nu am gasit directorul /config sau /mnt/data/supervisor/homeassistant."
  echo "Asigura-te ca ai rulat 'login' in consola Proxmox (promptul ha >) sau esti in SSH add-on."
  exit 1
fi

PERSIST_BASE="${HA_CONFIG_DIR}/custom_ma_providers"
PERSIST_PLUGIN_DIR="${PERSIST_BASE}/ai_talk_radio"
mkdir -p "$PERSIST_BASE"

# 2. Obtine fisierele pluginului (local sau din GitHub)
SCRIPT_DIR=""
if [ -n "${0:-}" ] && [ -f "$0" ]; then
  SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
fi

if [ -n "$GITHUB_REPO" ]; then
  echo "[1/4] Descarc pluginul de pe GitHub (${GITHUB_REPO}@${GITHUB_BRANCH})..."
  TMP_DIR=$(mktemp -d /tmp/ai_talk_radio_XXXXXX)
  trap 'rm -rf "$TMP_DIR"' EXIT INT TERM
  CACHE_BUST=$(date +%s 2>/dev/null || echo 1)
  ARCHIVE_URL="https://github.com/${GITHUB_REPO}/archive/refs/heads/${GITHUB_BRANCH}.tar.gz?t=${CACHE_BUST}"
  curl -fsSL -H "Cache-Control: no-cache" "$ARCHIVE_URL" -o "${TMP_DIR}/repo.tar.gz"
  tar -xzf "${TMP_DIR}/repo.tar.gz" -C "$TMP_DIR"
  FOUND_DIR=$(find "$TMP_DIR" -maxdepth 3 -type d -name "ai_talk_radio" | head -n 1 || true)
  if [ -z "$FOUND_DIR" ] || [ ! -f "${FOUND_DIR}/__init__.py" ]; then
    echo "EROARE: Nu am gasit folderul ai_talk_radio/ in arhiva GitHub (${ARCHIVE_URL})."
    echo "Verifica sa fi urcat folderul ai_talk_radio/ in repository."
    exit 1
  fi
  rm -rf "$PERSIST_PLUGIN_DIR"
  cp -R "$FOUND_DIR" "$PERSIST_PLUGIN_DIR"
  FOUND_SCRIPT=$(find "$TMP_DIR" -maxdepth 3 -type f -name "install_haos_proxmox.sh" | head -n 1 || true)
  if [ -n "$FOUND_SCRIPT" ]; then
    cp "$FOUND_SCRIPT" "${PERSIST_BASE}/install_haos_proxmox.sh"
    chmod +x "${PERSIST_BASE}/install_haos_proxmox.sh" || true
  fi
elif [ -n "$SCRIPT_DIR" ] && [ -d "${SCRIPT_DIR}/ai_talk_radio" ]; then
  if [ "${SCRIPT_DIR}" = "${PERSIST_BASE}" ]; then
    echo "[1/4] Folosesc fisierele locale deja aflate in ${PERSIST_PLUGIN_DIR}..."
  else
    echo "[1/4] Copiez fisierele locale din ${SCRIPT_DIR}/ai_talk_radio..."
    rm -rf "$PERSIST_PLUGIN_DIR"
    cp -R "${SCRIPT_DIR}/ai_talk_radio" "$PERSIST_PLUGIN_DIR"
    if [ -f "${SCRIPT_DIR}/install_haos_proxmox.sh" ]; then
      cp "${SCRIPT_DIR}/install_haos_proxmox.sh" "${PERSIST_BASE}/install_haos_proxmox.sh"
      chmod +x "${PERSIST_BASE}/install_haos_proxmox.sh" || true
    fi
  fi
elif [ -d "$PERSIST_PLUGIN_DIR" ] && [ -f "${PERSIST_PLUGIN_DIR}/__init__.py" ]; then
  echo "[1/4] Folosesc copia persistenta existenta din ${PERSIST_PLUGIN_DIR}..."
else
  echo "EROARE: Nu am gasit sursa pluginului."
  echo "Ruleaza cu argumentul GitHub: sh -s -- <user>/<repo> [branch]"
  exit 1
fi

echo "      Salvat persistent in: ${PERSIST_PLUGIN_DIR}"

# 3. Gaseste containerul Music Assistant Add-on
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "EROARE: Docker nu este accesibil din acest terminal (Protection Mode activ sau shell izolat)."
  echo "Ai 2 optiuni rapide:"
  echo "  A) In Home Assistant -> Settings -> Add-ons -> Advanced SSH & Web Terminal -> dezactiveaza 'Protection mode' si reporneste add-on-ul."
  echo "  B) In Proxmox -> VM Home Assistant -> Console -> tasteaza 'login' + Enter si ruleaza:"
  echo "     sh /mnt/data/supervisor/homeassistant/custom_ma_providers/install_haos_proxmox.sh"
  exit 1
fi

MA_CONTAINER=$(docker ps --format '{{.Names}}' | grep -E 'music_assistant' | head -n 1 || true)
if [ -z "$MA_CONTAINER" ]; then
  MA_CONTAINER=$(docker ps -a --format '{{.Names}}' | grep -E 'music_assistant' | head -n 1 || true)
  if [ -n "$MA_CONTAINER" ]; then
    echo "[2/4] Pornesc containerul ${MA_CONTAINER}..."
    docker start "$MA_CONTAINER" >/dev/null
    sleep 3
  else
    echo "EROARE: Nu am gasit niciun container Music Assistant Add-on."
    echo "Verifica in Home Assistant ca add-on-ul Music Assistant este instalat si pornit."
    exit 1
  fi
fi

echo "[2/4] Container detectat: ${MA_CONTAINER}"

# 4. Afla calea reala music_assistant/providers din container
PROVIDERS_DIR=$(docker exec "$MA_CONTAINER" python3 -c "import music_assistant.providers as p; print(p.__path__[0])" 2>/dev/null || true)
if [ -z "$PROVIDERS_DIR" ]; then
  echo "EROARE: Nu am putut determina calea Python music_assistant.providers in container."
  exit 1
fi

echo "[3/4] Injectez ai_talk_radio in ${PROVIDERS_DIR}/ai_talk_radio..."
docker exec "$MA_CONTAINER" rm -rf "${PROVIDERS_DIR}/ai_talk_radio"
docker cp "$PERSIST_PLUGIN_DIR" "${MA_CONTAINER}:${PROVIDERS_DIR}/ai_talk_radio"

# Verifica si instaleaza dependentele Python necesare in mediul containerului
if ! docker exec "$MA_CONTAINER" python3 -c "import google.genai, bs4, aiohttp" >/dev/null 2>&1; then
  echo "      Instalez dependentele Python lipsa (google-genai, beautifulsoup4, aiohttp)..."
  if docker exec "$MA_CONTAINER" sh -c 'command -v uv >/dev/null 2>&1' >/dev/null 2>&1; then
    docker exec "$MA_CONTAINER" sh -c 'PY_BIN=$(command -v python3); uv pip install --python "$PY_BIN" "google-genai>=1.0.0" "beautifulsoup4>=4.12.0" "aiohttp>=3.9.0"' || true
  else
    docker exec "$MA_CONTAINER" python3 -m pip install --no-cache-dir "google-genai>=1.0.0" "beautifulsoup4>=4.12.0" "aiohttp>=3.9.0" || true
  fi
fi

# 5. Reporneste Music Assistant
echo "[4/4] Repornesc containerul ${MA_CONTAINER}..."
docker restart "$MA_CONTAINER" >/dev/null

echo ""
echo "GATA! Pluginul AI Talk Radio Studio a fost instalat."
echo "Urmatorii pasi in interfata Music Assistant:"
echo "  1. Asteapta ~15 secunde sa porneasca Music Assistant."
echo "  2. Mergi la Settings -> Providers -> Add Music Provider -> AI Talk Radio Studio."
echo "  3. Introdu cheia ta Gemini API Key (AIza...) si salveaza."
echo ""
echo "Nota: Daca actualizezi add-on-ul Music Assistant pe viitor, re-aplica rapid cu:"
echo "  sh ${PERSIST_BASE}/install_haos_proxmox.sh (sau ruleaza din nou comanda curl)"
