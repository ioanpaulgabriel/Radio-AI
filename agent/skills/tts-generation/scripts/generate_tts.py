#!/usr/bin/env python3
"""Parse script.md and stage speaker turn voice assignments for server-side TTS.

For security isolation, actual Gemini TTS audio synthesis runs on the Node host
server without exposing API keys inside the sandbox.
"""

import argparse
import json
import os
import re

FEMALE_VOICES = ["Kore", "Aoede", "Leda", "Zephyr"]
MALE_VOICES = ["Charon", "Fenrir", "Orus"]
KNOWN_MALE_NAMES = {"mihai", "ion", "ioan", "vasile", "andrei", "alexandru", "paul", "dan", "daniel", "cristian", "marius", "florin", "bogdan", "radu", "george", "stefan", "vlad", "adrian", "gabriel", "marcus", "sam", "raj"}
KNOWN_FEMALE_NAMES = {"maria", "elena", "ana", "ioana", "andreea", "alexandra", "cristina", "mihaela", "gabriela", "daniela", "laura", "alina", "carmen", "oana", "raluca", "simona", "diana", "roxana", "irina", "paula", "sarah", "chloe"}


def split_script_by_turns(script_text: str):
    turns = []
    for line in script_text.strip().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or line.startswith("```"):
            continue
        if ":" in line:
            speaker = line.split(":")[0].strip().strip("*")
            text = ":".join(line.split(":")[1:]).strip()
            if speaker and text:
                turns.append((speaker, text))
    return turns


def infer_gender(speaker: str, tag_gender):
    tokens = [t.lower() for t in re.split(r"[^a-zA-Z]+", speaker) if t]
    for tok in tokens:
        if tok in KNOWN_MALE_NAMES:
            return "Male"
        if tok in KNOWN_FEMALE_NAMES:
            return "Female"
    return tag_gender or "Male"


def main():
    parser = argparse.ArgumentParser(description="Stage TTS voice plan from script.md")
    parser.add_argument("--workspace", default="workspace", help="Workspace directory")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    script_path = os.path.join(args.workspace, "data", "script.md")
    plan_path = os.path.join(args.workspace, "data", "tts_plan.json")
    os.makedirs(os.path.dirname(plan_path), exist_ok=True)

    if not os.path.exists(script_path):
        print(f"ℹ️ {script_path} not yet written; studio server will synthesize turns after script generation.")
        with open(plan_path, "w", encoding="utf-8") as f:
            json.dump({"turns": []}, f)
        return

    with open(script_path, "r", encoding="utf-8") as f:
        script = f.read()

    turns = split_script_by_turns(script)
    assigned_voices = {"paul": "Orus", "moderator": "Orus", "host": "Orus"}
    assigned_accents = {"paul": "British English accent as heard in London, England"}
    female_idx = 0
    male_idx = 0
    prepared = []

    for i, (speaker, raw_text) in enumerate(turns):
        text = raw_text
        tag_gender = None
        if "[Female]" in text:
            tag_gender = "Female"
            text = text.replace("[Female]", "").strip()
        elif "[Male]" in text:
            tag_gender = "Male"
            text = text.replace("[Male]", "").strip()

        gender = infer_gender(speaker, tag_gender)

        accent = "American English"
        m = re.search(r"\[Accent:\s*([^\]]+)\]", text)
        if m:
            accent = m.group(1).strip()
            text = re.sub(r"\[Accent:\s*[^\]]+\]", "", text).strip()

        boost = "[boost]" in text
        text = text.replace("[boost]", "").strip()

        speaker_key = speaker.strip().lower()
        if speaker_key not in assigned_voices:
            if gender == "Female":
                assigned_voices[speaker_key] = FEMALE_VOICES[female_idx % len(FEMALE_VOICES)]
                female_idx += 1
            else:
                assigned_voices[speaker_key] = MALE_VOICES[male_idx % len(MALE_VOICES)]
                male_idx += 1
        if speaker_key not in assigned_accents:
            assigned_accents[speaker_key] = accent

        prepared.append(
            {
                "index": i,
                "speaker": speaker,
                "text": text,
                "voice": assigned_voices[speaker],
                "accent": assigned_accents[speaker],
                "boost": boost,
                "telephone_filter": speaker != "Paul",
            }
        )

    with open(plan_path, "w", encoding="utf-8") as f:
        json.dump({"turns": prepared}, f, indent=2)

    print(f"✅ Staged {len(prepared)} speaker turns for studio TTS synthesis -> {plan_path}")


if __name__ == "__main__":
    main()
