"""Script generation, gendered TTS synthesis, and 3-layer ffmpeg audio mixing for Music Assistant."""

from __future__ import annotations

import asyncio
import base64
from dataclasses import dataclass
import logging
import math
import os
import re
import struct
import tempfile
import unicodedata
from typing import Any

import aiohttp
from google import genai
from google.genai import types

LOGGER = logging.getLogger(__name__)
INTERACTIONS_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"

SAMPLE_RATE = 24000
FEMALE_VOICES = ["Kore", "Aoede", "Leda", "Zephyr"]
MALE_VOICES = ["Charon", "Fenrir", "Orus"]

KNOWN_MALE_NAMES = {
    "mihai", "ion", "ioan", "vasile", "gheorghe", "andrei", "alexandru", "alex",
    "paul", "dan", "daniel", "cristian", "cristi", "marius", "florin", "bogdan",
    "radu", "george", "stefan", "vlad", "adrian", "gabriel", "alin", "claudiu",
    "catalin", "ciprian", "cosmin", "sorin", "mircea", "razvan", "robert", "tudor",
    "victor", "valentin", "viorel", "nicolae", "nicu", "constantin", "costel",
    "dumitru", "emil", "eugen", "filip", "horia", "horea", "iulian", "laurentiu",
    "liviu", "lucian", "marcel", "marian", "matei", "petru", "petre", "rares",
    "remus", "sebastian", "sergiu", "silviu", "teodor", "traian", "luca", "toma",
    "marcus", "sam", "raj", "jordan", "john", "david", "michael", "james", "tom",
}

KNOWN_FEMALE_NAMES = {
    "maria", "elena", "ana", "ioana", "andreea", "alexandra", "cristina", "mihaela",
    "gabriela", "daniela", "laura", "alina", "carmen", "oana", "raluca", "simona",
    "diana", "roxana", "irina", "paula", "adriana", "anca", "bianca", "camelia",
    "claudia", "corina", "delia", "denisa", "doina", "ecaterina", "florentina",
    "georgiana", "ileana", "iulia", "larisa", "lidia", "liliana", "loredana",
    "lucia", "madalina", "monica", "nicoleta", "ramona", "rodica", "silvia",
    "sorina", "stefania", "teodora", "valentina", "veronica", "victoria",
    "sarah", "chloe", "emily", "emma", "sophia", "olivia", "maya", "priya",
}


def _ascii_lower(val: str) -> str:
    nfkd = unicodedata.normalize("NFD", val or "")
    return "".join(c for c in nfkd if not unicodedata.combining(c)).lower()


def infer_speaker_gender(speaker: str, tag_gender: str | None = None) -> str:
    tokens = [t for t in re.split(r"[^a-z]+", _ascii_lower(speaker)) if t]
    for tok in tokens:
        if tok in KNOWN_MALE_NAMES:
            return "Male"
        if tok in KNOWN_FEMALE_NAMES:
            return "Female"
    if tag_gender in ("Male", "Female"):
        return tag_gender
    for tok in tokens:
        if tok not in {"caller", "interlocutor", "cetatean", "localnic", "invitat"}:
            if tok.endswith("a") and len(tok) >= 3:
                return "Female"
            break
    return "Male"


@dataclass
class ScriptTurn:
    index: int
    speaker: str
    text: str
    voice: str
    gender: str
    is_caller: bool
    news_break_before: bool = False


def _strip_wav_header(buf: bytes) -> bytes:
    if len(buf) >= 44 and buf[:4] == b"RIFF" and buf[8:12] == b"WAVE":
        idx = buf.find(b"data")
        if idx != -1 and idx + 8 <= len(buf):
            size = struct.unpack_from("<I", buf, idx + 4)[0]
            start = idx + 8
            return buf[start : min(len(buf), start + size)]
        return buf[44:]
    return buf


def _build_wav_bytes(pcm16_mono: bytes, sample_rate: int = SAMPLE_RATE) -> bytes:
    even_len = len(pcm16_mono) - (len(pcm16_mono) % 2)
    pcm = pcm16_mono[:even_len]
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(pcm),
        b"WAVE",
        b"fmt ",
        16,
        1,
        1,
        sample_rate,
        sample_rate * 2,
        2,
        16,
        b"data",
        len(pcm),
    )
    return header + pcm


def _pcm_to_floats(pcm: bytes) -> list[float]:
    count = len(pcm) // 2
    if count == 0:
        return []
    return [s / 32768.0 for s in struct.unpack_from(f"<{count}h", pcm)]


def _floats_to_pcm(samples: list[float]) -> bytes:
    if not samples:
        return b""
    ints = [max(-32767, min(32767, int(round(s * 32767.0)))) for s in samples]
    return struct.pack(f"<{len(ints)}h", *ints)


