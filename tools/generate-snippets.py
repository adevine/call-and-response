"""Generate music snippets for Call and Response.

Writes new snippet files (000025.json, 000026.json, ...) to a folder, and adds
them to that folder's index.json (creating it if needed). Snippets follow the
format described in CLAUDE-DECISIONS.md.

How a snippet is made:
  1. Rhythm: each measure is built from beat-aligned rhythm cells (see
     HALF_MEASURE_CELLS and WHOLE_MEASURE_CELLS for 4/4, the BEAT_CELLS_3_4
     group for 3/4 and BEAT_CELLS_6_8 for 6/8), so notes sit sensibly on the
     beat. In 2 measure snippets, the second measure sometimes repeats the
     first one's rhythm (see REPEAT_RHYTHM_CHANCE), and in 3/4 and 6/8 it is
     sometimes one held note, a dotted half (see HELD_LAST_MEASURE_CHANCE).
     About 1 in 5 snippets turns one note (never the first or last) into a
     rest.
  2. Melody: a starting note, then melodic figures strung together (scale runs,
     arpeggios, neighbor notes, leaps with a step back, repeated notes, turns
     and skips; see FIGURES). Moves are counted in scale steps, so every note is
     in the key. Each figure goes up or down at random, but more often back
     toward the starting note the further the melody has wandered from it
     (see PULL_TOWARD_START). When the rhythm repeats, the second measure sometimes repeats
     the first one's melody too, moved up or down: a sequence (see
     SEQUENCE_CHANCE). Minor snippets (with --minor) use D natural minor, but
     a C that steps straight up to D is often raised to C#, the leading tone,
     which counts as part of the key (see LEADING_TONES).
  3. Accidentals (with --chromatic): 1 or 2 notes (1 to 3 in 2 measures) of
     the melody are turned into chromatic notes, each resolving by a half step
     to the next note (sharps up, flats and naturals down): a passing tone
     (G G# A, C# C B), a lower neighbor (A G# A), or an approach from another
     step or a leap (D C B, E G# A). The kinds and notes are weighted (see
     CHROMATIC_KINDS and CHROMATIC_NOTE_WEIGHTS), favoring G#, C, D# and A#
     in major, and G#, B natural, F# and Eb in minor.
  4. Checks: every note stays within the violin's first position (G3 to B5),
     the whole snippet spans at most 17 semitones (so it can be transposed into
     every key without leaving first position), there are no tritone or seventh
     leaps, a leap of a 5th or more is followed by a step back, no note is
     played more than 3 times in a row, there are no back and forth wobbles
     longer than 4 notes (e.g. E D E D E), no measure exactly repeats the
     one before, and no leap is augmented or diminished (e.g. F to G#).
  5. Variety: a large pool of different candidates is made, then snippets are
     picked one at a time, each time choosing the candidate whose motion
     (stepwise, mixed or leapy), rhythm (of each measure), repeated rhythm and
     sequence (or not), rest (or none), number and kind of accidentals (each
     accidental measured on its own), figures, starting note and register have
     been used least so far, for how common they should be. Motion and
     accidentals are measured against the melodies as first made, before any
     were rejected, as the rules reject some kinds more than others (e.g.
     leapy melodies more than stepwise ones). Two snippets are never the same
     notes and rhythm, and at most MAX_PER_SHAPE share rhythm and melodic
     shape (the same moves in scale steps from a different starting note),
     counting the snippets already in music-snippets/.

Only the settings needed so far are supported: D major or D minor, 4/4, 3/4
or 6/8, 1 or 2 measures, with or without accidentals. Other settings can be added to
SCALES, the rhythm cells, etc.

Requires Python 3; no other packages. Run by hand, never as a build step.

Usage, from the project folder:
    python3 tools/generate-snippets.py --count 100 --bars 2
    python3 tools/generate-snippets.py --count 20 --bars 2 --out scratch/sample-snippets --seed 1
    python3 tools/generate-snippets.py --count 25 --chromatic
    python3 tools/generate-snippets.py --count 50 --time 3/4
    python3 tools/generate-snippets.py --count 40 --time 6/8
    python3 tools/generate-snippets.py --count 200 --minor

Options:
    --count N    number of snippets to make (required)
    --time T     time signature, 4/4, 3/4 or 6/8 (default 4/4)
    --bars N     number of measures in each snippet, 1 or 2 (default 1)
    --chromatic  make snippets with accidentals (default: none)
    --minor      make snippets in D minor (default: D major)
    --out DIR    folder to write to (default music-snippets)
    --seed N     random seed, to make the same snippets again (default: random,
                 and the seed used is printed)
"""
import argparse
import collections
import json
import os
import random
import re
import sys

# ── Settings ─────────────────────────────────────────────────────────────

SNIPPETS_DIR = "music-snippets"

# the notes of each key from G3 to B5 (violin first position), lowest first.
# Melodies move along these lists, so they only ever use notes of the key.
SCALES = {
    "D major": ["G3", "A3", "B3", "C#4", "D4", "E4", "F#4",
                "G4", "A4", "B4", "C#5", "D5", "E5", "F#5",
                "G5", "A5", "B5"],
    # natural minor (see LEADING_TONES for the raised 7th, C#)
    "D minor": ["G3", "A3", "Bb3", "C4", "D4", "E4", "F4",
                "G4", "A4", "Bb4", "C5", "D5", "E5", "F5",
                "G5", "A5", "Bb5"],
}

