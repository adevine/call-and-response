// The sound (the play-music scripts): makes the audio of whole snippets at once, and measures the pitch and time of every note

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pitchToMidi, snippetNotes } from '../scripts/play-music-common.js';
import { openBrowser } from './helpers.mjs';
import { frequencyOf, noteTimes, parsePitch, RANGES, readSnippet } from './music.mjs';

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// Every note an instrument can play in first position, as one long snippet
function allNotes(instrument) {
    const [lowest, highest] = RANGES[instrument].map(pitch => parsePitch(pitch).midi);
    const pitches = [];
    for (let midi = lowest; midi <= highest; midi++) {
        pitches.push(NAMES[midi % 12] + (Math.floor(midi / 12) - 1));
    }
    return { key: 'D major', chromatic: true, timeSignature: '4/4', measures: [pitches.map(p => ({ p, d: 'quarter' }))] };
}

// Plays a snippet into memory, which is much faster than real time, and measures it
async function measure(page, snippet, tempo, instrument) {
    const { notes, duration } = noteTimes(snippet, tempo);
    const expected = notes.map(note => ({ ...note, frequency: frequencyOf(note.pitch) }));
    await page.goTo('/blank'); // the scripts keep using the same audio context, so load them again
    const result = await page.run(measureInPage, snippet, tempo, instrument, expected, duration);
    return { ...result, cents: result.cents.map((cents, i) => [notes[i].pitch, cents]), expectedDuration: duration };
}

// Note this runs inside the page, not in Node
async function measureInPage(snippet, tempo, instrument, notes, duration) {
    const SAMPLE_RATE = 44100;
    const context = new OfflineAudioContext(2, Math.ceil((duration + 2) * SAMPLE_RATE), SAMPLE_RATE);
    context.resume = async () => {}; // only allowed later for this kind of audio context
    window.AudioContext = function () { return context; };
    // the notes are planned when the silent marker that shows the end of the music is made
    const isPlanned = new Promise(resolve => {
        const createConstantSource = context.createConstantSource.bind(context);
        context.createConstantSource = () => {
            setTimeout(resolve);
            return createConstantSource();
        };
    });

    const { playMusic } = await import('/scripts/play-music.js');
    const playback = playMusic(snippet, tempo, instrument);
    await Promise.race([isPlanned, playback.done]);
    const samples = (await context.startRendering()).getChannelData(0);
    await playback.done;
    const start = fakeSound.sounds[0].time;

    // finds the pitch near an expected frequency, by comparing the sound with itself a little later
    const pitchNear = (position, expected) => {
        const period = SAMPLE_RATE / expected;
        const size = Math.max(1024, Math.ceil(period * 3));
        const [shortest, longest] = [Math.floor(period * 0.85), Math.ceil(period * 1.15)];
        const similarity = {};
        let best = shortest;
        for (let shift = shortest - 1; shift <= longest + 1; shift++) {
            similarity[shift] = 0;
            for (let i = 0; i < size; i++) {
                similarity[shift] += samples[position + i] * samples[position + i + shift];
            }
            if (shift >= shortest && shift <= longest && similarity[shift] > similarity[best]) {
                best = shift;
            }
        }
        const [before, middle, after] = [similarity[best - 1], similarity[best], similarity[best + 1]];
        return SAMPLE_RATE / (best + (before - after) / (2 * (before - 2 * middle + after)));
    };
    // measured at several places in the note, as the vibrato makes the pitch go up and down
    const cents = notes.map(({ start: noteStart, length, frequency }) => {
        const errors = Array.from({ length: 9 }, (_, i) => {
            const position = Math.floor((start + noteStart + length * (0.25 + 0.5 * i / 8)) * SAMPLE_RATE);
            return 1200 * Math.log2(pitchNear(position, frequency) / frequency);
        });
        return Math.round(errors.reduce((a, b) => a + b) / errors.length);
    });
    return {
        cents,
        starts: fakeSound.sounds.map(({ time }) => time - start),
        duration: playback.duration,
        // how long after its planned start the first note is heard, in milliseconds
        delay: (samples.findIndex(sample => Math.abs(sample) > 0.02) / SAMPLE_RATE - start) * 1000,
        peak: samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
    };
}

