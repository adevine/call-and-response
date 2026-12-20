/*
 * transpose-music.js
 *
 * Transposes a Call and Response music snippet (the JSON format stored in
 * music-snippets/) into another key, keeping it within the violin's first
 * position range (G3 to B5).
 *
 * This is an ES module that exports a single function, transposeMusic.
 * Everything else in this file is private to it.
 *
 * Usage, from a <script type="module">:
 *     import { transposeMusic } from "./scripts/transpose-music.js";
 *     const transposed = transposeMusic(snippet, "Bb");   // null if it can't fit the range
 *
 * Notes are moved by a musical interval, not just a number of semitones, so
 * they are spelled correctly in the new key: e.g. from D major to Bb major an
 * F# (the 3rd) becomes a D, and a D# (a raised 1st) becomes a B natural (a
 * raised Bb). Chromatic notes in keys with many sharps or flats can need double
 * sharps or double flats (e.g. "F##4"), which the renderer and player support.
 */

// The note letters in order, and their semitones above C.
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ALTERATIONS = { "bb": -2, "b": -1, "": 0, "#": 1, "##": 2 };
const ACCIDENTALS = { "-2": "bb", "-1": "b", "0": "", "1": "#", "2": "##" };

// The violin's first position range, as MIDI note numbers.
const LOWEST_NOTE = 55;  // G3
const HIGHEST_NOTE = 83; // B5

// The octave the source key's tonic is measured from, and the octaves tried
// for the new key's tonic. Between them these cover moving up or down by up
// to about an octave.
const SOURCE_TONIC_OCTAVE = 4;
const TARGET_TONIC_OCTAVES = [3, 4, 5];

/*
 * Splits a pitch such as "F#4" into { letter: "F", alteration: 1, octave: 4 }.
 */
function parsePitch(pitch) {
    const match = /^([A-G])(##|#|bb|b)?(\d)$/.exec(pitch);
    if (!match) {
        throw new Error("Unrecognized pitch: " + pitch);
    }
    return { letter: match[1], alteration: ALTERATIONS[match[2] || ""], octave: Number(match[3]) };
}

/*
 * Splits a key tonic such as "Bb" or "F#" into { letter, alteration }.
 */
function parseTonic(tonic) {
    const match = /^([A-G])(#|b)?$/.exec(tonic);
    if (!match) {
        throw new Error("Unrecognized key: " + tonic);
    }
    return { letter: match[1], alteration: ALTERATIONS[match[2] || ""] };
}

// A note's position counting only letters (C0 is 0, D0 is 1, ... C1 is 7).
function letterPosition(note) {
    return note.octave * 7 + LETTERS.indexOf(note.letter);
}

// A note's MIDI number (middle C, C4, is 60).
function midiNumber(note) {
    return 12 * (note.octave + 1) + LETTER_SEMITONES[note.letter] + note.alteration;
}

/*
 * Moves a pitch up (or down, if negative) by a number of letters and a number
 * of semitones, e.g. 2 letters and 3 semitones turns "F#4" into "A4". Returns
 * null if the result would need more than a double sharp or flat.
 */
function movePitch(pitch, letters, semitones) {
    const note = parsePitch(pitch);
    const position = letterPosition(note) + letters;
    const moved = {
        letter: LETTERS[((position % 7) + 7) % 7],
        alteration: 0,
        octave: Math.floor(position / 7)
    };
    moved.alteration = midiNumber(note) + semitones - midiNumber(moved);
    if (Math.abs(moved.alteration) > 2) {
        return null;
    }
    return moved.letter + ACCIDENTALS[moved.alteration] + moved.octave;
}

/*
 * Returns a copy of the snippet transposed so that its key's tonic becomes
 * the given tonic (e.g. "Bb" or "F#"), keeping major or minor. Of the octaves
 * that keep every note between G3 and B5, it uses the smallest move (so a
 * snippet transposed to its own key is unchanged), and if two moves are the
 * same size, the one that keeps the notes nearest the middle of the range.
 * Returns null if no octave fits.
 */
export function transposeMusic(snippet, tonic) {
    const [sourceTonicName, mode] = snippet.key.trim().split(/\s+/);
    const sourceTonic = parseTonic(sourceTonicName);
    sourceTonic.octave = SOURCE_TONIC_OCTAVE;
    const targetTonic = parseTonic(tonic);

    const pitches = [];
    snippet.measures.forEach(function (measure) {
        measure.forEach(function (note) {
            if (note.p !== "rest") {
                pitches.push(note.p);
            }
        });
    });

    let best = null;
    TARGET_TONIC_OCTAVES.forEach(function (octave) {
        targetTonic.octave = octave;
        const letters = letterPosition(targetTonic) - letterPosition(sourceTonic);
        const semitones = midiNumber(targetTonic) - midiNumber(sourceTonic);

        // check every note can be spelled and fits the range
        const moved = pitches.map(function (pitch) {
            return movePitch(pitch, letters, semitones);
        });
        if (moved.includes(null)) {
            return;
        }
        const numbers = moved.map(function (pitch) {
            return midiNumber(parsePitch(pitch));
        });
        const lowest = Math.min(...numbers);
        const highest = Math.max(...numbers);
        if (lowest < LOWEST_NOTE || highest > HIGHEST_NOTE) {
            return;
        }

        const distanceFromMiddle = Math.abs((lowest + highest) / 2 - (LOWEST_NOTE + HIGHEST_NOTE) / 2);
        const isBetter = !best ||
            Math.abs(semitones) < Math.abs(best.semitones) ||
            (Math.abs(semitones) === Math.abs(best.semitones) && distanceFromMiddle < best.distanceFromMiddle);
        if (isBetter) {
            best = { letters: letters, semitones: semitones, distanceFromMiddle: distanceFromMiddle };
        }
    });

    if (!best) {
        return null;
    }
    return {
        key: tonic + " " + mode,
        chromatic: snippet.chromatic,
        timeSignature: snippet.timeSignature,
        measures: snippet.measures.map(function (measure) {
            return measure.map(function (note) {
                return {
                    p: note.p === "rest" ? "rest" : movePitch(note.p, best.letters, best.semitones),
                    d: note.d
                };
            });
        })
    };
}
