// Moving snippets to other keys and instruments (transpose-music.js). Doesn't need Chrome.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transposeMusic } from '../scripts/transpose-music.js';
import { keySignatureOf, parsePitch, pitchAt, pitchesOf, RANGES, readSnippet, snippetFiles, TONICS } from './music.mjs';

// where the D4 of a snippet goes on each instrument, before moving it to another key
const STARTING_TONICS = { violin: 'D4', viola: 'G3', cello: 'G2' };

const snippets = snippetFiles.map(file => ({ file, snippet: readSnippet(file) }));
const midisOf = snippet => pitchesOf(snippet).map(pitch => parsePitch(pitch).midi);

// What's wrong with a transposed snippet, or null
function findProblem(snippet, transposed, tonic, instrument) {
    const [lowest, highest] = RANGES[instrument].map(pitch => parsePitch(pitch).midi);
    const start = parsePitch(STARTING_TONICS[instrument]).midi;
    const written = midisOf(snippet);

    // the moves to the new key, in any octave, that keep every note in first position: the smallest first, and if two are
    // the same size, the one nearest the middle
    const fits = [-24, -12, 0, 12, 24]
        .map(octaves => octaves + (parsePitch(tonic + '4').midi - start) % 12)
        .map(move => ({ move, midis: written.map(midi => midi - 62 + start + move) }))
        .filter(({ midis }) => Math.min(...midis) >= lowest && Math.max(...midis) <= highest)
        .map(({ move, midis }) => ({ move, midis, offCenter: Math.abs(Math.min(...midis) + Math.max(...midis) - lowest - highest) }))
        .sort((a, b) => Math.abs(a.move) - Math.abs(b.move) || a.offCenter - b.offCenter);

    if (!transposed) {
        return fits.length > 0 ? 'skipped, but it fits' : null;
    }
    if (fits.length === 0) return 'doesn\'t fit';
    const [mode] = snippet.key.split(' ').slice(1);
    if (transposed.key !== `${tonic} ${mode}`) return 'wrong key';
    if (String(midisOf(transposed)) !== String(fits[0].midis)) return 'not the best octave, or wrong notes';

    // every note has to move by the same number of letters as the D
    const pitches = pitchesOf(transposed).map(parsePitch);
    const letterMoves = new Set(pitchesOf(snippet).map((pitch, i) => pitches[i].step - parsePitch(pitch).step));
    const newTonic = letterMoves.size === 1 && pitchAt(parsePitch('D4').step + [...letterMoves][0], 0)[0];
    if (newTonic !== tonic[0]) return 'wrong spelling';

    const rhythm = ({ measures }) => JSON.stringify(measures.map(measure => measure.map(({ p, d }) => [p === 'rest', d])));
    if (rhythm(transposed) !== rhythm(snippet)) return 'the rhythm changed';
    if (transposed.timeSignature !== snippet.timeSignature || transposed.chromatic !== snippet.chromatic) return 'fields changed';
    return null;
}

for (const [instrument, expectedSkipped] of [['violin', 0], ['viola', 0], ['cello', 27]]) {
    test(`every snippet in every key on the ${instrument}`, async t => {
        const problems = [];
        let skipped = 0;
        for (const { file, snippet } of snippets) {
            for (const tonic of TONICS[snippet.key.split(' ')[1]]) {
                const transposed = transposeMusic(snippet, tonic, instrument);
                skipped += transposed ? 0 : 1;
                const problem = findProblem(snippet, transposed, tonic, instrument);
                if (problem) {
                    problems.push(`${file} in ${tonic}: ${problem}`);
                }
            }
        }
        await t.test('the notes, their spelling and the rhythm are right', () => assert.deepEqual(problems, []));
        // this can change when snippets are added, but should stay small. Then update it here and in CLAUDE-DECISIONS.md.
        await t.test('few snippets don\'t fit', () => assert.equal(skipped, expectedSkipped));
    });
}

test('snippets in D stay as they are on the violin', () =>
    assert.deepEqual(snippets.filter(({ snippet }) => JSON.stringify(transposeMusic(snippet, 'D')) !== JSON.stringify(snippet)), []));

test('snippets without accidentals only have notes of the new key', () => {
    const problems = [];
    // in minor there can also be a raised leading tone
    for (const { file, snippet } of snippets.filter(({ snippet }) => !snippet.chromatic && snippet.key === 'D major')) {
        for (const tonic of TONICS.major) {
            const inKey = Object.fromEntries(keySignatureOf(`${tonic} major`));
            const pitches = pitchesOf(transposeMusic(snippet, tonic)).map(parsePitch);
            if (!pitches.every(({ letter, alteration }) => alteration === (inKey[letter] ?? 0))) {
                problems.push(`${file} in ${tonic}`);
            }
        }
    }
    assert.deepEqual(problems, []);
});

test('double sharps and flats, rests, and unknown names', () => {
    const snippet = {
        key: 'D major', chromatic: true, timeSignature: '4/4',
        measures: [['D#4', 'rest', 'F4', 'A4'].map(p => ({ p, d: 'quarter' }))]
    };
    const notes = tonic => transposeMusic(snippet, tonic).measures[0].map(({ p }) => p);
    assert.deepEqual(notes('F#'), ['F##4', 'rest', 'A4', 'C#5']);
    assert.deepEqual(notes('Db'), ['D4', 'rest', 'Fb4', 'Ab4']);
    assert.throws(() => transposeMusic(snippet, 'H'), /Unrecognized key: H/);
    assert.throws(() => transposeMusic(snippet, 'D', 'banjo'), /Unknown instrument: banjo/);
});