# In minor, a 7th (C in D minor) that steps straight up to the tonic (D) is
# often raised a half step (C#), the leading tone. It counts as part of the
# key, not as an accidental. In LEADING_TONE_CHANCE of the snippets, every
# such C is raised, unless the leap into it would then be augmented or
# diminished (e.g. Bb to C#) or it follows another C (C C# D would sound like
# an accidental). Going down (D C Bb) the 7th stays natural.
LEADING_TONES = {"D minor": ("C", "D")}
LEADING_TONE_CHANCE = 0.5

# the widest a snippet may span, in semitones. 17 semitones or less fits every
# key within first position after transposing (see transpose-music.js).
MAX_SPAN_SEMITONES = 17

# melodies start on one of these notes (an index into the scale), so there is
# room to move both up and down: B3 to F#5
START_NOTES = range(2, 14)

# durations, counted in eighth notes
DURATION_NAMES = {1: "eighth", 2: "quarter", 3: "dotted-quarter", 4: "half", 6: "dotted-half"}

# Rhythm cells for half a 4/4 measure (2 beats), in eighth notes, with how
# often each is chosen. A measure is two of these, or one whole-measure cell.
HALF_MEASURE_CELLS = [
    ((2, 2), 4),        # quarter quarter
    ((1, 1, 2), 4),     # eighth eighth quarter
    ((2, 1, 1), 4),     # quarter eighth eighth
    ((1, 1, 1, 1), 2),  # four eighths
    ((4,), 2),          # half
    ((3, 1), 3),        # dotted quarter, eighth
    ((1, 2, 1), 1),     # eighth quarter eighth (syncopated)
]

# rhythm cells that fill a whole 4/4 measure, and how often each is chosen
# (compared with a pair of half-measure cells, whose weights are multiplied,
# and add up to 400). Together these make up about 1 in 6 rhythms.
WHOLE_MEASURE_CELLS = [
    ((6, 2), 18),        # dotted half, quarter
    ((2, 6), 15),        # quarter, dotted half
    ((2, 4, 2), 15),     # quarter half quarter (syncopated)
    ((2, 3, 1, 2), 18),  # quarter, dotted quarter, eighth, quarter
    ((3, 3, 2), 9),      # dotted quarter, dotted quarter, quarter
]

# Rhythm cells for 3/4, in eighth notes, with how often each is chosen. A
# measure is three one-beat cells, a one-beat and a two-beat cell in either
# order (their weights multiplied), or a whole-measure cell. Left out on
# purpose: two dotted quarters (3 + 3), which sounds like 6/8, and long notes
# starting off the beat (e.g. eighth, dotted quarter, quarter), which are
# sharper syncopations than the 4/4 snippets have.
BEAT_CELLS_3_4 = [
    ((2,), 3),          # quarter
    ((1, 1), 2),        # two eighths
]
TWO_BEAT_CELLS_3_4 = [
    ((4,), 5),          # half
    ((3, 1), 5),        # dotted quarter, eighth
    ((1, 2, 1), 1),     # eighth quarter eighth (syncopated)
]
WHOLE_MEASURE_CELLS_3_4 = [
    ((2, 3, 1), 12),    # quarter, dotted quarter (from beat 2), eighth
]

# Rhythm cells for 6/8, in eighth notes, with how often each is chosen. A
# measure is two one-beat cells (a beat is a dotted quarter), their weights
# multiplied. Left out on purpose: three quarters (2 + 2 + 2), which sounds like
# 3/4, notes held across the middle of the measure, and sixteenths, which the
# snippet format doesn't have.
BEAT_CELLS_6_8 = [
    ((2, 1), 4),        # quarter, eighth (the long-short lilt of 6/8)
    ((1, 1, 1), 3),     # three eighths
    ((3,), 3),          # dotted quarter
    ((1, 2), 1),        # eighth, quarter (short-long, less common)
]
# rhythms left out of 1 measure snippets, by time signature: two dotted
# quarters is only two notes, too little to be a snippet on its own
ONE_MEASURE_EXCLUDED = {"6/8": [(3, 3)]}
# rhythms that may not fill every measure of a 2 measure snippet, by time
# signature: two dotted quarters in both measures is only four plain notes
EVERY_MEASURE_EXCLUDED = {"6/8": [(3, 3)]}

# how often a snippet has a rest, and which durations a rest may have, by
# time signature (in 6/8 a rest may fill a whole beat, a dotted quarter)
REST_CHANCE = 0.2
REST_DURATIONS = {"4/4": (1, 2, 4), "3/4": (1, 2, 4), "6/8": (1, 2, 3)}

# at most this many snippets share rhythm and melodic shape (from different starting notes)
MAX_PER_SHAPE = 2

# in 2 measure snippets: how often the second measure repeats the first one's
# rhythm, and how often (of those) it repeats the melody too, moved up or down
# by one of SEQUENCE_SHIFTS scale steps (a sequence). Sequences have no rests.
REPEAT_RHYTHM_CHANCE = 0.3
SEQUENCE_CHANCE = 0.4
SEQUENCE_SHIFTS = (-2, -1, 1, 2)

# in 2 measure snippets, the chance the last measure is one held note (a dotted
# half), by time signature; a short phrase that comes to rest sounds natural in 3/4 and 6/8
HELD_LAST_MEASURE_CHANCE = {"3/4": 0.1, "6/8": 0.1}
HELD_LAST_MEASURE = {"3/4": (6,), "6/8": (6,)}


# Melodic figures: each returns a list of moves in scale steps (+1 is the next
# note of the scale up, -2 is a third down, 0 repeats the note). direction is
# +1 (up) or -1 (down).
def scale_run(rng, direction):
    return [direction] * rng.randint(2, 4)


def arpeggio(rng, direction):
    # thirds stacked into a triad or 7th chord, or a root position triad up to
    # the octave (3rd, 3rd, 4th)
    shape = rng.choice([[2, 2], [2, 2, 2], [2, 2, 3], [2, 3], [3, 2]])
    return [direction * step for step in shape]


