/*
 * render-music.js
 *
 * Renders a Call and Response music snippet (the JSON format stored in
 * music-snippets/) as standard music notation, using VexFlow.
 *
 * This is an ES module that exports a single function, renderMusic. Everything
 * else in this file is private to it.
 *
 * Requirements:
 * - lib/vexflow-5.12.0-bravura.js must be loaded first with a plain <script>
 *   tag. It defines the VexFlow global used here.
 * - VexFlow draws music symbols with its bundled Bravura font, so wait for the
 *   fonts to finish loading before the first call.
 *
 * Usage, from a <script type="module">:
 *     import { renderMusic } from "./scripts/render-music.js";
 *     await document.fonts.ready;
 *     const svg = renderMusic(snippet);
 *
 * The returned SVG uses currentColor, so it takes the CSS "color" of whatever
 * element it is placed in. It has a viewBox, so CSS like
 *       svg { width: 100%; height: auto; }
 * scales it to fit its container.
 */

// Snippet durations mapped to VexFlow duration codes ("d" marks a dotted note).
const VEXFLOW_DURATIONS = {
    "eighth": "8",
    "quarter": "q",
    "dotted-quarter": "qd",
    "half": "h",
    "dotted-half": "hd"
};

// Layout settings, in SVG units (pixels at 100% scale).
const STAVE_TOP = 40;              // y position of the staff (leaves room for high ledger notes)
const NOTE_SPACE_MIN = 120;        // minimum width of the note area in each measure
const NOTE_SPACE_SCALE = 1.6;      // how much wider than the tightest possible spacing
const MEASURE_END_PADDING = 20;    // space between the last note and the barline
const SVG_PADDING = 10;            // empty margin around the finished drawing

/*
 * Converts a snippet key such as "D major", "D minor" or "Bb minor" into a
 * VexFlow key signature name such as "D", "Dm" or "Bbm".
 */
function toVexFlowKey(key) {
    const parts = key.trim().split(/\s+/);
    const tonic = parts[0];
    const mode = (parts[1] || "major").toLowerCase();
    return mode === "minor" ? tonic + "m" : tonic;
}

/*
 * Converts a snippet pitch such as "F#4" or "Bb3" into a VexFlow key such as
 * "f#/4" or "bb/3".
 */
