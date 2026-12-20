/*
 * play-music-synthesized.js
 *
 * Plays a Call and Response music snippet with a synthesized string sound:
 * "violin", "viola" or "cello". Exports playMusic.
 *
 * Pages should not import this directly; use play-music.js, which picks the
 * synthesized or recorded sound for each instrument.
 *
 * Notes are played at the pitches written in the snippet, whatever the
 * instrument; the instrument only changes the tone.
 */

import { createRoom, midiToFrequency, pitchToMidi, startPlayback } from "./play-music-common.js";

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

const NOTE_VOLUME = 0.3;         // peak volume of a single note (0 to 1)
const VIBRATO_DELAY = 0.15;      // seconds into a note before vibrato starts
const VIBRATO_RAMP = 0.25;       // seconds for vibrato to reach full width
const REVERB_MIX = 0.18;         // how much room echo to mix in (0 to 1)

/*
 * Builds the instrument's sound chain (body filters, then the room) feeding
 * into destination, and returns the node that notes should connect to.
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

    last.connect(createRoom(context, destination, REVERB_MIX));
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
 * Schedules a list of notes (from snippetNotes) on any audio context,
 * starting at startTime. Returns the audio sources started.
 */
function scheduleNotes(context, output, notes, startTime, instrument) {
    const input = createInstrumentChain(context, output, instrument);
    const sources = [];
    notes.forEach(function (note) {
        const frequency = midiToFrequency(pitchToMidi(note.pitch));
        sources.push(...scheduleNote(context, input, frequency, startTime + note.start, note.length, instrument));
    });
    return sources;
}

/*
 * Plays a snippet object at the given tempo (beats per minute) on the given
 * instrument ("violin", "viola" or "cello"). Returns { done, stop(), duration };
 * see startPlayback in play-music-common.js.
 */
export function playMusic(snippet, tempo, instrumentName) {
    const instrument = INSTRUMENTS[instrumentName];
    if (!instrument) {
        throw new Error("Unknown instrument: " + instrumentName);
    }
    return startPlayback(snippet, tempo, null, function (context, output, notes, startTime) {
        return scheduleNotes(context, output, notes, startTime, instrument);
    });
}