def neighbor(rng, direction):
    return [direction, -direction]


def leap_step_back(rng, direction):
    leap = rng.choice([3, 4, 5, 7])  # a 4th, 5th, 6th or octave
    return [direction * leap, -direction]


def repeated_note(rng, direction):
    return [0]


def turn(rng, direction):
    return [direction, -direction, -direction, direction]


def skip(rng, direction):
    return [direction * rng.choice([2, 3])]  # a 3rd or 4th


# the figures, and how often each is chosen
FIGURES = [
    ("scale run", scale_run, 5),
    ("arpeggio", arpeggio, 3),
    ("neighbor", neighbor, 3),
    ("leap + step back", leap_step_back, 2),
    ("repeated note", repeated_note, 2),
    ("turn", turn, 1),
    ("skip", skip, 3),
]

# how strongly melodies are pulled back toward their starting note: the chance
# of a figure going up is 0.5, less PULL_TOWARD_START for each scale step the
# melody is above its starting note (or plus, below it), kept between
# MIN_DIRECTION_CHANCE and 1 - MIN_DIRECTION_CHANCE. Without it, longer
# melodies wander out of range, and the leapy ones are rejected most.
PULL_TOWARD_START = 0.1
MIN_DIRECTION_CHANCE = 0.15

# a melody's motion is "stepwise" if at least this share of its moves are
# steps, "mixed" if at least MIXED_MOTION_STEPS are, otherwise "leapy"
STEPWISE_MOTION_STEPS = 0.75
MIXED_MOTION_STEPS = 0.5

# Accidentals (see add_chromatic_notes()): how many chromatic notes a snippet
# has (with their weights), by number of measures, how often each kind is
# chosen, and the longest a chromatic note may be (in eighth notes)
CHROMATIC_COUNTS = {1: [(1, 70), (2, 30)], 2: [(1, 45), (2, 35), (3, 20)]}
CHROMATIC_KINDS = [("passing", 45), ("lower neighbor", 35), ("approach", 20)]
CHROMATIC_MAX_DURATION = 2

# how often each chromatic note is chosen, by key. G# (leading up to A, the
# 5th) is the most typical accidental in D major, then C natural (the flattened
# 7th), D# and A#. F natural and C natural can resolve both up and down, so
# without weights they would crowd out the rest. A lower neighbor can only use
# the notes that resolve up (sharps, and F or C natural going to F# or C#).
CHROMATIC_NOTE_WEIGHTS = {
    "D major": {"G#": 25, "C": 20, "D#": 15, "A#": 12, "F": 8, "Bb": 8, "Eb": 5, "Ab": 3},
    # D minor: G# (leading up to A, the 5th), B natural (from melodic minor),
    # F# (the raised 3rd), Eb (falling to the tonic), D# and Ab. Odd spellings
    # (Db, Gb, Cb) are left out, and so is C#, which is part of the key going
    # up to D (see LEADING_TONES).
    "D minor": {"G#": 25, "B": 20, "F#": 20, "Eb": 15, "D#": 12, "Ab": 8},
}

# how much each feature counts when picking for variety (see pick_varied())
VARIETY_WEIGHTS = {"motion": 3, "rhythm": 3, "rhythm2": 3, "repeated": 1, "sequence": 1,
                   "rest": 2, "accidentals": 2, "chromatic": 3, "figures": 2, "start": 1, "register": 1}

# features that hold several values (one for each chromatic note), each
# measured on its own rather than as a combination, as most combinations are rare
MULTI_VALUE_FEATURES = {"chromatic"}

# ── Pitches ──────────────────────────────────────────────────────────────

SEMITONES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
ALTERATIONS = {"bb": -2, "b": -1, "": 0, "#": 1, "##": 2}


LETTERS = "CDEFGAB"
ACCIDENTALS = {value: text for text, value in ALTERATIONS.items()}

# the sizes a move between two notes may be, in semitones, for each number of
# letters it moves (e.g. a 3rd, 2 letters, is 3 or 4 semitones). Tritones and 7ths are
# left out on purpose, and so are augmented and diminished leaps (e.g. F to
# G#, 1 letter but 3 semitones), apart from the chromatic half step on the
# same letter (e.g. F to F#), which resolves a chromatic note.
ALLOWED_INTERVALS = {0: (0, 1), 1: (1, 2), 2: (3, 4), 3: (5,), 4: (7,), 5: (8, 9), 7: (12,)}


def split_pitch(pitch):
    """A pitch such as "F#4" as (letter, alteration, octave), e.g. ("F", 1, 4)."""
    match = re.match(r"^([A-G])(##|#|bb|b)?(\d)$", pitch)
    return match.group(1), ALTERATIONS[match.group(2) or ""], int(match.group(3))


def midi_number(pitch):
    """MIDI number of a pitch such as "F#4" (middle C, C4, is 60)."""
    letter, alteration, octave = split_pitch(pitch)
    return 12 * (octave + 1) + SEMITONES[letter] + alteration


def letter_position(pitch):
    """A pitch's position counting only letters (C0 is 0, D0 is 1, ... C1 is 7)."""
    letter, _, octave = split_pitch(pitch)
    return octave * 7 + LETTERS.index(letter)


def key_alterations(key):
    """The sharp or flat of each letter in a key, e.g. D major has F and C sharp."""
    return {split_pitch(pitch)[0]: split_pitch(pitch)[1] for pitch in SCALES[key]}


# ── Rhythms ──────────────────────────────────────────────────────────────

