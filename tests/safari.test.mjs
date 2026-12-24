// Checks the sound and the notation in Safari's engine (WebKit), as they're the parts most likely to differ from Chrome.
// This only works on a Mac with Apple's command line tools (xcode-select --install), and is skipped otherwise.

import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { startWebServer } from './helpers.mjs';

const run = promisify(execFile); // unlike spawnSync, this lets the web server below keep working in the meantime

const canRun = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc']).status === 0;

test('Safari\'s engine', { skip: canRun ? false : 'needs a Mac with Apple\'s command line tools' }, async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'call-and-response-test-'));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const webServer = await startWebServer();
    t.after(webServer.stop);

    const program = path.join(folder, 'safari-page');
    await run('xcrun', ['swiftc', '-o', program, path.join(import.meta.dirname, 'safari-page.swift')]);
    const scriptFile = path.join(folder, 'script.js');
    fs.writeFileSync(scriptFile, `return JSON.stringify(await (${testInPage})())`);
    const { stdout } = await run(program, [webServer.url, scriptFile]);
    const results = JSON.parse(stdout);

    await t.test('the recorded violin plays', () => assert.ok(results.violin.level > 0.01, JSON.stringify(results.violin)));
    await t.test('the synthesized cello plays', () => assert.ok(results.cello.level > 0.01, JSON.stringify(results.cello)));
    await t.test('the button becomes a stop button', () => assert.equal(results.violin.button, 'Stop'));
    await t.test('and changes back when the music is stopped', () => assert.equal(results.cello.buttonAfterwards, 'New snippet'));
    await t.test('the notation is drawn', () =>
        assert.ok(results.violin.notes > 1 && results.cello.notes > 1 && results.cello.width > 100, JSON.stringify(results)));
    await t.test('silent mode is told not to mute the music', () => assert.deepEqual(results.audioSessionTypes, ['auto', 'playback']));
    await t.test('there are no errors in the page', () => assert.deepEqual([results.errors, results.message], [[], '']));
});

// Note this runs inside the page, not in Node
async function testInPage() {
    const errors = [];
    addEventListener('error', ({ message }) => errors.push(message));
    addEventListener('unhandledrejection', ({ reason }) => errors.push(String(reason)));
    // waits for up to 5 seconds. WebKit slows down timers in a window that isn't on the screen, so counting them won't do.
    const waitFor = async isTrue => {
        const end = performance.now() + 5000;
        while (!isTrue() && performance.now() < end) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    };

    // Send the sound to a meter instead of the speakers, so the test makes no noise. Each time music is played it connects
    // to the speakers once, and gets a new meter, so that the last one isn't measured again.
    const connect = AudioNode.prototype.connect;
    let meter = null;
    AudioNode.prototype.connect = function (target, ...rest) {
        if (!(target instanceof AudioDestinationNode)) {
            return connect.call(this, target, ...rest);
        }
        meter = this.context.createAnalyser();
        meter.fftSize = 32768; // the largest possible, which holds about 0.7 seconds
        const silence = this.context.createGain();
        silence.gain.value = 0;
        connect.call(meter, silence);
        connect.call(silence, target);
        return connect.call(this, meter);
    };
    const readLevel = () => {
        const samples = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(samples);
        return Math.max(...samples);
    };

    const newButton = document.getElementById('newBtn');
    // (WebKit can say the page has loaded before its script has started)
    await waitFor(() => !newButton.disabled);
    const audioSessionTypes = [navigator.audioSession.type];
    document.querySelector('.show-btn[data-value="yes"]').click();

    const playOn = async instrument => {
        document.querySelector(`.instrument-btn[data-value="${instrument}"]`).click();
        meter = null;
        newButton.click();
        await waitFor(() => meter && readLevel() > 0.01);
        const svg = document.querySelector('#notationDrawing svg');
        const result = {
            level: readLevel(),
            button: newButton.textContent,
            notes: svg.querySelectorAll('.vf-stavenote').length,
            width: svg.getBoundingClientRect().width
        };
        newButton.click();
        return { ...result, buttonAfterwards: newButton.textContent };
    };
    const violin = await playOn('violin');
    audioSessionTypes.push(navigator.audioSession.type);
    const cello = await playOn('cello');
    return { errors, message: document.getElementById('message').textContent, audioSessionTypes, violin, cello };
}
