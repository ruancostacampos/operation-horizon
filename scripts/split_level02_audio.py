#!/usr/bin/env python3
"""
Split and process Level 02 ("Operation Iron Tide") AWACS Skywatch radio clips
using FFmpeg silence detection, military radio bandpass + compression, and a
45ms 1800Hz squelch click at the start of each clip.

Outputs: public/audio/levels/level02/radio_01.ogg .. radio_07.ogg
"""

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "audio" / "levels" / "level02"
EXPECTED_CLIPS = 7

RADIO_LABELS = [
    "radio_01 — Intro: Enemy supply fleet spotted heading east",
    "radio_02 — Warning: Frigate air defenses active (stay low)",
    "radio_03 — Cargo fleet neutralized",
    "radio_04 — Mission Update: Carrier group & fighters through clouds",
    "radio_05 — Cloud layer: Radar & lock-on range reduced",
    "radio_06 — Leviathan launching reinforcements",
    "radio_07 — Victory: Enemy carrier going down",
]


def find_input_audio() -> Path:
    candidates = [
        ROOT / "level02_raw.mp3",
        ROOT / "commands level 2.mp3",
    ]
    for path in candidates:
        if path.exists():
            return path
    raise FileNotFoundError(
        "Could not find 'level02_raw.mp3' or 'commands level 2.mp3' in project root."
    )


def get_duration(path: Path) -> float:
    cmd = [
        "ffprobe",
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return float(res.stdout.strip())


def detect_segments(input_path: Path, noise_db: str = "-35dB", min_silence: float = 0.65):
    cmd = [
        "ffmpeg",
        "-i", str(input_path),
        "-af", f"silencedetect=noise={noise_db}:d={min_silence}",
        "-f", "null",
        "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    stderr = res.stderr

    starts = [float(m) for m in re.findall(r"silence_start:\s*([0-9.]+)", stderr)]
    ends = [float(m) for m in re.findall(r"silence_end:\s*([0-9.]+)", stderr)]
    total_dur = get_duration(input_path)

    silences = []
    for i, s in enumerate(starts):
        e = ends[i] if i < len(ends) else total_dur
        silences.append((s, e))

    segments = []
    cursor = 0.0
    for s, e in silences:
        if s - cursor > 0.25:
            segments.append((max(0.0, cursor - 0.04), min(total_dur, s + 0.08)))
        cursor = e
    if total_dur - cursor > 0.25:
        segments.append((max(0.0, cursor - 0.04), total_dur))

    return segments


def process_clip(input_path: Path, start: float, end: float, out_path: Path) -> None:
    duration = max(0.2, end - start)
    filter_complex = (
        # 45ms filtered white-noise squelch burst at 1800Hz
        "anoisesrc=d=0.045:c=white:r=44100:a=0.35,"
        "bandpass=f=1800:width_type=h:w=900,"
        "afade=t=in:st=0:d=0.005,"
        "afade=t=out:st=0.015:d=0.030,"
        "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=mono[sq];"
        # Military radio bandpass + midrange boost + compression + loudness normalization
        f"[0:a]atrim=start={start:.3f}:duration={duration:.3f},asetpts=PTS-STARTPTS,"
        "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=mono,"
        "highpass=f=320,lowpass=f=2800,"
        "equalizer=f=1500:t=q:w=1.5:g=4.5,"
        "acompressor=threshold=-18dB:ratio=4:attack=5:release=50,"
        "dynaudnorm=f=150:g=13:p=0.92[vox];"
        "[sq][vox]concat=n=2:v=0:a=1[out]"
    )

    cmd = [
        "ffmpeg",
        "-y",
        "-i", str(input_path),
        "-filter_complex", filter_complex,
        "-map", "[out]",
        "-c:a", "libvorbis",
        "-q:a", "4",
        str(out_path),
    ]
    subprocess.run(cmd, capture_output=True, text=True, check=True)


def main() -> int:
    input_path = find_input_audio()
    print(f"Input audio: {input_path.name} ({get_duration(input_path):.2f}s)")

    # Primary silence detection per spec (-35dB, d=0.45s captures every sentence pause cleanly)
    raw_segments = detect_segments(input_path, "-35dB", 0.45)
    print(f"Detected {len(raw_segments)} speech phrase segments.")

    # Sentence counts per AWACS radio transmission in commands level 2.mp3 (total 17 phrases -> 7 clips)
    phrase_groups = [3, 3, 2, 3, 2, 2, 2]

    if len(raw_segments) == sum(phrase_groups):
        segments = []
        idx = 0
        for count in phrase_groups:
            group = raw_segments[idx : idx + count]
            segments.append((group[0][0], group[-1][1]))
            idx += count
        print(f"Grouped {len(raw_segments)} phrases into {EXPECTED_CLIPS} radio transmissions.")
    else:
        segments = detect_segments(input_path, "-35dB", 0.65)
        if len(segments) != EXPECTED_CLIPS:
            for min_d in (0.55, 0.75, 0.85, 0.95, 1.1):
                trial = detect_segments(input_path, "-35dB", min_d)
                if len(trial) == EXPECTED_CLIPS:
                    segments = trial
                    break

    if len(segments) != EXPECTED_CLIPS:
        print(f"ERROR: Expected {EXPECTED_CLIPS} segments, got {len(segments)}: {segments}")
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for idx, (start, end) in enumerate(segments, start=1):
        out_path = OUT_DIR / f"radio_{idx:02d}.ogg"
        process_clip(input_path, start, end, out_path)
        dur = get_duration(out_path)
        size_kb = out_path.stat().st_size / 1024.0
        print(f"  [OK] {out_path.name}  ({start:5.2f}s -> {end:5.2f}s | final={dur:4.2f}s | {size_kb:5.1f} KB)  {RADIO_LABELS[idx-1]}")

    print(f"\nAll {EXPECTED_CLIPS} Level 02 radio files generated in {OUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
