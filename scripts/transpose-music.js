/*
 * transpose-music.js
 *
 * Transposes a Call and Response music snippet (the JSON format stored in
 * music-snippets/) into another key, for the violin, viola or cello, keeping
 * it within that instrument's first position range.
 *
 * This is an ES module that exports a single function, transposeMusic.
 * Everything else in this file is private to it.
 *
 * Usage, from a <script type="module">:
 *     import { transposeMusic } from "./scripts/transpose-music.js";
 *     const transposed = transposeMusic(snippet, "Bb");   // null if it can't fit the range
 *     const forCello = transposeMusic(snippet, "Bb", "cello");
 *
 * Snippets are written in D for the violin. For the viola they are first moved
 * down a 5th, to G, which the viola plays with the same fingers as the violin
 * plays D (its strings are a 5th lower). For the cello they are moved down an
 * octave and a 5th, to G an octave lower, so the cello plays them on the same
 * strings. From there they are transposed to the chosen key, the same way for
 * every instrument.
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

// For each instrument: how far snippets are first moved from where they are
// written (in letters and semitones), and its first position range as MIDI
// note numbers. The viola's range is the violin's a 5th lower. The cello's is
// the violin's an octave and a 5th lower, except that it stops at D4 (4th
// finger on the A string), as first position on the cello reaches only a 4th
// above each open string, not a 5th.
const INSTRUMENTS = {
    violin: { letters: 0, semitones: 0, lowest: 55, highest: 83 },     // G3 to B5
    viola: { letters: -4, semitones: -7, lowest: 48, highest: 76 },    // C3 to E5
    cello: { letters: -11, semitones: -19, lowest: 36, highest: 62 }   // C2 to D4
};

// The octave of the tonic of the key snippets are written in (D4 for D major
// or minor). The new key's tonic is tried an octave below, in and above the
// (moved) written tonic's octave, which covers moving up or down by up to
// about an octave.
const SOURCE_TONIC_OCTAVE = 4;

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
 * the given tonic (e.g. "Bb" or "F#"), keeping major or minor, for the given
 * instrument ("violin", the default, "viola" or "cello"). The snippet is first
 * moved for the instrument (see INSTRUMENTS). Then, of the octaves that keep
 * every note within the instrument's range, it uses the smallest move from
 * there (so a violin snippet transposed to its own key is unchanged), and if
 * two moves are the same size, the one that keeps the notes nearest the middle
 * of the range. Returns null if no octave fits.
 */
export function transposeMusic(snippet, tonic, instrument) {
    const shift = INSTRUMENTS[instrument || "violin"];
    if (!shift) {
        throw new Error("Unknown instrument: " + instrument);
    }
    const [sourceTonicName, mode] = snippet.key.trim().split(/\s+/);
    const writtenTonic = parseTonic(sourceTonicName);
    writtenTonic.octave = SOURCE_TONIC_OCTAVE;
    // the tonic once moved for the instrument, e.g. G3 for the viola
    const sourceTonic = parsePitch(movePitch(
        writtenTonic.letter + ACCIDENTALS[writtenTonic.alteration] + writtenTonic.octave,
        shift.letters, shift.semitones));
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
    [sourceTonic.octave - 1, sourceTonic.octave, sourceTonic.octave + 1].forEach(function (octave) {
        targetTonic.octave = octave;
        // the move from the instrument's tonic to the new key's, then the whole
        // move from where the snippet is written
        const keySemitones = midiNumber(targetTonic) - midiNumber(sourceTonic);
        const letters = letterPosition(targetTonic) - letterPosition(writtenTonic);
        const semitones = midiNumber(targetTonic) - midiNumber(writtenTonic);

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
        if (lowest < shift.lowest || highest > shift.highest) {
            return;
        }

        const distanceFromMiddle = Math.abs((lowest + highest) / 2 - (shift.lowest + shift.highest) / 2);
        const isBetter = !best ||
            Math.abs(keySemitones) < Math.abs(best.keySemitones) ||
            (Math.abs(keySemitones) === Math.abs(best.keySemitones) && distanceFromMiddle < best.distanceFromMiddle);
        if (isBetter) {
            best = { letters: letters, semitones: semitones, keySemitones: keySemitones,
                     distanceFromMiddle: distanceFromMiddle };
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
