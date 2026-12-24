// The settings, and whether the snippets follow them

import { test } from 'node:test';
import { transposeMusic } from '../scripts/transpose-music.js';
import { musicFromDrawing, readDrawing } from './drawing.mjs';
import { openBrowser } from './helpers.mjs';
import { frequencyOf, noteTimes, readSnippet, snippetIndex, TONICS } from './music.mjs';

// What the page shows for every setting: [instrument, key, accidentals, time signature, length, show music, tempo]
const shownSettings = page => page.run(() => {
    const selected = name => {
        const buttons = [...document.querySelectorAll(`.${name}-btn`)];
        const pressed = buttons.filter(button => button.ariaPressed === 'true');
        const colored = buttons.filter(button => button.classList.contains('selected'));
        return pressed.length === 1 && colored.length === 1 && pressed[0] === colored[0] ? pressed[0].dataset.value : 'unclear';
    };
    return [
        selected('instrument'), document.getElementById('keySelect').value, selected('chromatic'), selected('time'),
        selected('bars'), selected('show'), document.getElementById('tempoValue').textContent
    ];
});
const DEFAULTS = ['violin', 'D major', 'false', '4/4', '1', 'no', '72 bpm'];

test('changing the settings', async t => {
    const page = await openBrowser(t);
    await page.open();
    await page.checkEqual('the settings at first', await shownSettings(page), DEFAULTS);
    const keys = await page.run(() => [...document.getElementById('keySelect').options].map(({ value }) => value));
    await page.checkEqual('the keys', keys, [...TONICS.major.map(tonic => tonic + ' major'), ...TONICS.minor.map(tonic => tonic + ' minor')]);

    await page.set('instrument', 'cello');
    await page.choose('#keySelect', 'Bb minor');
    await page.set('chromatic', 'true');
    await page.set('time', '6/8');
    await page.set('bars', '2');
    await page.set('show', 'first');
    await page.choose('#tempoSlider', 100);
    await page.checkEqual('all of them can be changed', await shownSettings(page),
        ['cello', 'Bb minor', 'true', '6/8', '2', 'first', '100 bpm']);
    await page.open();
    await page.checkEqual('they aren\'t remembered', await shownSettings(page), DEFAULTS);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('the tempo', async t => {
    const page = await openBrowser(t);
    await page.open();
    const tempo = () => page.text('#tempoValue');
    await page.click('#tempoUpBtn');
    await page.click('#tempoUpBtn');
    await page.checkEqual('the + button', await tempo(), '74 bpm');
    await page.click('#tempoDownBtn');
    await page.checkEqual('the - button', await tempo(), '73 bpm');
    await page.choose('#tempoSlider', 160);
    await page.click('#tempoUpBtn');
    await page.checkEqual('the fastest', await tempo(), '160 bpm');
    await page.choose('#tempoSlider', 40);
    await page.click('#tempoDownBtn');
    await page.checkEqual('the slowest', await tempo(), '40 bpm');

    // the time between the first and last note, compared with what it should be
    const expectedTime = (file, tempo) => noteTimes(readSnippet(file), tempo).notes.at(-1).start;
    const actualTime = sounds => sounds.at(-1).time - sounds[0].time;
    const { file, sounds } = await page.newSnippet();
    await page.check('a new snippet uses it', Math.abs(actualTime(sounds) - expectedTime(file, 40)) < 0.001);
    await page.choose('#tempoSlider', 120);
    await page.run(() => { fakeSound.sounds = []; });
    await page.click('#againBtn');
    await page.waitFor(() => fakeSound.sounds.length > 0);
    await page.check('so does Play again', Math.abs(actualTime(await page.run(() => fakeSound.sounds)) - expectedTime(file, 120)) < 0.001);
});

test('the snippets match the settings', async t => {
    const page = await openBrowser(t);
    await page.open();
    for (const [key, time, bars] of [['D major', '4/4', 1], ['F# minor', '3/4', 2], ['Ab major', '6/8', 1], ['C minor', '4/4', 2]]) {
        await page.choose('#keySelect', key);
        await page.set('time', time);
        await page.set('bars', bars);
        const wrong = [];
        for (let i = 0; i < 6; i++) {
            const { file, key: shownKey } = await page.newSnippet();
            const entry = snippetIndex.find(entry => entry.file === file);
            const isRight = entry.majorKey === key.endsWith('major') && entry.timeSignature === time && entry.bars === bars
                && !entry.chromatic && shownKey === key.replace('#', '♯').replace('b ', '♭ ');
            if (!isRight) {
                wrong.push({ ...entry, shownKey });
            }
        }
        await page.checkEqual(`${key}, ${time}, ${bars} measure${bars > 1 ? 's' : ''}, no accidentals`, wrong, []);
    }

    await page.set('chromatic', 'true');
    const found = new Set();
    for (let i = 0; i < 60 && found.size < 2; i++) {
        const { file } = await page.newSnippet();
        found.add(snippetIndex.find(entry => entry.file === file).chromatic);
    }
    await page.checkEqual('allowing accidentals gives snippets with and without them', [...found].sort(), [false, true]);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('the instruments', async t => {
    const page = await openBrowser(t);
    await page.open();
    await page.run(readDrawing => { window.readDrawing = eval(`(${readDrawing})`); }, String(readDrawing));
    await page.choose('#keySelect', 'Eb major');
    for (const [instrument, clef] of [['violin', 'treble'], ['viola', 'alto'], ['cello', 'bass']]) {
        await page.set('instrument', instrument);
        const { file, sounds } = await page.newSnippet();
        const expected = transposeMusic(readSnippet(file), 'Eb', instrument);
        const drawn = musicFromDrawing(await page.run(() => readDrawing('#notationDrawing svg')));
        await page.checkEqual(`${instrument}: the right notes are shown`,
            [drawn.clef, drawn.measures.map(measure => measure.map(({ p, d }) => ({ p, d })))], [clef, expected.measures]);

        const { notes } = noteTimes(expected, 72);
        await page.checkEqual(`${instrument}: as many notes are played`, sounds.length, notes.length);
        // only the violin has recordings
        const frequencies = notes.map(({ pitch }) => instrument === 'violin' ? null : Math.round(frequencyOf(pitch)));
        await page.checkEqual(`${instrument}: they are the same notes`,
            sounds.map(({ frequency }) => frequency && Math.round(frequency)), frequencies);
    }

    // changing the instrument doesn't change the snippet that is shown
    await page.set('instrument', 'violin');
    await page.run(() => { fakeSound.sounds = []; });
    await page.click('#againBtn');
    await page.waitFor(() => fakeSound.sounds.length > 0);
    await page.check('Play again still uses the instrument of the snippet', await page.run(() => fakeSound.sounds[0].frequency !== null));
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('snippets that don\'t fit the cello are skipped', async t => {
    const page = await openBrowser(t);
    // a snippet that doesn't fit in some key
    const [entry, tonic] = snippetIndex.filter(({ majorKey }) => majorKey)
        .flatMap(entry => TONICS.major.map(tonic => [entry, tonic]))
        .find(([entry, tonic]) => !transposeMusic(readSnippet(entry.file), tonic, 'cello'));
    await page.open({ onlySnippets: [entry] });
    await page.set('chromatic', 'true');
    await page.set('time', entry.timeSignature);
    await page.set('bars', entry.bars);
    await page.choose('#keySelect', `${tonic} major`);
    await page.set('instrument', 'cello');
    await page.click('#newBtn');
    await page.checkEqual('on the cello', await page.text('#message'), 'Sorry, there are no snippets for these settings yet.');
    await page.set('instrument', 'violin');
    await page.checkEqual('but not on the violin', (await page.newSnippet()).file, entry.file);
});