for (const instrument of ['violin', 'viola', 'cello']) {
    test(`the sound of the ${instrument}`, async t => {
        const page = await openBrowser(t);
        const { cents, delay, peak } = await measure(page, allNotes(instrument), 72, instrument);
        await page.checkEqual('every note in first position is in tune', cents.filter(([, cents]) => !(Math.abs(cents) <= 15)), []);
        await page.check('it starts straight away', delay >= 0 && delay < 25, delay);
        await page.check('it\'s loud enough, but not too loud', peak > 0.1 && peak < 1, peak);
        await page.checkEqual('there are no errors in the page', page.errors, []);
    });
}

test('the rhythm and tempo', async t => {
    const page = await openBrowser(t);
    // the notes have to start at the right time, in every time signature
    for (const [timeSignature, tempo, measures, starts, duration] of [
        ['4/4', 60, [['A4 quarter', 'rest quarter', 'B4 dotted-quarter', 'A4 eighth'], ['D4 half', 'D5 half']], [0, 2, 3.5, 4, 6], 8],
        ['3/4', 120, [['A4 dotted-half'], ['B4 quarter', 'A4 half']], [0, 1.5, 2], 3],
        ['6/8', 60, [['A4 dotted-quarter', 'B4 eighth', 'A4 eighth', 'G4 eighth']], [0, 1, 4 / 3, 5 / 3], 2]
    ]) {
        const snippet = {
            key: 'D major', chromatic: false, timeSignature,
            measures: measures.map(measure => measure.map(note => ({ p: note.split(' ')[0], d: note.split(' ')[1] })))
        };
        const result = await measure(page, snippet, tempo, 'violin');
        const round = seconds => Number(seconds.toFixed(3));
        await page.checkEqual(`${timeSignature} at ${tempo} beats per minute`,
            [result.starts.map(round), round(result.duration)], [starts.map(round), duration]);
    }
});

test('playing and stopping', async t => {
    const page = await openBrowser(t);
    await page.open(); // clicking in the page lets it make sound
    await page.click('h1');
    const result = await page.run(async snippet => {
        const { playMusic } = await import('/scripts/play-music.js');
        const { playMusic: playRecorded } = await import('/scripts/play-music-recorded.js');
        const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
        const messageOf = play => { try { play(); } catch (error) { return error.message; } };
        const timeUntilDone = async (playback, stopAfter) => {
            const start = performance.now();
            if (stopAfter !== undefined) {
                await sleep(stopAfter);
                playback.stop();
            }
            await playback.done;
            return (performance.now() - start) / 1000;
        };
        const stoppedWhileLoading = await timeUntilDone(playMusic(snippet, 72, 'violin'), 0);
        await timeUntilDone(playMusic(snippet, 160, 'violin')); // waits for the recordings
        const complete = playMusic(snippet, 160, 'violin');
        return {
            stoppedWhileLoading,
            extraTime: await timeUntilDone(complete) - complete.duration,
            stoppedEarly: await timeUntilDone(playMusic(snippet, 40, 'violin'), 400),
            unknown: messageOf(() => playMusic(snippet, 72, 'banjo')),
            notRecorded: messageOf(() => playRecorded(snippet, 72, 'viola')),
            downloads: performance.getEntriesByType('resource').filter(({ name }) => name.includes('/audio-samples/')).length
        };
    }, readSnippet('000001.json'));
    await page.check('it can be stopped while the recordings are loading', result.stoppedWhileLoading < 0.2, result);
    await page.check('it\'s done when the music ends', result.extraTime > 0 && result.extraTime < 0.5, result);
    await page.check('it can be stopped early', result.stoppedEarly > 0.4 && result.stoppedEarly < 0.8, result);
    await page.checkEqual('an unknown instrument', result.unknown, 'Unknown instrument: banjo');
    await page.checkEqual('an instrument without recordings', result.notRecorded, 'No recorded samples for viola yet');
    await page.checkEqual('each recording is only downloaded once', result.downloads, 11);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('pitches and durations', () => {
    const midis = ['C4', 'A4', 'Bb3', 'F#5', 'F##4', 'Bbb4', 'Cb4', 'B#3'].map(pitchToMidi);
    assert.deepEqual(midis, [60, 69, 58, 78, 67, 69, 59, 60]);
    assert.throws(() => pitchToMidi('H4'), /Unrecognized pitch: H4/);
    const snippet = { timeSignature: '4/4', measures: [[{ p: 'A4', d: 'sixteenth' }]] };
    assert.throws(() => snippetNotes(snippet, 72), /Unrecognized duration: sixteenth/);
});
