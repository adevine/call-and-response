# Call and Response - how things work, and why

Decisions that aren't obvious from the code, by feature. The ground rules are in [CLAUDE.md](CLAUDE.md), the rules for generating snippets are in [tools/README.md](tools/README.md), and the history is in git. Keep this up to date when a decision changes, but don't describe what the code already makes clear.

## Snippet files

- The format is our own plain JSON, not MusicXML or ABC. All snippets are directly in `music-snippets`, as 000001.json, 000002.json, etc.
- Fields of a snippet:
    - `key`: "D major" or "D minor". All snippets are written in D, and the app transposes them.
    - `chromatic`: true if it has notes outside the key.
    - `timeSignature`: "4/4", "3/4" or "6/8", the only ones supported for now.
    - `measures`: a list of measures, each a list of notes `{ "p": pitch, "d": duration }`.
- A pitch is in scientific notation with # and b (e.g. "F#4", "Bb3"), or "rest". Snippets never start with a rest.
- A duration is "eighth", "quarter", "dotted-quarter", "half" or "dotted-half".
- Notes are within the violin's first position, G3 to B5.
- Minor snippets use natural minor. A C# that leads straight into a D counts as part of the key. Any other accidental makes the snippet chromatic.
- The tempo isn't in the file, as the user chooses it.
- index.json lists every snippet with what the page filters on: `file`, `majorKey`, `chromatic`, `timeSignature` and `bars`. A snippet that isn't listed there is never played.
- Snippets 000001 to 000024 are the first samples, one for each combination of settings. The rest were made by tools/generate-snippets.py.

## Transposing

- It's done on the snippet's JSON, before drawing or playing. So the notation and playback code only ever see the final key and pitches.
- Notes move by a musical interval, not just by semitones, so that the spelling follows the new key. Chromatic snippets can get double sharps and flats.
- Of the octaves that fit the instrument, the smallest move is used, so D stays unchanged on the violin.
- Viola and cello use the same snippet files as the violin. A snippet is first moved down a 5th for viola (to G, the same fingers as D on the violin), or an octave and a 5th for cello (the same strings), and then transposed to the chosen key.
- First position ranges: violin G3 to B5, viola C3 to E5, cello C2 to D4. The cello's stops a step short of the violin's equivalent, as first position on the cello only reaches a 4th above each open string.
- `transposeMusic` returns null if a snippet doesn't fit, and the page then skips it. Every snippet fits the violin and viola in every key. On the cello 27 of the 17712 combinations of snippet and key don't fit.

## Notation

- VexFlow (MIT license) draws the notation as SVG. It's in `lib` instead of on a CDN, so the page needs nothing from other sites. The version is pinned to 5.12.0, in the build with only the Bravura music font and the Academico text font.
- That build defines one global, `VexFlow`, so it's loaded with a plain script tag before our modules.
- VexFlow 5 draws music symbols as text in the Bravura font. So the page must wait for `document.fonts.ready` before drawing.
- `applyAccidentals` is called once per measure, so that accidentals reset at each barline.
- After an accidental, the same note in the next measure gets a courtesy accidental in parentheses, e.g. C natural, barline, (#)C# in D major. VexFlow doesn't do this by itself (see `addCourtesyAccidentals`).
- The drawing uses `currentColor` and has a viewBox, so its color and size come from the page's CSS.
- Viola music is drawn in alto clef, and cello music in bass clef.

## Playback

- It's our own Web Audio code, without an audio library.
- Pages only import play-music.js, which chooses the recorded or the synthesized sound for each instrument. So that choice can change in one place.
- `playMusic` must be called directly in the click, without waiting for anything first, as Safari only allows sound to start there. This is why the page picks and downloads the next snippet ahead of time (`prepareNextSnippet`).
- Pitches are played as written, whatever the instrument. The page transposes the snippet for the instrument first.
- The tempo is in beats per minute, where the beat is a quarter note in 4/4 and 3/4, but a dotted quarter in 6/8.
- `stop()` does nothing once the music has finished. The page calls it then to reset the button, and it used to cut off the room echo after the last note.

Sounds:

- The violin uses recorded notes, from VSCO 2 Community Edition (CC0). See audio-samples/violin/README.md for their source and processing. Each note is played from the nearest recording, shifted to the right pitch.
- The recordings aren't exactly in tune, so each has a measured correction, `tuningCents`. tools/prepare-violin-samples.py prints these.
- Viola and cello are synthesized, as VSCO only has viola and cello sections, not solo instruments. The University of Iowa's samples were rejected: short notes, no vibrato, only fortissimo, and the intonation drifts.

Silent mode on iPhones and iPads:

- They mute Web Audio in silent mode, so `startPlayback` in play-music-common.js tells Safari that playing sound is what the page is for, with `navigator.audioSession.type`.
- This can only be tested on a real iPhone. Close Safari completely first, as it can stay in a mode that isn't muted after another page used the microphone (e.g. Violin Tuner).

## The page and its settings

- Changing a setting only affects the next new snippet, except the tempo, which also applies to "Play again". "Play again" uses the instrument the snippet was picked for, so that the sound matches the notation.
- Accidentals are off by default. Turning them on picks from all snippets, with and without accidentals, so they are possible but not guaranteed.
- The music is hidden by default, behind a "Reveal music" button, so that the user can try playing it back before checking. "Only first note" shows where it starts.
- "New snippet" never picks the snippet just shown, unless it's the only match.
- The instrument is one of the settings that pick the next snippet again, as a snippet may not fit the cello.
- "Allow Accidentals?" is on the same line as the key, also on phones, so that the music isn't pushed down.
- While music plays, the button that started it is a red Stop button.
- There is no count-in.
- Settings are deliberately not saved. The page starts with `DEFAULTS` every time.
- The page's script is a module, so its functions can't be used in `onclick` attributes. Controls use `addEventListener` instead.
- Modules don't load from file://, so use a local web server (e.g. Live Server) to try the page.

## Installable app (PWA)

- Set up like violin-tuner and practice-roulette. The service worker is network first, so new pushes reach people straight away, with no version numbers to update. Saved copies are only used offline.
- Snippets are picked at random, so all of them are saved when the service worker is installed, not only the ones played. New ones are saved whenever index.json is fetched, so they need no change to service-worker.js.
- If one of the `FILES` can't be saved, the install fails and is tried again on the next visit. A snippet that can't be saved is skipped.
- The name under the icon is "Echo Practice". It's in both the manifest and index.html (`apple-mobile-web-app-title`), so change it in both.
- images/icon.svg is the source of the icon: two speech bubbles with the same three notes, the call and the response. The PNGs (512, 192 and, for iPhones and iPads, 180 pixels) are rendered from it with macOS Quick Look (`qlmanage -t -s <size>`). Re-render them if it changes. Keep the drawing within the central circle of radius 205, as some systems crop icons to a circle.
- iPhones and iPads don't offer to install the app. Users have to choose Share, then "Add to Home Screen".
