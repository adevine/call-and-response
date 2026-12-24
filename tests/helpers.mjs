// Shared code for the tests: opens the page in a hidden copy of Chrome, and clicks, types and looks around in it like a
// user would. It controls Chrome through its built-in DevTools protocol, so no test libraries are needed.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const REPO_FOLDER = path.join(import.meta.dirname, '..');

const CHROME_PATHS = [
    process.env.CHROME_PATH, // set this if Chrome isn't found
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
];

const CONTENT_TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.m4a': 'audio/mp4',
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json'
};

// How long Chrome may take to answer, in milliseconds. Very rarely it gets stuck when it starts, because of a problem in
// macOS, and the tests would otherwise wait forever.
const COMMAND_TIMEOUT = 20000;

export const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// Serves the files in this repo, as GitHub Pages would. Also has an empty page at /blank, for testing the scripts without
// the real page, or for setting something up before it opens.
export async function startWebServer() {
    let onlySnippets = null; // see useOnlySnippets below
    const server = http.createServer((request, response) => {
        const urlPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
        if (urlPath === '/blank') {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.end('<!DOCTYPE html>');
            return;
        }
        if (onlySnippets && urlPath === '/music-snippets/index.json') {
            response.setHeader('Content-Type', CONTENT_TYPES['.json']);
            response.end(JSON.stringify({ snippets: onlySnippets }));
            return;
        }
        const filePath = path.join(REPO_FOLDER, urlPath === '/' ? 'index.html' : urlPath);
        if (!filePath.startsWith(REPO_FOLDER) || !fs.existsSync(filePath)) {
            response.statusCode = 404;
            response.end();
            return;
        }
        response.setHeader('Content-Type', CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream');
        response.end(fs.readFileSync(filePath));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://localhost:${server.address().port}`;
    return {
        url,
        // Makes the list of snippets (index.json) contain only the given entries
        useOnlySnippets: entries => { onlySnippets = entries; },
        stop: () => { server.closeAllConnections(); server.close(); }
    };
}

// Starts Chrome with a new, empty profile that is deleted afterwards, so your own Chrome isn't affected
async function startChrome() {
    const chromePath = CHROME_PATHS.find(chromePath => chromePath && fs.existsSync(chromePath));
    assert.ok(chromePath, 'Chrome was not found. Set the CHROME_PATH environment variable to where it is.');

    const profileFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'call-and-response-test-'));
    const chrome = spawn(chromePath, [
        '--headless=new',
        '--remote-debugging-port=0', // picks any free port
        '--no-first-run',
        // Use a pretend speaker. With --mute-audio instead, running the tests many times left the Mac's audio service
        // (coreaudiod) with hundreds of open sessions, which kept it very busy until it was restarted.
        '--disable-audio-output',
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', // no access to the internet
        `--user-data-dir=${profileFolder}`,
        'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    // Chrome prints the address for controlling it when it's ready
    const host = await new Promise((resolve, reject) => {
        let output = '';
        chrome.stderr.on('data', data => {
            output += data;
            const match = output.match(/ws:\/\/([^/]+)\//);
            if (match) {
                resolve(match[1]);
            }
        });
        setTimeout(() => reject(new Error(`Chrome did not start: ${output}`)), 20000).unref();
    });

    const stop = async () => {
        const hasExited = new Promise(resolve => chrome.once('exit', resolve));
        chrome.kill();
        const forceExit = setTimeout(() => chrome.kill('SIGKILL'), 5000); // in case Chrome is stuck
        await hasExited;
        clearTimeout(forceExit);
        fs.rmSync(profileFolder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    };
    return { host, stop };
}

// Opens a browser for a test, and closes it when the test ends. Returns an object with everything a test needs to use
// the page and to check what it did.
export async function openBrowser(test) {
    const webServer = await startWebServer();
    test.after(webServer.stop);
    const chrome = await startChrome();
    test.after(chrome.stop);

    const tabs = await (await fetch(`http://${chrome.host}/json`, { signal: AbortSignal.timeout(COMMAND_TIMEOUT) })).json();
    const socket = new WebSocket(tabs.find(({ type }) => type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => socket.onopen = resolve);
    test.after(() => socket.close());

    let lastCommandId = 0;
    const waitingCommands = new Map();
    let onPageLoaded = null;

    // Sends a DevTools protocol command to Chrome, see https://chromedevtools.github.io/devtools-protocol/
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        lastCommandId++;
        const timer = setTimeout(() => reject(new Error(`Chrome is stuck (no answer to ${method}). Run the test again.`)), COMMAND_TIMEOUT);
        waitingCommands.set(lastCommandId, {
            resolve: result => { clearTimeout(timer); resolve(result); },
            reject: error => { clearTimeout(timer); reject(error); }
        });
        socket.send(JSON.stringify({ id: lastCommandId, method, params }));
    });

    const page = {
        errors: [], // every JavaScript error in the page so far

        // Runs a function inside the page and returns its result. It can't use anything from the test, except for any
        // arguments passed after it. It also can't use the variables and functions in index.html's script, as that is a
        // module, but it can import the files in the scripts folder.
        async run(pageFunction, ...args) {
            const expression = `(${pageFunction})(...${JSON.stringify(args)})`;
            const { result, exceptionDetails } =
                await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (exceptionDetails) {
                throw new Error(`Error in page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
            }
            return result.value;
        },

        // Waits until a function inside the page returns something true
        async waitFor(pageFunction, ...args) {
            for (let i = 0; i < 100; i++) {
                if (await page.run(pageFunction, ...args)) {
                    return;
                }
                await sleep(50);
            }
            throw new Error(`Waited 5 seconds in vain for: ${pageFunction} ${JSON.stringify(args)}`);
        },

        async goTo(urlPath) {
            const isLoaded = new Promise(resolve => onPageLoaded = resolve);
            await send('Page.navigate', { url: webServer.url + urlPath });
            await isLoaded;
        },

        // Opens the page, and waits until it has loaded the list of snippets. With onlySnippets, that list has only the
        // given entries, in the format of music-snippets/index.json.
        async open({ onlySnippets = null } = {}) {
            webServer.useOnlySnippets(onlySnippets);
            await page.goTo('/');
            await page.waitFor(() => !document.getElementById('newBtn').disabled);
        },

        // Stops the web server, so that the page can't reach its files any more, as if offline
        goOffline: () => webServer.stop(),

        // What Chrome thinks is missing before the page can be installed as an app
        installProblems: async () => (await send('Page.getInstallabilityErrors')).installabilityErrors,

        // Clicks the middle of an element
        async click(selector) {
            const { x, y } = await page.run(selector => {
                const element = document.querySelector(selector);
                if (!element?.checkVisibility()) {
                    throw new Error(`Nothing to click for ${selector}`);
                }
                element.scrollIntoView({ block: 'center' });
                const { x, y, width, height } = element.getBoundingClientRect();
                return { x: x + width / 2, y: y + height / 2 };
            }, selector);
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
            await sleep(50);
        },

        // Picks an option in a dropdown, or moves a slider
        async choose(selector, value) {
            await page.run((selector, value) => {
                const element = document.querySelector(selector);
                element.value = value;
                element.dispatchEvent(new Event('input', { bubbles: true }));
                element.dispatchEvent(new Event('change', { bubbles: true }));
            }, selector, value);
        },

        // Clicks the button for a setting, e.g. ('time', '6/8'). The names are those in the buttons' classes: instrument,
        // chromatic, time, bars and show.
        set: (name, value) => page.click(`.${name}-btn[data-value="${value}"]`),

        text: selector => page.run(selector => document.querySelector(selector).textContent.trim(), selector),
        isShown: selector => page.run(selector => document.querySelector(selector).checkVisibility(), selector),

        // Changes the size of the window, e.g. to that of a phone
        setSize: (width, height) =>
            send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 }),

        // Saves a picture of the page, for looking at it yourself while working on a test
        async saveScreenshot(filePath) {
            const { data } = await send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
        },

        // Clicks New snippet, waits until its music is planned and drawn, and stops it. Returns the snippet's file name, the
        // key it is shown in, and the sounds that were planned (see setUpFakeSound()).
        async newSnippet() {
            await page.run(() => {
                fakeSound.sounds = [];
                document.getElementById('notationDrawing').replaceChildren();
            });
            await page.click('#newBtn');
            await page.waitFor(() => fakeSound.sounds.length > 0 && Boolean(document.querySelector('#notationDrawing svg')));
            const sounds = await page.run(() => fakeSound.sounds);
            const [, number, key] = (await page.text('#caption')).match(/^Snippet (\d+) in (.+)$/);
            await page.click('#newBtn');
            await page.waitFor(() => document.getElementById('newBtn').textContent === 'New snippet');
            return { file: number.padStart(6, '0') + '.json', key, sounds };
        },

        // Checks are reported one by one, and the test carries on after a failed one
        check: (name, isOk, details = '') =>
            test.test(name, () => assert.ok(isOk, `This is not true. ${details && JSON.stringify(details, null, 4)}`)),
        checkEqual: (name, actual, expected) =>
            test.test(name, () => assert.deepEqual(actual, expected))
    };

    socket.onmessage = event => {
        const { id, method, params, result, error } = JSON.parse(event.data);
        if (id) {
            const { resolve, reject } = waitingCommands.get(id);
            error ? reject(new Error(error.message)) : resolve(result);
        } else if (method === 'Page.loadEventFired') {
            onPageLoaded?.();
        } else if (method === 'Runtime.exceptionThrown') {
            page.errors.push(params.exceptionDetails.exception?.description);
        }
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await page.setSize(900, 900);
    // this runs before the page's own script
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${setUpFakeSound})()` });
    return page;
}

// Keeps track of the sounds the page makes. Note this runs inside the page, not in Node.
function setUpFakeSound() {
    const connect = AudioNode.prototype.connect;
    const meters = new Map(); // for every audio context that makes sound: what it sends to the speakers

    window.fakeSound = {
        // every note planned, in order: { time (in seconds), frequency (null for a recorded note) }
        sounds: [],

        // how loud the sound going to the speakers is (root mean square), over the last 0.09 seconds
        speakersLevel() {
            let level = 0;
            for (const meter of meters.values()) {
                const samples = new Float32Array(meter.fftSize);
                meter.getFloatTimeDomainData(samples);
                level += Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
            }
            return level;
        }
    };

    AudioNode.prototype.connect = function (target, ...rest) {
        if (target instanceof AudioDestinationNode && this.context instanceof AudioContext) {
            if (!meters.has(this.context)) {
                const meter = this.context.createAnalyser();
                meter.fftSize = 4096;
                meters.set(this.context, meter);
            }
            connect.call(this, meters.get(this.context));
        }
        return connect.call(this, target, ...rest);
    };

    // recorded notes are played by an AudioBufferSourceNode, which has its own start function
    for (const { prototype } of [AudioScheduledSourceNode, AudioBufferSourceNode]) {
        const start = prototype.start;
        prototype.start = function (time, ...rest) {
            // the other sounds are the vibrato (a sine wave) and the silent marker that shows when the music ends
            const isRecorded = this instanceof AudioBufferSourceNode;
            if (isRecorded || this.type === 'sawtooth') {
                window.fakeSound.sounds.push({ time, frequency: isRecorded ? null : this.frequency.value });
            }
            return start.call(this, time, ...rest);
        };
    }
}
