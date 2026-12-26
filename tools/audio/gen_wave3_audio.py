#!/usr/bin/env python3
"""
ElDorado 2.0 Wave 3 Audio Generator
===================================
Generates:
  1) 4 seamless-looping stereo planet ambient beds (`public/assets/audio/ambient/amb_*.mp3`)
     using pure-NumPy periodic/circular FFT DSP (zero boundary click) + scalar EBU R128
     loudness calibration + LAME MP3 encoding.
  2) 6 Fish Audio exploration reaction Chinese voice lines (`public/assets/audio/voice/*.mp3`)
     using the AD学姐 Ella voice preset + PR #67 radio/echo ffmpeg DSP + 2-pass loudnorm.

Spec source of truth: docs/v2.0-visual-juice-and-feel-spec.md (Section 4.2 & 4.3).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import wave
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
AMBIENT_DIR = REPO_ROOT / "public" / "assets" / "audio" / "ambient"
VOICE_DIR = REPO_ROOT / "public" / "assets" / "audio" / "voice"

FISH_API_URL = "https://api.fish.audio/v1/tts"
ELLA_REFERENCE_ID = "7f92f8afb8ec43bf81429cc1c9199cb1"  # ad学姐

AMBIENT_SR = 44100
AMBIENT_BITRATE = "64k"


# ---------------------------------------------------------------------------
# Tool discovery & ffmpeg / ffprobe helpers
# ---------------------------------------------------------------------------

def find_binary(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for base in (r"F:\G\ffmpeg\bin", r"C:\ffmpeg\bin"):
        cand = os.path.join(base, f"{name}.exe")
        if os.path.isfile(cand):
            return cand
    raise RuntimeError(f"{name} not found in PATH or standard locations")


def measure_lufs(ffmpeg_bin: str, audio_path: Path) -> float:
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-i",
        str(audio_path),
        "-af",
        "ebur128=framelog=quiet",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
    matches = re.findall(r"^\s*I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", proc.stderr, flags=re.MULTILINE)
    if not matches:
        raise RuntimeError(f"Could not parse LUFS for {audio_path}:\n{proc.stderr[-600:]}")
    return float(matches[-1])


def probe_audio(ffprobe_bin: str, audio_path: Path) -> dict:
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        "format=duration,bit_rate,size:stream=sample_rate,channels,codec_name",
        "-of",
        "json",
        str(audio_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=True)
    data = json.loads(proc.stdout)
    fmt = data["format"]
    stream = data["streams"][0]
    return {
        "duration_sec": round(float(fmt["duration"]), 2),
        "bitrate_kbps": int(round(float(fmt["bit_rate"]) / 1000.0)),
        "channels": int(stream["channels"]),
        "sample_rate_hz": int(stream["sample_rate"]),
        "size_bytes": int(fmt["size"]),
        "size_kb": round(int(fmt["size"]) / 1024.0, 1),
    }


def write_stereo_wav(path: Path, stereo: np.ndarray, sr: int = AMBIENT_SR) -> None:
    """Write float64 stereo array of shape (2, N) in [-1, 1] to 16-bit PCM WAV."""
    clipped = np.clip(stereo, -0.99, 0.99)
    interleaved = np.empty(clipped.shape[1] * 2, dtype=np.int16)
    interleaved[0::2] = np.round(clipped[0] * 32767.0).astype(np.int16)
    interleaved[1::2] = np.round(clipped[1] * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(interleaved.tobytes())


# ---------------------------------------------------------------------------
# Pure-NumPy circular / periodic DSP primitives (100% seamless loop guarantee)
# ---------------------------------------------------------------------------

def periodic_noise(rng: np.random.Generator, n: int, sr: int, slope_db_per_oct: float = -3.0,
                   f_low: float = 20.0, f_high: float = 16000.0) -> np.ndarray:
    """Generate mathematically periodic colored noise via inverse rFFT."""
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    spec = np.zeros_like(freqs, dtype=np.complex128)
    mask = (freqs >= f_low) & (freqs <= f_high)
    f_m = freqs[mask]
    # Power-law amplitude shaping (slope_db_per_oct: -3 pink, -6 brown, 0 white)
    amp = np.power(np.maximum(f_m, 1.0) / 1000.0, slope_db_per_oct / 6.0)
    # Smooth cosine roll-off at band edges
    lo_edge = np.clip((f_m - f_low) / max(f_low * 0.45, 10.0), 0.0, 1.0)
    hi_edge = np.clip((f_high - f_m) / max(f_high * 0.25, 100.0), 0.0, 1.0)
    amp *= np.sin(0.5 * math.pi * lo_edge) * np.sin(0.5 * math.pi * hi_edge)
    phases = rng.uniform(0.0, 2.0 * math.pi, size=f_m.shape)
    spec[mask] = amp * np.exp(1j * phases)
    sig = np.fft.irfft(spec, n=n)
    std = float(np.std(sig))
    return sig / (std + 1e-12)


def circular_eq(sig: np.ndarray, sr: int, gain_fn) -> np.ndarray:
    """Apply zero-phase periodic spectral EQ curve gain_fn(freqs_hz) -> linear gain."""
    n = sig.shape[-1]
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    gains = gain_fn(freqs)
    if sig.ndim == 1:
        return np.fft.irfft(np.fft.rfft(sig) * gains, n=n)
    out = np.empty_like(sig)
    for ch in range(sig.shape[0]):
        out[ch] = np.fft.irfft(np.fft.rfft(sig[ch]) * gains, n=n)
    return out


def bell_gain(freqs: np.ndarray, f0: float, q: float, gain_db: float) -> np.ndarray:
    """Smooth parametric bell curve in frequency domain."""
    f = np.maximum(freqs, 1.0)
    bw = np.log2(f / f0) * q
    db = gain_db * np.exp(-0.5 * (bw * 2.2) ** 2)
    return np.power(10.0, db / 20.0)


def smooth_hp(freqs: np.ndarray, fc: float, order: float = 2.0) -> np.ndarray:
    f = np.maximum(freqs, 1e-6)
    return 1.0 / np.sqrt(1.0 + np.power(fc / f, 2.0 * order))


def smooth_lp(freqs: np.ndarray, fc: float, order: float = 2.0) -> np.ndarray:
    f = np.maximum(freqs, 0.0)
    return 1.0 / np.sqrt(1.0 + np.power(f / fc, 2.0 * order))


def circular_reverb_stereo(stereo: np.ndarray, sr: int, rt60: float = 2.2,
                           wet: float = 0.35, damp_hz: float = 3200.0, seed: int = 101) -> np.ndarray:
    """Circular FFT stereo convolution reverb so reverb tails wrap seamlessly across the loop."""
    rng = np.random.default_rng(seed)
    n = stereo.shape[1]
    ir_len = min(n, int(rt60 * 1.4 * sr))
    t = np.arange(ir_len, dtype=np.float64) / sr
    decay = np.exp(-6.907755 * t / max(rt60, 0.2))  # -60dB at rt60
    # Smooth onset (12ms pre-swell)
    onset = np.clip(t / 0.015, 0.0, 1.0)
    env = decay * onset

    out = np.empty_like(stereo)
    for ch in range(2):
        ir = np.zeros(n, dtype=np.float64)
        noise = rng.standard_normal(ir_len) * env
        # Low-pass damp the reverb tail for warmth
        ir_f = np.fft.rfftfreq(ir_len, d=1.0 / sr)
        noise = np.fft.irfft(np.fft.rfft(noise) * smooth_lp(ir_f, damp_hz, 1.5), n=ir_len)
        noise /= (np.sqrt(np.sum(noise ** 2)) + 1e-12)
        ir[:ir_len] = noise
        # Cross-feed slight stereo diffusion
        src = 0.82 * stereo[ch] + 0.18 * stereo[1 - ch]
        conv = np.fft.irfft(np.fft.rfft(src) * np.fft.rfft(ir), n=n)
        out[ch] = (1.0 - wet) * stereo[ch] + wet * conv
    return out


def add_wrapped(buf: np.ndarray, start_idx: int, grain: np.ndarray) -> None:
    """Add a 1D grain into a 1D circular buffer with modulo wrap-around."""
    n = buf.shape[0]
    m = grain.shape[0]
    idx = (start_idx + np.arange(m)) % n
    np.add.at(buf, idx, grain)


def snap_freq(freq_hz: float, duration_sec: float) -> float:
    """Snap oscillator frequency to nearest integer cycle over duration_sec."""
    cycles = max(1, int(round(freq_hz * duration_sec)))
    return cycles / duration_sec


def periodic_lfo(t: np.ndarray, duration_sec: float, cycles: int, phase: float = 0.0) -> np.ndarray:
    return np.sin(2.0 * math.pi * (cycles / duration_sec) * t + phase)


# ---------------------------------------------------------------------------
# 4 Planet Ambient Bed Synthesizers (Section 4.2)
# ---------------------------------------------------------------------------

def synth_amb_campfire(sr: int = AMBIENT_SR) -> np.ndarray:
    """amb_campfire: 16.0s warm hearth wood crackle + soft pine camp night breeze."""
    dur = 16.0
    n = int(round(dur * sr))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(202601)

    # 1. Warm hearth flame convection bed (95 - 380 Hz gentle organic breathing)
    flame_l = periodic_noise(rng, n, sr, slope_db_per_oct=-5.5, f_low=92.0, f_high=440.0)
    flame_r = periodic_noise(rng, n, sr, slope_db_per_oct=-5.5, f_low=92.0, f_high=440.0)
    lfo_a = 0.65 + 0.22 * periodic_lfo(t, dur, 3, 0.2) + 0.13 * periodic_lfo(t, dur, 7, 1.4)
    lfo_b = 0.65 + 0.22 * periodic_lfo(t, dur, 3, 0.8) + 0.13 * periodic_lfo(t, dur, 5, 2.3)
    bed = np.vstack([
        (0.75 * flame_l + 0.25 * flame_r) * lfo_a,
        (0.25 * flame_l + 0.75 * flame_r) * lfo_b,
    ]) * 0.42

    # 2. Cozy night pine-forest breeze (220 - 1150 Hz airy bed)
    breeze_l = periodic_noise(rng, n, sr, slope_db_per_oct=-3.5, f_low=180.0, f_high=1400.0)
    breeze_r = periodic_noise(rng, n, sr, slope_db_per_oct=-3.5, f_low=180.0, f_high=1400.0)
    sw_l = 0.55 + 0.30 * periodic_lfo(t, dur, 1, 0.0) + 0.15 * periodic_lfo(t, dur, 2, 1.9)
    sw_r = 0.55 + 0.30 * periodic_lfo(t, dur, 1, 1.3) + 0.15 * periodic_lfo(t, dur, 2, 3.1)
    bed[0] += breeze_l * sw_l * 0.22
    bed[1] += breeze_r * sw_r * 0.22

    # 3. Soft continuous ember sizzle (2.8 - 6.8 kHz very delicate)
    sizzle_l = periodic_noise(rng, n, sr, slope_db_per_oct=-1.5, f_low=2600.0, f_high=7200.0)
    sizzle_r = periodic_noise(rng, n, sr, slope_db_per_oct=-1.5, f_low=2600.0, f_high=7200.0)
    sz_mod = 0.5 + 0.25 * periodic_lfo(t, dur, 4, 0.5) + 0.25 * periodic_lfo(t, dur, 9, 2.1)
    bed[0] += sizzle_l * sz_mod * 0.045
    bed[1] += sizzle_r * sz_mod * 0.045

    # 4. Organic wood crackles & ember pops wrapped circularly
    crackles = np.zeros((2, n), dtype=np.float64)
    # Mix of ~52 subtle tiny ticks and ~16 warmer wood snaps
    for i in range(72):
        start = int(rng.integers(0, n))
        is_snap = (i % 5 == 0)
        g_dur = rng.uniform(0.018, 0.048) if is_snap else rng.uniform(0.006, 0.018)
        m = int(g_dur * sr)
        gt = np.arange(m, dtype=np.float64) / sr
        attack = np.clip(gt / rng.uniform(0.0005, 0.0018), 0.0, 1.0)
        decay = np.exp(-gt / rng.uniform(0.004, 0.014 if is_snap else 0.006))
        env = attack * decay
        # Resonant wood body + crisp spark
        f_body = rng.uniform(520.0, 1150.0) if is_snap else rng.uniform(2200.0, 4800.0)
        f_hi = rng.uniform(3100.0, 6200.0)
        burst = (
            0.55 * np.sin(2.0 * math.pi * f_body * gt + rng.uniform(0, 6.28))
            + 0.35 * np.sin(2.0 * math.pi * f_hi * gt + rng.uniform(0, 6.28))
            + 0.50 * rng.standard_normal(m)
        ) * env
        # Band-limit grain softly
        gf = np.fft.rfftfreq(m, d=1.0 / sr)
        burst = np.fft.irfft(
            np.fft.rfft(burst) * smooth_hp(gf, 300.0, 1.5) * smooth_lp(gf, 6800.0, 2.0),
            n=m,
        )
        amp = rng.uniform(0.28, 0.62) if is_snap else rng.uniform(0.10, 0.28)
        pan = rng.uniform(-0.38, 0.38)
        g_l = math.sqrt(0.5 * (1.0 - pan)) * amp
        g_r = math.sqrt(0.5 * (1.0 + pan)) * amp
        add_wrapped(crackles[0], start, burst * g_l)
        add_wrapped(crackles[1], start, burst * g_r)

    # Light circular wood-camp ambience on crackles so they sit naturally in space
    crackles = circular_reverb_stereo(crackles, sr, rt60=0.45, wet=0.22, damp_hz=2800.0, seed=202602)
    mix = bed + crackles * 0.72

    # Spec EQ: HP 90Hz, -4dB voice pocket around 1.2-2.8kHz (centered ~1.9kHz), warm LP 8.2kHz
    mix = circular_eq(
        mix,
        sr,
        lambda f: (
            smooth_hp(f, 90.0, 2.5)
            * smooth_lp(f, 8200.0, 2.0)
            * bell_gain(f, 1900.0, 0.9, -4.2)
            * bell_gain(f, 220.0, 0.9, +2.0)
        ),
    )
    return mix


def synth_amb_desert_wind(sr: int = AMBIENT_SR) -> np.ndarray:
    """amb_desert_wind: 20.0s dry high-gravity desert wind + drifting fine sand friction."""
    dur = 20.0
    n = int(round(dur * sr))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(202603)

    # 1. Deep canyon wind body (85 - 420 Hz) with slow sweeping stereo gusts
    low_l = periodic_noise(rng, n, sr, slope_db_per_oct=-5.0, f_low=70.0, f_high=480.0)
    low_r = periodic_noise(rng, n, sr, slope_db_per_oct=-5.0, f_low=70.0, f_high=480.0)
    gust_l = (
        0.58
        + 0.24 * periodic_lfo(t, dur, 1, 0.3)
        + 0.14 * periodic_lfo(t, dur, 2, 2.1)
        + 0.08 * periodic_lfo(t, dur, 3, 4.4)
    )
    gust_r = (
        0.58
        + 0.24 * periodic_lfo(t, dur, 1, 1.1)
        + 0.14 * periodic_lfo(t, dur, 2, 2.9)
        + 0.08 * periodic_lfo(t, dur, 3, 5.0)
    )
    mix = np.vstack([
        (0.72 * low_l + 0.28 * low_r) * gust_l,
        (0.28 * low_l + 0.72 * low_r) * gust_r,
    ]) * 0.56

    # 2. Warm dune moan formant layers (two gentle overlapping bands, zero shrill whistle)
    mid_a_l = periodic_noise(rng, n, sr, slope_db_per_oct=-2.5, f_low=240.0, f_high=620.0)
    mid_a_r = periodic_noise(rng, n, sr, slope_db_per_oct=-2.5, f_low=240.0, f_high=620.0)
    mid_b_l = periodic_noise(rng, n, sr, slope_db_per_oct=-2.5, f_low=480.0, f_high=1050.0)
    mid_b_r = periodic_noise(rng, n, sr, slope_db_per_oct=-2.5, f_low=480.0, f_high=1050.0)

    blend_a = 0.50 + 0.40 * periodic_lfo(t, dur, 1, 0.8) + 0.10 * periodic_lfo(t, dur, 3, 0.2)
    blend_b = 0.45 + 0.38 * periodic_lfo(t, dur, 2, 3.6) + 0.12 * periodic_lfo(t, dur, 3, 1.9)
    mix[0] += (mid_a_l * blend_a * 0.28 + mid_b_l * blend_b * 0.14)
    mix[1] += (mid_a_r * blend_a * 0.28 + mid_b_r * blend_b * 0.14)

    # 3. Fine drifting sand grains rubbing sandstone pillars (2.2 - 5.6 kHz granular shimmer)
    sand_l = periodic_noise(rng, n, sr, slope_db_per_oct=-1.0, f_low=2100.0, f_high=5800.0)
    sand_r = periodic_noise(rng, n, sr, slope_db_per_oct=-1.0, f_low=2100.0, f_high=5800.0)
    # Sand gusts surge slightly ahead/with wind gusts
    sg_l = np.clip(0.32 + 0.34 * periodic_lfo(t, dur, 1, 0.5) + 0.22 * periodic_lfo(t, dur, 2, 2.3) + 0.12 * periodic_lfo(t, dur, 5, 0.7), 0.08, 1.0)
    sg_r = np.clip(0.32 + 0.34 * periodic_lfo(t, dur, 1, 1.4) + 0.22 * periodic_lfo(t, dur, 2, 3.1) + 0.12 * periodic_lfo(t, dur, 5, 2.2), 0.08, 1.0)
    mix[0] += sand_l * sg_l * 0.12
    mix[1] += sand_r * sg_r * 0.12

    # 4. Ultra-subtle ancient sandstone canyon resonance (buried deep for atmosphere)
    f1 = snap_freq(146.83, dur)  # D3
    f2 = snap_freq(220.00, dur)  # A3
    hum_env = 0.5 + 0.5 * periodic_lfo(t, dur, 1, 1.7)
    res_l = (0.65 * np.sin(2.0 * math.pi * f1 * t) + 0.35 * np.sin(2.0 * math.pi * f2 * t + 0.4)) * hum_env * 0.022
    res_r = (0.65 * np.sin(2.0 * math.pi * f1 * t + 0.5) + 0.35 * np.sin(2.0 * math.pi * f2 * t + 1.1)) * hum_env * 0.022
    mix[0] += res_l
    mix[1] += res_r

    mix = circular_reverb_stereo(mix, sr, rt60=1.2, wet=0.20, damp_hz=2600.0, seed=202604)

    # Spec EQ: smooth bandpass, carve vocal pocket at 1.5-2.6kHz, no piercing highs
    mix = circular_eq(
        mix,
        sr,
        lambda f: (
            smooth_hp(f, 65.0, 2.0)
            * smooth_lp(f, 6400.0, 2.2)
            * bell_gain(f, 1800.0, 0.9, -4.5)
            * bell_gain(f, 340.0, 0.8, +2.0)
        ),
    )
    return mix


def synth_amb_ice_cavern(sr: int = AMBIENT_SR) -> np.ndarray:
    """amb_ice_cavern: 20.0s ethereal hollow ice cavern breeze + crystalline shimmer + faint ice creaks."""
    dur = 20.0
    n = int(round(dur * sr))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(202605)

    # 1. Hollow vaulted ice-chamber air bed (140 - 2400 Hz shaped with gentle cavern modes)
    air_l = periodic_noise(rng, n, sr, slope_db_per_oct=-3.8, f_low=100.0, f_high=3200.0)
    air_r = periodic_noise(rng, n, sr, slope_db_per_oct=-3.8, f_low=100.0, f_high=3200.0)
    air = np.vstack([air_l, air_r])
    # Gentle modal peaks (wide Q, airy & mystical, never resonant-whistly)
    air = circular_eq(
        air,
        sr,
        lambda f: (
            bell_gain(f, 185.0, 2.2, +4.0)
            * bell_gain(f, 370.0, 2.4, +3.2)
            * bell_gain(f, 554.4, 2.5, +2.6)  # C#5-ish glacial overtone
            * bell_gain(f, 880.0, 2.4, +2.0)
        ),
    )
    br_l = 0.62 + 0.24 * periodic_lfo(t, dur, 1, 0.2) + 0.14 * periodic_lfo(t, dur, 2, 2.6)
    br_r = 0.62 + 0.24 * periodic_lfo(t, dur, 1, 1.5) + 0.14 * periodic_lfo(t, dur, 2, 4.1)
    mix = np.vstack([air[0] * br_l, air[1] * br_r]) * 0.42

    # 2. Crystalline aurora shimmer (pure harmonic overtones snapped to 1/20 Hz grid)
    # F# minor / A major ethereal ice glass harmonics (compatible with bgm_depth F# Dorian)
    shimmer_notes = [
        (739.99, 1, 0.0, -0.35, 0.020),   # F#5
        (1108.73, 2, 1.2, 0.35, 0.015),   # C#6
        (1318.51, 1, 2.7, -0.25, 0.013),  # E6
        (1661.22, 3, 0.8, 0.40, 0.009),   # G#6
        (2217.46, 2, 3.8, -0.30, 0.006),  # C#7
    ]
    shimmer = np.zeros((2, n), dtype=np.float64)
    for base_hz, lfo_cyc, ph, pan, amp in shimmer_notes:
        f_l = snap_freq(base_hz, dur)
        f_r = snap_freq(base_hz + 1.0 / dur, dur)  # gentle 1-cycle binaural shimmer
        env = 0.50 + 0.50 * periodic_lfo(t, dur, lfo_cyc, ph)
        env = env ** 1.6
        gl = math.sqrt(0.5 * (1.0 - pan)) * amp
        gr = math.sqrt(0.5 * (1.0 + pan)) * amp
        shimmer[0] += np.sin(2.0 * math.pi * f_l * t + ph) * env * gl
        shimmer[1] += np.sin(2.0 * math.pi * f_r * t + ph + 0.6) * env * gr

    # 3. Occasional distant glacial ice stress pings / subtle thermal creaks (wrapped circularly)
    events = np.zeros((2, n), dtype=np.float64)
    event_specs = [
        (2.4, 2480.0, 0.14, -0.45, 0.18),
        (6.8, 1860.0, 0.22, 0.38, 0.14),
        (11.3, 3120.0, 0.12, -0.22, 0.15),
        (14.9, 1480.0, 0.26, 0.48, 0.12),
        (18.1, 2790.0, 0.16, -0.35, 0.14),
    ]
    for ev_t, f0, ev_dur, pan, amp in event_specs:
        start = int(ev_t * sr)
        m = int(ev_dur * sr)
        gt = np.arange(m, dtype=np.float64) / sr
        env = np.clip(gt / 0.003, 0.0, 1.0) * np.exp(-gt / (ev_dur * 0.28))
        # Subtle downward crystalline pitch bend like shifting ice stress
        inst_f = f0 * (1.0 - 0.03 * (gt / ev_dur))
        phase_g = 2.0 * math.pi * np.cumsum(inst_f) / sr
        grain = (
            0.65 * np.sin(phase_g)
            + 0.25 * np.sin(phase_g * 1.503 + 0.7)
            + 0.15 * rng.standard_normal(m) * np.exp(-gt / 0.012)
        ) * env * amp
        gl = math.sqrt(0.5 * (1.0 - pan))
        gr = math.sqrt(0.5 * (1.0 + pan))
        add_wrapped(events[0], start, grain * gl)
        add_wrapped(events[1], start, grain * gr)

    # Lush circular cavern reverb on shimmer + ice pings so tails wrap invisibly
    wet_layer = circular_reverb_stereo(shimmer + events, sr, rt60=2.8, wet=0.62, damp_hz=4200.0, seed=202606)
    mix = mix + wet_layer

    # Spec EQ: clear and transparent, gentle mid voice carve, soft high roll-off
    mix = circular_eq(
        mix,
        sr,
        lambda f: (
            smooth_hp(f, 75.0, 2.0)
            * smooth_lp(f, 8800.0, 2.0)
            * bell_gain(f, 1750.0, 0.9, -3.5)
        ),
    )
    return mix


def synth_amb_core_hum(sr: int = AMBIENT_SR) -> np.ndarray:
    """amb_core_hum: 18.0s deep hollow planetary core resonant hum + distant ring overtones."""
    dur = 18.0
    n = int(round(dur * sr))
    t = np.arange(n, dtype=np.float64) / sr
    rng = np.random.default_rng(202607)

    # 1. Deep resonant gravitational hum (energy concentrated 55 - 180 Hz, exact integer cycles)
    partials = [
        # (target_hz, beat_cycles_over_dur, amp, lfo_cycles, phase)
        (55.00, 1, 0.42, 1, 0.0),    # A1 deep sub-core
        (82.41, 1, 0.30, 2, 1.1),    # E2 hollow fifth
        (110.00, 2, 0.26, 1, 2.3),   # A2 core body
        (164.81, 2, 0.14, 3, 0.7),   # E3 warm harmonic
        (220.00, 1, 0.065, 2, 3.4),  # A3 subtle ring halo
        (329.63, 2, 0.028, 3, 1.8),  # E4 distant ancient bell shimmer
        (440.00, 1, 0.014, 2, 4.9),  # A4 faint celestial glass
    ]
    drone = np.zeros((2, n), dtype=np.float64)
    for hz, beat_cyc, amp, lfo_cyc, ph in partials:
        f_l = snap_freq(hz, dur)
        f_r = f_l + beat_cyc / dur  # exact integer beat cycles across 18.0s!
        breath = 0.72 + 0.28 * periodic_lfo(t, dur, lfo_cyc, ph)
        drone[0] += np.sin(2.0 * math.pi * f_l * t + ph) * breath * amp
        drone[1] += np.sin(2.0 * math.pi * f_r * t + ph + 0.4) * breath * amp

    # 2. Subterranean gravity-well rumble texture (50 - 180 Hz dark brown noise)
    rumble_l = periodic_noise(rng, n, sr, slope_db_per_oct=-6.0, f_low=48.0, f_high=195.0)
    rumble_r = periodic_noise(rng, n, sr, slope_db_per_oct=-6.0, f_low=48.0, f_high=195.0)
    tide_l = 0.65 + 0.25 * periodic_lfo(t, dur, 1, 0.4) + 0.10 * periodic_lfo(t, dur, 3, 2.0)
    tide_r = 0.65 + 0.25 * periodic_lfo(t, dur, 1, 1.3) + 0.10 * periodic_lfo(t, dur, 3, 3.2)
    rumble = np.vstack([
        (0.75 * rumble_l + 0.25 * rumble_r) * tide_l,
        (0.25 * rumble_l + 0.75 * rumble_r) * tide_r,
    ]) * 0.32

    # 3. Very faint deep cavern space diffusion
    ring_halo = circular_reverb_stereo(drone, sr, rt60=2.6, wet=0.32, damp_hz=1200.0, seed=202608)
    mix = ring_halo + rumble

    # Spec EQ: focus warmth in 55-180Hz, keep mid-highs super clean so dialogue stays effortless
    mix = circular_eq(
        mix,
        sr,
        lambda f: (
            smooth_hp(f, 42.0, 2.5)
            * smooth_lp(f, 2200.0, 2.2)
            * bell_gain(f, 95.0, 0.85, +3.0)
            * bell_gain(f, 1200.0, 0.8, -6.0)
        ),
    )
    return mix


AMBIENT_SPECS = [
    {
        "id": "amb_campfire",
        "filename": "amb_campfire.mp3",
        "planet": "homeworld",
        "duration_sec": 16.0,
        "target_lufs": -23.5,
        "base_gain": 0.18,
        "max_bytes": 160 * 1024,
        "synth": synth_amb_campfire,
        "description": "壁炉星L1营地温暖木柴轻噼啪与夜风无缝环境底噪",
    },
    {
        "id": "amb_desert_wind",
        "filename": "amb_desert_wind.mp3",
        "planet": "hourglass",
        "duration_sec": 20.0,
        "target_lufs": -24.0,
        "base_gain": 0.16,
        "max_bytes": 190 * 1024,
        "synth": synth_amb_desert_wind,
        "description": "沙漏星高重力低沉风啸与细沙摩擦无缝环境底噪",
    },
    {
        "id": "amb_ice_cavern",
        "filename": "amb_ice_cavern.mp3",
        "planet": "comet",
        "duration_sec": 20.0,
        "target_lufs": -24.0,
        "base_gain": 0.15,
        "max_bytes": 190 * 1024,
        "synth": synth_amb_ice_cavern,
        "description": "冰彗星空灵冰窟微风、极光晶芒与远距冰层轻响无缝环境底噪",
    },
    {
        "id": "amb_core_hum",
        "filename": "amb_core_hum.mp3",
        "planet": "hollow",
        "duration_sec": 18.0,
        "target_lufs": -23.0,
        "base_gain": 0.20,
        "max_bytes": 180 * 1024,
        "synth": synth_amb_core_hum,
        "description": "全星L4-L5深地与碎空星奇点深邃地心引力低鸣无缝环境底噪",
    },
]


def generate_ambient_beds(ffmpeg_bin: str, ffprobe_bin: str) -> dict[str, dict]:
    AMBIENT_DIR.mkdir(parents=True, exist_ok=True)
    results: dict[str, dict] = {}

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        for spec in AMBIENT_SPECS:
            aid = spec["id"]
            print(f"[ambient] Synthesizing {aid} ({spec['duration_sec']}s)...", flush=True)
            stereo = spec["synth"](AMBIENT_SR)
            # Remove DC offset cleanly
            stereo = stereo - np.mean(stereo, axis=1, keepdims=True)
            # Pre-scale to comfortable headroom for initial LUFS measurement
            peak = float(np.max(np.abs(stereo)))
            if peak > 0:
                stereo = stereo * (0.25 / peak)

            raw_wav = td_path / f"{aid}_raw.wav"
            write_stereo_wav(raw_wav, stereo, AMBIENT_SR)
            measured = measure_lufs(ffmpeg_bin, raw_wav)

            # Exact scalar linear gain -> preserves 100% seamless loop boundary!
            gain_db = spec["target_lufs"] - measured
            gain_lin = 10.0 ** (gain_db / 20.0)
            scaled = stereo * gain_lin
            new_peak = float(np.max(np.abs(scaled)))
            if new_peak > 0.79:  # <= -2.0 dBFS safety ceiling
                scaled = np.tanh(scaled / 0.79) * 0.79

            # Verify loop boundary continuity (sample N-1 -> sample 0)
            seam_diff = float(np.max(np.abs(scaled[:, -1] - scaled[:, 0])))

            cal_wav = td_path / f"{aid}_cal.wav"
            write_stereo_wav(cal_wav, scaled, AMBIENT_SR)

            out_mp3 = AMBIENT_DIR / spec["filename"]
            cmd = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(cal_wav),
                "-c:a",
                "libmp3lame",
                "-b:a",
                AMBIENT_BITRATE,
                "-ar",
                str(AMBIENT_SR),
                "-ac",
                "2",
                str(out_mp3),
            ]
            subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

            final_lufs = measure_lufs(ffmpeg_bin, out_mp3)
            info = probe_audio(ffprobe_bin, out_mp3)
            assert info["size_bytes"] <= spec["max_bytes"], (
                f"{aid} size {info['size_bytes']} B exceeds {spec['max_bytes']} B budget"
            )
            print(
                f"  -> {out_mp3.name}: {info['duration_sec']}s, {info['bitrate_kbps']}kbps, "
                f"{info['size_kb']} KiB, {final_lufs:.1f} LUFS, seam_diff={seam_diff:.5f}",
                flush=True,
            )
            results[aid] = {
                "path": f"/assets/audio/ambient/{spec['filename']}",
                "format": "mp3",
                "loop": True,
                "seamless": True,
                "planet": spec["planet"],
                "base_gain": spec["base_gain"],
                "loudness_lufs": round(final_lufs, 1),
                "duration_sec": info["duration_sec"],
                "bitrate_kbps": info["bitrate_kbps"],
                "channels": info["channels"],
                "sample_rate_hz": info["sample_rate_hz"],
                "size_bytes": info["size_bytes"],
                "size_kb": info["size_kb"],
                "pipeline": "python-dsp:numpy-circular-fft-ambient",
                "description": spec["description"],
            }
    return results


# ---------------------------------------------------------------------------
# 6 Fish Audio Reaction Voice Lines (Section 4.3)
# ---------------------------------------------------------------------------

VOICE_SPECS = [
    {
        "id": "ella_react_abyss",
        "filename": "ella_react_abyss.mp3",
        "speaker": "radio",
        "effect": "phone",
        "target_lufs": -19.5,
        "tts_text": "[soft] 信号开始发抖了……下面真静啊，手头亮着灯，别丢了方向。",
        "transcript": "信号开始发抖了……下面真静啊，手头亮着灯，别丢了方向。",
        "description": "跨循环首次下潜深地暗层时的艾拉无线电关切反应",
    },
    {
        "id": "radio_react_overcharge",
        "filename": "radio_react_overcharge.mp3",
        "speaker": "radio",
        "effect": "phone",
        "target_lufs": -19.0,
        "tts_text": "[excited] 表盘全跳红了！那股劲正往你身上涌——趁它还没散，快往石门那边冲！",
        "transcript": "表盘全跳红了！那股劲正往你身上涌——趁它还没散，快往石门那边冲！",
        "description": "星核过载穿心充能时的艾拉无线电冲刺提示反应",
    },
    {
        "id": "ella_react_z_shortcut",
        "filename": "ella_react_z_shortcut.mp3",
        "speaker": "radio",
        "effect": "phone",
        "target_lufs": -19.5,
        "tts_text": "[happy] 嘿，岩壁后面居然还藏着暗道！看来这座老遗迹，比图上画的还要深。",
        "transcript": "嘿，岩壁后面居然还藏着暗道！看来这座老遗迹，比图上画的还要深。",
        "description": "首次穿过非教学跨切面暗道时的艾拉惊喜反应",
    },
    {
        "id": "radio_react_hazard_shift",
        "filename": "radio_react_hazard_shift.mp3",
        "speaker": "radio",
        "effect": "phone",
        "target_lufs": -19.5,
        "tts_text": "[nervous] 外头的天色不对了——沙瀑和冰壳都在动，这阵工夫可留不住多久。",
        "transcript": "外头的天色不对了——沙瀑和冰壳都在动，这阵工夫可留不住多久。",
        "description": "沙漏星流沙激涌或冰彗星近星点融冰窗的艾拉警觉提醒",
    },
    {
        "id": "echo_react_hollow_collapse",
        "filename": "echo_react_hollow_collapse.mp3",
        "speaker": "echo",
        "effect": "phone-distant",
        "target_lufs": -21.0,
        "tts_text": "[soft] 旧桥撑不住了……别回头，沿着裂口往下落，深处的风会托住你。",
        "transcript": "旧桥撑不住了……别回头，沿着裂口往下落，深处的风会托住你。",
        "description": "碎空星潮汐断桥临界时的先民莱拉空灵残音指引",
    },
    {
        "id": "ella_react_golden_resonance",
        "filename": "ella_react_golden_resonance.mp3",
        "speaker": "radio",
        "effect": "phone",
        "target_lufs": -19.5,
        "tts_text": "[soft] 四颗星的地心一起响起来了……连篝火边的风都在抖，[happy] 我们好像真的摸到门边了。",
        "transcript": "四颗星的地心一起响起来了……连篝火边的风都在抖，我们好像真的摸到门边了。",
        "description": "四扇星核共鸣锁全破封唤醒黄金共鸣态时的艾拉感叹",
    },
]


def call_fish_tts(text: str, api_key: str, model: str = "s3-pro-free",
                  temperature: float = 0.7, top_p: float = 0.7) -> tuple[bytes, str]:
    models_to_try = [model]
    for fb in ("s3-pro-free", "s2.1-pro-free", "s3-pro", "s2-pro"):
        if fb not in models_to_try:
            models_to_try.append(fb)

    last_err: Exception | None = None
    for m in models_to_try:
        payload = {
            "text": text,
            "reference_id": ELLA_REFERENCE_ID,
            "format": "mp3",
            "temperature": temperature,
            "top_p": top_p,
            "normalize": True,
        }
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            FISH_API_URL,
            data=data,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "model": m,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                return resp.read(), m
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "ignore")
            last_err = RuntimeError(f"Fish Audio HTTP {exc.code} (model={m}): {body}")
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"All Fish Audio models failed: {last_err}")


def process_voice_effect_and_loudnorm(
    ffmpeg_bin: str,
    raw_mp3: Path,
    out_mp3: Path,
    effect: str,
    target_lufs: float,
) -> float:
    """Apply PR #67 radio/echo filter chain + 2-pass loudnorm and encode 64kbps 24kHz mono MP3."""
    if effect == "phone-distant":
        # Exact PR #67 phone-distant filter chain (ancient echo / distant transmission)
        fx_chain = (
            "aformat=sample_rates=24000:channel_layouts=mono,"
            "aecho=0.8:0.7:28|52:0.22|0.12,"
            "highpass=f=320,lowpass=f=3300,"
            "equalizer=f=1350:t=q:w=1.1:g=3.5,"
            "acompressor=threshold=-20dB:ratio=4.5:attack=8:release=140:makeup=3,"
            "alimiter=limit=0.92"
        )
    elif effect == "phone":
        # Exact PR #67 clean radio filter chain
        fx_chain = (
            "aformat=sample_rates=24000:channel_layouts=mono,"
            "aecho=0.9:0.8:18:0.08,"
            "highpass=f=280,lowpass=f=3600,"
            "equalizer=f=1200:t=q:w=1.2:g=2.5,"
            "acompressor=threshold=-18dB:ratio=4:attack=8:release=120:makeup=2.5,"
            "alimiter=limit=0.92"
        )
    else:
        fx_chain = "aformat=sample_rates=24000:channel_layouts=mono,highpass=f=85,alimiter=limit=0.92"

    with tempfile.TemporaryDirectory() as td:
        fx_wav = Path(td) / "fx.wav"
        # Pass 1: apply radio/echo effect to clean WAV
        subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                str(raw_mp3),
                "-af",
                fx_chain,
                "-ar",
                "24000",
                "-ac",
                "1",
                str(fx_wav),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

        # Measure loudnorm stats for 2-pass linear normalization
        ln_probe = subprocess.run(
            [
                ffmpeg_bin,
                "-hide_banner",
                "-i",
                str(fx_wav),
                "-af",
                f"loudnorm=I={target_lufs}:TP=-1.5:LRA=9:print_format=json",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
        m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", ln_probe.stderr, flags=re.DOTALL)
        if m:
            stats = json.loads(m.group(0))
            ln_filter = (
                f"loudnorm=I={target_lufs}:TP=-1.5:LRA=9:"
                f"measured_I={stats['input_i']}:measured_LRA={stats['input_lra']}:"
                f"measured_TP={stats['input_tp']}:measured_thresh={stats['input_thresh']}:"
                f"offset={stats['target_offset']}:linear=true,"
                "aresample=24000,afade=t=in:st=0:d=0.012"
            )
        else:
            ln_filter = f"loudnorm=I={target_lufs}:TP=-1.5:LRA=9,aresample=24000,afade=t=in:st=0:d=0.012"

        # Pass 2: normalize and encode 64kbps 24kHz mono MP3 (matches PR #67 ~65kbps spec)
        subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                str(fx_wav),
                "-af",
                ln_filter,
                "-ar",
                "24000",
                "-ac",
                "1",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "64k",
                str(out_mp3),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

    return measure_lufs(ffmpeg_bin, out_mp3)


def generate_reaction_voices(ffmpeg_bin: str, ffprobe_bin: str, api_key: str, model: str) -> dict[str, dict]:
    VOICE_DIR.mkdir(parents=True, exist_ok=True)
    results: dict[str, dict] = {}

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        for spec in VOICE_SPECS:
            vid = spec["id"]
            print(f"[voice] Generating {vid} via Fish Audio (ad学姐, effect={spec['effect']})...", flush=True)
            raw_bytes, used_model = call_fish_tts(spec["tts_text"], api_key=api_key, model=model)
            raw_path = td_path / f"{vid}_raw.mp3"
            raw_path.write_bytes(raw_bytes)

            out_mp3 = VOICE_DIR / spec["filename"]
            final_lufs = process_voice_effect_and_loudnorm(
                ffmpeg_bin=ffmpeg_bin,
                raw_mp3=raw_path,
                out_mp3=out_mp3,
                effect=spec["effect"],
                target_lufs=spec["target_lufs"],
            )
            info = probe_audio(ffprobe_bin, out_mp3)
            print(
                f"  -> {out_mp3.name}: model={used_model}, {info['duration_sec']}s, "
                f"{info['bitrate_kbps']}kbps, {info['size_kb']} KiB, {final_lufs:.1f} LUFS",
                flush=True,
            )
            results[vid] = {
                "path": f"/assets/audio/voice/{spec['filename']}",
                "format": "mp3",
                "speaker": spec["speaker"],
                "voice_preset": "ad学姐",
                "effect": spec["effect"],
                "duration_sec": info["duration_sec"],
                "bitrate_kbps": info["bitrate_kbps"],
                "channels": info["channels"],
                "sample_rate_hz": info["sample_rate_hz"],
                "size_bytes": info["size_bytes"],
                "size_kb": info["size_kb"],
                "description": spec["description"],
                "transcript": spec["transcript"],
            }
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate ElDorado 2.0 Wave 3 ambient beds & reaction voices")
    parser.add_argument("--only", choices=["all", "ambient", "voice"], default="all")
    parser.add_argument("--model", default="s3-pro-free", help="Fish Audio model header")
    parser.add_argument("--api-key", default=os.environ.get("FISH_API_KEY", ""), help="Fish Audio API key (or set FISH_API_KEY)")
    parser.add_argument("--dump-json", help="Optional path to dump generated manifest fragments as JSON")
    args = parser.parse_args()

    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")

    out_payload: dict[str, dict] = {}
    if args.only in ("all", "ambient"):
        out_payload["ambient"] = generate_ambient_beds(ffmpeg_bin, ffprobe_bin)
    if args.only in ("all", "voice"):
        if not args.api_key:
            parser.error("Fish Audio API key required for voice generation: pass --api-key or set FISH_API_KEY")
        out_payload["voice"] = generate_reaction_voices(ffmpeg_bin, ffprobe_bin, args.api_key, args.model)

    if args.dump_json:
        Path(args.dump_json).write_text(json.dumps(out_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Wrote manifest metadata fragment to {args.dump_json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