def all_rhythms(time_signature, bars):
    """Every one-measure rhythm the cells can make for a time signature, as
    (durations, weight), for snippets of bars measures."""
    rhythms = []
    if time_signature == "4/4":
        for first, first_weight in HALF_MEASURE_CELLS:
            for second, second_weight in HALF_MEASURE_CELLS:
                rhythms.append((first + second, first_weight * second_weight))
        for cell, weight in WHOLE_MEASURE_CELLS:
            rhythms.append((cell, weight))
    elif time_signature == "3/4":
        for a, a_weight in BEAT_CELLS_3_4:
            for b, b_weight in BEAT_CELLS_3_4:
                for c, c_weight in BEAT_CELLS_3_4:
                    rhythms.append((a + b + c, a_weight * b_weight * c_weight))
        for beat, beat_weight in BEAT_CELLS_3_4:
            for pair, pair_weight in TWO_BEAT_CELLS_3_4:
                rhythms.append((beat + pair, beat_weight * pair_weight))
                rhythms.append((pair + beat, beat_weight * pair_weight))
        for cell, weight in WHOLE_MEASURE_CELLS_3_4:
            rhythms.append((cell, weight))
    elif time_signature == "6/8":
        for first, first_weight in BEAT_CELLS_6_8:
            for second, second_weight in BEAT_CELLS_6_8:
                rhythms.append((first + second, first_weight * second_weight))
    else:
        sys.exit("Unsupported time signature: " + time_signature)
    if bars == 1:
        excluded = ONE_MEASURE_EXCLUDED.get(time_signature, [])
        rhythms = [(durations, weight) for durations, weight in rhythms if durations not in excluded]
    return rhythms


def add_rest(rng, durations, time_signature):
    """Turns one note (never the first or last) into a rest. Returns a list of
    (duration, is_rest), or None if no note can become a rest. A rest at the
    end would sound much like the note before it being longer."""
    places = [i for i in range(1, len(durations) - 1) if durations[i] in REST_DURATIONS[time_signature]]
    # leave at least two notes to play
    if not places or len(durations) < 3:
        return None
    rest = rng.choice(places)
    return [(duration, i == rest) for i, duration in enumerate(durations)]


# ── Melodies ─────────────────────────────────────────────────────────────

def melody_moves(rng, count):
    """count moves (in scale steps) made of melodic figures, and the figure names."""
    names = [name for name, _, _ in FIGURES]
    weights = [weight for _, _, weight in FIGURES]
    moves, used = [], []
    while len(moves) < count:
        name = rng.choices(names, weights)[0]
        figure = next(function for figure_name, function, _ in FIGURES if figure_name == name)
        # more often back toward the starting note, the further away the melody is
        up_chance = 0.5 - PULL_TOWARD_START * sum(moves)
        up_chance = min(1 - MIN_DIRECTION_CHANCE, max(MIN_DIRECTION_CHANCE, up_chance))
        moves += figure(rng, 1 if rng.random() < up_chance else -1)
        used.append(name)
    # a figure cut short at the end of the measure still counts, as it was heard in part
    return moves[:count], used


def motion(moves):
    """Whether a melody is "stepwise", "mixed" or "leapy" (see STEPWISE_MOTION_STEPS)."""
    steps = sum(1 for move in moves if abs(move) == 1) / max(1, len(moves))
    if steps >= STEPWISE_MOTION_STEPS:
        return "stepwise"
    return "mixed" if steps >= MIXED_MOTION_STEPS else "leapy"


def check_melody(scale, start, moves):
    """The melody's notes (indexes into the scale), or None if it breaks a rule."""
    notes = [start]
    for move in moves:
        notes.append(notes[-1] + move)
    if min(notes) < 0 or max(notes) >= len(scale):
        return None

    numbers = [midi_number(scale[note]) for note in notes]
    if max(numbers) - min(numbers) > MAX_SPAN_SEMITONES:
        return None

    repeats = 0
    reversals = 0
    for i, move in enumerate(moves):
        # no back and forth wobbles longer than 4 notes (e.g. E D E D is fine, E D E D E is not)
        reversals = reversals + 1 if i > 0 and move != 0 and move == -moves[i - 1] else 0
        if reversals > 2:
            return None
        interval = abs(numbers[i + 1] - numbers[i])
        # no tritones (6 semitones), 7ths (10 or 11), or anything wider than an octave
        if interval in (6, 10, 11) or interval > 12:
            return None
        # after a leap of a 5th or more, step back the other way
        if abs(move) >= 4 and i + 1 < len(moves):
            following = moves[i + 1]
            if following * move >= 0 or abs(following) > 1:
                return None
        # at most 3 of the same note in a row
        repeats = repeats + 1 if move == 0 else 0
        if repeats > 2:
            return None
    return notes


def chromatic_note(target, from_below, key):
    """The chromatic note a half step below target (from_below) or above it,
    which resolves to target, or None if that note is in the key. From below
    it is spelled with a sharp on the letter below (G# to A), or as a natural
    where that would need E# or B# (F to F#, C to C#). From above it is spelled
    with a flat or natural on the letter above (Bb to A, F to E)."""
    letter, alteration, octave = split_pitch(target)
    step = -1 if from_below else 1
    position = LETTERS.index(letter) + step
    other_letter = LETTERS[position % 7]
    other_octave = octave + position // 7
    wanted = midi_number(target) + step
    other_alteration = wanted - midi_number(other_letter + str(other_octave))
    if from_below and other_alteration > 0 and other_letter in "EB":
        # E# or B#: use the target's own letter, lowered (F for F#, C for C#)
        other_letter, other_alteration, other_octave = letter, alteration - 1, octave
    if other_alteration not in ACCIDENTALS:
        return None
    if key_alterations(key)[other_letter] == other_alteration:
        return None  # in the key, so not chromatic
    return other_letter + ACCIDENTALS[other_alteration] + str(other_octave)


