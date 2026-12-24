# Tests

These tests open Call and Response in a hidden copy of Chrome, and click and change settings like a user would. They need [Node](https://nodejs.org) 22.7 or later and Chrome, and nothing has to be installed with npm.

## Running them

Run these from the main folder of the repo.

All tests, which takes about 25 seconds:

    node --test

One file:

    node --test tests/notation.test.mjs

Only the tests with a certain name (the names in `test("...")`):

    node --test --test-name-pattern="Play again"

Run them again whenever a file changes:

    node --test --watch

If Chrome isn't found, set the `CHROME_PATH` environment variable to where it is.

## What's tested

| File | What it covers |
| --- | --- |
| snippets.test.mjs | The snippet files: whether index.json matches them, and whether they follow the format and the main rules of the generator. Run it after adding snippets. Doesn't need Chrome |
| transposing.test.mjs | Every snippet in every key on every instrument: the notes, their spelling, and first position. Doesn't need Chrome |
| notation.test.mjs | The notation of every snippet: the clef, key signature, notes, and accidentals |
| sound.test.mjs | The pitch of every note on every instrument, the rhythm and tempo, and stopping |
| playing.test.mjs | The New snippet, Play again and Reveal music buttons, error messages, and telling iPhones and iPads not to mute the music in silent mode |
| settings.test.mjs | The settings, and whether the snippets, the notation and the sound follow them |
| layout.test.mjs | The ? button, and whether the page fits on every screen size |
| app.test.mjs | Installing the page as an app, and using it offline |
| safari.test.mjs | The sound and notation in Safari's engine. Needs a Mac with Apple's command line tools, and is skipped otherwise |

The other files are shared code: using the page (helpers.mjs), music theory (music.mjs), reading the notation back from its drawing (drawing.mjs), and a small program that opens the page in Safari's engine (safari-page.swift). music.mjs deliberately doesn't use the code in the scripts folder, so that the tests don't repeat its mistakes.

## Good to know

- The tests make no sound. The sound for the speakers is measured instead.
- They use their own empty browser profile, so they never touch your own browser.
- They can't check what the music sounds like, or real iPhones (e.g. silent mode), so try those by hand after changing anything related to them.
- Very rarely, Chrome gets stuck on a Mac when it starts. The test then fails after about 20 seconds, with a message to run it again.
- The generator itself (tools/generate-snippets.py) isn't tested, only the snippets it made.
- This folder is listed in _config.yml, so it isn't published to the website.
