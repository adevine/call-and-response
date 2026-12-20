/*
 * play-music-recorded.js
 *
 * Plays a Call and Response music snippet using recorded instrument samples.
 * Exports playMusic.
 *
 * Pages should not import this directly; use play-music.js, which picks the
 * synthesized or recorded sound for each instrument.
 *
 * Each instrument has a set of recorded notes (see INSTRUMENT_SAMPLES). Every
 * snippet note is played from the nearest recorded note, sped up or slowed
 * down to the right pitch. The samples are downloaded the first time an
 * instrument is played, so the first playback starts a moment later.
 *
 * Notes longer than a sample (about 5 seconds, only at very slow tempos) fade
 * out early.
 */

import { createRoom, getAudioContext, pitchToMidi, startPlayback } from "./play-music-common.js";

// Recorded samples for each instrument. folder is relative to this script.
// tuningCents is how sharp (+) or flat (-) each recording is, measured once,
// so playback can correct it. null means no samples yet.
const INSTRUMENT_SAMPLES = {
    // VSCO 2 Community Edition solo violin (CC0); see audio-samples/violin/README.md.
    violin: {
        folder: "../audio-samples/violin/",
        samples: [
            { pitch: "G3", file: "G3.m4a", tuningCents: -2 },
            { pitch: "A3", file: "A3.m4a", tuningCents: 0 },
            { pitch: "C4", file: "C4.m4a", tuningCents: -1 },
            { pitch: "E4", file: "E4.m4a", tuningCents: 4 },
            { pitch: "G4", file: "G4.m4a", tuningCents: 1 },
            { pitch: "A4", file: "A4.m4a", tuningCents: 13 },
            { pitch: "C5", file: "C5.m4a", tuningCents: 3 },
            { pitch: "E5", file: "E5.m4a", tuningCents: 12 },
            { pitch: "G5", file: "G5.m4a", tuningCents: 6 },
            { pitch: "A5", file: "A5.m4a", tuningCents: 5 },
            { pitch: "C6", file: "C6.m4a", tuningCents: -6 }
        ]
    },
    viola: null,
    cello: null
};

const NOTE_VOLUME = 1.0;         // volume of a single note (1 = as recorded)
const FADE_IN = 0.005;           // seconds; avoids a click (the recording has its own bow attack)
const RELEASE = 0.08;            // seconds to fade out at the end of a note
const REVERB_MIX = 0.12;         // how much room echo to add (the recordings have some already)
const ONSET_THRESHOLD = 0.01;    // a sample's note starts where it first reaches 1% of its peak

// Loaded samples for each instrument: a Promise of a list of
// { midi, tuningCents, buffer, offset }, created on first use.
const loadedInstruments = {};

/*
 * Finds where the note starts in a decoded sample, in seconds. Skips any
 * silence at the start (e.g. padding added by the audio encoder).
 */
function findOnset(buffer) {
    const data = buffer.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
        peak = Math.max(peak, Math.abs(data[i]));
    }
    let i = 0;
    while (i < data.length && Math.abs(data[i]) < peak * ONSET_THRESHOLD) {
        i++;
    }
    return Math.max(0, i / buffer.sampleRate - 0.002);
}

/*
 * Downloads and decodes an instrument's samples (only once per instrument).
 * Returns a Promise of the loaded samples.
 */
function loadInstrument(instrumentName) {
    if (!loadedInstruments[instrumentName]) {
        const config = INSTRUMENT_SAMPLES[instrumentName];
        const folder = new URL(config.folder, import.meta.url);
        const context = getAudioContext();

        loadedInstruments[instrumentName] = Promise.all(config.samples.map(function (sample) {
            const url = new URL(sample.file, folder);
            return fetch(url).then(function (response) {
                if (!response.ok) {
                    throw new Error("Could not load sample " + url + " (" + response.status + ")");
                }
                return response.arrayBuffer();
            }).then(function (data) {
                return context.decodeAudioData(data);
            }).then(function (buffer) {
                return {
                    midi: pitchToMidi(sample.pitch),
                    tuningCents: sample.tuningCents,
                    buffer: buffer,
                    offset: findOnset(buffer)
                };
            });
        })).catch(function (error) {
            // Forget the failed attempt so a later playMusic call can retry.
            delete loadedInstruments[instrumentName];
            throw error;
        });
    }
    return loadedInstruments[instrumentName];
}

/*
 * Returns the loaded sample closest in pitch to a MIDI note number.
 */
function nearestSample(samples, midi) {
    let best = samples[0];
    samples.forEach(function (sample) {
        if (Math.abs(sample.midi - midi) < Math.abs(best.midi - midi)) {
            best = sample;
        }
    });
    return best;
}

/*
 * Schedules a list of notes (from snippetNotes) on any audio context,
 * starting at startTime. Returns the audio sources started.
 */
function scheduleNotes(context, output, notes, startTime, samples) {
    const room = createRoom(context, output, REVERB_MIX);

    return notes.map(function (note) {
        const midi = pitchToMidi(note.pitch);
        const sample = nearestSample(samples, midi);
        const start = startTime + note.start;
        const end = start + note.length;

        // Shift the recording to the note's pitch, correcting its tuning.
        const cents = (midi - sample.midi) * 100 - sample.tuningCents;
        const source = context.createBufferSource();
        source.buffer = sample.buffer;
        source.playbackRate.value = Math.pow(2, cents / 1200);

        // Fade in very briefly, hold, then fade out at the end of the note.
        const release = Math.min(RELEASE, note.length * 0.4);
        const envelope = context.createGain();
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(NOTE_VOLUME, start + FADE_IN);
        envelope.gain.setValueAtTime(NOTE_VOLUME, end - release);
        envelope.gain.linearRampToValueAtTime(0, end);

        source.connect(envelope);
        envelope.connect(room);
        source.start(start, sample.offset);
        source.stop(end);
        return source;
    });
}

/*
 * Plays a snippet object at the given tempo (beats per minute) on the given
 * instrument. Throws if the instrument has no recorded samples. Returns
 * { done, stop(), duration }; see startPlayback in play-music-common.js.
 */
export function playMusic(snippet, tempo, instrumentName) {
    if (!(instrumentName in INSTRUMENT_SAMPLES)) {
        throw new Error("Unknown instrument: " + instrumentName);
    }
    if (!INSTRUMENT_SAMPLES[instrumentName]) {
        throw new Error("No recorded samples for " + instrumentName + " yet");
    }

    let samples = null;
    const ready = loadInstrument(instrumentName).then(function (loaded) {
        samples = loaded;
    });
    return startPlayback(snippet, tempo, ready, function (context, output, notes, startTime) {
        return scheduleNotes(context, output, notes, startTime, samples);
    });
}