def choose_chromatic_note(rng, key):
    """The (kind, note name) of a snippet's first chromatic note, e.g.
    ("passing", "G#"), chosen by CHROMATIC_KINDS and CHROMATIC_NOTE_WEIGHTS
    before the melody is looked at (rather than from what fits it), so that
    each is as common as the weights say."""
    rising = {re.sub(r"\d", "", chromatic_note(pitch, True, key))
              for pitch in SCALES[key] if chromatic_note(pitch, True, key)}
    kind = rng.choices([k for k, _ in CHROMATIC_KINDS], [w for _, w in CHROMATIC_KINDS])[0]
    notes = [(note, weight) for note, weight in CHROMATIC_NOTE_WEIGHTS[key].items()
             if kind != "lower neighbor" or note in rising]
    return kind, rng.choices([n for n, _ in notes], [w for _, w in notes])[0]


def add_chromatic_notes(rng, key, pitches, events, first, count):
    """Turns count notes of a melody (pitches, changed in place) into chromatic
    notes, and returns their (kind, note name) pairs, or None if they don't
    fit. The first is the given (kind, note name). Any more are chosen from
    whatever fits the melody, weighted by CHROMATIC_KINDS and
    CHROMATIC_NOTE_WEIGHTS: requiring a chosen kind and note for every one
    would almost never fit a short melody.

    A chromatic note is never the first or last note, is at most
    CHROMATIC_MAX_DURATION long, and is followed straight away (no rest) by the
    note it resolves to, a half step away. No two chromatic notes are next to
    each other, and raised leading tones (C# D in D minor) are left as they
    are. Its kind depends on the note before it:
      passing:        a half step the other side, a whole step from the
                      resolution (G G# A, C# C B)
      lower neighbor: the same note as the resolution (A G# A). Upper
                      neighbors (A Bb A) are not used.
      approach:       anything else (D C B, D G# A)"""
    # which event each note is, to find its length and whether a rest follows it
    note_events = [i for i, (_, is_rest) in enumerate(events) if not is_rest]
    # raised leading tones (in minor, the only notes outside the key so far)
    # and the tonics they lead to are left as they are
    alterations = key_alterations(key)
    leading = {i for i, pitch in enumerate(pitches) if split_pitch(pitch)[1] != alterations[split_pitch(pitch)[0]]}
    kind_weights = dict(CHROMATIC_KINDS)
    note_weights = CHROMATIC_NOTE_WEIGHTS[key]
    altered = set()
    placed = []
    for n in range(count):
        options = []
        for i in range(1, len(pitches) - 1):
            if altered & {i - 1, i, i + 1} or leading & {i - 1, i}:
                continue
            if note_events[i + 1] != note_events[i] + 1 or events[note_events[i]][0] > CHROMATIC_MAX_DURATION:
                continue
            before, after = midi_number(pitches[i - 1]), midi_number(pitches[i + 1])
            for from_below in (True, False):
                chromatic = chromatic_note(pitches[i + 1], from_below, key)
                if chromatic is None:
                    continue
                if before == after:
                    if not from_below:
                        continue  # upper neighbor
                    kind = "lower neighbor"
                elif abs(before - midi_number(chromatic)) == 1 and abs(before - after) == 2:
                    kind = "passing"
                else:
                    kind = "approach"
                name = re.sub(r"\d", "", chromatic)
                if name not in note_weights:
                    continue  # a note this key doesn't use as an accidental
                if n > 0 or (kind, name) == first:
                    options.append((i, chromatic, (kind, name)))
        if not options:
            return None
        weights = [kind_weights[pair[0]] * note_weights[pair[1]] for _, _, pair in options]
        i, chromatic, pair = rng.choices(options, weights)[0]
        pitches[i] = chromatic
        altered.add(i)
        placed.append(pair)
    return placed


def raise_leading_tones(rng, key, pitches, events):
    """In minor, in LEADING_TONE_CHANCE of snippets, raises every 7th that
    steps straight up (no rest between) to the tonic, e.g. C D becomes C# D
    (pitches is changed in place), unless the leap into it would then not be
    one of ALLOWED_INTERVALS, or the note before is also a 7th (C C# D). Returns whether any note was raised."""
    if key not in LEADING_TONES or rng.random() >= LEADING_TONE_CHANCE:
        return False
    seventh, tonic = LEADING_TONES[key]
    note_events = [i for i, (_, is_rest) in enumerate(events) if not is_rest]
    raised = False
    for i in range(len(pitches) - 1):
        letter, alteration, octave = split_pitch(pitches[i])
        if letter != seventh or alteration != key_alterations(key)[seventh]:
            continue
        if note_events[i + 1] != note_events[i] + 1:
            continue  # a rest between
        if letter_position(pitches[i + 1]) != letter_position(pitches[i]) + 1:
            continue  # not a step up to the tonic
        candidate = seventh + ACCIDENTALS[alteration + 1] + str(octave)
        if i > 0 and split_pitch(pitches[i - 1])[0] == seventh:
            continue  # C C# D would sound like an accidental, not the key
        if i > 0:
            letters = abs(letter_position(candidate) - letter_position(pitches[i - 1]))
            semitones = abs(midi_number(candidate) - midi_number(pitches[i - 1]))
            if semitones not in ALLOWED_INTERVALS.get(letters, ()):
                continue
        pitches[i] = candidate
        raised = True
    return raised


