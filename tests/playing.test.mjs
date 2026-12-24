// The New snippet, Play again and Reveal music buttons

import { test } from 'node:test';
import { openBrowser, sleep } from './helpers.mjs';
import { snippetIndex } from './music.mjs';

const buttonTexts = async page => [await page.text('#newBtn'), await page.text('#againBtn')];
const isAgainDisabled = page => page.run(() => document.getElementById('againBtn').disabled);
const waitUntilStopped = page => page.waitFor(() => !document.querySelector('.playing'));

test('New snippet and Play again', async t => {
    const page = await openBrowser(t);
    await page.open();
    await page.choose('#tempoSlider', 160);
    await page.checkEqual('there is nothing to play again at first', await isAgainDisabled(page), true);
    await page.checkEqual('a hint is shown instead of music', await page.isShown('#placeholder'), true);

    await page.click('#newBtn');
    await page.checkEqual('New snippet becomes a stop button', await buttonTexts(page), ['Stop', 'Play again']);
    await page.waitFor(() => fakeSound.speakersLevel() > 0.01);
    await page.check('it plays music', true);
    await page.checkEqual('the hint is gone', await page.isShown('#placeholder'), false);
    await waitUntilStopped(page);
    await page.checkEqual('the button changes back when the music ends', await buttonTexts(page), ['New snippet', 'Play again']);
    await sleep(150);
    const echo = await page.run(() => fakeSound.speakersLevel());
    await page.check('the room echo isn\'t cut off', echo > 0.00001, echo);

    const firstSounds = await page.run(() => fakeSound.sounds);
    const caption = await page.text('#caption');
    await page.run(() => { fakeSound.sounds = []; });
    await page.click('#againBtn');
    await page.checkEqual('Play again becomes a stop button', await buttonTexts(page), ['New snippet', 'Stop']);
    await page.waitFor(() => fakeSound.sounds.length > 0);
    const secondSounds = await page.run(() => fakeSound.sounds);
    // (the times are calculated from different starting points, so they can differ by a rounding error)
    const isSameRhythm = secondSounds.length === firstSounds.length && secondSounds.every(({ time }, i) =>
        Math.abs((time - secondSounds[0].time) - (firstSounds[i].time - firstSounds[0].time)) < 0.0001);
    await page.check('it plays the same rhythm', isSameRhythm, { firstSounds, secondSounds });
    await page.checkEqual('it\'s still the same snippet', await page.text('#caption'), caption);

    await page.click('#newBtn');
    await page.checkEqual('New snippet can be clicked while music plays', await buttonTexts(page), ['Stop', 'Play again']);
    await page.click('#newBtn');
    await page.checkEqual('clicking Stop stops it', await buttonTexts(page), ['New snippet', 'Play again']);
    await sleep(2000);
    await page.checkEqual('it\'s silent then', await page.run(() => fakeSound.speakersLevel()), 0);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('before the page has loaded', async t => {
    const page = await openBrowser(t);
    await page.goTo('/blank');
    const areDisabled = await page.run(async () => {
        const html = await (await fetch('/index.html')).text();
        const page = new DOMParser().parseFromString(html, 'text/html'); // this doesn't run the page's script
        return ['newBtn', 'againBtn'].map(id => page.getElementById(id).disabled);
    });
    await page.checkEqual('the buttons can\'t be clicked yet', areDisabled, [true, true]);
});

test('Show Music?', async t => {
    const page = await openBrowser(t);
    await page.open();
    const shown = async () => ({
        firstNote: await page.isShown('#firstNote'), notation: await page.isShown('#notation'), button: await page.isShown('#revealBtn')
    });
    const all = { firstNote: false, notation: true, button: false };

    await page.newSnippet();
    await page.checkEqual('No: the music is hidden', await shown(), { firstNote: false, notation: false, button: true });
    await page.click('#revealBtn');
    await page.checkEqual('No: the Reveal music button shows it', await shown(), all);

    await page.set('show', 'first');
    await page.checkEqual('changing it doesn\'t hide the music that is shown', await shown(), all);
    await page.newSnippet();
    await page.checkEqual('Only first note: it\'s above the button', await shown(), { firstNote: true, notation: false, button: true });
    const notes = await page.run(() => ['#firstNote', '#notation'].map(id => document.querySelectorAll(id + ' .vf-stavenote').length));
    await page.check('Only first note: just one note is shown', notes[0] === 1 && notes[1] > 1, notes);
    await page.click('#revealBtn');
    await page.checkEqual('Only first note: the Reveal music button shows the rest', await shown(), all);

    await page.set('show', 'yes');
    await page.newSnippet();
    await page.checkEqual('Yes: all of it is shown', await shown(), all);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('which snippet is next', async t => {
    const page = await openBrowser(t);
    const [first, second] = snippetIndex;
    const twoMatches = [first, { ...first, file: '000025.json' }];

    await page.open({ onlySnippets: twoMatches });
    const files = [];
    for (let i = 0; i < 8; i++) {
        files.push((await page.newSnippet()).file);
    }
    await page.checkEqual('never the same one twice in a row', files.filter((file, i) => file === files[i - 1]), []);

    await page.open({ onlySnippets: [first] });
    files.length = 0;
    files.push((await page.newSnippet()).file, (await page.newSnippet()).file);
    await page.checkEqual('unless it\'s the only one', files, [first.file, first.file]);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('when something goes wrong', async t => {
    const page = await openBrowser(t);
    await page.open({ onlySnippets: [{ ...snippetIndex[0], timeSignature: '3/4' }] });
    await page.click('#newBtn');
    await page.checkEqual('no snippet matches the settings',
        [await page.text('#message'), ...await buttonTexts(page)],
        ['Sorry, there are no snippets for these settings yet.', 'New snippet', 'Play again']);
    await page.set('time', '3/4');
    await page.newSnippet();
    await page.checkEqual('the message goes away when one does', await page.isShown('#message'), false);

    await page.open({ onlySnippets: [{ ...snippetIndex[0], file: '999999.json' }] });
    await page.click('#newBtn');
    await page.checkEqual('a snippet can\'t be loaded',
        [await page.text('#message'), ...await buttonTexts(page)],
        ['Could not load snippet 999999.json', 'New snippet', 'Play again']);
});

// Chrome doesn't have this setting, so this uses a fake one. See safari.test.mjs for the real one.
test('silent mode on iPhones and iPads', async t => {
    const page = await openBrowser(t);
    await page.open();
    await page.run(() => Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } }));
    await page.checkEqual('nothing is set before any music is played', await page.run(() => navigator.audioSession.type), 'auto');
    await page.newSnippet();
    await page.checkEqual('the music isn\'t muted', await page.run(() => navigator.audioSession.type), 'playback');
});
