/*
 * play-music-synthesized.js
 *
 * Plays a Call and Response music snippet (the JSON format stored in
 * music-snippets/) with the Web Audio API, using a simple synthesized
 * string sound: "violin", "viola" or "cello".
 *
 * This is an ES module that exports a single function, playMusic. Everything
 * else in this file is private to it.
 *
 * Usage, from a <script type="module">:
 *     import { playMusic } from "./scripts/play-music-synthesized.js";
 *     const playback = playMusic(snippet, 72, "violin");
 *     playback.done.then(function () { ... });   // the music has finished (or was stopped)
 *     playback.stop();                           // stop early
 *
 * Browsers only allow audio to start after a user action, so call playMusic
 * from a click (or similar) event handler.
 *
 * Tempo is in beats per minute. The beat is a quarter note in 4/4 and 3/4, and
 * a dotted quarter in 6/8 (the pulse you would tap your foot to).
 *
 * Notes are played at the pitches written in the snippet, whatever the
 * instrument; the instrument only changes the tone.
 */

// Length of each snippet duration, in quarter notes.
const NOTE_LENGTHS = {
    "eighth": 0.5,
    "quarter": 1,
    "dotted-quarter": 1.5,
    "half": 2,
    "dotted-half": 3
};

// Synthesizer settings for each instrument. The sound is a sawtooth wave (close
// to the shape of a bowed string's vibration), shaped by an envelope (how the
// bow starts and ends each note), vibrato, and filters that imitate the
// resonances of the instrument's wooden body.
const INSTRUMENTS = {
    violin: {
        attack: 0.05,           // seconds for the bow to reach full volume
        release: 0.06,          // seconds to fade out at the end of a note
        vibratoRate: 5.8,       // vibrato speed, in cycles per second
        vibratoDepth: 18,       // vibrato width, in cents (hundredths of a semitone)
        brightness: 6500,       // lowpass cutoff in Hz; lower sounds darker
        resonances: [           // body resonances: frequency (Hz), width (Q), boost (dB)
            { frequency: 280, q: 4, gain: 6 },
            { frequency: 500, q: 3, gain: 4 },
            { frequency: 2800, q: 1, gain: 5 }
        ]
    },
    viola: {
        attack: 0.06,
        release: 0.07,
        vibratoRate: 5.5,
        vibratoDepth: 18,
        brightness: 5000,
        resonances: [
            { frequency: 230, q: 4, gain: 6 },
            { frequency: 400, q: 3, gain: 4 },
            { frequency: 2000, q: 1, gain: 4 }
        ]
    },
    cello: {
        attack: 0.08,
        release: 0.09,
        vibratoRate: 5.2,
        vibratoDepth: 20,
        brightness: 3500,
        resonances: [
            { frequency: 110, q: 4, gain: 6 },
            { frequency: 200, q: 3, gain: 4 },
            { frequency: 1200, q: 1, gain: 4 }
        ]
    }
};

const SOUNDING_FRACTION = 0.92;  // part of each note's length that sounds (the rest is a tiny gap)
const NOTE_VOLUME = 0.3;       // peak volume of a single note (0 to 1)
const VIBRATO_DELAY = 0.15;      // seconds into a note before vibrato starts
const VIBRATO_RAMP = 0.25;       // seconds for vibrato to reach full width
const REVERB_SECONDS = 1.5;      // length of the room echo
const REVERB_MIX = 0.18;         // how much room echo to mix in (0 to 1)
const START_DELAY = 0.1;         // seconds between calling playMusic and the first note
const STOP_FADE = 0.05;          // seconds to fade out when stopped early

// One audio context is shared by every playback; browsers limit how many can exist.
let sharedAudioContext = null;

function getAudioContext() {
    if (!sharedAudioContext) {
        sharedAudioContext = new AudioContext();
    }
    return sharedAudioContext;
}

/*
 * Converts a snippet pitch such as "A4" or "Bb3" into a frequency in Hz
 * (A4 = 440 Hz).
 */
function pitchToFrequency(pitch) {
    const match = /^([A-G])(##|#|bb|b)?(\d)$/.exec(pitch);
    if (!match) {
        throw new Error("Unrecognized pitch: " + pitch);
    }
    const semitones = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]];
    const alteration = { "##": 2, "#": 1, "": 0, "b": -1, "bb": -2 }[match[2] || ""];
    const midiNumber = 12 * (Number(match[3]) + 1) + semitones + alteration;
    return 440 * Math.pow(2, (midiNumber - 69) / 12);
}

/*
 * Returns the length of a quarter note in seconds, for a time signature and
 * tempo. In compound meters such as 6/8, the beat is a dotted quarter.
 */
function quarterNoteSeconds(timeSignature, tempo) {
    const [numBeats, beatValue] = timeSignature.split("/").map(Number);
    const isCompound = beatValue === 8 && numBeats % 3 === 0;
    const quartersPerBeat = isCompound ? 1.5 : 1;
    return 60 / tempo / quartersPerBeat;
}

/*
 * Creates a reverb (room echo) from a burst of fading random noise.
 */
function createReverb(context) {
    const length = Math.floor(context.sampleRate * REVERB_SECONDS);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
        const data = impulse.getChannelData(channel);
        for (let i = 0; i < length; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
        }
    }
    const reverb = context.createConvolver();
    reverb.buffer = impulse;
    return reverb;
}

