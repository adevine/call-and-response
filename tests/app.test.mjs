// Installing the page as an app (manifest.webmanifest), and using it offline (service-worker.js)

import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openBrowser, REPO_FOLDER } from './helpers.mjs';
import { snippetFiles, snippetIndex } from './music.mjs';

// Opens the page, and waits until its service worker has saved copies of the app's files
async function openInstalledPage(page, options) {
    await page.open(options);
    await page.waitFor(() => navigator.serviceWorker.controller?.state === 'activated');
}

// The addresses of all saved files, without the part they have in common
const savedFiles = page => page.run(async () =>
    (await (await caches.open('call-and-response')).keys()).map(({ url }) => url.replace(location.origin + '/', '')));

test('installing the page as an app', async t => {
    const page = await openBrowser(t);
    await openInstalledPage(page);
    await page.checkEqual('Chrome can install it', await page.installProblems(), []);

    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_FOLDER, 'manifest.webmanifest')));
    const icons = [...manifest.icons, { src: 'images/apple-touch-icon.png', sizes: '180x180' }];
    const actualSizes = await page.run(icons => Promise.all(icons.map(async ({ src }) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return `${image.naturalWidth}x${image.naturalHeight}`;
    })), icons);
    await page.checkEqual('the icons have the right sizes', actualSizes, icons.map(({ sizes }) => sizes));

    const appleTitle = await page.run(() => document.querySelector('meta[name=apple-mobile-web-app-title]').content);
    await page.checkEqual('the name is the same on iPhones', appleTitle, manifest.short_name);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('saved copies of the app\'s files', async t => {
    const page = await openBrowser(t);
    // caches are shared with the other apps
    await page.goTo('/blank');
    await page.run(() => caches.open('practiceRoulette'));
    await openInstalledPage(page);
    await page.checkEqual('those of other apps are kept', await page.run(() => caches.keys()), ['practiceRoulette', 'call-and-response']);

    const filesIn = (folder, extension) =>
        fs.readdirSync(path.join(REPO_FOLDER, folder)).filter(name => name.endsWith(extension)).map(name => `${folder}/${name}`);
    const needed = [
        '', 'index.html', 'manifest.webmanifest', 'music-snippets/index.json',
        ...filesIn('images', '.png'), ...filesIn('lib', '.js'), ...filesIn('scripts', '.js'), ...filesIn('audio-samples/violin', '.m4a')
    ];
    const saved = await savedFiles(page);
    await page.checkEqual('every file the page uses is saved', needed.filter(file => !saved.includes(file)), []);
    await page.checkEqual('every snippet is saved', snippetFiles.filter(file => !saved.includes('music-snippets/' + file)), []);

    // as if the page was changed on the server since the copy was saved
    await page.run(async () => (await caches.open('call-and-response')).put(location.href, new Response('old version')));
    await page.open();
    await page.checkEqual('the newest page is shown when online', await page.text('h1'), 'Call and Response');
    await page.waitFor(async () => (await (await caches.match(location.href)).text()).includes('<h1>Call and Response</h1>'));
    await page.check('the saved copy is replaced by the newest page', true);
});

test('new snippets', async t => {
    const page = await openBrowser(t);
    const [first, second] = snippetIndex;
    await openInstalledPage(page, { onlySnippets: [first] });
    const savedSnippets = async () => (await savedFiles(page)).filter(file => /\/\d+\.json$/.test(file)).sort();
    await page.checkEqual('only the listed snippets are saved', await savedSnippets(), ['music-snippets/' + first.file]);
    await page.open({ onlySnippets: [first, second] });
    await page.waitFor(async file => Boolean(await caches.match('music-snippets/' + file)), second.file);
    await page.check('a new one is saved the next time the page is opened', true);
});

test('using the app offline', async t => {
    const page = await openBrowser(t);
    await openInstalledPage(page);
    page.goOffline();
    await page.open();
    for (const instrument of ['violin', 'cello']) {
        await page.set('instrument', instrument);
        await page.set('time', '6/8');
        await page.newSnippet();
        await page.check(`${instrument}: a new snippet is played and drawn`, true);
    }
    await page.checkEqual('no message is shown', await page.text('#message'), '');
    await page.checkEqual('there are no errors in the page', page.errors, []);
});
