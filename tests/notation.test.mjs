// The music notation (render-music.js): reads the drawings back, and compares them with the snippets

import { test } from 'node:test';
import { transposeMusic } from '../scripts/transpose-music.js';
import { musicFromDrawing, readDrawing } from './drawing.mjs';
import { openBrowser } from './helpers.mjs';
import { keySignatureOf, parsePitch, readSnippet, snippetFiles, TONICS } from './music.mjs';

const CLEFS = { violin: 'treble', viola: 'alto', cello: 'bass' };
const NAMES = { '-2': 'bb', '-1': 'b', 0: 'natural', 1: '#', 2: '##' };

// Opens an empty page that is ready to draw music
async function openBlankPage(t) {
    const page = await openBrowser(t);
    await page.goTo('/blank');
    await page.run(async readDrawing => {
        window.readDrawing = eval(`(${readDrawing})`);
        const script = document.createElement('script');
        script.src = '/lib/vexflow-5.12.0-bravura.js';
        document.head.append(script);
        await new Promise(resolve => script.onload = resolve);
        await document.fonts.ready;
        window.renderMusic = (await import('/scripts/render-music.js')).renderMusic;
    }, String(readDrawing));
    return page;
}

// Draws snippets, given as { snippet, options }, and reads the drawings back
const draw = async (page, drawings) => (await page.run(drawings => drawings.map(({ snippet, options }) =>
    readDrawing(renderMusic(snippet, options))), drawings)).map(musicFromDrawing);

// The accidentals that a snippet should show, by the usual rules of music notation. One is needed when a note differs from
// the key signature, or from an earlier note on the same line in the measure. When it isn't needed, but the line had another
// accidental in the measure before, there is a courtesy accidental in parentheses.
function expectedAccidentals(snippet) {
    const inKey = Object.fromEntries(keySignatureOf(snippet.key));
    let previousMeasure = {};
    return snippet.measures.map(measure => {
        const soFar = {}; // the alteration each step last had in this measure
        const accidentals = measure.map(({ p }) => {
            if (p === 'rest') return '';
            const { letter, alteration, step } = parsePitch(p);
            const isFirst = !(step in soFar);
            const isNeeded = alteration !== (soFar[step] ?? inKey[letter] ?? 0);
            const isCourtesy = isFirst && !isNeeded && step in previousMeasure && previousMeasure[step] !== alteration;
            soFar[step] = alteration;
            return isNeeded ? NAMES[alteration] : isCourtesy ? `(${NAMES[alteration]})` : '';
        });
        previousMeasure = soFar;
        return accidentals;
    });
}

test('every snippet is drawn correctly', async t => {
    const page = await openBlankPage(t);
    // each in another key, and for another instrument after every 12 snippets, so that all combinations are used
    const drawings = snippetFiles.map((file, i) => {
        const written = readSnippet(file);
        const tonic = TONICS[written.key.split(' ')[1]][i % 12];
        const instrument = ['violin', 'viola', 'cello'][Math.floor(i / 12) % 3];
        return { file, snippet: transposeMusic(written, tonic, instrument), options: { clef: CLEFS[instrument] } };
    }).filter(({ snippet }) => snippet);

    const problems = { clef: [], 'key signature': [], 'time signature': [], notes: [], accidentals: [] };
    const shownAccidentals = new Set();
    (await draw(page, drawings)).forEach((drawn, i) => {
        const { file, snippet, options } = drawings[i];
        const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const accidentals = drawn.measures.map(measure => measure.map(({ accidental }) => accidental));
        const checks = {
            clef: drawn.clef === options.clef,
            'key signature': isSame(drawn.keySignature, keySignatureOf(snippet.key)),
            'time signature': drawn.timeSignature === snippet.timeSignature,
            notes: isSame(drawn.measures.map(measure => measure.map(({ p, d }) => ({ p, d }))), snippet.measures),
            accidentals: isSame(accidentals, expectedAccidentals(snippet))
        };
        Object.entries(checks).filter(([, isOk]) => !isOk).forEach(([name]) => problems[name].push(`${file} in ${snippet.key}`));
        accidentals.flat().forEach(accidental => shownAccidentals.add(accidental));
    });
    for (const [name, files] of Object.entries(problems)) {
        await page.checkEqual(`the ${name}`, files, []);
    }
    const missing = ['#', 'b', 'natural', '##', 'bb', '(#)', '(b)', '(natural)'].filter(name => !shownAccidentals.has(name));
    await page.checkEqual('these snippets have every kind of accidental', missing, []);
    await page.checkEqual('there are no errors in the page', page.errors, []);
});

test('accidentals', async t => {
    const page = await openBlankPage(t);
    const accidentals = async (key, ...measures) => {
        const snippet = {
            key, chromatic: true, timeSignature: '4/4',
            measures: measures.map(measure => measure.split(' ').map(p => ({ p, d: 'quarter' })))
        };
        const [drawn] = await draw(page, [{ snippet }]);
        return drawn.measures.map(measure => measure.map(({ accidental }) => accidental || '-').join(' ')).join(' | ');
    };
    await page.checkEqual('notes in the key show none', await accidentals('D major', 'D4 F#4 A4 C#5'), '- - - -');
    await page.checkEqual('one lasts until the end of the measure', await accidentals('D major', 'G#4 A4 G#4 G4'), '# - - natural');
    await page.checkEqual('but not in another octave', await accidentals('D major', 'G#4 A4 A4 G5'), '# - - -');
    await page.checkEqual('the next measure has a reminder',
        await accidentals('D major', 'D5 C5 B4 A4', 'C#5 D5 C#5 D5'), '- natural - - | (#) - - -');
    await page.checkEqual('it needs a new one if the note is still altered',
        await accidentals('D major', 'A4 G#4 A4 A4', 'G#4 A4 G4 A4'), '- # - - | # - natural -');
});

test('only the first note', async t => {
    const page = await openBlankPage(t);
    const snippet = readSnippet('000268.json');
    const [drawn] = await draw(page, [{ snippet, options: { firstNoteOnly: true, clef: 'alto' } }]);
    await page.checkEqual('it shows one note, and where to play it', drawn, {
        clef: 'alto', keySignature: [['F', 1], ['C', 1]], timeSignature: '4/4',
        measures: [[{ ...snippet.measures[0][0], accidental: '' }]]
    });
});

test('the size and color of the drawing', async t => {
    const page = await openBlankPage(t);
    const result = await page.run(snippet => {
        const svg = renderMusic(snippet);
        document.body.append(svg);
        const colors = [svg, ...svg.querySelectorAll('*')].flatMap(element => [element.getAttribute('fill'), element.getAttribute('stroke')]);
        const [, , width] = svg.getAttribute('viewBox').split(' ').map(Number);
        const boxes = [...svg.querySelectorAll('.vf-notehead text, .vf-clef text')].map(element => element.getBBox());
        return {
            colors: [...new Set(colors)].filter(color => color && color !== 'none'),
            isInside: boxes.every(({ x, width: noteWidth }) => x >= 0 && x + noteWidth <= width)
        };
    }, { ...readSnippet('000268.json'), measures: [[{ p: 'G3', d: 'half' }, { p: 'B5', d: 'half' }]] });
    await page.checkEqual('the color follows the page\'s CSS', result.colors, ['currentColor']);
    await page.checkEqual('everything fits in it', result.isInside, true);
});