def check_pitches(pitches):
    """Whether the actual notes (with any accidentals) follow the rules: within
    G3 to B5 and MAX_SPAN_SEMITONES, only ALLOWED_INTERVALS, a step back the
    other way after a leap of a 5th or more, and no back and forth wobbles
    longer than 4 notes. (check_melody() checks the melody before any
    accidentals, which can make a wobble, e.g. A G A F# A becomes A G# A G# A.)"""
    numbers = [midi_number(pitch) for pitch in pitches]
    if min(numbers) < midi_number("G3") or max(numbers) > midi_number("B5"):
        return False
    if max(numbers) - min(numbers) > MAX_SPAN_SEMITONES:
        return False
    reversals = 0
    for i in range(len(pitches) - 1):
        letters = abs(letter_position(pitches[i + 1]) - letter_position(pitches[i]))
        semitones = numbers[i + 1] - numbers[i]
        reversals = reversals + 1 if i > 0 and semitones != 0 and semitones == numbers[i - 1] - numbers[i] else 0
        if reversals > 2:
            return False
        if abs(semitones) not in ALLOWED_INTERVALS.get(letters, ()):
            return False
        if letters >= 4 and i + 2 < len(pitches):
            following = numbers[i + 2] - numbers[i + 1]
            following_letters = abs(letter_position(pitches[i + 2]) - letter_position(pitches[i + 1]))
            if following * semitones >= 0 or following_letters > 1:
                return False
    return True


def shape_of(events, pitches, key):
    """A snippet's rhythm and melodic shape: its notes and rests, the moves
    between its notes counted in letters, and each note's accidental compared
    with the key. Snippets whose melodies are the same moves from a different
    starting note share a shape."""
    alterations = key_alterations(key)
    moves = tuple(letter_position(b) - letter_position(a) for a, b in zip(pitches, pitches[1:]))
    accidentals = tuple(split_pitch(p)[1] - alterations[split_pitch(p)[0]] for p in pitches)
    return (tuple(events), moves, accidentals)


# ── Making snippets ──────────────────────────────────────────────────────

def make_candidate(rng, key, chromatic, time_signature, rhythms, bars, made_counts):
    """One random snippet that follows the rules, as a dictionary of its notes
    and features, or None if this attempt broke a rule. Adds the motion and
    accidentals of every melody made, rejected or not, to made_counts."""
    def random_rhythm():
        return rng.choices([r for r, _ in rhythms], [w for _, w in rhythms])[0]

    # the rhythm of each measure
    bar_rhythms = [random_rhythm()]
    repeated = False
    held_chance = HELD_LAST_MEASURE_CHANCE.get(time_signature, 0)
    for i in range(1, bars):
        if i == bars - 1 and held_chance and rng.random() < held_chance:
            bar_rhythms.append(HELD_LAST_MEASURE[time_signature])
        elif rng.random() < REPEAT_RHYTHM_CHANCE:
            bar_rhythms.append(bar_rhythms[-1])
            repeated = True
        else:
            bar_rhythms.append(random_rhythm())
    if bars > 1 and len(set(bar_rhythms)) == 1 and bar_rhythms[0] in EVERY_MEASURE_EXCLUDED.get(time_signature, []):
        return None
    sequence = bars == 2 and repeated and rng.random() < SEQUENCE_CHANCE

    durations = tuple(d for rhythm in bar_rhythms for d in rhythm)
    if not sequence and rng.random() < REST_CHANCE:
        events = add_rest(rng, durations, time_signature)
        if events is None:
            return None
    else:
        events = [(duration, False) for duration in durations]

    note_count = sum(1 for _, is_rest in events if not is_rest)
    if sequence:
        # the first measure's moves, a move to the second measure's first note
        # (the first measure's first note, shifted), then the same moves again
        first_moves, figures = melody_moves(rng, len(bar_rhythms[0]) - 1)
        shift = rng.choice(SEQUENCE_SHIFTS)
        moves = first_moves + [shift - sum(first_moves)] + first_moves
    else:
        moves, figures = melody_moves(rng, note_count - 1)
    made_counts["motion"][motion(moves)] += 1
    scale = SCALES[key]
    start = rng.choice(START_NOTES)
    notes = check_melody(scale, start, moves)
    if notes is None:
        return None

    pitches = [scale[note] for note in notes]
    leading_tone = raise_leading_tones(rng, key, pitches, events)
    kinds = []
    if chromatic:
        counts = CHROMATIC_COUNTS[bars]
        count = rng.choices([c for c, _ in counts], [w for _, w in counts])[0]
        first = choose_chromatic_note(rng, key)
        made_counts["chromatic"][first] += 1
        kinds = add_chromatic_notes(rng, key, pitches, events, first, count)
        if kinds is None:
            return None
        made_counts["chromatic"].update(kinds[1:])
    if not check_pitches(pitches):
        return None

    # the notes and rests, split into measures
    pitch_list = pitches
    pitches = iter(pitch_list)
    all_notes = [{"p": "rest" if is_rest else next(pitches), "d": DURATION_NAMES[duration]}
                 for duration, is_rest in events]
    measures = []
    for rhythm in bar_rhythms:
        measures.append(all_notes[:len(rhythm)])
        all_notes = all_notes[len(rhythm):]
    # a measure that exactly repeats the one before is too easy to play back
    if any(measures[i] == measures[i - 1] for i in range(1, len(measures))):
        return None

    average = sum(notes) / len(notes)
    return {
        "key": key,
        "measures": measures,
        "shape": shape_of(events, pitch_list, key),
        "rhythm": bar_rhythms[0],
        "rhythm2": bar_rhythms[1] if bars > 1 else None,
        "repeated": repeated,
        "sequence": sequence,
        "motion": motion(moves),
        "rest": any(is_rest for _, is_rest in events),
        "leading tone": leading_tone,
        "accidentals": len(kinds),
        "chromatic": tuple(sorted(kinds)),
        "figures": frozenset(figures),
        "start": scale[start],
        "register": "low" if average < 6 else "high" if average > 10 else "middle",
        "notes": note_count,
    }


