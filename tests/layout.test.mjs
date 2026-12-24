// The header, the instructions, and whether everything fits on every screen size

import { test } from 'node:test';
import { openBrowser } from './helpers.mjs';

test('the ? button', async t => {
    const page = await openBrowser(t);
    await page.open();
    const state = async () => [await page.isShown('#instructions'), await page.run(() => document.getElementById('helpBtn').ariaExpanded)];
    await page.checkEqual('the instructions are hidden at first', await state(), [false, 'false']);
    await page.click('#helpBtn');
    await page.checkEqual('clicking it shows them', await state(), [true, 'true']);
    await page.click('#helpBtn');
    await page.checkEqual('clicking it again hides them', await state(), [false, 'false']);
});

test('the page fits on every screen size', async t => {
    const page = await openBrowser(t);
    await page.open();
    // two measures in a key with many flats, which makes the music wide
    await page.choose('#keySelect', 'Eb minor');
    await page.set('chromatic', 'true');
    await page.set('bars', '2');
    await page.set('show', 'first');
    await page.newSnippet();

    for (const view of ['only the first note', 'all of the music']) {
        const problems = [];
        for (const width of [320, 360, 375, 393, 430, 501, 600, 719, 721, 768, 1000, 1400]) {
            await page.setSize(width, 800);
            const problem = await page.run(() => {
                const box = selector => document.querySelector(selector).getBoundingClientRect();
                const card = box('.container');
                const sticksOut = [...document.querySelectorAll('.container :is(button, select, input, span, #music svg)')]
                    .filter(element => element.checkVisibility())
                    .find(element => element.getBoundingClientRect().right > card.right || element.getBoundingClientRect().left < card.left);
                if (sticksOut) return `${sticksOut.id || sticksOut.className || sticksOut.tagName} sticks out of the card`;
                if (document.documentElement.scrollWidth > innerWidth) return 'wider than the screen';
                const space = box('#helpBtn').left - box('h1').right;
                if (space < 0 || space > 20) return 'the ? button isn\'t just to the right of the heading';
                if (box('h1').height > 45) return 'the heading takes up two lines';
                return null;
            });
            if (problem) {
                problems.push(`${width}: ${problem}`);
            }
        }
        await page.checkEqual(view, problems, []);
        if (view === 'only the first note') {
            await page.click('#revealBtn');
        }
    }
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('Allow Accidentals? is next to the key', async t => {
    const page = await openBrowser(t);
    await page.open();
    const problems = [];
    for (const width of [360, 375, 393, 430, 600, 719, 800, 1400]) {
        await page.setSize(width, 800);
        const isNextToKey = await page.run(() => {
            const [key, accidentals] = ['#keySelect', '.accidentals-buttons'].map(selector => document.querySelector(selector).getBoundingClientRect());
            return accidentals.left > key.right && accidentals.top < key.bottom && key.top < accidentals.bottom;
        });
        if (!isNextToKey) {
            problems.push(width);
        }
    }
    await page.checkEqual('on every screen size', problems, []);
});
