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
- index.html page built (styled like Violin Tuner): settings for instrument, key, accidentals, time signature, length, show music and tempo; New snippet and Play again buttons; notation shown under them
- scripts/transpose-music.js transposes snippets to any of 24 keys within first position (all 24 snippets fit every key)

### Done (2026-12-20)

- tools/generate-snippets.py snippet generator, and 100 generated snippets (000025 - 000124): D major, not chromatic, 4/4, 1 measure
- generator supports 2 measures (--bars 2), and 100 generated snippets (000125 - 000224): D major, not chromatic, 4/4, 2 measures
- generator supports accidentals (--chromatic), and 25 generated snippets (000225 - 000249): D major, chromatic, 4/4, 1 measure

### Done (2026-12-21)

- 25 generated snippets (000250 - 000274): D major, chromatic, 4/4, 2 measures
- render-music.js prints courtesy accidentals (in parentheses) after the barline
- generator supports 3/4 (--time 3/4), and 50 generated snippets (000275 - 000324): D major, not chromatic, 3/4, 1 measure
- 50 generated snippets (000325 - 000374): D major, not chromatic, 3/4, 2 measures (about 1 in 10 end on a held dotted half)
- 15 generated snippets (000375 - 000389): D major, chromatic, 3/4, 1 measure
- 15 generated snippets (000390 - 000404): D major, chromatic, 3/4, 2 measures
- Show Music? setting (No, Only first note, Yes), and Allow Accidentals? on the Key line, also on phones
- generator supports 6/8 (--time 6/8), and 40 generated snippets (000405 - 000444): D major, not chromatic, 6/8, 1 measure
- 40 generated snippets (000445 - 000484): D major, not chromatic, 6/8, 2 measures
- 12 generated snippets (000485 - 000496): D major, chromatic, 6/8, 1 measure
- 12 generated snippets (000497 - 000508): D major, chromatic, 6/8, 2 measures (the last group of the 2026-12-20 plan)
- doubled the generated 1 measure groups (seed 2): 000509 - 000608 4/4 (100), 000609 - 000633 4/4 chromatic (25), 000634 - 000683 3/4 (50), 000684 - 000698 3/4 chromatic (15), 000699 - 000738 6/8 (40), 000739 - 000750 6/8 chromatic (12)
- generator supports D minor (--minor), and 200 generated snippets (000751 - 000950): D minor, not chromatic, 4/4, 1 measure
- the other 11 minor groups (000951 - 001476), the same counts as major: 4/4 1 measure chromatic 50; 4/4 2 measures 100, chromatic 25; 3/4 1 measure 100, chromatic 30; 3/4 2 measures 50, chromatic 15; 6/8 1 measure 80, chromatic 24; 6/8 2 measures 40, chromatic 12
- viola and cello: transposeMusic moves snippets for each instrument, renderMusic draws alto and bass clef, and their buttons are enabled

### Next steps

