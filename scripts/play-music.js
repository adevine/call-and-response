/*
 * play-music.js
 *
 * Plays a Call and Response music snippet (the JSON format stored in
 * music-snippets/). This is the only playback file pages should import: it
 * picks the sound to use for each instrument (recorded samples or a
 * synthesizer), so that choice can change here without changing any page.
 *
 * Usage, from a <script type="module">:
 *     import { playMusic } from "./scripts/play-music.js";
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
 * instrument; transpose the snippet first if needed (e.g. for cello).
 */

import { playMusic as playRecorded } from "./play-music-recorded.js";
import { playMusic as playSynthesized } from "./play-music-synthesized.js";

// Which sound each instrument uses.
const PLAYERS = {
    violin: playRecorded,
    viola: playSynthesized,
    cello: playSynthesized
};

/*
 * Plays a snippet object at the given tempo (beats per minute) on the given
 * instrument ("violin", the default, "viola" or "cello").
 *
 * Returns a playback object:
 *     done:     a Promise that resolves when the music finishes or is stopped
 *               (or rejects if it could not be played, e.g. samples failed to load)
 *     stop():   stops the music early
 *     duration: length of the music in seconds
 */
export function playMusic(snippet, tempo, instrumentName) {
    const name = instrumentName || "violin";
    const player = PLAYERS[name];
    if (!player) {
        throw new Error("Unknown instrument: " + name);
    }
    return player(snippet, tempo, name);
}