function toVexFlowPitch(pitch) {
    const match = /^([A-G])(##|#|bb|b)?(\d)$/.exec(pitch);
    if (!match) {
        throw new Error("Unrecognized pitch: " + pitch);
    }
    return match[1].toLowerCase() + (match[2] || "") + "/" + match[3];
}

/*
 * Builds the VexFlow notes for one measure of a snippet.
 */
function buildNotes(measure) {
    return measure.map(function (note) {
        const duration = VEXFLOW_DURATIONS[note.d];
        if (!duration) {
            throw new Error("Unrecognized duration: " + note.d);
        }

        let staveNote;
        if (note.p === "rest") {
            // Rests are positioned on the middle line of the treble staff.
            staveNote = new VexFlow.StaveNote({ keys: ["b/4"], duration: duration + "r" });
        } else {
            staveNote = new VexFlow.StaveNote({
                keys: [toVexFlowPitch(note.p)],
                duration: duration,
                autoStem: true
            });
        }

        // VexFlow counts dotted durations correctly but only draws the dot if asked.
        if (duration.endsWith("d")) {
            VexFlow.Dot.buildAndAttach([staveNote], { all: true });
        }
        return staveNote;
    });
}

/*
 * Renders a snippet object and returns an <svg> element containing the music.
 *
 * snippet: an object in the music-snippets format, e.g.
 *     {
 *         "key": "D major",
 *         "chromatic": false,
 *         "timeSignature": "4/4",
 *         "measures": [ [ { "p": "A4", "d": "quarter" }, ... ], ... ]
 *     }
 */
export function renderMusic(snippet) {
    const keySignature = toVexFlowKey(snippet.key);
    const timeSignature = snippet.timeSignature;
    const [numBeats, beatValue] = timeSignature.split("/").map(Number);
    const beamGroups = VexFlow.Beam.getDefaultBeamGroups(timeSignature);

    // Build the notes, voice and beams for each measure.
    const measures = snippet.measures.map(function (measure) {
        const notes = buildNotes(measure);
        const voice = new VexFlow.Voice({ numBeats: numBeats, beatValue: beatValue });
        voice.addTickables(notes);

        // Add sharps, flats and naturals where the key signature and earlier notes
        // in the same measure require them. Called once per measure so that
        // accidentals reset at each barline.
        VexFlow.Accidental.applyAccidentals([voice], keySignature);

        const beams = VexFlow.Beam.generateBeams(notes, { groups: beamGroups });
        return { notes: notes, voice: voice, beams: beams };
    });

    // Lay out one stave per measure, side by side. The first stave also holds
    // the clef, key signature and time signature.
    let x = SVG_PADDING;
    measures.forEach(function (measure, index) {
        const stave = new VexFlow.Stave(x, STAVE_TOP, 0);
        if (index === 0) {
            stave.addClef("treble");
            stave.addKeySignature(keySignature);
            stave.addTimeSignature(timeSignature);
        }
        if (index === measures.length - 1) {
            stave.setEndBarType(VexFlow.Barline.type.END);
        }

        const formatter = new VexFlow.Formatter().joinVoices([measure.voice]);
        const tightWidth = formatter.preCalculateMinTotalWidth([measure.voice]);
        const noteSpace = Math.max(NOTE_SPACE_MIN, tightWidth * NOTE_SPACE_SCALE);
        const modifierWidth = stave.getNoteStartX() - x;
        stave.setWidth(modifierWidth + noteSpace + MEASURE_END_PADDING);

        measure.stave = stave;
        measure.formatter = formatter;
        x += stave.getWidth();
    });

    // VexFlow draws into a container element; it does not need to be in the page.
    const container = document.createElement("div");
    const renderer = new VexFlow.Renderer(container, VexFlow.Renderer.Backends.SVG);
    renderer.resize(x + SVG_PADDING, STAVE_TOP * 2 + 80);
    const context = renderer.getContext();

    measures.forEach(function (measure) {
        measure.stave.setContext(context).draw();
        measure.formatter.formatToStave([measure.voice], measure.stave);
        measure.voice.draw(context, measure.stave);
        measure.beams.forEach(function (beam) {
            beam.setContext(context).draw();
        });
    });

    // Trim the drawing to its actual height and make it scalable.
    const svg = container.querySelector("svg");
    const bounds = musicBounds(measures);
    const top = Math.floor(bounds.top - SVG_PADDING);
    const width = Math.ceil(x + SVG_PADDING);
    const height = Math.ceil(bounds.bottom + SVG_PADDING) - top;
    svg.setAttribute("viewBox", [0, top, width, height].join(" "));
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.style.width = "";
    svg.style.height = "";

    useCurrentColor(svg);
    container.removeChild(svg);
    return svg;
}

/*
 * Returns the top and bottom y positions of the drawn music: the staff and
 * clef, plus every note, including stems, ledger lines and accidentals.
 */
function musicBounds(measures) {
    // Staff lines are numbered 0 (top) to 4 (bottom). The treble clef reaches
    // about 2 spaces beyond the staff, i.e. "lines" -2 and 6.
    const firstStave = measures[0].stave;
    let top = firstStave.getYForLine(-2);
    let bottom = firstStave.getYForLine(6);
    measures.forEach(function (measure) {
        measure.notes.forEach(function (note) {
            const box = note.getBoundingBox();
            top = Math.min(top, box.getY());
            bottom = Math.max(bottom, box.getY() + box.getH());
        });
    });
    return { top: top, bottom: bottom };
}

/*
 * VexFlow hard-codes a few colors (e.g. black stems, gray ledger lines).
 * Switch them all to currentColor so the music follows the page's CSS color.
 */
function useCurrentColor(svg) {
    [svg].concat(Array.from(svg.querySelectorAll("[fill], [stroke]"))).forEach(function (element) {
        ["fill", "stroke"].forEach(function (attribute) {
            const value = element.getAttribute(attribute);
            if (value && value !== "none" && value !== "currentColor") {
                element.setAttribute(attribute, "currentColor");
            }
        });
    });
}