- none planned: the user is happy with the snippet counts for now (2026-12-21). If more are wanted later: one group at a time, reviewing a sample of 20 before each full batch (small chromatic batches are generated directly and reviewed whole). The major 1 measure groups have been doubled once; doubling the 3/4 one again would lean leapier, as its stepwise shapes are partly used up.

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
- scripts/render-music.js exports renderMusic(snippet, options), which returns an <svg> element. With { firstNoteOnly: true } it draws only the clef, key signature, time signature and first note, with no barline. With { clef: "alto" } or "bass" it draws in that clef (default treble). The SVG has a viewBox (scales with CSS) and uses currentColor (follows the CSS color).
- Accidentals: VexFlow's Accidental.applyAccidentals, called once per measure. It skips accidentals covered by the key signature, shows one when a note differs from the key signature or from an earlier note on the same staff position (letter + octave) in that measure, and so resets at each barline.
- Courtesy accidentals (2026-12-21): after applyAccidentals, addCourtesyAccidentals() in render-music.js gives the first note on each staff position in a measure a cautionary accidental in parentheses (VexFlow setAsCautionary) when it shows none but the previous measure last had that position with a different accidental (e.g. C natural, barline, C# in D major shows (#)C#). A note showing no accidental is always the key signature's version, so no key signature lookup is needed.
- Transposition (later) happens on the snippet JSON before rendering, so the renderer only ever sees the final key and pitches.
- Audio playback: our own Web Audio code (no audio library), scheduling notes from the snippet durations at the chosen tempo. May be revisited later.
- Playback files in scripts/:
    - play-music.js: the only playback file pages import. Exports playMusic(snippet, tempo, instrument), returning { done (Promise), stop(), duration }. Instrument is "violin" (default), "viola" or "cello". It delegates to the recorded or synthesized version per instrument (currently violin = recorded, viola and cello = synthesized), so that choice changes only here.
    - play-music-recorded.js: plays recorded samples. INSTRUMENT_SAMPLES lists each instrument's sample files with a measured tuningCents correction; viola and cello are null (throws "No recorded samples for ... yet"). Each note uses the nearest sample, pitch-shifted. Samples download on the first playMusic call for an instrument (done waits for them) and are cached.
    - play-music-synthesized.js: synthesized sound (sawtooth wave, bow envelope, delayed vibrato, body-resonance filters).
    - play-music-common.js: shared code (snippet timing, pitch conversion, shared AudioContext, reverb, the playback object).
- Pitches play as written whatever the instrument: for viola or cello, the page transposes snippets for that instrument (transposeMusic) before passing them to playMusic or renderMusic.
- Recorded samples live in audio-samples/<instrument>/ as mono AAC .m4a files (encoded with macOS afconvert), with a README giving source, license and processing. Violin: VSCO 2 Community Edition solo violin, arco vibrato, f dynamic (CC0), 11 pitches G3 to C6, trimmed to 5 seconds. VSCO has no solo viola or cello (only sections), and the Univ. of Iowa samples were rejected (short notes, no vibrato, ff only, intonation drift).
- tools/ holds developer scripts that are not part of the site (excluded in _config.yml), e.g. tools/prepare-violin-samples.py, which downloads and processes the violin samples and prints their tuningCents table. They are run by hand, never as a build step.
- Tempo is beats per minute where the beat is a quarter note in 4/4 and 3/4 and a dotted quarter in 6/8.
- scripts/transpose-music.js exports transposeMusic(snippet, tonic, instrument) (e.g. "Bb", "viola"; instrument defaults to violin), keeping major or minor. It moves notes by interval (letters plus semitones), so spelling follows the new key (double sharps and flats possible in chromatic snippets). Of the octaves that keep every note in the instrument's range, it picks the smallest move (D stays unchanged on violin), with ties going to the most central range. Returns null if nothing fits; the page then skips that snippet.
- Viola and cello (agreed 2026-12-21): no extra files; the snippet files stay in D and are moved in code. For viola a snippet is first moved down a 5th, to G (the same left hand fingers on viola as D on violin), for cello down an octave and a 5th (G an octave lower, the same strings), and then transposed to the chosen key by the smallest move, as on violin. First position ranges: violin G3 to B5, viola C3 to E5, cello C2 to D4 (the violin's range an octave and a 5th lower would reach E4, but cello first position only reaches a 4th above each open string). Every snippet fits viola in every key; on cello 27 of the 17712 snippet and key combinations don't fit and are skipped. Viola music is drawn in alto clef and cello in bass clef (renderMusic's clef option). Both use the synthesized sound (no recorded samples). The instrument is a matching setting (a change picks the next snippet again, as a snippet may not fit cello), applies from the next New snippet, and Play again plays the current snippet with the instrument it was picked for.
- Keys offered: major C Db D Eb E F F# G Ab A Bb B, minor C C# D Eb E F F# G G# A Bb B.
- Defaults: violin, D major, accidentals not allowed, 4/4, 1 measure, show music No, 72 bpm. "Allow Accidentals?" No picks only snippets with chromatic false; Yes picks from all snippets (chromatic true or false), so accidentals are possible but not guaranteed.
- Page behavior: "New snippet" picks a random matching snippet (not the one just shown, unless it is the only match), transposes it, and plays it. "Show Music?" (2026-12-21) decides how much of its notation shows straight away: No hides it all behind a "Reveal music" button, so the user can try playing it back before checking; "Only first note" shows just the first note above that button; Yes shows it all with no button. "Allow Accidentals?" sits on the Key line (also in the phone layout, used below 720px, where each has its label above it, so the music isn't pushed down). "Play again" replays the current snippet at the current tempo and instrument. Changing settings only affects the next New snippet. While music plays, the button that started it becomes a red Stop button. No count-in.
- playMusic must be called synchronously inside the click (it resumes the AudioContext there, which Safari requires), so the page picks and downloads the next snippet ahead of time (prepareNextSnippet()) whenever the settings change and after each New snippet.
- Page settings are not saved (2026-12-19): the page starts at DEFAULTS on every load. If saving is added back, prefix localStorage names (e.g. "callAndResponse.key"), because the sister projects share the www.alexdevine.com origin and Violin Tuner already uses "instrument" and "key".
- The page script is an inline ES module in index.html, so controls use addEventListener rather than onclick attributes.
- Snippets are made by tools/generate-snippets.py (plain Python, run by hand), its docstring describes the rules. Rhythms come from beat-aligned cells with weights; melodies from weighted figures (scale runs, arpeggios, neighbors, leaps with a step back, repeated notes, turns, skips) moving in scale steps; a varied set is then picked from a large pool. Each new combination gets a 20-snippet sample, reviewed with scratch/review-snippets.html (git-ignored), before the full batch.
- Generator rules agreed so far: freer melodies (any ending note, leaps on any scale note) but no tritone or 7th leaps; a leap of a 5th or more steps back; at most 3 of the same note in a row; no back and forth wobbles longer than 4 notes; rests in about 1 in 5 snippets, never first or last (a rest may end measure 1 or start measure 2); about 1 in 6 rhythms fill the whole measure; in 2 measure snippets, measure 2 repeats measure 1's rhythm 30% of the time, and about 12% of snippets are sequences (measure 1's melody repeated a step or third up or down, no rests); no measure exactly repeats the one before; span at most 17 semitones (fits every key after transposing); no two snippets have the same notes and rhythm, and at most 2 share rhythm and melodic shape (the same moves in scale steps from a different starting note; agreed 2026-12-21, for snippets from 000275 on; the earlier ones each have their own shape). Allowing the second starting note raised the 3/4 step share from about 53% to 61%, as short melodies have few distinct stepwise shapes.
- 3/4 rhythm cells (agreed 2026-12-21): one beat: quarter, or two eighths; two beats (either first or last): half, dotted quarter + eighth, or eighth quarter eighth (rare); whole measure: quarter, dotted quarter, eighth (the dotted quarter crossing beat 3). Built from any beat cells, a beat plus a two-beat cell, a two-beat cell plus a beat, or a whole-measure cell. No one-note (dotted half) measures in 1 measure snippets; in 2 measure snippets, measure 2 is a held dotted half about 10% of the time (HELD_LAST_MEASURE_CHANCE). Left out for now: dotted quarter + dotted quarter (3 + 3, which sounds like 6/8) and long notes starting off the beat.
- 6/8 rhythm cells (agreed 2026-12-21): each beat (a dotted quarter) is quarter + eighth (weight 4), three eighths (3), dotted quarter (3) or eighth + quarter (1), and a measure is any two beats (BEAT_CELLS_6_8). Two dotted quarters is left out of 1 measure snippets (only two notes; ONE_MEASURE_EXCLUDED), but a rest can still leave a 1 measure snippet with two notes, which the user is fine with. In 2 measure snippets, two dotted quarters may fill one measure but not both (EVERY_MEASURE_EXCLUDED). Measure 2 can repeat measure 1's rhythm a little more often than in 3/4 (37% in a 100-snippet test, 30% in the batch of 40), as 6/8 has only 16 rhythms and some repeats come by chance. Left out for now: three quarters (2 + 2 + 2, sounds like 3/4), notes held across the middle of the measure, and sixteenths. Rests may be an eighth, quarter or dotted quarter (REST_DURATIONS by time signature); in 1 measure snippets a dotted quarter is always first or last, so dotted quarter rests only appear in 2 measures. As in 3/4, in 2 measure snippets measure 2 is a held dotted half about 10% of the time. VexFlow beams 6/8 eighths in threes.
- The bias toward stepwise motion (about 60% steps, 20% thirds, 13% larger leaps, 7% repeated notes over 100 one-measure snippets; about 66% steps for two measures) is intended: realistic and good for beginners. Judge the mix over 100 or more snippets, not a 20-snippet sample, which leans toward the most common figures.
- The variety picker measures rhythms (and rests) against their intended weights, not their share of the pool: rhythms with few notes have few distinct melodies, so they are rare in the pool and were being left out (the first 100 had no dotted halves). Sequences are measured the same way.
- The back and forth wobble rule is checked twice: on the melody in the key (check_melody) and again on the final notes with accidentals (check_pitches), as accidentals can make a wobble (A G A F# A became A G# A G# A).
- Accidental rules (agreed 2026-12-20): every chromatic note resolves by a half step to the next note (sharps up, flats and naturals down), with no rest between, and is never first or last, never longer than a quarter, and never next to another chromatic note. Kinds: passing (G G# A, C# C B) 45%, lower neighbor (A G# A) 35%, approach by another step or a leap (D C B, E G# A) 20%; no upper neighbors (A Bb A) and no chromatic runs for now. Spelling: sharps going up (D#, G#, A#, or F / C natural where a sharp would need E# or B#), flats or naturals going down (Eb, F, Ab, Bb, C). No augmented or diminished leaps. One measure snippets have 1 accidental (about 75%) or 2 (in 3/4 and 6/8 two rarely fit, so few or none have two, which the user is fine with, 2026-12-21); two measure snippets will have 1 to 3.
- Chromatic notes are weighted toward G# (CHROMATIC_NOTE_WEIGHTS): over 100 snippets about G# 30%, C 24%, D# 17%, A# 13%, F 8%, Bb 5%, Eb 2%, Ab 1%. Without weights F and C natural crowd out the rest, as each can resolve both up and down. The first accidental's kind and note are chosen before looking at the melody (melodies they don't fit are rejected), so the mix follows the weights; any further accidentals are chosen from what fits, weighted the same way, as requiring a chosen kind and note for every one almost never fits.
- Minor (agreed 2026-12-21): D natural minor (G3 to Bb5), with the same rhythms, figures and checks as major. In half the snippets (LEADING_TONE_CHANCE, kept at 50% by the user), every C that steps straight up to D (no rest between) is raised to C#, the leading tone, which counts as part of the key; not where the leap into it would be augmented or diminished (Bb C# is skipped) or after another C (no C C# D). Raisable C to D steps are uncommon (often Bb C D), so only about 6 to 8% of minor snippets have a C#, and even fewer chromatic ones (0 to 4%), as accidentals take up the notes around the C. Raised leading tones and the D they lead to are never turned into accidentals. Adding the leading tone to the variety picker was tried and dropped: it pulled plain minor down to the pool's share (about 3%). Minor accidentals follow the major rules, weighted G# 25, B natural 20, F# 20, Eb 15, D# 12, Ab 8; Db, Gb, Cb and C# are not used as accidentals.
- Longer melodies drift out of range, and the range rules reject leapy ones most (the first 2 measure draft was 74% steps). So figures are pulled back toward the starting note (PULL_TOWARD_START), and the picker balances each melody's motion (stepwise, mixed or leapy) against the melodies as first made, before rejection.
