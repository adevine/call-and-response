/*
 * play-music-common.js
 *
 * Shared code for play-music-synthesized.js and play-music-recorded.js:
 * snippet timing, pitch conversion, the shared audio context, reverb, and the
 * playback object ({ done, stop(), duration }) that playMusic returns.
 *
 * Pages should not import this directly; use play-music.js.
 */

// Length of each snippet duration, in quarter notes.
const NOTE_LENGTHS = {
    "eighth": 0.5,
    "quarter": 1,
    "dotted-quarter": 1.5,
    "half": 2,
    "dotted-half": 3
};

const SOUNDING_FRACTION = 0.92;  // part of each note's length that sounds (the rest is a tiny gap)
const START_DELAY = 0.1;         // seconds between being ready to play and the first note
const STOP_FADE = 0.05;          // seconds to fade out when stopped early
const REVERB_SECONDS = 1.5;      // length of the room echo

// One audio context is shared by every playback; browsers limit how many can exist.
let sharedAudioContext = null;

/*
 * Returns the shared audio context, creating it on first use.
 */
export function getAudioContext() {
    if (!sharedAudioContext) {
        sharedAudioContext = new AudioContext();
    }
    return sharedAudioContext;
}

/*
 * Converts a snippet pitch such as "A4" or "Bb3" into a MIDI note number
 * (middle C, C4, is 60; A4 is 69).
 */
export function pitchToMidi(pitch) {
    const match = /^([A-G])(##|#|bb|b)?(\d)$/.exec(pitch);
    if (!match) {
        throw new Error("Unrecognized pitch: " + pitch);
    }
    const semitones = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]];
    const alteration = { "##": 2, "#": 1, "": 0, "b": -1, "bb": -2 }[match[2] || ""];
    return 12 * (Number(match[3]) + 1) + semitones + alteration;
}

/*
 * Converts a MIDI note number into a frequency in Hz (A4 = 440 Hz).
 */
export function midiToFrequency(midiNumber) {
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
 * Works out when each note of a snippet sounds, at a tempo in beats per minute.
 * Returns { notes, duration }, where notes is a list of
 * { pitch, start, length } (in seconds, start measured from the beginning of
 * the snippet; rests are left out) and duration is the snippet's total length.
 */
export function snippetNotes(snippet, tempo) {
    const quarterSeconds = quarterNoteSeconds(snippet.timeSignature, tempo);
    const notes = [];
    let time = 0;
    snippet.measures.forEach(function (measure) {
        measure.forEach(function (note) {
            const length = NOTE_LENGTHS[note.d];
            if (length === undefined) {
                throw new Error("Unrecognized duration: " + note.d);
            }
            const seconds = length * quarterSeconds;
            if (note.p !== "rest") {
                notes.push({ pitch: note.p, start: time, length: seconds * SOUNDING_FRACTION });
            }
            time += seconds;
        });
    });
    return { notes: notes, duration: time };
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
 * Creates a "room": sound sent to the returned node reaches destination as a
 * mix of the direct sound and a reverb. mix is how much reverb (0 to 1).
 */
export function createRoom(context, destination, mix) {
    const input = context.createGain();

    const dry = context.createGain();
    dry.gain.value = 1 - mix;
    input.connect(dry);
    dry.connect(destination);

    const wet = context.createGain();
    wet.gain.value = mix;
    const reverb = createReverb(context);
    input.connect(reverb);
    reverb.connect(wet);
    wet.connect(destination);

    return input;
}

/*
 * Starts playing a snippet and returns the playback object that playMusic
 * returns:
 *     done:     a Promise that resolves when the music finishes or is stopped
 *               (or rejects if it could not be played, e.g. samples failed to load)
 *     stop():   stops the music early
 *     duration: length of the music in seconds
 *
 * ready:    a Promise to wait for before playing (e.g. samples loading), or null.
 * schedule: function (context, output, notes, startTime) that schedules the
 *           notes (from snippetNotes) into output, and returns the audio
 *           sources it started so they can be stopped early.
 */
export function startPlayback(snippet, tempo, ready, schedule) {
    // iPhones and iPads mute Web Audio in silent mode, unless the page says that
    // playing sound is what it's for. Only Safari's engine has this setting.
    if (navigator.audioSession) {
        navigator.audioSession.type = "playback";
    }

    // Resume right away, while still inside the user's click: browsers only
    // allow audio to start in response to a user action.
    const context = getAudioContext();
    context.resume();

    const timing = snippetNotes(snippet, tempo);

    // Each playback gets its own volume control, so stop() only affects this one.
    const output = context.createGain();
    output.connect(context.destination);

    let stopped = false;
    let sources = [];
    let resolveDone;
    let rejectDone;
    const done = new Promise(function (resolve, reject) {
        resolveDone = resolve;
        rejectDone = reject;
    });

    function finish() {
        // Nothing is left to stop, so a later stop() must not cut off the room echo.
        stopped = true;
        resolveDone();
        // Disconnect once the room echo has died away.
        setTimeout(function () {
            output.disconnect();
        }, REVERB_SECONDS * 1000);
    }

    Promise.resolve(ready).then(function () {
        if (stopped) {
            return;
        }
        const startTime = context.currentTime + START_DELAY;
        sources = schedule(context, output, timing.notes, startTime);

        // A silent marker that ends exactly when the music does. Its "ended"
        // event follows the audio clock, so done resolves in time with what is heard.
        const marker = context.createConstantSource();
        marker.offset.value = 0;
        marker.connect(output);
        marker.onended = finish;
        marker.start(startTime);
        marker.stop(startTime + timing.duration);
        sources.push(marker);
    }).catch(function (error) {
        output.disconnect();
        rejectDone(error);
    });

    function stop() {
        if (stopped) {
            return;
        }
        stopped = true;
        if (sources.length === 0) {
            // Still waiting for ready: nothing is playing yet.
            finish();
            return;
        }
        const now = context.currentTime;
        output.gain.cancelScheduledValues(now);
        output.gain.setValueAtTime(output.gain.value, now);
        output.gain.linearRampToValueAtTime(0, now + STOP_FADE);
        sources.forEach(function (source) {
            source.stop(now + STOP_FADE);
        });
    }

    return {
        done: done,
        stop: stop,
        duration: timing.duration
    };
}
