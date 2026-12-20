# Violin samples

Recorded solo violin notes used by `scripts/play-music-recorded.js`.

## Source and license

From VSCO 2 Community Edition by Versilian Studios, folder `Strings/Solo Violin/Arco Vib`
(sustained bowed notes with vibrato), forte ("f") dynamic:
https://github.com/sgossner/VSCO-2-CE

VSCO 2 Community Edition is released under CC0 1.0 Universal (public domain):
https://creativecommons.org/publicdomain/zero/1.0/

## Files

One file per recorded pitch: G3, A3, C4, E4, G4, A4, C5, E5, G5, A5, C6
(original names `LLVln_ArcoVib_<pitch>_f.wav`). Other pitches are played by
shifting the nearest sample by up to 2 semitones. Together they cover the
violin's first position range, G3 to B5.

## Processing

These files are made by `tools/prepare-violin-samples.py`, which downloads the
originals and processes them (run `python3 tools/prepare-violin-samples.py audio-samples/violin`
from the project folder; needs macOS for `afconvert`). Each original is:

1. Converted to mono, 16-bit, 44.1 kHz.
2. Trimmed to the first 5 seconds, with a 0.3 second fade-out at the end.
3. Adjusted to the same loudness (RMS of the steady part of the note).
4. Encoded as AAC (.m4a) at 96 kbps with macOS `afconvert`.

The tool also measures each recording's average tuning (in cents, vibrato
averaged out) and prints it; it is stored as `tuningCents` in
`scripts/play-music-recorded.js`, which corrects for it during playback.
