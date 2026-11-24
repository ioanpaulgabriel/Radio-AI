# Instalare AI Talk Radio Studio în Music Assistant (Home Assistant OS pe Proxmox VM)

Acest ghid este dedicat instalării în **Music Assistant 2.x Add-on** pe **Home Assistant OS (HAOS)** rulat ca mașină virtuală în **Proxmox**.

---

## Metoda 1 (Recomandată): Prin GitHub + 1 singură comandă în Consola Proxmox

### Pasul 1 — Încarcă fișierele pe GitHub
1. Dezarhivează `ai_talk_radio_ma_plugin.zip` pe calculatorul tău.
2. Creează un repository **public** pe GitHub (ex: `ai-talk-radio-ma`).
3. Încarcă în rădăcina repository-ului toate fișierele dezarhivate:
   - folderul `ai_talk_radio/` (care conține și `stations_presets.json` cu posturile tale)
   - fișierul `install_haos_proxmox.sh`
   - fișierul `README_HAOS_PROXMOX.md`

### Pasul 2 — Rulează instalarea din Consola Proxmox
1. Deschide **Proxmox Web UI** → selectează VM-ul **Home Assistant** → **Console**.
2. La promptul `ha >`, tastează:
   ```text
   login
   ```
   și apasă **Enter** pentru a intra în shell-ul root HAOS.
3. Rulează comanda de mai jos (înlocuind `USER/REPO` cu utilizatorul și repository-ul tău GitHub):
   ```sh
   curl -fsSL https://raw.githubusercontent.com/USER/REPO/main/install_haos_proxmox.sh | sh -s -- USER/REPO
   ```
   *(Dacă folosești alt branch decât `main`, adaugă numele branch-ului la final: `| sh -s -- USER/REPO master`)*

### Pasul 3 — Configurează și pornește Playlisturile Infinite în Music Assistant
1. Așteaptă ~15 secunde să repornească add-on-ul Music Assistant.
2. În Home Assistant → **Music Assistant** → **Settings → Music Sources / Providers → Add Music Provider → AI Talk Radio Studio**.
3. Introdu cheia ta **Gemini API Key** (`AIza...` din [aistudio.google.com](https://aistudio.google.com/)).
4. Opțional, chiar înainte de a porni radioul, poți configura în setările providerului:
   - **Sursa melodiilor reale** (*Playlist specific*, *Shuffle librărie*, *Radio Mode piese similare* sau *Mix din toate*);
   - **Frecvența intervențiilor AI** (după fiecare `1, 2, 3...` melodii);
   - **Tipul segmentelor generate din mers** (*Mix complet*, *Știri & Meteo* sau *DJ + Co-Host*);
   - **Fundalul muzical la știri**, sursele web/Facebook extra și orașul pentru meteo live;
   - Apoi apasă **Save**.
5. În Music Assistant, deschide **Playlists** sau **Browse → AI Talk Radio Studio → Playlisturi Infinite** și apasă **Play**: coada se va umple automat cu melodii reale și știri/intervenții AI generate din mers la infinit!

---

## Metoda 2 (Offline / fără GitHub): Prin `/config` (Samba sau File Editor)
1. Copiază folderul `ai_talk_radio/` și `install_haos_proxmox.sh` în `/config/custom_ma_providers/`.
2. În **Proxmox → VM Console (`ha >` → `login`)**, rulează:
   ```sh
   sh /mnt/data/supervisor/homeassistant/custom_ma_providers/install_haos_proxmox.sh
   ```

---

## Ce se întâmplă la un update de Music Assistant Add-on?
În Home Assistant OS, când actualizezi un add-on, containerul Docker este reconstruit. Scriptul salvează automat o copie permanentă în `/config/custom_ma_providers/ai_talk_radio`, astfel încât după orice update trebuie doar să rulezi din nou comanda `curl` (dacă ai modificat posturi pe GitHub) sau:
```sh
cp /mnt/data/supervisor/homeassistant/custom_ma_providers/install_haos_proxmox.sh /tmp/ && sh /tmp/install_haos_proxmox.sh
```
(sau dacă ai copiat și scriptul în `/config/custom_ma_providers/`, direct `sh /mnt/data/supervisor/homeassistant/custom_ma_providers/install_haos_proxmox.sh`).
