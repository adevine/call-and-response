// Shared code for the tests: the snippets, and the music theory needed to check them. This is deliberately worked out
// separately from the code in the scripts folder, so that a mistake there isn't repeated here.

import fs from 'node:fs';
import path from 'node:path';
import { REPO_FOLDER } from './helpers.mjs';

const SNIPPET_FOLDER = path.join(REPO_FOLDER, 'music-snippets');

const LETTERS = 'CDEFGAB';
const LETTER_SEMITONES = [0, 2, 4, 5, 7, 9, 11];

// the order in which sharps are added to a key signature. Flats are added in the opposite order.
const SHARPS_ORDER = 'FCGDAEB';

// the length of each duration, in quarter notes
export const NOTE_LENGTHS = { 'eighth': 0.5, 'quarter': 1, 'dotted-quarter': 1.5, 'half': 2, 'dotted-half': 3 };

// first position, lowest and highest note
export const RANGES = { violin: ['G3', 'B5'], viola: ['C3', 'E5'], cello: ['C2', 'D4'] };

export const TONICS = {
    major: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
    minor: ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']
};

// The entries in the list of snippets, and the file names in the folder
export const snippetIndex = JSON.parse(fs.readFileSync(path.join(SNIPPET_FOLDER, 'index.json'))).snippets;
export const snippetFiles = fs.readdirSync(SNIPPET_FOLDER).filter(name => name.endsWith('.json') && name !== 'index.json').sort();

export const readSnippet = file => JSON.parse(fs.readFileSync(path.join(SNIPPET_FOLDER, file)));

// Everything about a pitch, e.g. "F#4": its letter, its alteration in semitones (1 for a sharp), its step (counting only
// letters, so B3 and C4 are one apart) and its MIDI number (counting semitones, where A4 is 69)
export function parsePitch(pitch) {
    const [, letter, accidental, octave] = pitch.match(/^([A-G])(##|#|bb|b|)(\d)$/);
    const alteration = accidental.length * (accidental.startsWith('b') ? -1 : 1);
    const letterIndex = LETTERS.indexOf(letter);
    return {
        letter,
        alteration,
        step: 7 * octave + letterIndex,
        midi: 12 * (Number(octave) + 1) + LETTER_SEMITONES[letterIndex] + alteration
    };
}

// The pitch for a step and an alteration, e.g. "F#4"
export const pitchAt = (step, alteration) =>
    LETTERS[step % 7] + (alteration < 0 ? 'b' : '#').repeat(Math.abs(alteration)) + Math.floor(step / 7);

export const frequencyOf = pitch => 440 * 2 ** ((parsePitch(pitch).midi - 69) / 12);

// All notes of a snippet in one list, without the rests
export const pitchesOf = snippet => snippet.measures.flat().map(({ p }) => p).filter(pitch => pitch !== 'rest');

// The sharps (1) or flats (-1) in a key signature, in the order they are written, e.g. [['F', 1], ['C', 1]] for "D major"
export function keySignatureOf(key) {
    const [tonic, mode] = key.split(' ');
    const { letter, alteration } = parsePitch(tonic + '4');
    // C major has no sharps, and each step to the right in SHARPS_ORDER has one more
    const sharps = SHARPS_ORDER.indexOf(letter) - 1 + 7 * alteration - (mode === 'minor' ? 3 : 0);
    return sharps >= 0
        ? [...SHARPS_ORDER].slice(0, sharps).map(letter => [letter, 1])
        : [...SHARPS_ORDER].reverse().slice(0, -sharps).map(letter => [letter, -1]);
}

// When each note of a snippet should start and how long it takes, in seconds from the start of the music
export function noteTimes(snippet, tempo) {
    // in 6/8 the beat is a dotted quarter
    const quarterSeconds = 60 / tempo / (snippet.timeSignature === '6/8' ? 1.5 : 1);
    const notes = [];
    let time = 0;
    for (const { p, d } of snippet.measures.flat()) {
        const length = NOTE_LENGTHS[d] * quarterSeconds;
        if (p !== 'rest') {
            notes.push({ pitch: p, start: time, length });
        }
        time += length;
    }
    return { notes, duration: time };
}
