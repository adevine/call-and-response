# Call and response is a music practice app that generates short music snippets - project guide for Claude

Call and Response is a static website, hosted on Github Pages, which provides a random set of of short music snippets (just one or two measures) that can be played by a user. The user can then attempt to play the music back in order to better train their ear.

## Structure of the project and architectural principles

- Project is hosted at git@github.com:adevine/call-and-response.git
- Project is deployed through Github Pages. Every commit and push to main results in a new deployment. A sister repo, adevine.github.io, is the root project for the Github Pages account. Note that project uses a CNAME of www.alexdevine.com, so when this repo is deployed it becomes accessible at https://www.alexdevine.com/call-and-response.
- Since it's deployed through Github Pages, it only contains static page content. The static files should contain simple, easy-to-read HTML, basic Javascript (but as required for sound generation and processing) and CSS.
- The styling should match the appearance of its sister projects, for example the Practice Roulette project hosted at git@github.com:adevine/practice-roulette.git and deployed to https://www.alexdevine.com/practice-roulette/, and Violin Tuner hosted at git@github.com:adevine/violin-tuner.git.

## Principles

- Again, simple, static structure. HTML content is 4-spaced indented, with appropriate comments.
- No build step. Pushing to Github alone is enough to trigger a deploy. Always request confirmation before pushing.
- No new dependencies, frameworks or services without asking first.
- No special dashes anywhere (i.e. endash or emdash). Just use hyphens instead.
- Styling is consistent with the Practice Roulette and Violin Tuner projects.

## Status

Track current updates and next steps here in this section.

### Done (2026-12-19)

- initial project skeleton created

### Next steps

- create some sample music files

### Decisions

- TBD
