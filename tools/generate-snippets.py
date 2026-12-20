"""Generate music snippets for Call and Response.

Writes new snippet files (000025.json, 000026.json, ...) to a folder, and adds
them to that folder's index.json (creating it if needed). Snippets follow the
format described in CLAUDE.md.

How a snippet is made:
  1. Rhythm: each measure is built from beat-aligned rhythm cells (see
     HALF_MEASURE_CELLS and WHOLE_MEASURE_CELLS), so notes sit sensibly on the
     beat. In 2 measure snippets, the second measure sometimes repeats the
     first one's rhythm (see REPEAT_RHYTHM_CHANCE). About 1 in 5 snippets turns
     one note (never the first or last) into a rest.
  2. Melody: a starting note, then melodic figures strung together (scale runs,
     arpeggios, neighbor notes, leaps with a step back, repeated notes, turns
     and skips; see FIGURES). Moves are counted in scale steps, so every note is
     in the key. Each figure goes up or down at random, but more often back
     toward the starting note the further the melody has wandered from it
     (see PULL_TOWARD_START). When the rhythm repeats, the second measure sometimes repeats
     the first one's melody too, moved up or down: a sequence (see
     SEQUENCE_CHANCE).
  3. Checks: every note stays within the violin's first position (G3 to B5),
     the whole snippet spans at most 17 semitones (so it can be transposed into
     every key without leaving first position), there are no tritone or seventh
     leaps, a leap of a 5th or more is followed by a step back, no note is
     played more than 3 times in a row, there are no back and forth wobbles
     longer than 4 notes (e.g. E D E D E), and no measure exactly repeats the
     one before.
  4. Variety: a large pool of different candidates is made, then snippets are
     picked one at a time, each time choosing the candidate whose motion
     (stepwise, mixed or leapy), rhythm (of each measure), repeated rhythm and
     sequence (or not), rest (or none), figures, starting note and register
     have been used least so far, for how common they should be. Motion is
     measured against the melodies as first made, before any were rejected,
     as the range rules reject more leapy melodies than stepwise ones. Two snippets never share both
     rhythm and melodic shape (the same moves in scale steps), including the
     snippets already in music-snippets/.

Only the settings needed so far are supported: major, not chromatic, 4/4,
1 or 2 measures. Other settings can be added to SCALES, the rhythm cells, etc.

Requires Python 3; no other packages. Run by hand, never as a build step.

Usage, from the project folder:
    python3 tools/generate-snippets.py --count 100 --bars 2
    python3 tools/generate-snippets.py --count 20 --bars 2 --out scratch/sample-snippets --seed 1

Options:
    --count N    number of snippets to make (required)
    --bars N     number of measures in each snippet, 1 or 2 (default 1)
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
}

# the widest a snippet may span, in semitones. 17 semitones or less fits every
# key within first position after transposing (see transpose-music.js).
MAX_SPAN_SEMITONES = 17

# melodies start on one of these notes (an index into the scale), so there is
# room to move both up and down: B3 to F#5
START_NOTES = range(2, 14)

# durations, counted in eighth notes
DURATION_NAMES = {1: "eighth", 2: "quarter", 3: "dotted-quarter", 4: "half", 6: "dotted-half"}
EIGHTHS_PER_MEASURE = {"4/4": 8}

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

# how often a snippet has a rest, and which durations a rest may have
REST_CHANCE = 0.2
REST_DURATIONS = (1, 2, 4)

# in 2 measure snippets: how often the second measure repeats the first one's
# rhythm, and how often (of those) it repeats the melody too, moved up or down
# by one of SEQUENCE_SHIFTS scale steps (a sequence). Sequences have no rests.
REPEAT_RHYTHM_CHANCE = 0.3
SEQUENCE_CHANCE = 0.4
SEQUENCE_SHIFTS = (-2, -1, 1, 2)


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

# how much each feature counts when picking for variety (see pick_varied())
VARIETY_WEIGHTS = {"motion": 3, "rhythm": 3, "rhythm2": 3, "repeated": 1, "sequence": 1,
                   "rest": 2, "figures": 2, "start": 1, "register": 1}

# ── Pitches ──────────────────────────────────────────────────────────────

SEMITONES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
ALTERATIONS = {"bb": -2, "b": -1, "": 0, "#": 1, "##": 2}


def midi_number(pitch):
    """MIDI number of a pitch such as "F#4" (middle C, C4, is 60)."""
    match = re.match(r"^([A-G])(##|#|bb|b)?(\d)$", pitch)
    letter, accidental, octave = match.group(1), match.group(2) or "", int(match.group(3))
    return 12 * (octave + 1) + SEMITONES[letter] + ALTERATIONS[accidental]


# ── Rhythms ──────────────────────────────────────────────────────────────

def all_rhythms():
    """Every 4/4 rhythm the cells can make, as (durations, weight)."""
    rhythms = []
    for first, first_weight in HALF_MEASURE_CELLS:
        for second, second_weight in HALF_MEASURE_CELLS:
            rhythms.append((first + second, first_weight * second_weight))
    for cell, weight in WHOLE_MEASURE_CELLS:
        rhythms.append((cell, weight))
    return rhythms


def add_rest(rng, durations):
    """Turns one note (never the first or last) into a rest. Returns a list of
    (duration, is_rest), or None if no note can become a rest. A rest at the
    end would sound much like the note before it being longer."""
    places = [i for i in range(1, len(durations) - 1) if durations[i] in REST_DURATIONS]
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


# ── Making snippets ──────────────────────────────────────────────────────

def make_candidate(rng, key, rhythms, bars, motion_counts):
    """One random snippet that follows the rules, as a dictionary of its notes
    and features, or None if this attempt broke a rule. Adds the motion of
    every melody made, rejected or not, to motion_counts."""
    def random_rhythm():
        return rng.choices([r for r, _ in rhythms], [w for _, w in rhythms])[0]

    # the rhythm of each measure
    bar_rhythms = [random_rhythm()]
    repeated = False
    for _ in range(1, bars):
        if rng.random() < REPEAT_RHYTHM_CHANCE:
            bar_rhythms.append(bar_rhythms[-1])
            repeated = True
        else:
            bar_rhythms.append(random_rhythm())
    sequence = bars == 2 and repeated and rng.random() < SEQUENCE_CHANCE

    durations = tuple(d for rhythm in bar_rhythms for d in rhythm)
    if not sequence and rng.random() < REST_CHANCE:
        events = add_rest(rng, durations)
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
    motion_counts[motion(moves)] += 1
    scale = SCALES[key]
    start = rng.choice(START_NOTES)
    notes = check_melody(scale, start, moves)
    if notes is None:
        return None

    # the notes and rests, split into measures
    pitches = iter(scale[note] for note in notes)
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
        "measures": measures,
        "shape": (tuple(events), tuple(moves)),
        "rhythm": bar_rhythms[0],
        "rhythm2": bar_rhythms[1] if bars > 1 else None,
        "repeated": repeated,
        "sequence": sequence,
        "motion": motion(moves),
        "rest": any(is_rest for _, is_rest in events),
        "figures": frozenset(figures),
        "start": scale[start],
        "register": "low" if average < 6 else "high" if average > 10 else "middle",
        "notes": note_count,
    }


def snippet_shape(snippet):
    """The rhythm and melodic shape of a snippet file, to compare with candidates."""
    scale_positions = {}
    for scale in SCALES.values():
        for i, pitch in enumerate(scale):
            scale_positions[(snippet["key"], pitch)] = i
    events, notes = [], []
    for measure in snippet["measures"]:
        for note in measure:
            duration = next(d for d, name in DURATION_NAMES.items() if name == note["d"])
            events.append((duration, note["p"] == "rest"))
            if note["p"] != "rest":
                notes.append(scale_positions.get((snippet["key"], note["p"])))
    if None in notes:
        return None  # not a diatonic snippet in a key we know, so it can't match
    return (tuple(events), tuple(b - a for a, b in zip(notes, notes[1:])))


def pick_varied(rng, candidates, count, intended):
    """Picks count candidates one at a time, each time taking the one whose
    features have been picked least so far (ties broken at random). Use is
    measured against how common each feature should be, so common rhythms are
    still picked more often than rare ones, just never in clumps.

    intended gives the share each value of a feature should have, e.g. each
    rhythm's share from the rhythm weights. Features not in it use their share
    of the pool. (Pool shares would be wrong for rhythms: a rhythm with few
    notes can only make a few different melodies, so it is rare in the pool
    however often it should be picked.)"""
    remaining = list(candidates)
    shares = {}
    for feature in VARIETY_WEIGHTS:
        if feature in intended:
            shares[feature] = intended[feature]
        else:
            counts = collections.Counter(c[feature] for c in remaining)
            shares[feature] = {value: n / len(remaining) for value, n in counts.items()}
    used = {feature: collections.Counter() for feature in VARIETY_WEIGHTS}
    rng.shuffle(remaining)
    picked = []
    while remaining and len(picked) < count:
        def score(candidate):
            return sum(weight * (used[feature][candidate[feature]] + 1) / shares[feature][candidate[feature]]
                       for feature, weight in VARIETY_WEIGHTS.items())
        best = min(remaining, key=score)
        remaining.remove(best)
        picked.append(best)
        for feature in VARIETY_WEIGHTS:
            used[feature][best[feature]] += 1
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
    print("\nWith a rest: %d of %d" % (sum(1 for c in picked if c["rest"]), len(picked)))
    if picked[0]["rhythm2"] is not None:
        print("Second measure repeats the first one's rhythm: %d of %d" % (sum(1 for c in picked if c["repeated"]), len(picked)))
        print("Sequences: %d of %d" % (sum(1 for c in picked if c["sequence"]), len(picked)))


def main():
    parser = argparse.ArgumentParser(description="Generate Call and Response music snippets.")
    parser.add_argument("--count", type=int, required=True)
    parser.add_argument("--out", default=SNIPPETS_DIR)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--bars", type=int, choices=[1, 2], default=1)
    args = parser.parse_args()

    # the only settings supported so far (except bars)
    key, chromatic, time_signature, bars = "D major", False, "4/4", args.bars

    seed = args.seed if args.seed is not None else random.randrange(1000000)
    rng = random.Random(seed)
    print("Seed: %d" % seed)

    # shapes already used, by the main snippets and anything already in the output folder
    existing = load_snippets(SNIPPETS_DIR)
    existing.update(load_snippets(args.out))
    used_shapes = {snippet_shape(s) for s in existing.values()}

    # a pool of different candidates, much larger than needed, to pick a varied set from
    rhythms = all_rhythms()
    motion_counts = collections.Counter()
    pool = {}
    attempts = 0
    while len(pool) < args.count * 30 and attempts < args.count * 3000:
        attempts += 1
        candidate = make_candidate(rng, key, rhythms, bars, motion_counts)
        if candidate and candidate["shape"] not in used_shapes:
            pool[candidate["shape"]] = candidate
    total_weight = sum(weight for _, weight in rhythms)
    rhythm_shares = {durations: weight / total_weight for durations, weight in rhythms}
    intended = {
        "rhythm": rhythm_shares,
        "rhythm2": rhythm_shares if bars > 1 else {None: 1},
        "repeated": {True: REPEAT_RHYTHM_CHANCE, False: 1 - REPEAT_RHYTHM_CHANCE} if bars > 1 else {False: 1},
        "sequence": {True: REPEAT_RHYTHM_CHANCE * SEQUENCE_CHANCE, False: 1 - REPEAT_RHYTHM_CHANCE * SEQUENCE_CHANCE}
                    if bars == 2 else {False: 1},
        "rest": {True: REST_CHANCE, False: 1 - REST_CHANCE},
        "motion": {value: n / sum(motion_counts.values()) for value, n in motion_counts.items()},
    }
    picked = pick_varied(rng, pool.values(), args.count, intended)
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
