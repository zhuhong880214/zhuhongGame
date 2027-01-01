#!/usr/bin/env python3
"""Prepare a seamless, loopable title-screen BGM from a licensed source MP3.

Source: "At Launch" by Kevin MacLeod (incompetech.com), CC BY 4.0.
See README.md section "音乐与素材署名" for full attribution and processing notes.

Usage:
    python3 scripts/prepare-menu-bgm.py <source.mp3> [output.mp3]

Requires ffmpeg / ffprobe on PATH (no Python packages, no npm dependencies).
"""

from __future__ import annotations

import math
import struct
import subprocess
import sys
from pathlib import Path

SAMPLE_RATE = 44100
CHANNELS = 2
BPM = 102.0
BEAT_SEC = 60.0 / BPM
BAR_SEC = BEAT_SEC * 4.0
START_BAR = 3          # 7.0588 s — quiet pickup before the brass entrance
LOOP_BARS = 27         # 63.5294 s — main theme + B section, ends on a quiet bar
CROSSFADE_SEC = 2.0    # wrap-around equal-power crossfade at loop boundary
MICROFADE_SEC = 0.025  # absorbs MP3 encoder padding in HTMLAudioElement.loop
TARGET_PEAK_DBFS = -0.85
BITRATE = "128k"
MAX_BYTES = 1_500_000


def decode_pcm(path: Path) -> list[float]:
    cmd = [
        "ffmpeg", "-v", "error", "-i", str(path), "-vn",
        "-ac", str(CHANNELS), "-ar", str(SAMPLE_RATE),
        "-f", "f32le", "-acodec", "pcm_f32le", "-",
    ]
    raw = subprocess.check_output(cmd)
    return list(struct.unpack("<%df" % (len(raw) // 4), raw))


def encode_mp3(samples: list[float], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "f32le", "-ar", str(SAMPLE_RATE), "-ac", str(CHANNELS), "-i", "-",
        "-c:a", "libmp3lame", "-b:a", BITRATE,
        "-ar", str(SAMPLE_RATE), "-ac", str(CHANNELS),
        "-id3v2_version", "0", "-write_xing", "1",
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    proc.stdin.write(struct.pack("<%df" % len(samples), *samples))
    proc.stdin.close()
    if proc.wait() != 0:
        raise RuntimeError("ffmpeg MP3 encoding failed")


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: prepare-menu-bgm.py <source.mp3> [output.mp3]")
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("public/audio/menu-bgm.mp3")

    pcm = decode_pcm(src)
    frames = len(pcm) // CHANNELS

    start_s = START_BAR * BAR_SEC
    loop_s = LOOP_BARS * BAR_SEC
    fade_s = CROSSFADE_SEC
    s0 = round(start_s * SAMPLE_RATE)
    length = round(loop_s * SAMPLE_RATE)
    overlap = round(fade_s * SAMPLE_RATE)
    micro = round(MICROFADE_SEC * SAMPLE_RATE)
    if (s0 + length + overlap) * CHANNELS > len(pcm):
        raise RuntimeError("Source audio is shorter than the requested loop window")

    a = pcm[s0 * CHANNELS:(s0 + length) * CHANNELS]
    b = pcm[(s0 + length) * CHANNELS:(s0 + length + overlap) * CHANNELS]
    out_samples = [0.0] * len(a)

    # Wrap-around equal-power crossfade: output[0] continues from A's tail,
    # and output[0..overlap] blends the continuation into A's head.
    for i in range(overlap):
        theta = (i / overlap) * (math.pi / 2.0)
        wa = math.sin(theta)
        wb = math.cos(theta)
        base = i * CHANNELS
        for c in range(CHANNELS):
            out_samples[base + c] = a[base + c] * wa + b[base + c] * wb
    out_samples[overlap * CHANNELS:] = a[overlap * CHANNELS:]

    # Micro-fades at the absolute boundaries so MP3 padding cannot click.
    for i in range(micro):
        g = i / micro
        base = i * CHANNELS
        tail = len(out_samples) - (i + 1) * CHANNELS
        for c in range(CHANNELS):
            out_samples[base + c] *= g
            out_samples[tail + c] *= g

    peak = max(abs(x) for x in out_samples)
    gain = (10.0 ** (TARGET_PEAK_DBFS / 20.0)) / peak
    out_samples = [x * gain for x in out_samples]

    encode_mp3(out_samples, out)
    size = out.stat().st_size
    if size > MAX_BYTES:
        raise RuntimeError(f"Output too large: {size} bytes > {MAX_BYTES}")
    print(
        f"start={start_s:.4f}s loop_len={loop_s:.4f}s crossfade={fade_s:.2f}s "
        f"microfade={MICROFADE_SEC:.3f}s peak={TARGET_PEAK_DBFS:.2f}dBFS "
        f"size={size} bytes -> {out}"
    )


if __name__ == "__main__":
    main()
