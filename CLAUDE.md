# Call and response is a music practice app that generates short music snippets - project guide for Claude

Call and Response is a static website, hosted on Github Pages, which provides a random set of of short music snippets (just one or two measures) that can be played by a user. The user can then attempt to play the music back in order to better train their ear.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/call-and-response.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/call-and-response.
- Since it's deployed through Github Pages, it only contains static page content. The static files should contain simple, easy-to-read HTML, basic Javascript (but as required for sound generation and processing) and CSS.
- The styling should match the appearance of its sister projects, for example the Practice Roulette project hosted at git@github.com:adevine/practice-roulette.git and deployed to https://www.alexdevine.com/practice-roulette/, and Violin Tuner hosted at git@github.com:adevine/violin-tuner.git.

## Principles

- Again, simple, static structure. HTML content is 4-spaced indented, with appropriate comments.
- No build step. Pushing to Github alone is enough to trigger a deploy. Always request confirmation before pushing.
- No new dependencies, frameworks or services without asking first.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.
- Folder names use dashes (e.g. music-snippets), never underscores.
- Styling is consistent with the Practice Roulette and Violin Tuner projects.

## Status

Track current updates and next steps here in this section.

### Done (2026-12-19)

- initial project skeleton created
- first 24 sample snippets created in music-snippets (one per combination of major/minor, chromatic, time signature and 1 or 2 bars)
- VexFlow 5.12.0 added to lib/, and scripts/render-music.js renders a snippet to SVG (tested on 5 snippets)
- scripts/play-music-synthesized.js plays a snippet with a synthesized violin, viola or cello sound
- both scripts converted to ES modules
- recorded violin playback (VSCO 2 CE samples in audio-samples/violin/), with play-music.js choosing recorded or synthesized sound per instrument

### Next steps

- build the page: load index.json, pick a snippet, play it and render notation
- generate more snippets (target 1000 - 2000)

### Decisions

- Snippet format: custom plain JSON (no MusicXML/ABC). All snippets live directly in music-snippets/ as 000001.json, 000002.json, etc.
- Snippet file fields: "key" ("D major" or "D minor"), "chromatic" (true/false), "timeSignature" (e.g. "4/4"), "measures" (array of measures, each an array of notes).
- Each note is { "p": pitch, "d": duration }. Pitch uses scientific notation with # and b (e.g. "F#4", "Bb3") or "rest". Duration is one of "eighth", "quarter", "dotted-quarter", "half", "dotted-half".
- music-snippets/index.json lists every snippet with its filter axes: "file", "majorKey", "chromatic", "timeSignature", "bars".
- All snippets are written in D major or D minor; transposing to other keys will happen in the app later.
- Supported time signatures for now: "4/4", "3/4", "6/8".
- Range is violin first position: G3 to B5.
- Minor snippets use natural minor. A C# that leads straight into a D counts as part of the key (not chromatic). Any other accidental makes the snippet chromatic.
- Rests are allowed.
- Tempo is not stored in snippets. The user will choose the tempo, default 72 bpm.
- Notation rendering: VexFlow (MIT), drawing SVG. Pinned to VexFlow 5.12.0, stored as lib/vexflow-5.12.0-bravura.js (the build with only the Bravura music font and Academico text font embedded), loaded with a plain script tag, not a CDN, so the site has no external runtime dependency. License files sit next to it in lib/.
- VexFlow 5 draws music symbols as SVG text in the Bravura font, so the page must wait for fonts (await document.fonts.ready) before the first render.
- Our scripts are ES modules, loaded with <script type="module"> and import, so nothing leaks into the global namespace. A module may export several things, but only what other files need: nothing meant to be private. VexFlow is the exception: its build defines one VexFlow global, so it is loaded with a plain script tag before the modules. Modules need http (Live Server locally, GitHub Pages when deployed), not file://.
- scripts/render-music.js exports renderMusic(snippet), which returns an <svg> element. The SVG has a viewBox (scales with CSS) and uses currentColor (follows the CSS color).
- Accidentals: VexFlow's Accidental.applyAccidentals, called once per measure. It skips accidentals covered by the key signature, shows one when a note differs from the key signature or from an earlier note on the same staff position (letter + octave) in that measure, and so resets at each barline.
- Transposition (later) happens on the snippet JSON before rendering, so the renderer only ever sees the final key and pitches.
- Audio playback: our own Web Audio code (no audio library), scheduling notes from the snippet durations at the chosen tempo. May be revisited later.
- Playback files in scripts/:
    - play-music.js: the only playback file pages import. Exports playMusic(snippet, tempo, instrument), returning { done (Promise), stop(), duration }. Instrument is "violin" (default), "viola" or "cello". It delegates to the recorded or synthesized version per instrument (currently violin = recorded, viola and cello = synthesized), so that choice changes only here.
    - play-music-recorded.js: plays recorded samples. INSTRUMENT_SAMPLES lists each instrument's sample files with a measured tuningCents correction; viola and cello are null (throws "No recorded samples for ... yet"). Each note uses the nearest sample, pitch-shifted. Samples download on the first playMusic call for an instrument (done waits for them) and are cached.
    - play-music-synthesized.js: synthesized sound (sawtooth wave, bow envelope, delayed vibrato, body-resonance filters).
    - play-music-common.js: shared code (snippet timing, pitch conversion, shared AudioContext, reverb, the playback object).
- Pitches play as written whatever the instrument: for viola or cello, the page will transpose snippets (e.g. an octave down for cello) before passing them to playMusic or renderMusic.
- Recorded samples live in audio-samples/<instrument>/ as mono AAC .m4a files (encoded with macOS afconvert), with a README giving source, license and processing. Violin: VSCO 2 Community Edition solo violin, arco vibrato, f dynamic (CC0), 11 pitches G3 to C6, trimmed to 5 seconds. VSCO has no solo viola or cello (only sections), and the Univ. of Iowa samples were rejected (short notes, no vibrato, ff only, intonation drift).
- tools/ holds developer scripts that are not part of the site (excluded in _config.yml), e.g. tools/prepare-violin-samples.py, which downloads and processes the violin samples and prints their tuningCents table. They are run by hand, never as a build step.
- Tempo is beats per minute where the beat is a quarter note in 4/4 and 3/4 and a dotted quarter in 6/8.
