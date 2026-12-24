// Shared code for the tests: reads music notation back from its drawing, so that it can be compared with the snippet.

import { parsePitch, pitchAt } from './music.mjs';

// The music symbols VexFlow uses, by their numbers in the Bravura font (see https://w3c.github.io/smufl/latest/)
const CLEFS = { e050: 'treble', e05c: 'alto', e062: 'bass' };
const MIDDLE_LINES = { treble: 'B4', alto: 'C4', bass: 'D3' };
const NOTES_AND_RESTS = {
    e0a3: 'half', e0a4: 'quarter', // eighth notes have the same symbol as quarters
    e4e4: 'half rest', e4e5: 'quarter rest', e4e6: 'eighth rest'
};
const DOT = 'e1e7';
const ACCIDENTALS = { e260: 'b', e261: 'natural', e262: '#', e263: '##', e264: 'bb' };
const ALTERATIONS = { 'b': -1, '#': 1 };

// Finds the symbols in an <svg> element made by renderMusic(), or in the one with the given selector.
// Note this runs inside the page, not in Node.
export function readDrawing(svg) {
    svg = typeof svg === 'string' ? document.querySelector(svg) : svg;
    const symbolsIn = (element, selector) => [...element.querySelectorAll(selector + ' text')].map(text => ({
        y: Number(text.getAttribute('y')),
        codes: [...text.textContent].map(character => character.codePointAt(0).toString(16))
    }));
    const measures = [];
    for (const element of svg.querySelectorAll('.vf-stave, .vf-stavenote')) {
        if (element.matches('.vf-stave')) {
            measures.push([]);
        } else {
            measures.at(-1).push({
                symbols: symbolsIn(element, '.vf-notehead'),
                hasStem: Boolean(element.querySelector('.vf-stem')),
                hasFlag: Boolean(element.querySelector('.vf-flag'))
            });
        }
    }
    // the third of the five lines, e.g. "M10 100.5L891 100.5"
    const middleLine = svg.querySelectorAll('.vf-stave path')[2].getAttribute('d');
    return {
        middleLineY: Number(middleLine.match(/^M\S+ ([\d.]+)L/)[1]) - 0.5,
        clef: symbolsIn(svg, '.vf-clef'),
        keySignature: symbolsIn(svg, '.vf-keysignature'),
        timeSignature: symbolsIn(svg, '.vf-timesignature'),
        measures
    };
}

// Works out the music from the symbols found by readDrawing(). Returns { clef, keySignature, timeSignature, measures },
// where keySignature is like that of keySignatureOf(), and each note is { p, d, accidental }: its pitch and duration as in
// a snippet, and the accidental that is drawn, e.g. "#", "(#)" for a courtesy accidental, or "" for none.
export function musicFromDrawing({ middleLineY, clef, keySignature, timeSignature, measures }) {
    const clefName = CLEFS[clef[0].codes[0]];
    // each line and each space is 5 units high
    const stepAt = y => parsePitch(MIDDLE_LINES[clefName]).step + (middleLineY - y) / 5;

    const signature = keySignature.map(({ y, codes }) => [pitchAt(stepAt(y), 0)[0], ALTERATIONS[ACCIDENTALS[codes[0]]]]);
    const inKey = Object.fromEntries(signature);

    const music = [];
    for (const measure of measures) {
        const soFar = {}; // the alteration each step last had in this measure
        music.push(measure.map(({ symbols, hasStem, hasFlag }) => {
            const [{ y, codes: [symbol] }, ...marks] = symbols;
            const isDotted = marks.some(({ codes }) => codes[0] === DOT);
            const [name, rest] = NOTES_AND_RESTS[symbol].split(' ');
            // the stems of beamed notes are drawn as part of the beam
            const isEighth = symbol === 'e0a4' && (hasFlag || !hasStem);
            const d = (isDotted ? 'dotted-' : '') + (isEighth ? 'eighth' : name);
            if (rest) {
                return { p: 'rest', d, accidental: '' };
            }

            const step = stepAt(y);
            const codes = marks.map(({ codes }) => codes).find(codes => codes[0] !== DOT) ?? [];
            const isCourtesy = codes.length === 3;
            const accidental = ACCIDENTALS[isCourtesy ? codes[1] : codes[0]] ?? '';
            // what someone reading this would play: the accidental, or else the last one in this measure, or else the key
            if (accidental) {
                soFar[step] = accidental === 'natural' ? 0 : accidental.length * (accidental.startsWith('b') ? -1 : 1);
            }
            const alteration = soFar[step] ?? inKey[pitchAt(step, 0)[0]] ?? 0;
            return { p: pitchAt(step, alteration), d, accidental: isCourtesy ? `(${accidental})` : accidental };
        }));
    }
    return {
        clef: clefName,
        keySignature: signature,
        // the digits are numbered from e080
        timeSignature: timeSignature.map(({ codes }) => codes.map(code => parseInt(code, 16) - 0xe080).join('')).join('/'),
        measures: music
    };
}