def snippet_shape(snippet):
    """The rhythm and melodic shape of a snippet file, and its starting
    note, to compare with candidates."""
    if snippet["key"] not in SCALES:
        return None, None  # a key we don't generate, so it can't match
    events, pitches = [], []
    for measure in snippet["measures"]:
        for note in measure:
            duration = next(d for d, name in DURATION_NAMES.items() if name == note["d"])
            events.append((duration, note["p"] == "rest"))
            if note["p"] != "rest":
                pitches.append(note["p"])
    return shape_of(events, pitches, snippet["key"]), pitches[0]


def pick_varied(rng, candidates, count, intended, shape_counts):
    """Picks count candidates one at a time, each time taking the one whose
    features have been picked least so far (ties broken at random). Use is
    measured against how common each feature should be, so common rhythms are
    still picked more often than rare ones, just never in clumps.

    intended gives the share each value of a feature should have, e.g. each
    rhythm's share from the rhythm weights. Features not in it use their share
    of the pool. (Pool shares would be wrong for rhythms: a rhythm with few
    notes can only make a few different melodies, so it is rare in the pool
    however often it should be picked.)

    shape_counts counts the snippets already made with each shape; no shape
    is picked once it has MAX_PER_SHAPE."""
    remaining = list(candidates)

    # a candidate's values of a feature: one, or several for MULTI_VALUE_FEATURES
    def values(candidate, feature):
        return candidate[feature] if feature in MULTI_VALUE_FEATURES else (candidate[feature],)

    shares = {}
    for feature in VARIETY_WEIGHTS:
        if feature in intended:
            shares[feature] = intended[feature]
        else:
            counts = collections.Counter(v for c in remaining for v in values(c, feature))
            total = sum(counts.values())
            shares[feature] = {value: n / total for value, n in counts.items()}
    used = {feature: collections.Counter() for feature in VARIETY_WEIGHTS}
    rng.shuffle(remaining)
    picked = []
    while remaining and len(picked) < count:
        def score(candidate):
            total = 0
            for feature, weight in VARIETY_WEIGHTS.items():
                feature_values = values(candidate, feature)
                if feature_values:
                    total += weight * sum((used[feature][v] + 1) / shares[feature][v]
                                          for v in feature_values) / len(feature_values)
            return total
        remaining = [c for c in remaining if shape_counts[c["shape"]] < MAX_PER_SHAPE]
        if not remaining:
            break
        best = min(remaining, key=score)
        remaining.remove(best)
        picked.append(best)
        shape_counts[best["shape"]] += 1
        for feature in VARIETY_WEIGHTS:
            used[feature].update(values(best, feature))
    return picked


# ── Files ────────────────────────────────────────────────────────────────

def load_snippets(folder):
    """Every snippet in a folder, by file name (an empty dictionary if the folder doesn't exist)."""
    snippets = {}
    if os.path.isdir(folder):
        for name in sorted(os.listdir(folder)):
            if re.match(r"^\d{6}\.json$", name):
                with open(os.path.join(folder, name)) as f:
                    snippets[name] = json.load(f)
    return snippets


def snippet_text(snippet):
    """A snippet as JSON text, laid out like the existing files (one note per line)."""
    lines = [
        "{",
        '    "key": %s,' % json.dumps(snippet["key"]),
        '    "chromatic": %s,' % json.dumps(snippet["chromatic"]),
        '    "timeSignature": %s,' % json.dumps(snippet["timeSignature"]),
        '    "measures": [',
    ]
    for m, measure in enumerate(snippet["measures"]):
        lines.append("        [")
        for n, note in enumerate(measure):
            comma = "," if n < len(measure) - 1 else ""
            lines.append('            { "p": %s, "d": %s }%s' % (json.dumps(note["p"]), json.dumps(note["d"]), comma))
        lines.append("        ]" + ("," if m < len(snippet["measures"]) - 1 else ""))
    lines += ["    ]", "}"]
    return "\n".join(lines) + "\n"


def index_text(entries):
    """index.json as text, one snippet per line like the existing file."""
    lines = ["{", '    "snippets": [']
    for i, entry in enumerate(entries):
        comma = "," if i < len(entries) - 1 else ""
        lines.append('        { "file": %s, "majorKey": %s, "chromatic": %s, "timeSignature": %s, "bars": %d }%s' % (
            json.dumps(entry["file"]), json.dumps(entry["majorKey"]), json.dumps(entry["chromatic"]),
            json.dumps(entry["timeSignature"]), entry["bars"], comma))
    lines += ["    ]", "}"]
    return "\n".join(lines) + "\n"


