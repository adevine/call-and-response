// The snippet files, and the list of them in index.json. Run this after adding snippets. Doesn't need Chrome.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keySignatureOf, NOTE_LENGTHS, parsePitch, pitchesOf, RANGES, readSnippet, snippetFiles, snippetIndex } from './music.mjs';

const MEASURE_LENGTHS = { '4/4': 4, '3/4': 3, '6/8': 3 }; // in quarter notes

const snippets = snippetFiles.map(file => ({ file, snippet: readSnippet(file) }));

// Checks something for every snippet, and lists the files of those where it isn't true
const checkAll = (name, isOk, onlySnippets = snippets) => test(name, () =>
    assert.deepEqual(onlySnippets.filter(({ file, snippet }) => !isOk(snippet, file)).map(({ file }) => file), []));

// Whether a snippet has notes outside its key. A C# that leads straight into a D belongs to D minor.
function hasAccidentals(snippet) {
    const inKey = Object.fromEntries(keySignatureOf(snippet.key));
    const notes = snippet.measures.flat().map(({ p }) => p);
    return notes.some((pitch, i) => {
        if (pitch === 'rest') return false;
        const { letter, alteration, step } = parsePitch(pitch);
        const isLeadingTone = snippet.key === 'D minor' && letter === 'C' && alteration === 1
            && notes[i + 1]?.startsWith('D') && parsePitch(notes[i + 1]).step === step + 1 && parsePitch(notes[i + 1]).alteration === 0;
        return alteration !== (inKey[letter] ?? 0) && !isLeadingTone;
    });
}

// The sizes of the moves from each note to the next, in semitones
const moves = snippet => pitchesOf(snippet).map(pitch => parsePitch(pitch).midi)
    .map((midi, i, all) => Math.abs(midi - all[i - 1])).slice(1);

test('index.json lists every snippet file once, in order', () =>
    assert.deepEqual(snippetIndex.map(({ file }) => file), snippetFiles));

test('index.json describes the snippets correctly', () =>
    assert.deepEqual(snippetIndex, snippets.map(({ file, snippet }) => ({
        file,
        majorKey: snippet.key === 'D major',
        chromatic: snippet.chromatic,
        timeSignature: snippet.timeSignature,
        bars: snippet.measures.length
    }))));

test('there are snippets for every combination of settings', () => {
    const missing = [];
    for (const majorKey of [true, false]) {
        for (const chromatic of [true, false]) {
            for (const timeSignature of ['4/4', '3/4', '6/8']) {
                for (const bars of [1, 2]) {
                    const wanted = { majorKey, chromatic, timeSignature, bars };
                    if (!snippetIndex.some(entry => Object.entries(wanted).every(([name, value]) => entry[name] === value))) {
                        missing.push(wanted);
                    }
                }
            }
        }
    }
    assert.deepEqual(missing, []);
});

checkAll('the key is D major or D minor', ({ key }) => ['D major', 'D minor'].includes(key));
checkAll('the notes fill every measure exactly', ({ timeSignature, measures }) => measures.every(measure =>
    measure.reduce((sum, { d }) => sum + NOTE_LENGTHS[d], 0) === MEASURE_LENGTHS[timeSignature]));
checkAll('every note is in the violin\'s first position', snippet => pitchesOf(snippet).every(pitch =>
    parsePitch(pitch).midi >= parsePitch(RANGES.violin[0]).midi && parsePitch(pitch).midi <= parsePitch(RANGES.violin[1]).midi));
checkAll('"chromatic" is true if there are notes outside the key', snippet => snippet.chromatic === hasAccidentals(snippet));
checkAll('no snippet starts with a rest', ({ measures }) => measures[0][0].p !== 'rest');

test('no two snippets are the same', () => {
    const files = Map.groupBy(snippets, ({ snippet }) => JSON.stringify([snippet.key, snippet.timeSignature, snippet.measures]));
    assert.deepEqual([...files.values()].filter(({ length }) => length > 1), []);
});

// The rules of the snippet generator that are easiest to hear (see tools/README.md). The first 24 snippets are older.
const generated = snippets.filter(({ file }) => file >= '000025.json');

checkAll('generated: at most 17 semitones from lowest to highest note, to fit every key', snippet => {
    const midis = pitchesOf(snippet).map(pitch => parsePitch(pitch).midi);
    return Math.max(...midis) - Math.min(...midis) <= 17;
}, generated);
checkAll('generated: no rest at the end', ({ measures }) => measures.at(-1).at(-1).p !== 'rest', generated);
checkAll('generated: no leaps of a tritone or 7th', snippet => !moves(snippet).some(move => [6, 10, 11].includes(move)), generated);
checkAll('generated: at most 3 of the same note in a row', snippet =>
    !/0,0,0/.test(moves(snippet).join()), generated);
checkAll('generated: no measure exactly repeats the one before', ({ measures }) =>
    measures.every((measure, i) => JSON.stringify(measure) !== JSON.stringify(measures[i - 1])), generated);
