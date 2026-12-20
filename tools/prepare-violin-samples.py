"""Prepare the recorded violin samples used by scripts/play-music-recorded.js.

Downloads VSCO 2 Community Edition solo violin samples (CC0), then for each one:
  1. Converts it to mono, 16-bit, 44.1 kHz (with macOS afconvert).
  2. Checks the recording really is at its labeled pitch (not an octave off).
  3. Measures its average tuning in cents (vibrato averages out).
  4. Trims the silence before the note, keeps KEEP_SECONDS, fades out the end.
  5. Evens out loudness (same RMS for the steady part of every note).
  6. Encodes it as AAC <pitch>.m4a (with macOS afconvert).

Finally it prints the tuning table to paste into INSTRUMENT_SAMPLES in
scripts/play-music-recorded.js.

Requires macOS (for afconvert) and Python 3; no other packages.

Usage, from the project folder:
    python3 tools/prepare-violin-samples.py audio-samples/violin
"""
import math
import os
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import wave

# Source samples: VSCO 2 CE, Strings/Solo Violin/Arco Vib, forte dynamic.
SOURCE_URL = ("https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/"
              "Strings/Solo Violin/Arco Vib/LLVln_ArcoVib_{pitch}_f.wav")
PITCHES = ["G3", "A3", "C4", "E4", "G4", "A4", "C5", "E5", "G5", "A5", "C6"]

KEEP_SECONDS = 5.0      # length of each finished sample
FADE_SECONDS = 0.3      # fade-out at the end of each sample
TARGET_RMS_DB = -18.0   # loudness of the steady part of each note
AAC_BITRATE = 96000     # bits per second

SEMITONES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def frequency(pitch):
    """Frequency in Hz of a natural pitch such as "A4" (A4 = 440 Hz)."""
    midi = 12 * (int(pitch[-1]) + 1) + SEMITONES[pitch[0]]
    return 440 * 2 ** ((midi - 69) / 12)


def load(path):
    """Reads a mono 16-bit WAV file as a list of floats (-1 to 1)."""
    w = wave.open(path)
    n = w.getnframes()
    return [v / 32768 for v in struct.unpack("<%dh" % n, w.readframes(n))], w.getframerate()


def save(path, data, rate):
    """Writes a list of floats (-1 to 1) as a mono 16-bit WAV file."""
    w = wave.open(path, "wb")
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(struct.pack("<%dh" % len(data), *[int(max(-1, min(1, v)) * 32767) for v in data]))
    w.close()


def rms(x):
    return math.sqrt(sum(v * v for v in x) / len(x))


def correlation(x, start, lag, size):
    return sum(x[start + i] * x[start + i + lag] for i in range(size))


def window_period(x, start, period, size=1024):
    """Pitch period (in samples) near an expected period, by autocorrelation."""
    lo, hi = int(period * 0.85), int(period * 1.15) + 1
    c = {lag: correlation(x, start, lag, size) for lag in range(lo - 1, hi + 2)}
    best = max(range(lo, hi + 1), key=lambda k: c[k])
    a, b, d = c[best - 1], c[best], c[best + 1]
    shift = (a - d) / (2 * (a - 2 * b + d)) if (a - 2 * b + d) else 0
    return best + shift


def process(pitch, work_dir, out_dir):
    # Download and convert to mono 16-bit WAV.
    original = os.path.join(work_dir, pitch + "-original.wav")
    mono = os.path.join(work_dir, pitch + "-mono.wav")
    url = urllib.parse.quote(SOURCE_URL.format(pitch=pitch), safe=":/")
    urllib.request.urlretrieve(url, original)
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@44100", "-c", "1", original, mono], check=True)

    x, rate = load(mono)
    expected_period = rate / frequency(pitch)

    # Onset: first 5 ms block within 40 dB of the loudest block, backed off 10 ms.
    block = int(rate * 0.005)
    levels = [rms(x[i:i + block]) for i in range(0, len(x) - block, block)]
    loudest = max(levels)
    onset_block = next(i for i, v in enumerate(levels) if v > loudest * 0.01)
    onset = max(0, onset_block * block - int(rate * 0.01))

    # Octave check: a true period P correlates strongly at P but weakly at P/2.
    # If the note were an octave higher, P/2 would correlate about as well.
    probe = onset + int(rate * 0.5)
    at_period = correlation(x, probe, round(expected_period), 2048)
    at_half = correlation(x, probe, round(expected_period / 2), 2048)
    if at_half >= 0.7 * at_period:
        raise SystemExit("%s does not look like %s (octave error?)" % (url, pitch))

    # Average tuning over 0.3 to 3.0 s after the onset, every 50 ms.
    periods = [window_period(x, onset + int(rate * (0.3 + k * 0.05)), expected_period) for k in range(55)]
    cents = [1200 * math.log2(expected_period / p) for p in periods]
    tuning = sum(cents) / len(cents)

    # Trim, fade out, normalize (without clipping).
    clip = x[onset:onset + int(rate * KEEP_SECONDS)]
    fade = int(rate * FADE_SECONDS)
    for i in range(fade):
        clip[len(clip) - fade + i] *= 1 - i / fade
    steady = clip[int(rate * 0.3):int(rate * 2.0)]
    gain = 10 ** (TARGET_RMS_DB / 20) / rms(steady)
    peak = max(abs(v) for v in clip) * gain
    if peak > 0.98:
        gain *= 0.98 / peak
    clip = [v * gain for v in clip]

    # Encode as AAC.
    trimmed = os.path.join(work_dir, pitch + "-trimmed.wav")
    m4a = os.path.join(out_dir, pitch + ".m4a")
    save(trimmed, clip, rate)
    subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", str(AAC_BITRATE), trimmed, m4a], check=True)

    print("%-3s tuning %+5.1f cents, gain %.2f, %s (%d KB)"
          % (pitch, tuning, gain, m4a, os.path.getsize(m4a) // 1024))
    return tuning


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 tools/prepare-violin-samples.py <output folder>")
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)

    with tempfile.TemporaryDirectory() as work_dir:
        tunings = [(pitch, process(pitch, work_dir, out_dir)) for pitch in PITCHES]

    print("\nTuning table for INSTRUMENT_SAMPLES in scripts/play-music-recorded.js:")
    for pitch, tuning in tunings:
        print('            { pitch: "%s", file: "%s.m4a", tuningCents: %d },' % (pitch, pitch, round(tuning)))


main()