def print_summary(picked):
    """Prints how often each rhythm, figure, starting note, etc. was used."""
    def show(title, counter):
        print("\n" + title + ":")
        for value, n in counter.most_common():
            print("  %3d  %s" % (n, value))

    def rhythm_name(measure):
        return " ".join(("rest-" if n["p"] == "rest" else "") + n["d"] for n in measure)

    show("Measure rhythms (every measure)", collections.Counter(rhythm_name(m) for c in picked for m in c["measures"]))
    show("Figures (snippets using each)", collections.Counter(f for c in picked for f in c["figures"]))
    show("Number of notes", collections.Counter(c["notes"] for c in picked))
    show("Starting notes", collections.Counter(c["start"] for c in picked))
    show("Last notes", collections.Counter([n["p"] for n in c["measures"][-1] if n["p"] != "rest"][-1] for c in picked))
    show("Register", collections.Counter(c["register"] for c in picked))
    show("Motion", collections.Counter(c["motion"] for c in picked))
    if any(c["chromatic"] for c in picked):
        show("Accidentals (kinds in each snippet)", collections.Counter(
            ", ".join(kind for kind, _ in c["chromatic"]) for c in picked))
        show("Chromatic notes", collections.Counter(name for c in picked for _, name in c["chromatic"]))
    if any(c["key"] in LEADING_TONES for c in picked):
        print("\nWith a raised leading tone: %d of %d" % (sum(1 for c in picked if c["leading tone"]), len(picked)))
    print("\nWith a rest: %d of %d" % (sum(1 for c in picked if c["rest"]), len(picked)))
    if picked[0]["rhythm2"] is not None:
        print("Second measure repeats the first one's rhythm: %d of %d" % (sum(1 for c in picked if c["repeated"]), len(picked)))
        print("Sequences: %d of %d" % (sum(1 for c in picked if c["sequence"]), len(picked)))


def main():
    parser = argparse.ArgumentParser(description="Generate Call and Response music snippets.")
    parser.add_argument("--count", type=int, required=True)
    parser.add_argument("--out", default=SNIPPETS_DIR)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--time", choices=["4/4", "3/4", "6/8"], default="4/4")
    parser.add_argument("--bars", type=int, choices=[1, 2], default=1)
    parser.add_argument("--chromatic", action="store_true")
    parser.add_argument("--minor", action="store_true")
    args = parser.parse_args()

    # the only key supported so far
    key = "D minor" if args.minor else "D major"
    chromatic, time_signature, bars = args.chromatic, args.time, args.bars

    seed = args.seed if args.seed is not None else random.randrange(1000000)
    rng = random.Random(seed)
    print("Seed: %d" % seed)

    # shapes and starting notes already used, by the main snippets and anything already in the output folder
    existing = load_snippets(SNIPPETS_DIR)
    existing.update(load_snippets(args.out))
    used = [snippet_shape(s) for s in existing.values()]
    used_melodies = set(used)
    shape_counts = collections.Counter(shape for shape, _ in used)

    # a pool of different candidates, much larger than needed, to pick a varied set from
    rhythms = all_rhythms(time_signature, bars)
    made_counts = {"motion": collections.Counter(), "chromatic": collections.Counter()}
    pool = {}
    attempts = 0
    while len(pool) < args.count * 30 and attempts < args.count * 3000:
        attempts += 1
        candidate = make_candidate(rng, key, chromatic, time_signature, rhythms, bars, made_counts)
        if candidate:
            melody = (candidate["shape"], candidate["start"])
            if melody not in used_melodies and shape_counts[candidate["shape"]] < MAX_PER_SHAPE:
                pool[melody] = candidate
    total_weight = sum(weight for _, weight in rhythms)
    rhythm_shares = {durations: weight / total_weight for durations, weight in rhythms}
    held = HELD_LAST_MEASURE_CHANCE.get(time_signature, 0) if bars > 1 else 0
    rhythm2_shares = {durations: share * (1 - held) for durations, share in rhythm_shares.items()}
    if held:
        rhythm2_shares[HELD_LAST_MEASURE[time_signature]] = held
    repeat_share = REPEAT_RHYTHM_CHANCE * (1 - held)
    intended = {
        "rhythm": rhythm_shares,
        "rhythm2": rhythm2_shares if bars > 1 else {None: 1},
        "repeated": {True: repeat_share, False: 1 - repeat_share} if bars > 1 else {False: 1},
        "sequence": {True: repeat_share * SEQUENCE_CHANCE, False: 1 - repeat_share * SEQUENCE_CHANCE}
                    if bars == 2 else {False: 1},
        "rest": {True: REST_CHANCE, False: 1 - REST_CHANCE},
        "accidentals": ({c: w / sum(w for _, w in CHROMATIC_COUNTS[bars]) for c, w in CHROMATIC_COUNTS[bars]}
                        if chromatic else {0: 1}),
    }
    # the shares of the melodies as first made, before any were rejected
    for feature in ("motion", "chromatic"):
        if made_counts[feature]:
            total = sum(made_counts[feature].values())
            intended[feature] = {value: n / total for value, n in made_counts[feature].items()}
    picked = pick_varied(rng, pool.values(), args.count, intended, shape_counts)
    if len(picked) < args.count:
        sys.exit("Only found %d different snippets" % len(picked))

    # write the snippet files, numbered after the highest already in the output folder
    os.makedirs(args.out, exist_ok=True)
    index_path = os.path.join(args.out, "index.json")
    entries = []
    if os.path.exists(index_path):
        with open(index_path) as f:
            entries = json.load(f)["snippets"]
    numbers = [int(name[:6]) for name in load_snippets(args.out)]
    next_number = max(numbers, default=0) + 1
    for candidate in picked:
        name = "%06d.json" % next_number
        next_number += 1
        snippet = {"key": key, "chromatic": chromatic, "timeSignature": time_signature,
                   "measures": candidate["measures"]}
        with open(os.path.join(args.out, name), "w") as f:
            f.write(snippet_text(snippet))
        entries.append({"file": name, "majorKey": key.endswith("major"), "chromatic": chromatic,
                        "timeSignature": time_signature, "bars": bars})
    with open(index_path, "w") as f:
        f.write(index_text(entries))

    print("Wrote %d snippets to %s (%s to %s), from a pool of %d" % (
        len(picked), args.out, "%06d" % (next_number - len(picked)), "%06d" % (next_number - 1), len(pool)))
    print_summary(picked)


if __name__ == "__main__":
    main()
