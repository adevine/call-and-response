# Call and Response is a music practice app that plays short music snippets - project guide for Claude

Call and Response is a static website, hosted on Github Pages, which plays random short music snippets (just one or two measures). The user then attempts to play the music back, in order to better train their ear. It works for violin, viola and cello, in any key, and the page can be installed as an app that works offline.

**Read the relevant section of [CLAUDE-DECISIONS.md](CLAUDE-DECISIONS.md) before changing how any of these work:** the snippet files, transposing, notation, playback and its sounds, the page and its settings, or the installable app. It explains how they work and why, including things that are easy to break without noticing.

**Read [tools/README.md](tools/README.md) before changing the snippet generator or making more snippets.** It has the rules for rhythms, melodies and accidentals that were agreed with the user. Record new generator decisions there.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/call-and-response.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/call-and-response.
- Since it's deployed through Github Pages, it only contains static page content. The static files should contain simple, easy-to-read HTML, basic Javascript (but as required for sound generation and processing) and CSS.
- index.html holds the page, its styles and its script. The rest of the code is in `scripts` (transposing, notation and playback), and manifest.webmanifest and service-worker.js make the page installable as an app.
- The snippets are in `music-snippets`, one JSON file each, listed in index.json. The recorded violin notes are in `audio-samples`, and VexFlow, which draws the notation, is in `lib`.
- `tools` has scripts for making snippets and audio samples. They are run by hand, never as a build step.
- The styling should match the appearance of its sister projects, for example the Practice Roulette project hosted at git@github.com:adevine/practice-roulette.git and deployed to https://www.alexdevine.com/practice-roulette/, and Violin Tuner hosted at git@github.com:adevine/violin-tuner.git.

## Principles

- Again, simple, static structure. HTML content is 4-spaced indented, with appropriate comments.
- No build step. Pushing to Github alone is enough to trigger a deploy. Always request confirmation before pushing.
- No new dependencies, frameworks or services without asking first.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.
- Folder names use dashes (e.g. music-snippets), never underscores.
- Styling is consistent with the Practice Roulette and Violin Tuner projects.
- Our scripts are ES modules. A module only exports what other files need, nothing meant to be private.
- Tests are in the `tests` folder, and use only Node's built-in test runner and Chrome. Run them all with `node --test` after every change to index.html, service-worker.js, the scripts or the snippets, and add tests for new features. See tests/README.md.
- Files that shouldn't be on the website (tests, tools and these notes) are listed in `_config.yml`.
- **Any new file the page needs (e.g. a script or an audio sample) must be added to `FILES` in service-worker.js**, or it won't work offline. New snippets are the exception, as they are found from index.json.
- Browser storage is shared with the sister apps. localStorage, IndexedDB and the Cache API belong to the whole origin (https://www.alexdevine.com), not to a path, so /violin-tuner/ and /practice-roulette/ see the same data. Therefore:
    - Prefix all new storage names with `callAndResponse`, e.g. a localStorage key `callAndResponse.key`. The only name used so far is the older cache name `call-and-response`, which stays as it is.
    - Never clear storage wholesale (e.g. `localStorage.clear()`), as that would delete the other apps' data too.

## Status

Keep this section short: only what is in progress, and ideas for later. The plan for a larger feature gets its own file while it's being built (`CLAUDE-PLAN-<feature>.md`, also listed in `_config.yml`). When it's finished, move the decisions worth keeping to CLAUDE-DECISIONS.md, without the steps and commits, and delete the plan.

In progress: nothing.

Ideas for later:

- More snippets. The user is happy with the current number for now (1476, with the same counts for major and minor).