/*
 * Builds the instrument's sound chain (body filters plus reverb) feeding into
 * destination, and returns the node that notes should connect to.
 */
function createInstrumentChain(context, destination, instrument) {
    const input = context.createGain();

    const lowpass = context.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = instrument.brightness;
    input.connect(lowpass);

    let last = lowpass;
    instrument.resonances.forEach(function (resonance) {
        const filter = context.createBiquadFilter();
        filter.type = "peaking";
        filter.frequency.value = resonance.frequency;
        filter.Q.value = resonance.q;
        filter.gain.value = resonance.gain;
        last.connect(filter);
        last = filter;
    });

    // Mix the direct sound with a little room echo.
    const dry = context.createGain();
    dry.gain.value = 1 - REVERB_MIX;
    last.connect(dry);
    dry.connect(destination);

    const wet = context.createGain();
    wet.gain.value = REVERB_MIX;
    const reverb = createReverb(context);
    last.connect(reverb);
    reverb.connect(wet);
    wet.connect(destination);

    return input;
}

/*
 * Schedules one note. Returns the audio sources it started, so they can be
 * stopped early.
 */
function scheduleNote(context, output, frequency, start, length, instrument) {
    const end = start + length;

    // The tone itself.
    const oscillator = context.createOscillator();
    oscillator.type = "sawtooth";
    oscillator.frequency.value = frequency;

    // Volume envelope: bow in, hold, bow out. Very short notes get a shorter
    // attack and release so they still reach full volume.
    const attack = Math.min(instrument.attack, length * 0.4);
    const release = Math.min(instrument.release, length * 0.4);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(NOTE_VOLUME, start + attack);
    envelope.gain.setValueAtTime(NOTE_VOLUME, end - release);
    envelope.gain.linearRampToValueAtTime(0, end);

    // Vibrato: a slow wobble in pitch that fades in after the note starts.
    const vibrato = context.createOscillator();
    vibrato.frequency.value = instrument.vibratoRate;
    const vibratoWidth = context.createGain();
    vibratoWidth.gain.setValueAtTime(0, start + VIBRATO_DELAY);
    vibratoWidth.gain.linearRampToValueAtTime(instrument.vibratoDepth, start + VIBRATO_DELAY + VIBRATO_RAMP);
    vibrato.connect(vibratoWidth);
    vibratoWidth.connect(oscillator.detune);

    oscillator.connect(envelope);
    envelope.connect(output);

    oscillator.start(start);
    oscillator.stop(end);
    vibrato.start(start);
    vibrato.stop(end);
    return [oscillator, vibrato];
}

/*
 * Schedules a whole snippet on any audio context (including an
 * OfflineAudioContext, for rendering to a file), starting at startTime.
 * Returns { sources, endTime }.
 */
function scheduleMusic(context, destination, snippet, tempo, instrumentName, startTime) {
    const instrument = INSTRUMENTS[instrumentName];
    if (!instrument) {
        throw new Error("Unknown instrument: " + instrumentName);
    }

    const input = createInstrumentChain(context, destination, instrument);
    const quarterSeconds = quarterNoteSeconds(snippet.timeSignature, tempo);
    const sources = [];
    let time = startTime;

    snippet.measures.forEach(function (measure) {
        measure.forEach(function (note) {
            const length = NOTE_LENGTHS[note.d];
            if (length === undefined) {
                throw new Error("Unrecognized duration: " + note.d);
            }
            const seconds = length * quarterSeconds;
            if (note.p !== "rest") {
                const frequency = pitchToFrequency(note.p);
                const noteSources = scheduleNote(context, input, frequency, time, seconds * SOUNDING_FRACTION, instrument);
                sources.push(...noteSources);
            }
            time += seconds;
        });
    });

    return { sources: sources, endTime: time };
}

/*
 * Plays a snippet object at the given tempo (beats per minute) on the given
 * instrument ("violin", the default, "viola" or "cello").
 *
 * Returns a playback object:
 *     done:     a Promise that resolves when the music finishes or is stopped
 *     stop():   stops the music early
 *     duration: length of the music in seconds
 */
export function playMusic(snippet, tempo, instrumentName) {
    const context = getAudioContext();
    context.resume();

    // Each playback gets its own volume control, so stop() only affects this one.
    const output = context.createGain();
    output.connect(context.destination);

    const startTime = context.currentTime + START_DELAY;
    const scheduled = scheduleMusic(context, output, snippet, tempo, instrumentName || "violin", startTime);

    // A silent marker that ends exactly when the music does. Its "ended" event
    // follows the audio clock, so done resolves in time with what is heard.
    const marker = context.createConstantSource();
    marker.offset.value = 0;
    marker.connect(output);
    marker.start(startTime);
    marker.stop(scheduled.endTime);

    const done = new Promise(function (resolve) {
        marker.onended = function () {
            resolve();
            // Disconnect once the room echo has died away.
            setTimeout(function () {
                output.disconnect();
            }, REVERB_SECONDS * 1000);
        };
    });

    function stop() {
        const now = context.currentTime;
        output.gain.cancelScheduledValues(now);
        output.gain.setValueAtTime(output.gain.value, now);
        output.gain.linearRampToValueAtTime(0, now + STOP_FADE);
        scheduled.sources.concat([marker]).forEach(function (source) {
            source.stop(now + STOP_FADE);
        });
    }

    return {
        done: done,
        stop: stop,
        duration: scheduled.endTime - startTime
    };
}
