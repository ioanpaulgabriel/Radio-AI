#!/usr/bin/env python3
"""Stage audio mixing configuration (or mix locally if speech.wav is present)."""

import argparse
import json
import os


def main():
    parser = argparse.ArgumentParser(description="Stage AI Talk Radio audio mix")
    parser.add_argument("--workspace", default="workspace", help="Workspace directory")
    args = parser.parse_args()

    plan_path = os.path.join(args.workspace, "data", "mix_plan.json")
    os.makedirs(os.path.dirname(plan_path), exist_ok=True)
    with open(plan_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "intro_fade_in_ms": 500,
                "outro_fade_out_ms": 1800,
                "host_ambient_bed": True,
                "host_ambient_duck_db": -16,
                "caller_street_noise": True,
                "interlude_style": "muzica_usoara_romaneasca_veche",
                "interlude_duration_ms": 8000,
            },
            f,
            indent=2,
        )
    print(f"✅ Staged broadcast mix specification -> {plan_path}")


if __name__ == "__main__":
    main()
