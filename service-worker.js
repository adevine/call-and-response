// Service worker for Call and Response: lets it be installed as an app, and keeps copies of its files so it also
// works offline once it has been opened online. Registered by index.html.
//
// It is "network first": whenever the network is available, every file is fetched fresh (checking with the server
// even if the browser has a recent copy), and a copy is saved. The saved copies are only used when the network
// can't be reached. So a new version of the site reaches people as soon as it is pushed, with no version numbers to
// update here, and the offline copy is simply whatever was last fetched.
//
// The page picks snippets at random, so every snippet is saved too (about 0.7 MB in all), not just the ones played
// so far: all of them when the service worker is installed, and any new ones whenever the list of snippets is fetched.

// the name of the saved copies (the "cache"). It must differ from the sister projects' names (Violin Tuner uses
// "violinTuner"), as they share the www.alexdevine.com origin and so the same caches.
const CACHE_NAME = "call-and-response";

// the files saved straight away when the service worker is installed, so the page works offline even if it is
// opened offline before every file has been fetched. Add any new files the page needs here (but not snippets, which
// are found from the list of snippets).
const FILES = [
    "./",
    "index.html",
    "manifest.webmanifest",
    "images/icon-192.png",
    "images/icon-512.png",
    "images/apple-touch-icon.png",
    "lib/vexflow-5.12.0-bravura.js",
    "scripts/play-music.js",
    "scripts/play-music-common.js",
    "scripts/play-music-recorded.js",
    "scripts/play-music-synthesized.js",
    "scripts/render-music.js",
    "scripts/transpose-music.js",
    "audio-samples/violin/G3.m4a",
    "audio-samples/violin/A3.m4a",
    "audio-samples/violin/C4.m4a",
    "audio-samples/violin/E4.m4a",
    "audio-samples/violin/G4.m4a",
    "audio-samples/violin/A4.m4a",
    "audio-samples/violin/C5.m4a",
    "audio-samples/violin/E5.m4a",
    "audio-samples/violin/G5.m4a",
    "audio-samples/violin/A5.m4a",
    "audio-samples/violin/C6.m4a",
    "music-snippets/index.json"
];

// the list of snippets, and the folder the snippets are in, as full addresses
const SNIPPET_INDEX_URL = new URL("music-snippets/index.json", self.location).href;
const SNIPPET_FOLDER_URL = new URL("music-snippets/", self.location).href;

// how many snippets are downloaded at once when saving them
const DOWNLOADS_AT_ONCE = 12;

// Saves a copy of every snippet in the list of snippets (the parsed index.json) that isn't saved yet. A snippet that
// can't be downloaded is skipped: it is tried again the next time the list is fetched.
async function saveMissingSnippets(index) {
    const cache = await caches.open(CACHE_NAME);
    const saved = new Set((await cache.keys()).map(request => request.url));
    const missing = index.snippets
        .map(entry => new URL(entry.file, SNIPPET_FOLDER_URL).href)
        .filter(url => !saved.has(url));

    // a few downloaders, each taking the next missing snippet until there are none left
    async function downloader() {
        while (missing.length > 0) {
            const url = missing.pop();
            try {
                const response = await fetch(url);
                if (response.ok) {
                    await cache.put(url, response);
                }
            } catch (error) {
                // offline, or the download failed: skip it for now
            }
        }
    }
    const downloaders = [];
    for (let i = 0; i < DOWNLOADS_AT_ONCE; i++) {
        downloaders.push(downloader());
    }
    await Promise.all(downloaders);
}

// when first installed (or when this file changes): save copies of all the files and then of the snippets, and start
// working straight away. If the files can't all be saved the install fails (and is tried again on the next visit);
// a snippet that can't be saved doesn't stop it.
self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(FILES))
            .then(() => caches.match(SNIPPET_INDEX_URL))
            .then(response => response.json())
            .then(index => saveMissingSnippets(index).catch(() => {}))
    );
    self.skipWaiting();
});

// take charge of any pages that are already open, without waiting for them to be reloaded
self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});

// every request the page makes for one of the site's own files: fetch it fresh, save a copy, and fall back to the
// saved copy when offline
self.addEventListener("fetch", event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== self.location.origin) {
        return; // let the browser handle anything else as normal
    }
    event.respondWith(
        // "no-cache" checks with the server even if the browser has a recent copy of the file. The URL is used
        // rather than the request itself, as a page request can't be copied with different options.
        fetch(request.url, { cache: "no-cache" })
            .then(response => {
                if (response.ok) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
                    // a fresh list of snippets: also save any snippets added since the last time
                    if (url.origin + url.pathname === SNIPPET_INDEX_URL) {
                        const listCopy = response.clone();
                        event.waitUntil(listCopy.json().then(saveMissingSnippets).catch(() => {}));
                    }
                }
                return response;
            })
            // offline: use the saved copy (ignoring anything after a "?" in the address)
            .catch(() => caches.match(request, { ignoreSearch: true }))
    );
});