def _synthesize_ambient_bed(seconds: float, style: str) -> bytes:
    """Create a subtle, warm, non-intrusive studio bed (no harsh synth harmonics or fake drums)."""
    if style == "none":
        return b""
    total = int(SAMPLE_RATE * seconds)
    base_freq = 110.0 if style in ("news", "ambient") else 130.81 if style == "lofi" else 123.47
    chords = [
        (base_freq, base_freq * 1.5),
        (base_freq * 1.122, base_freq * 1.681),
        (base_freq * 0.891, base_freq * 1.335),
    ]
    out: list[float] = []
    bar_samples = SAMPLE_RATE * 6
    lp = 0.0
    for i in range(total):
        t = i / SAMPLE_RATE
        bar_idx = (i // bar_samples) % len(chords)
        bar_pos = (i % bar_samples) / bar_samples
        env = math.sin(min(1.0, bar_pos * 4.0) * math.pi / 2.0) * math.sin(
            min(1.0, (1.0 - bar_pos) * 4.0) * math.pi / 2.0
        )
        val = 0.0
        for f in chords[bar_idx]:
            val += math.sin(2.0 * math.pi * f * t) * 0.35
        lp += 0.03 * (val - lp)
        out.append(max(-0.4, min(0.4, lp * env * 0.14)))
    return _floats_to_pcm(out)


def _synthesize_interlude_pcm(seconds: float, style: str) -> bytes:
    total = int(SAMPLE_RATE * seconds)
    prog = [
        ((261.63, 329.63, 392.00, 493.88), 130.81, (523.25, 659.25, 587.33, 493.88)),
        ((220.00, 261.63, 329.63, 392.00), 110.00, (440.00, 523.25, 493.88, 440.00)),
        ((174.61, 220.00, 261.63, 329.63), 87.31, (349.23, 440.00, 392.00, 349.23)),
        ((196.00, 246.94, 293.66, 349.23), 98.00, (392.00, 493.88, 440.00, 392.00)),
    ]
    bar_samples = int(SAMPLE_RATE * 2.0)
    note_samples = bar_samples // 4
    out: list[float] = []
    for i in range(total):
        t = i / SAMPLE_RATE
        bar_idx = (i // bar_samples) % len(prog)
        bar_pos = (i % bar_samples) / bar_samples
        note_idx = ((i % bar_samples) // note_samples) % 4
        note_pos = ((i % bar_samples) % note_samples) / note_samples
        chord, bass_f, mel = prog[bar_idx]
        vib = 1.0 + 0.004 * math.sin(2.0 * math.pi * 5.2 * t)
        pad_env = math.sin(min(1.0, bar_pos * 6.0) * math.pi / 2.0) * math.sin(
            min(1.0, (1.0 - bar_pos) * 6.0) * math.pi / 2.0
        )
        strings = sum(math.sin(2.0 * math.pi * f * vib * t) * 0.14 for f in chord)
        bass = math.sin(2.0 * math.pi * bass_f * t) * math.exp(-bar_pos * 3.0) * 0.24
        mel_f = mel[note_idx]
        mel_env = min(1.0, note_pos * 12.0) * math.exp(-note_pos * 2.4)
        lead = math.sin(2.0 * math.pi * mel_f * vib * t) * mel_env * 0.24
        if style == "party_dance":
            beat_pos = (t * 2.1) % 1.0
            lead += math.sin(2.0 * math.pi * 62.0 * t) * math.exp(-beat_pos * 14.0) * 0.35
        out.append(max(-0.95, min(0.95, (strings * pad_env + bass + lead) * 0.55)))
    return _floats_to_pcm(out)


def _synthesize_ambience_pcm(seconds: float, mode: str) -> bytes:
    if mode == "none":
        return b"\x00" * (int(SAMPLE_RATE * seconds) * 2)
    total = int(SAMPLE_RATE * seconds)
    seed = 987654321
    lp = 0.0
    bp = 0.0
    out: list[float] = []
    for i in range(total):
        t = i / SAMPLE_RATE
        seed = (1664525 * seed + 1013904223) & 0xFFFFFFFF
        noise = (seed / 2147483648.0) - 1.0
        lp += 0.045 * (noise - lp)
        bp += 0.18 * (noise - lp - bp)
        car_swell = (
            0.35 * math.exp(-(((t % 5.5) - 2.6) ** 2) / 0.8)
            + 0.25 * math.exp(-((((t + 2.3) % 7.2) - 3.3) ** 2) / 1.1)
        )
        horn = 0.0
        if mode == "street" and 3.4 <= (t % 11.0) <= 3.65:
            horn = (math.sin(2.0 * math.pi * 415.0 * t) + 0.7 * math.sin(2.0 * math.pi * 523.0 * t)) * 0.035
        elif mode == "cafe":
            car_swell = 0.18 + 0.08 * math.sin(2.0 * math.pi * 0.7 * t)
        val = lp * (0.28 + car_swell * 0.45) + bp * 0.14 + horn
        out.append(max(-0.9, min(0.9, val * 0.45)))
    return _floats_to_pcm(out)


def _slice_loop_pcm(src: bytes, target_samples: int, offset_samples: int = 0) -> bytes:
    src_samples = len(src) // 2
    if src_samples <= 0 or target_samples <= 0:
        return b"\x00" * (max(0, target_samples) * 2)
    out = bytearray(target_samples * 2)
    fade_in = min(int(SAMPLE_RATE * 0.25), target_samples // 3)
    fade_out = min(int(SAMPLE_RATE * 0.35), target_samples // 3)
    for i in range(target_samples):
        idx = (offset_samples + i) % src_samples
        sample = struct.unpack_from("<h", src, idx * 2)[0]
        gain = 1.0
        if fade_in > 0 and i < fade_in:
            gain = min(gain, i / fade_in)
        if fade_out > 0 and i >= target_samples - fade_out:
            gain = min(gain, max(0.0, (target_samples - 1 - i) / fade_out))
        struct.pack_into("<h", out, i * 2, int(round(sample * gain)))
    return bytes(out)


def _mix_pcm(primary: bytes, bed: bytes, bed_gain: float) -> bytes:
    n = min(len(primary), len(bed)) // 2
    if n <= 0:
        return primary
    p_vals = struct.unpack_from(f"<{n}h", primary)
    b_vals = struct.unpack_from(f"<{n}h", bed)
    mixed = [
        max(-32767, min(32767, int(round(p_vals[i] + b_vals[i] * bed_gain))))
        for i in range(n)
    ]
    return struct.pack(f"<{n}h", *mixed) + primary[n * 2 :]


async def _run_ffmpeg(args: list[str]) -> bool:
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        LOGGER.warning("ffmpeg failed (%s): %s", proc.returncode, stderr.decode(errors="ignore"))
        return False
    return True


async def _apply_phone_filter_ffmpeg(pcm: bytes) -> bytes:
    with tempfile.TemporaryDirectory(prefix="ma_airadio_flt_") as tmpdir:
        in_wav = os.path.join(tmpdir, "in.wav")
        out_pcm = os.path.join(tmpdir, "out.pcm")
        with open(in_wav, "wb") as f:
            f.write(_build_wav_bytes(pcm, SAMPLE_RATE))
        ok = await _run_ffmpeg([
            "-i",
            in_wav,
            "-af",
            "highpass=f=165,lowpass=f=3500,acompressor,volume=1.35",
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "1",
            out_pcm,
        ])
        if ok and os.path.exists(out_pcm):
            with open(out_pcm, "rb") as f:
                data = f.read()
            if len(data) > 0:
                return data
    return pcm


def parse_script_turns(script_text: str, station: dict[str, Any]) -> list[ScriptTurn]:
    dj = station.get("dj") or {}
    cohost = station.get("coHost") or {}
    dj_name = str(dj.get("name") or "Paul").strip()
    dj_voice = str(dj.get("voice") or "Orus").strip()
    dj_gender = str(dj.get("gender") or infer_speaker_gender(dj_name)).strip()

    cohost_enabled = bool(cohost.get("enabled", False))
    cohost_name = str(cohost.get("name") or "").strip()
    cohost_voice = str(cohost.get("voice") or "Kore").strip()
    cohost_gender = str(cohost.get("gender") or infer_speaker_gender(cohost_name)).strip()

    host_keys = {_ascii_lower(dj_name), "paul", "host", "moderator", "prezentator", "gazda", "dj"}
    if cohost_enabled and cohost_name:
        host_keys.add(_ascii_lower(cohost_name))

    assigned_voices: dict[str, str] = {_ascii_lower(dj_name): dj_voice}
    if cohost_enabled and cohost_name:
        assigned_voices[_ascii_lower(cohost_name)] = cohost_voice

    male_idx = 0
    female_idx = 0
    pending_break = False
    turns: list[ScriptTurn] = []

    for raw_line in (script_text or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("```"):
            continue
        if re.match(r"^\[(news_break|music_break|interlude|break|stire|muzica)\]$", line, re.I) or re.match(
            r"^-{3,}$", line
        ):
            if turns:
                pending_break = True
            continue
        if ":" not in line or line.index(":") > 40:
            continue

        speaker, text = line.split(":", 1)
        speaker = speaker.strip().strip("*")
        text = text.strip()
        if not speaker or not text:
            continue

        tag_gender: str | None = None
        if re.search(r"\[(Female|Woman|Femeie)\]", text, re.I):
            tag_gender = "Female"
            text = re.sub(r"\[(Female|Woman|Femeie)\]", "", text, flags=re.I).strip()
        elif re.search(r"\[(Male|Man|Barbat|Bărbat)\]", text, re.I):
            tag_gender = "Male"
            text = re.sub(r"\[(Male|Man|Barbat|Bărbat)\]", "", text, flags=re.I).strip()

        clean_text = re.sub(r"\[[^\]]*\]", "", text).strip()
        if not clean_text:
            continue

        skey = _ascii_lower(speaker)
        is_caller = skey not in host_keys
        if skey == _ascii_lower(dj_name):
            gender = dj_gender
        elif cohost_enabled and cohost_name and skey == _ascii_lower(cohost_name):
            gender = cohost_gender
        else:
            gender = infer_speaker_gender(speaker, tag_gender)

        if skey not in assigned_voices:
            if not is_caller:
                assigned_voices[skey] = dj_voice if gender == dj_gender else cohost_voice
            elif gender == "Female":
                assigned_voices[skey] = FEMALE_VOICES[female_idx % len(FEMALE_VOICES)]
                female_idx += 1
            else:
                assigned_voices[skey] = MALE_VOICES[male_idx % len(MALE_VOICES)]
                male_idx += 1

        turns.append(
            ScriptTurn(
                index=len(turns),
                speaker=speaker,
                text=clean_text,
                voice=assigned_voices[skey],
                gender=gender,
                is_caller=is_caller,
                news_break_before=pending_break,
            )
        )
        pending_break = False

    return turns


async def _generate_script_text(
    client: genai.Client,
    api_key: str,
    script_prompt: str,
) -> str:
    """Generate radio script text using active Gemini models with Interactions fallback."""
    last_err: Exception | None = None
    for text_model in ("gemini-4-hydrogen", "gemini-3.8-flash"):
        for use_search in (True, False):
            try:
                def _call_sync(m: str = text_model, search: bool = use_search) -> str:
                    cfg = (
                        types.GenerateContentConfig(
                            tools=[types.Tool(google_search=types.GoogleSearch())],
                        )
                        if search
                        else None
                    )
                    resp = client.models.generate_content(
                        model=m,
                        contents=script_prompt,
                        config=cfg,
                    )
                    return (resp.text or "").strip()

                txt = await asyncio.to_thread(_call_sync)
                if txt:
                    return txt
            except Exception as err:
                last_err = err
                LOGGER.warning("Script generation failed (%s, search=%s): %s", text_model, use_search, err)

    async with aiohttp.ClientSession() as http:
        for text_model in ("gemini-3.8-flash", "gemini-4-hydrogen"):
            try:
                async with http.post(
                    INTERACTIONS_API_URL,
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": api_key,
                        "Api-Revision": "2026-05-20",
                    },
                    json={
                        "model": text_model,
                        "input": [{"type": "text", "text": script_prompt}],
                        "store": False,
                    },
                    timeout=aiohttp.ClientTimeout(total=90),
                ) as resp:
                    if resp.status == 200:
                        data = await resp.json()
                        for step in data.get("steps") or []:
                            for item in step.get("content") or []:
                                if isinstance(item, dict) and isinstance(item.get("text"), str) and item["text"].strip():
                                    return item["text"].strip()
                        for out_item in data.get("outputs") or []:
                            if isinstance(out_item, dict) and isinstance(out_item.get("text"), str) and out_item["text"].strip():
                                return out_item["text"].strip()
                    else:
                        err_body = await resp.text()
                        last_err = RuntimeError(f"Interactions API {resp.status}: {err_body[:300]}")
            except Exception as err:
                last_err = err
                LOGGER.warning("Interactions script fallback failed (%s): %s", text_model, err)

    if last_err:
        raise last_err
    return ""


async def _synthesize_turns_pcm(
    client: genai.Client,
    api_key: str,
    turns: list[ScriptTurn],
    lang: str,
) -> list[bytes | None]:
    """Synthesize each dialogue turn concurrently using modern Gemini TTS models."""
    sem = asyncio.Semaphore(4)
    is_ro = lang.lower().startswith("ro")
    tts_errors: list[str] = []

    async with aiohttp.ClientSession() as tts_http:
        async def _synth_turn(turn: ScriptTurn) -> bytes | None:
            gender_word = "adult female" if turn.gender == "Female" else "adult male"
            style_desc = (
                f"{gender_word} phone caller ({turn.speaker}), natural conversational voice"
                if turn.is_caller
                else f"{gender_word} radio host ({turn.speaker}), warm clear studio broadcaster"
            )
            prompt_hint = (
                f"Speak naturally in Romanian as an {gender_word} speaker ({turn.speaker})"
                if is_ro
                else f"Speak naturally as an {gender_word} speaker ({turn.speaker})"
            )
            async with sem:
                for attempt in range(2):
                    for tts_model in ("gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"):
                        try:
                            async with tts_http.post(
                                INTERACTIONS_API_URL,
                                headers={
                                    "Content-Type": "application/json",
                                    "x-goog-api-key": api_key,
                                    "Api-Revision": "2026-05-20",
                                },
                                json={
                                    "model": tts_model,
                                    "input": [
                                        {
                                            "type": "text",
                                            "text": turn.text,
                                            "annotations": [
                                                {
                                                    "type": "speech_metadata",
                                                    "style": style_desc,
                                                }
                                            ],
                                        }
                                    ],
                                    "response_format": {"type": "audio"},
                                    "generation_config": {
                                        "speech_config": [{"language": lang, "voice": turn.voice}],
                                    },
                                    "store": False,
                                },
                                timeout=aiohttp.ClientTimeout(total=60),
                            ) as resp:
                                if resp.status == 200:
                                    data = await resp.json()
                                    for step in data.get("steps") or []:
                                        for item in step.get("content") or []:
                                            if not isinstance(item, dict):
                                                continue
                                            if (
                                                item.get("type") == "audio"
                                                or str(item.get("mime_type") or "").startswith("audio/")
                                            ) and isinstance(item.get("data"), str):
                                                raw = _strip_wav_header(base64.b64decode(item["data"]))
                                                if raw:
                                                    return raw
                                else:
                                    err_txt = await resp.text()
                                    tts_errors.append(f"{tts_model} HTTP {resp.status}: {err_txt[:200]}")
                        except Exception as err:
                            tts_errors.append(f"{tts_model}: {err}")

                    for tts_model in ("gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"):
                        try:
                            def _call_tts(m: str = tts_model) -> bytes | None:
                                r = client.models.generate_content(
                                    model=m,
                                    contents=f"{prompt_hint}: {turn.text}",
                                    config=types.GenerateContentConfig(
                                        response_modalities=["AUDIO"],
                                        speech_config=types.SpeechConfig(
                                            voice_config=types.VoiceConfig(
                                                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=turn.voice)
                                            )
                                        ),
                                    ),
                                )
                                for cand in r.candidates or []:
                                    for part in (cand.content.parts if cand.content else []):
                                        if part.inline_data and part.inline_data.data:
                                            return _strip_wav_header(part.inline_data.data)
                                return None

                            pcm = await asyncio.to_thread(_call_tts)
                            if pcm:
                                return pcm
                        except Exception as err:
                            tts_errors.append(f"{tts_model} gc: {err}")
                            LOGGER.warning("TTS turn %s failed (attempt %s, %s): %s", turn.index, attempt + 1, tts_model, err)
                    await asyncio.sleep(0.8 * (attempt + 1))
            return None

        turn_pcms = await asyncio.gather(*(_synth_turn(t) for t in turns))

    if not any(turn_pcms):
        detail = tts_errors[-1] if tts_errors else "No audio returned by TTS API"
        raise RuntimeError(f"Failed to synthesize speech turns: {detail}")

    return list(turn_pcms)


async def generate_station_broadcast_mp3(
    api_key: str,
    station: dict[str, Any],
    research_text: str,
    output_mp3_path: str,
    extra_interlude_files: list[str] | None = None,
) -> str:
    """Generate a full multi-speaker mixed MP3 broadcast for the configured MA station."""
    client = genai.Client(api_key=api_key)

    dj = station.get("dj") or {}
    cohost = station.get("coHost") or {}
    callers = station.get("callers") or {}
    audio_mix = station.get("audioMix") or {}

    station_name = str(station.get("name") or "AI Talk Radio")
    station_type = str(station.get("stationType") or "Show")
    lang = str(station.get("language") or "ro-RO")
    infinite_enabled = bool((station.get("infiniteMode") or {}).get("enabled", True))
    duration_min = 1 if infinite_enabled else max(1, min(10, int(station.get("durationMinutes") or 4)))
    target_words = 135 if infinite_enabled else max(240, min(900, duration_min * 125))
    tone = str(station.get("tone") or "Informativ și captivant")
    humor = str(station.get("humorLevel") or "subtle")
    jingle_intro = str(station.get("jingleIntro") or "")
    dj_name = str(dj.get("name") or "Paul")
    dj_style = str(dj.get("style") or "Prezentator radio cald și clar")
    cohost_enabled = bool(cohost.get("enabled", False))
    cohost_name = str(cohost.get("name") or "Ioana")
    cohost_style = str(cohost.get("style") or "Co-prezentator")

    callers_enabled = bool(callers.get("enabled", True)) and int(callers.get("count") or 0) > 0
    caller_names = ", ".join(callers.get("names") or ["Mihai", "Elena", "Vasile"])
    caller_count = 1 if infinite_enabled else int(callers.get("count") or 3)

    cohost_rule = (
        f"- Co-Host in studio: {cohost_name} ({cohost.get('gender', 'Female')}, {cohost_style}). Alternate banter naturally with {dj_name}."
        if cohost_enabled
        else "- Single studio host."
    )
    caller_rule = (
        f"- Include {caller_count} phone caller/interlocutor (name from: {caller_names}). Prefix EVERY caller line with [Male] or [Female] matching their name."
        if callers_enabled
        else "- Do NOT include phone callers; keep it studio-only."
    )

    configured_sources = [
        f"- [{s.get('type', 'source')}] {s.get('label') or s.get('value')}: {s.get('value')}"
        for s in (station.get("sources") or [])
        if str(s.get("value") or "").strip()
    ]
    sources_block = "\n".join(configured_sources) if configured_sources else "- General local news & station theme"

    if infinite_enabled:
        structure_rule = (
            "2. Keep this opening crisp (~1 minute, ~135 words): welcome listeners, read 2 key headlines from CONFIGURED SOURCES & RESEARCH + live weather/time, then introduce the music playlist coming up right after."
        )
    else:
        structure_rule = (
            "2. Divide the show into 2-3 news/topic/music segments and place `[NEWS_BREAK]` on its own line between segments."
        )

    script_prompt = f"""You are writing a spoken radio broadcast for "{station_name}" (Format: {station_type}, Language: {lang}).
Duration target: ~{duration_min} minute(s) (~{target_words} words).
Tone: {tone}. Humor level: {humor}.
Opening jingle/intro idea: {jingle_intro}
Main DJ / Moderator: {dj_name} ({dj.get('gender', 'Male')}, {dj_style}).
{cohost_rule}
{caller_rule}

CONFIGURED SOURCES TO COVER:
{sources_block}

Strict Formatting Rules:
1. Write ONLY spoken dialogue lines in `{lang}` formatted as `SpeakerName: dialogue` (no markdown bullets or stage paragraphs).
{structure_rule}
3. Explicitly read, summarize, and discuss news/information from the CONFIGURED SOURCES & RESEARCH below (and live weather/time if present). If a website/Facebook page had minimal scraped text, use your Google Search tool (`site:...`) to pull real recent stories from that exact URL/domain.

RESEARCH:
{research_text}
"""

    script_text = await _generate_script_text(client, api_key, script_prompt)
    turns = parse_script_turns(script_text, station)
    if not turns:
        raise RuntimeError(f"Failed to parse radio script for station {station_name}")

    turn_pcms = await _synthesize_turns_pcm(client, api_key, turns, lang)

    ambient_style = str(audio_mix.get("ambientStyle") or "ambient")
    ambient_vol = float(audio_mix.get("ambientVolume") if audio_mix.get("ambientVolume") is not None else 0.2)
    interlude_style = str(audio_mix.get("interludeStyle") or "romanian_vintage")
    interlude_secs = float(audio_mix.get("interludeDurationSec") or 8.0)
    caller_filter = bool(audio_mix.get("callerPhoneFilter", True))
    caller_ambience = str(audio_mix.get("callerAmbience") or "street")
    caller_amb_vol = float(
        audio_mix.get("callerAmbienceVolume") if audio_mix.get("callerAmbienceVolume") is not None else 0.42
    )

    ambient_bed = _synthesize_ambient_bed(30.0, ambient_style) if ambient_style != "none" else b""
    ambience_bed = _synthesize_ambience_pcm(24.0, caller_ambience)

    decoded_ma_interludes: list[bytes] = []
    if extra_interlude_files and not infinite_enabled:
        for track_path in extra_interlude_files[:3]:
            with tempfile.TemporaryDirectory(prefix="ma_airadio_trk_") as tdir:
                out_pcm = os.path.join(tdir, "trk.pcm")
                ok = await _run_ffmpeg([
                    "-ss",
                    "15",
                    "-t",
                    str(int(interlude_secs)),
                    "-i",
                    track_path,
                    "-f",
                    "s16le",
                    "-acodec",
                    "pcm_s16le",
                    "-ar",
                    str(SAMPLE_RATE),
                    "-ac",
                    "1",
                    out_pcm,
                ])
                if ok and os.path.exists(out_pcm):
                    with open(out_pcm, "rb") as tf:
                        data = tf.read()
                    if len(data) > SAMPLE_RATE * 2:
                        decoded_ma_interludes.append(data)

    break_indices = {t.index for t in turns if t.index > 0 and t.news_break_before}
    if not break_indices and len(turns) >= 6 and not infinite_enabled:
        host_cands = [t.index for t in turns[3:-1] if not t.is_caller]
        if host_cands:
            mid = len(turns) // 2
            break_indices.add(min(host_cands, key=lambda idx: abs(idx - mid)))

    chunks: list[bytes] = []
    host_offset = 0
    interlude_idx = 0
    pause_samples = int(SAMPLE_RATE * 0.32)

    if ambient_bed:
        lead_samples = int(SAMPLE_RATE * 0.6)
        lead_slice = _slice_loop_pcm(ambient_bed, lead_samples, 0)
        chunks.append(_mix_pcm(b"\x00" * (lead_samples * 2), lead_slice, min(0.18, max(0.06, ambient_vol * 0.65))))
        host_offset += lead_samples

    for i, turn in enumerate(turns):
        raw_pcm = turn_pcms[i]
        if i in break_indices and interlude_style != "none" and decoded_ma_interludes:
            chunks.append(b"\x00" * (int(SAMPLE_RATE * 0.3) * 2))
            src_song = decoded_ma_interludes[interlude_idx % len(decoded_ma_interludes)]
            song_samples = int(SAMPLE_RATE * interlude_secs)
            song_slice = _slice_loop_pcm(src_song, song_samples, interlude_idx * SAMPLE_RATE * 4)
            chunks.append(_mix_pcm(b"\x00" * (song_samples * 2), song_slice, 0.85))
            chunks.append(b"\x00" * (int(SAMPLE_RATE * 0.3) * 2))
            interlude_idx += 1

        if not raw_pcm:
            chunks.append(b"\x00" * (SAMPLE_RATE * 2))
            continue

        turn_samples = len(raw_pcm) // 2
        if turn.is_caller:
            amb_slice = _slice_loop_pcm(ambience_bed, turn_samples, i * 97000)
            mixed = _mix_pcm(raw_pcm, amb_slice, caller_amb_vol)
            processed = await _apply_phone_filter_ffmpeg(mixed) if caller_filter else mixed
            chunks.append(processed)
            if i < len(turns) - 1:
                chunks.append(b"\x00" * (pause_samples * 2))
        else:
            if ambient_bed:
                amb_slice = _slice_loop_pcm(ambient_bed, turn_samples, host_offset)
                chunks.append(_mix_pcm(raw_pcm, amb_slice, ambient_vol))
                host_offset += turn_samples
                if i < len(turns) - 1:
                    p_slice = _slice_loop_pcm(ambient_bed, pause_samples, host_offset)
                    chunks.append(_mix_pcm(b"\x00" * (pause_samples * 2), p_slice, ambient_vol * 0.8))
                    host_offset += pause_samples
            else:
                chunks.append(raw_pcm)
                if i < len(turns) - 1:
                    chunks.append(b"\x00" * (pause_samples * 2))

    master_pcm = b"".join(chunks)
    if not master_pcm:
        raise RuntimeError("No speech segments synthesized.")

    os.makedirs(os.path.dirname(output_mp3_path), exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ma_airadio_enc_") as tmpdir:
        wav_path = os.path.join(tmpdir, "master.wav")
        with open(wav_path, "wb") as wf:
            wf.write(_build_wav_bytes(master_pcm, SAMPLE_RATE))
        ok = await _run_ffmpeg([
            "-i",
            wav_path,
            "-af",
            "afade=t=in:st=0:d=0.4",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            output_mp3_path,
        ])
        if not ok or not os.path.exists(output_mp3_path):
            raise RuntimeError("Failed to encode broadcast MP3 via ffmpeg")

    return output_mp3_path


async def generate_live_segment_mp3(
    api_key: str,
    station: dict[str, Any],
    research_text: str,
    output_mp3_path: str,
    segment_index: int = 1,
    prev_track: str = "",
    next_track: str = "",
    recent_topics: list[str] | None = None,
) -> tuple[str, str]:
    """Generate a tight, on-the-fly AI radio break (news, weather, DJ banter, track trivia) between real MA tracks."""
    client = genai.Client(api_key=api_key)

    dj = station.get("dj") or {}
    cohost = station.get("coHost") or {}
    callers = station.get("callers") or {}
    audio_mix = station.get("audioMix") or {}
    inf = station.get("infiniteMode") or {}

    station_name = str(station.get("name") or "AI Talk Radio")
    station_type = str(station.get("stationType") or "Show")
    lang = str(station.get("language") or "ro-RO")
    tone = str(station.get("tone") or "Informativ și captivant")
    humor = str(station.get("humorLevel") or "subtle")
    jingle_intro = str(station.get("jingleIntro") or "")

    dj_name = str(dj.get("name") or "Paul")
    dj_style = str(dj.get("style") or "Prezentator radio cald și clar")
    cohost_enabled = bool(cohost.get("enabled", False))
    cohost_name = str(cohost.get("name") or "Ioana")
    cohost_style = str(cohost.get("style") or "Co-prezentator")

    segment_style = str(inf.get("segmentStyle") or "full_mix")
    include_commentary = bool(inf.get("includeTrackCommentary", True))

    caller_names = ", ".join(callers.get("names") or ["Mihai", "Elena", "Vasile"])
    callers_enabled = (
        segment_style == "full_mix"
        and bool(callers.get("enabled", True))
        and int(callers.get("count") or 0) > 0
    )

    if segment_style == "news_weather":
        style_instructions = (
            "- Format: Crisp live NEWS & WEATHER BULLETIN (~70-105 words, ~30-45 seconds).\n"
            "- Deliver 2 fresh key headlines from RESEARCH + live temperature/weather/time (if available), then hand cleanly back to music.\n"
            "- Studio presenter(s) ONLY — do NOT include phone callers."
        )
    elif segment_style == "dj_cohost_banter":
        style_instructions = (
            "- Format: Lively DJ (& Co-Host if enabled) RADIO BANTER (~75-115 words, ~35-50 seconds).\n"
            "- Include natural banter/humor matching the station humor level, quick interesting song/artist commentary or trivia, and 1 brief headline/weather nod.\n"
            "- Studio host(s) ONLY — do NOT include phone callers."
        )
    else:
        caller_line = (
            f"- Optionally include 1 short phone caller reaction (name from: {caller_names}, prefixed with [Male] or [Female])."
            if callers_enabled
            else "- Studio host(s) ONLY."
        )
        style_instructions = (
            "- Format: Dynamic FULL MIX radio break (~85-130 words, ~40-55 seconds).\n"
            "- Combine fresh news + live weather update + natural track commentary.\n"
            f"{caller_line}"
        )

    cohost_rule = (
        f"- Co-Host in studio: {cohost_name} ({cohost.get('gender', 'Female')}, {cohost_style})."
        if cohost_enabled and segment_style != "news_weather"
        else (
            f"- Co-Host in studio (optional brief weather/headline handoff): {cohost_name}."
            if cohost_enabled
            else "- Single studio host."
        )
    )

    track_context_lines: list[str] = []
    if prev_track and include_commentary:
        track_context_lines.append(f"- Track that just finished playing: {prev_track} (briefly back-announce or react to it naturally).")
    elif prev_track:
        track_context_lines.append(f"- Previous track just played: {prev_track}.")
    if next_track and include_commentary:
        track_context_lines.append(f"- Track coming up next: {next_track} (tease or introduce it with a crisp detail/trivia).")
    elif next_track:
        track_context_lines.append(f"- Next track queued: {next_track}.")
    if segment_index == 1 and jingle_intro:
        track_context_lines.append(f"- Since this is break #1, open briefly with station vibe/jingle: {jingle_intro}")
    track_ctx = "\n".join(track_context_lines) if track_context_lines else "- Keep flow energetic and conversational between songs."

    avoid_block = ""
    if recent_topics:
        joined_recent = "; ".join(recent_topics[-8:])
        avoid_block = f"\nAlready covered earlier in this radio session (DO NOT repeat these news/topics): {joined_recent}\nPick DIFFERENT fresh angles, newer posts, or different tracks/trivia.\n"

    configured_sources = [
        f"- [{s.get('type', 'source')}] {s.get('label') or s.get('value')}: {s.get('value')}"
        for s in (station.get("sources") or [])
        if str(s.get("value") or "").strip()
    ]
    sources_block = "\n".join(configured_sources) if configured_sources else "- General local news & music stories"

    script_prompt = f"""You are producing live radio break #{segment_index} inside an infinite Music Assistant playlist for "{station_name}" (Type: {station_type}, Language: {lang}).
Tone: {tone}. Humor level: {humor}.
Main DJ: {dj_name} ({dj.get('gender', 'Male')}, {dj_style}).
{cohost_rule}
{style_instructions}

CONFIGURED SOURCES TO COVER:
{sources_block}

TRACK FLOW CONTEXT:
{track_ctx}
{avoid_block}
Strict Formatting Rules:
1. Write ONLY spoken dialogue lines in `{lang}` formatted strictly as `SpeakerName: dialogue` (NO `[NEWS_BREAK]`, NO bullets, NO stage directions).
2. Explicitly reference concrete news/stories/weather from the CONFIGURED SOURCES & RESEARCH below (and use Google Search `site:...` if a configured site needed JS/blocked direct scraping).
3. On the very last line ONLY, output `TOPIC_SUMMARY: <concise 6-12 word summary of main news/topic covered>` so the next break avoids repeating it.

RESEARCH:
{research_text}
"""

    raw_script = await _generate_script_text(client, api_key, script_prompt)

    topic_summary = ""
    filtered_lines: list[str] = []
    for line in (raw_script or "").splitlines():
        stripped = line.strip()
        m = re.match(r"^TOPIC_SUMMARY\s*:\s*(.+)$", stripped, re.I)
        if m:
            topic_summary = m.group(1).strip()
            continue
        filtered_lines.append(line)
    clean_script = "\n".join(filtered_lines)

    turns = parse_script_turns(clean_script, station)
    if not turns:
        raise RuntimeError(f"Failed to parse live break #{segment_index} for {station_name}")

    if not topic_summary:
        topic_summary = turns[0].text[:110].strip()

    turn_pcms = await _synthesize_turns_pcm(client, api_key, turns, lang)

    default_bed = "news" if segment_style == "news_weather" else "ambient"
    ambient_style = str(audio_mix.get("ambientStyle") or default_bed)
    ambient_vol = float(audio_mix.get("ambientVolume") if audio_mix.get("ambientVolume") is not None else 0.22)
    caller_filter = bool(audio_mix.get("callerPhoneFilter", True))
    caller_ambience = str(audio_mix.get("callerAmbience") or "street")
    caller_amb_vol = float(
        audio_mix.get("callerAmbienceVolume") if audio_mix.get("callerAmbienceVolume") is not None else 0.42
    )

    ambient_bed = _synthesize_ambient_bed(28.0, ambient_style) if ambient_style != "none" else b""
    ambience_bed = _synthesize_ambience_pcm(20.0, caller_ambience)

    chunks: list[bytes] = []
    host_offset = 0
    pause_samples = int(SAMPLE_RATE * 0.25)

    if ambient_bed:
        lead_samples = int(SAMPLE_RATE * 0.65)
        lead_slice = _slice_loop_pcm(ambient_bed, lead_samples, 0)
        chunks.append(_mix_pcm(b"\x00" * (lead_samples * 2), lead_slice, max(0.12, ambient_vol + 0.05)))
        host_offset += lead_samples

    for i, turn in enumerate(turns):
        raw_pcm = turn_pcms[i]
        if not raw_pcm:
            continue
        turn_samples = len(raw_pcm) // 2
        if turn.is_caller:
            amb_slice = _slice_loop_pcm(ambience_bed, turn_samples, (segment_index * 53000) + i * 97000)
            mixed = _mix_pcm(raw_pcm, amb_slice, caller_amb_vol)
            processed = await _apply_phone_filter_ffmpeg(mixed) if caller_filter else mixed
            chunks.append(processed)
            if i < len(turns) - 1:
                chunks.append(b"\x00" * (pause_samples * 2))
        else:
            if ambient_bed:
                amb_slice = _slice_loop_pcm(ambient_bed, turn_samples, host_offset)
                chunks.append(_mix_pcm(raw_pcm, amb_slice, ambient_vol))
                host_offset += turn_samples
                if i < len(turns) - 1:
                    p_slice = _slice_loop_pcm(ambient_bed, pause_samples, host_offset)
                    chunks.append(_mix_pcm(b"\x00" * (pause_samples * 2), p_slice, ambient_vol * 0.85))
                    host_offset += pause_samples
            else:
                chunks.append(raw_pcm)
                if i < len(turns) - 1:
                    chunks.append(b"\x00" * (pause_samples * 2))

    if ambient_bed:
        tail_samples = int(SAMPLE_RATE * 0.75)
        tail_slice = _slice_loop_pcm(ambient_bed, tail_samples, host_offset)
        chunks.append(_mix_pcm(b"\x00" * (tail_samples * 2), tail_slice, max(0.1, ambient_vol)))

    master_pcm = b"".join(chunks)
    if not master_pcm:
        raise RuntimeError("No audio produced for live segment.")

    duration_sec = len(master_pcm) / 2.0 / SAMPLE_RATE
    fade_out_start = max(0.0, duration_sec - 0.38)
    afade_filter = f"afade=t=in:st=0:d=0.35,afade=t=out:st={fade_out_start:.2f}:d=0.35"

    os.makedirs(os.path.dirname(output_mp3_path), exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ma_airadio_seg_") as tmpdir:
        wav_path = os.path.join(tmpdir, "segment.wav")
        with open(wav_path, "wb") as wf:
            wf.write(_build_wav_bytes(master_pcm, SAMPLE_RATE))
        ok = await _run_ffmpeg([
            "-i",
            wav_path,
            "-af",
            afade_filter,
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            output_mp3_path,
        ])
        if not ok or not os.path.exists(output_mp3_path):
            raise RuntimeError("Failed to encode live segment MP3 via ffmpeg")

    return output_mp3_path, topic_summary

