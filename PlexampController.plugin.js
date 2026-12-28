/**
 * @name PlexampController
 * @description Mini player above your user panel that controls a Plexamp player on your network.
 * @version 0.2.3
 * @author Conjure
 */

const icon = (path) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="${path}"/></svg>`;
const lines = (content) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
const REPEAT = '<path d="M17 3l4 4-4 4M3 11v-1a3 3 0 0 1 3-3h15M7 21l-4-4 4-4M21 13v1a3 3 0 0 1-3 3H3"/>';
const ICONS = {
    shuffle: lines('<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>'),
    repeat: lines(REPEAT),
    repeatOne: lines(REPEAT + '<path d="M11 10.5l1.5-1v5"/>'),
    previous: icon("M6 5h2v14H6zM20 5v14L9 12z"),
    play: icon("M7 5v14l12-7z"),
    pause: icon("M6 5h4v14H6zM14 5h4v14h-4z"),
    next: icon("M16 5h2v14h-2zM4 5l11 7-11 7z"),
    volume: icon("M4 9h4l5-4v14l-5-4H4zM16 8.5a5 5 0 0 1 0 7v-2a3 3 0 0 0 0-3z"),
    muted: icon("M4 9h4l5-4v14l-5-4H4zM15.4 8.6L18 11.2l2.6-2.6 1 1L19 12.2l2.6 2.6-1 1L18 13.2l-2.6 2.6-1-1 2.6-2.6-2.6-2.6z"),
    library: icon("M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zM18 11l4 3-4 3z"),
};

module.exports = class PlexampController {
    constructor() {
        this.name = "PlexampController";
        this.defaults = { host: "127.0.0.1", port: "32500", token: "", hideWhenClosed: true, showQuality: false };
    }

    start() {
        this.settings = { ...this.defaults, ...(BdApi.Data.load(this.name, "settings") || {}) };
        if (!this.settings.clientId) {
            this.settings.clientId = `betterdiscord-plexamp-${Math.random().toString(36).slice(2)}`;
            this.save();
        }
        this.commandID = 0;
        this.playing = false;
        this.trackKey = null;
        this.running = true;
        this.misses = 0;
        this.queueSpot = null;
        this.buildWidget();
        // Stay out of sight until Plexamp answers
        if (this.settings.hideWhenClosed) this.widget.style.display = "none";
        this.attach();
        // Moves the progress bar smoothly between polls
        this.ticker = setInterval(() => {
            const moving = this.playing && this.widget.style.display !== "none";
            if (moving || this.library) this.tick();
        }, 500);
        this.poll();
    }

    stop() {
        this.running = false;
        clearTimeout(this.timer);
        clearInterval(this.ticker);
        clearTimeout(this.typing);
        clearTimeout(this.signInTimer);
        clearTimeout(this.volumeTimer);
        clearTimeout(this.volumeSend);
        this.volumeSend = null;
        this.widget?.remove();
        document.removeEventListener("mousedown", this.closeVolume);
        this.volumeRow?.remove();
        this.closeLibrary();
        BdApi.DOM.removeStyle(this.name);
    }

    save() {
        BdApi.Data.save(this.name, "settings", this.settings);
    }

    async request(url, method = "GET") {
        const headers = {
            "X-Plex-Client-Identifier": "betterdiscord-plexamp-controller",
            "X-Plex-Device-Name": "BetterDiscord",
        };
        if (this.settings.token) headers["X-Plex-Token"] = this.settings.token;
        const res = await BdApi.Net.fetch(url, { method, headers, timeout: 8000 });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return new DOMParser().parseFromString(await res.text(), "text/xml");
    }

    player(path, params = {}) {
        const query = new URLSearchParams({ type: "music", commandID: ++this.commandID, ...params });
        return this.request(`http://${this.settings.host}:${this.settings.port}${path}?${query}`);
    }

    async command(action, params) {
        try {
            await this.player(`/player/playback/${action}`, params);
            clearTimeout(this.timer);
            if (this.running) this.timer = setTimeout(() => this.poll(), 300);
        } catch (err) {
            BdApi.UI.showToast(`Plexamp: ${err.message}`, { type: "error" });
        }
    }

    async poll() {
        clearTimeout(this.timer);
        try {
            const xml = await this.player("/player/timeline/poll", { wait: 0 });
            const line = xml.querySelector('Timeline[type="music"]');
            if (!line) throw new Error("No music timeline");
            this.playing = line.getAttribute("state") === "playing";
            const playIcon = this.playing ? "pause" : "play";
            // Only redraw on change, so polling doesn't keep mutating the page
            if (this.playButton.dataset.icon !== playIcon) {
                this.playButton.dataset.icon = playIcon;
                this.playButton.innerHTML = ICONS[playIcon];
            }
            this.setProgress(Number(line.getAttribute("time")), Number(line.getAttribute("duration")));
            this.showModes(line.getAttribute("shuffle"), line.getAttribute("repeat"));
            const volume = line.getAttribute("volume");
            this.volumeButton.style.visibility = volume === null ? "hidden" : "";
            if (volume !== null && !this.volume.matches(":active")) {
                this.volume.value = volume;
                this.rememberVolume();
                this.paintVolume();
            }
            this.misses = 0;
            this.widget.style.display = "";
            this.rememberServer(line);
            await this.updateTrack(line);
            await this.updateEnds(line);
        } catch (err) {
            this.trackKey = null;
            this.queueSpot = null;
            this.setProgress(0, 0);
            this.nextButton.disabled = false;
            this.art.hidden = true;
            this.clearDetails();
            this.title.textContent = "Plexamp not reachable";
            this.artist.textContent = err.message;
            // Wait for a second miss so one slow reply doesn't make it flicker
            if (++this.misses >= 2 && this.settings.hideWhenClosed) {
                this.widget.style.display = "none";
                this.toggleVolume(false);
                this.closeLibrary();
            }
        }
        if (this.running) {
            clearTimeout(this.timer);
            const delay = this.misses >= 2 ? 5000 : 2000;
            this.timer = setTimeout(() => this.poll(), delay);
        }
    }

    async updateTrack(line) {
        const key = line.getAttribute("key");
        if (!key) {
            this.trackKey = null;
            this.art.hidden = true;
            this.clearDetails();
            this.title.textContent = "Nothing playing";
            this.artist.textContent = "";
            return;
        }
        if (key === this.trackKey) return;
        this.art.hidden = true;
        this.clearDetails();
        this.title.textContent = this.playing ? "Playing" : "Paused";
        this.artist.textContent = "";
        if (!this.settings.token) return;
        try {
            const base = `${line.getAttribute("protocol")}://${line.getAttribute("address")}:${line.getAttribute("port")}`;
            const track = (await this.request(base + key)).querySelector("Track");
            if (!track) return;
            this.title.textContent = track.getAttribute("title");
            this.artist.textContent = track.getAttribute("originalTitle") || track.getAttribute("grandparentTitle");
            this.trackKey = key;
            this.albumLine.textContent = [track.getAttribute("parentTitle"), track.getAttribute("parentYear")]
                .filter(Boolean).join(" · ");
            this.quality.textContent = this.describeQuality(track);
            this.markCurrent();
            this.current = {
                key,
                section: track.getAttribute("librarySectionID")
                    || track.parentElement.getAttribute("librarySectionID"),
                artist: {
                    type: "artist",
                    ratingKey: track.getAttribute("grandparentRatingKey"),
                    title: track.getAttribute("grandparentTitle"),
                },
                album: {
                    type: "album",
                    ratingKey: track.getAttribute("parentRatingKey"),
                    title: track.getAttribute("parentTitle"),
                },
            };
            const thumb = track.getAttribute("thumb") || track.getAttribute("parentThumb")
                || track.getAttribute("grandparentThumb");
            if (thumb) await this.showArt(base, thumb);
        } catch (err) {
            this.artist.textContent = `Track info failed: ${err.message}`;
        }
    }

    // Grey out next on the last song in the play queue. Previous stays usable to restart a song.
    async updateEnds(line) {
        const queue = line.getAttribute("playQueueID");
        const item = line.getAttribute("playQueueItemID");
        const repeat = line.getAttribute("repeat");
        const spot = [queue, item, repeat, line.getAttribute("playQueueVersion")].join();
        if (spot === this.queueSpot) return;
        let last = false;
        // With repeat all, the queue wraps around, so there are no ends
        if (queue && item && repeat !== "2") {
            if (!this.settings.token || !this.settings.server) return;
            try {
                const xml = await this.server(`/playQueues/${queue}`, { center: item, window: 1 });
                const ids = [...xml.querySelectorAll("Track")].map((t) => t.getAttribute("playQueueItemID"));
                const index = ids.indexOf(item);
                last = index !== -1 && index === ids.length - 1;
            } catch {
                // Leave the button usable and try again on the next poll
                this.nextButton.disabled = false;
                return;
            }
        }
        this.queueSpot = spot;
        this.nextButton.disabled = last;
    }

    // Fetched by the plugin and embedded, so the token never goes in an image address
    async showArt(base, thumb) {
        try {
            const query = new URLSearchParams({ width: 128, height: 128, minSize: 1, url: thumb });
            const res = await BdApi.Net.fetch(`${base}/photo/:/transcode?${query}`, {
                headers: {
                    "X-Plex-Token": this.settings.token,
                    "X-Plex-Client-Identifier": this.settings.clientId,
                },
                timeout: 8000,
            });
            if (!res.ok) return;
            const bytes = new Uint8Array(await res.arrayBuffer());
            let binary = "";
            for (const byte of bytes) binary += String.fromCharCode(byte);
            const type = res.headers?.get("content-type") || "image/jpeg";
            this.art.src = `data:${type};base64,${btoa(binary)}`;
            this.art.hidden = false;
        } catch {
            // Art is optional; the names still show without it
        }
    }

    clearDetails() {
        this.albumLine.textContent = "";
        this.quality.textContent = "";
    }

    // Describes the file on your server, such as "FLAC · 44.1/16" or "MP3 · 320 kbps"
    describeQuality(track) {
        const media = track.querySelector("Media");
        const codec = media?.getAttribute("audioCodec");
        if (!codec) return "";
        const stream = track.querySelector('Stream[streamType="2"]');
        const rate = stream?.getAttribute("samplingRate");
        const depth = stream?.getAttribute("bitDepth");
        const bitrate = media.getAttribute("bitrate");
        let detail = bitrate ? `${bitrate} kbps` : "";
        if (["flac", "alac", "pcm", "aiff"].some((name) => codec.startsWith(name)) && rate && depth) {
            detail = `${rate / 1000}/${depth}`;
        }
        return [codec.toUpperCase(), detail].filter(Boolean).join(" · ");
    }

    async plexTv(path, method = "GET") {
        const res = await BdApi.Net.fetch(`https://plex.tv/api/v2/${path}`, {
            method,
            headers: {
                "Accept": "application/json",
                "X-Plex-Product": "Plexamp Controller",
                "X-Plex-Client-Identifier": this.settings.clientId,
            },
            timeout: 8000,
        });
        if (!res.ok) throw new Error(`plex.tv HTTP ${res.status}`);
        return res.json();
    }

    // Plex's PIN flow: the user approves in their browser, so the plugin never sees a password
    async signIn() {
        this.signInButton.disabled = true;
        try {
            const pin = await this.plexTv("pins?strong=true", "POST");
            const query = new URLSearchParams({
                clientID: this.settings.clientId,
                code: pin.code,
                "context[device][product]": "Plexamp Controller",
            });
            window.open(`https://app.plex.tv/auth#?${query}`);
            this.signInButton.textContent = "Waiting for approval…";
            const deadline = Date.now() + 5 * 60 * 1000;
            while (this.running && Date.now() < deadline) {
                await new Promise((resolve) => {
                    this.signInTimer = setTimeout(resolve, 2000);
                });
                const { authToken } = await this.plexTv(`pins/${pin.id}?code=${encodeURIComponent(pin.code)}`);
                if (!authToken || !this.running) continue;
                this.settings.token = authToken;
                this.trackKey = null;
                this.save();
                this.signInButton.style.display = "none";
                break;
            }
        } catch (err) {
            BdApi.UI.showToast(`Plex sign-in: ${err.message}`, { type: "error" });
        }
        this.signInButton.disabled = false;
        this.signInButton.textContent = "Sign in with Plex";
    }

    rememberServer(line) {
        const server = {};
        for (const name of ["protocol", "address", "port", "machineIdentifier"]) {
            server[name] = line.getAttribute(name);
            if (!server[name]) return;
        }
        if (JSON.stringify(server) === JSON.stringify(this.settings.server)) return;
        this.settings.server = server;
        this.save();
    }

    server(path, params = {}, method = "GET") {
        const { protocol, address, port } = this.settings.server;
        const query = new URLSearchParams(params).toString();
        return this.request(`${protocol}://${address}:${port}${path}${query ? `?${query}` : ""}`, method);
    }

    async play(item, { start, shuffle = false } = {}) {
        try {
            const { protocol, address, port, machineIdentifier } = this.settings.server;
            const params = { type: "audio", shuffle: shuffle ? 1 : 0, repeat: 0, continuous: 0 };
            if (item.type === "playlist") params.playlistID = item.ratingKey;
            else params.uri = `server://${machineIdentifier}/com.plexapp.plugins.library/library/metadata/${item.ratingKey}`;
            if (start) params.key = start;
            const queue = (await this.server("/playQueues", params, "POST")).documentElement;
            const selected = queue.getAttribute("playQueueSelectedItemID");
            const tracks = [...queue.querySelectorAll("Track")];
            const first = tracks.find((t) => t.getAttribute("playQueueItemID") === selected) || tracks[0];
            if (!first) throw new Error("Nothing to play");

            // Prefer a short-lived token over the account token
            let token = this.settings.token;
            try {
                const res = await this.server("/security/token", { type: "delegation", scope: "all" });
                token = res.documentElement.getAttribute("token") || token;
            } catch {}

            await this.command("playMedia", {
                providerIdentifier: "com.plexapp.plugins.library",
                machineIdentifier, protocol, address, port, token,
                key: first.getAttribute("key"),
                offset: 0,
                containerKey: `/playQueues/${queue.getAttribute("playQueueID")}?window=100&own=1`,
            });
        } catch (err) {
            BdApi.UI.showToast(`Plexamp: ${err.message}`, { type: "error" });
        }
    }

    closeLibrary() {
        this.library?.remove();
        this.library = null;
    }

    markCurrent() {
        for (const row of this.library?.querySelectorAll(".pa-row") || []) {
            row.classList.toggle("pa-current", row.dataset.key === this.trackKey);
        }
    }

    showCurrentAlbum() {
        const current = this.trackKey && this.current;
        if (!current || !current.album.ratingKey) return;
        const shown = this.library?.dataset.album === current.album.ratingKey;
        this.closeLibrary();
        if (!shown) return this.toggleLibrary(current);
    }

    async toggleLibrary(current) {
        if (this.library) return this.closeLibrary();
        if (!this.settings.token) return BdApi.UI.showToast("Sign in with Plex first", { type: "warning" });
        if (!this.settings.server) return BdApi.UI.showToast("Play any song in Plexamp once, then try again", { type: "warning" });

        const el = (tag, className, parent, text) => {
            const node = document.createElement(tag);
            node.className = className;
            if (text) node.textContent = text;
            parent.appendChild(node);
            return node;
        };
        const panel = (this.library = el("div", "", document.body));
        panel.id = "plexamp-library";
        if (current) panel.dataset.album = current.album.ratingKey;
        const rect = this.widget.getBoundingClientRect();
        panel.style.left = `${Math.max(8, rect.left)}px`;
        panel.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
        panel.style.maxHeight = `${Math.max(240, Math.min(480, rect.top - 24))}px`;
        panel.onkeydown = (e) => {
            if (e.key === "Escape") this.closeLibrary();
        };

        const tabs = el("div", "pa-tabs", panel);
        const picker = el("select", "", panel);
        const search = el("input", "", panel);
        const head = el("div", "pa-head", panel);
        const list = el("div", "pa-list", panel);

        // Plex type numbers: 8 artist, 9 album, 10 track
        const TABS = { Playlists: null, Artists: 8, Albums: 9, Songs: 10 };
        let tab = "Playlists";
        let onArtist = false; // the artist's name would be repeated on every row
        let view = 0; // lets us drop replies that arrive after you've moved on

        const addRows = (items, parent, back) => {
            for (const item of items) {
                const row = el("div", "pa-row", list);
                const name = el("button", "pa-name", row, item.title);
                const details = item.type === "album"
                    ? [onArtist ? "" : item.subtitle, item.year].filter(Boolean).join(" · ")
                    : item.subtitle;
                if (details) el("span", "", name, details);
                // Rows only scroll under the pointer, so the whole list isn't moving at once
                row.onmouseenter = () => this.scrollIfCut(name, 600);
                row.onmouseleave = () => this.stopScroll(name);
                row.dataset.key = item.key;
                if (item.key === this.trackKey) row.classList.add("pa-current");
                const start = () => parent ? this.play(parent, { start: item.key }) : this.play(item);
                if (item.type === "track") name.onclick = start;
                else {
                    name.onclick = () => open(item, back);
                    el("button", "pa-play", row, "▶\uFE0E").onclick = start;
                }
            }
        };

        const read = (xml) => [...xml.documentElement.children]
            .filter((node) => node.getAttribute("ratingKey"))
            .map((node) => ({
                type: node.getAttribute("type"),
                ratingKey: node.getAttribute("ratingKey"),
                key: `/library/metadata/${node.getAttribute("ratingKey")}`,
                title: node.getAttribute("title"),
                year: node.getAttribute("year"),
                subtitle: node.getAttribute("originalTitle") || node.getAttribute("grandparentTitle")
                    || node.getAttribute("parentTitle"),
            }));

        // Several sets of params are searched together and duplicates dropped
        const load = async (path, params, parent, back, offset = 0, seen = new Set()) => {
            const current = view;
            const status = el("div", "pa-status", list, "Loading…");
            try {
                const replies = await Promise.all([].concat(params).map((query) => this.server(path, {
                    ...query, "X-Plex-Container-Start": offset, "X-Plex-Container-Size": 100,
                })));
                if (current !== view) return;
                status.remove();
                const items = replies.flatMap(read).filter((item) => {
                    if (seen.has(item.ratingKey)) return false;
                    seen.add(item.ratingKey);
                    return true;
                });
                // Combined album searches arrive as two lists, so order them together
                if (replies.length > 1) items.sort((a, b) => (a.year || 9999) - (b.year || 9999));
                addRows(items, parent, back);
                const total = Math.max(...replies.map(
                    (xml) => Number(xml.documentElement.getAttribute("totalSize") || 0)));
                if (offset + 100 < total) {
                    const more = el("button", "pa-more", list, "Load more");
                    more.onclick = () => {
                        more.remove();
                        load(path, params, parent, back, offset + 100, seen);
                    };
                } else if (!seen.size) el("div", "pa-status", list, "Nothing found");
            } catch (err) {
                status.textContent = `Couldn't load: ${err.message}`;
            }
        };

        const reset = () => {
            view++;
            onArtist = false;
            head.textContent = "";
            list.textContent = "";
        };

        const markTab = () => {
            for (const b of tabs.children) b.classList.toggle("pa-active", b.textContent === tab);
        };

        const showRoot = () => {
            reset();
            picker.hidden = tab === "Playlists" || picker.options.length < 2;
            search.hidden = false;
            search.placeholder = `Search ${tab.toLowerCase()}`;
            markTab();
            const title = search.value.trim();
            const params = title ? { title } : {};
            if (tab === "Playlists") load("/playlists", { playlistType: "audio", ...params }, null, showRoot);
            else if (picker.value) {
                const type = TABS[tab];
                const order = tab === "Albums" ? { sort: "year" } : {};
                // An album search matches the album title or the artist's name
                const queries = tab === "Albums" && title
                    ? [{ type, title, ...order }, { type, "artist.title": title, ...order }]
                    : { type, ...params, ...order };
                load(`/library/sections/${picker.value}/all`, queries, null, showRoot);
            }
            else el("div", "pa-status", list, "No music library found");
        };

        const open = (item, back) => {
            reset();
            // No longer just the current album once you browse elsewhere
            if (item.ratingKey !== panel.dataset.album) delete panel.dataset.album;
            picker.hidden = search.hidden = true;
            el("button", "", head, "‹ Back").onclick = back;
            el("strong", "", head, item.title);
            el("button", "", head, "Play").onclick = () => this.play(item);
            el("button", "", head, "Shuffle").onclick = () => this.play(item, { shuffle: true });
            const again = () => open(item, back);
            // An artist's "children" leave out compilations and singles, so search by artist instead
            if (item.type === "artist") {
                onArtist = true;
                load(`/library/sections/${picker.value}/all`, { type: 9, "artist.id": item.ratingKey, sort: "year" }, null, again);
            } else if (item.type === "playlist") {
                load(`/playlists/${item.ratingKey}/items`, {}, item, again);
            } else {
                load(`/library/metadata/${item.ratingKey}/children`, {}, item, again);
            }
        };

        for (const name of Object.keys(TABS)) {
            el("button", "", tabs, name).onclick = () => {
                tab = name;
                search.value = "";
                showRoot();
            };
        }
        el("button", "pa-close", tabs, "✕").onclick = () => this.closeLibrary();

        search.oninput = () => {
            clearTimeout(this.typing);
            this.typing = setTimeout(() => {
                if (this.library === panel && !search.hidden) showRoot();
            }, 300);
        };
        picker.onchange = () => {
            this.settings.library = picker.value;
            this.save();
            showRoot();
        };

        try {
            const sections = await this.server("/library/sections");
            for (const node of sections.querySelectorAll('Directory[type="artist"]')) {
                el("option", "", picker, node.getAttribute("title")).value = node.getAttribute("key");
            }
            // Your last choice, otherwise one that looks like music
            const options = [...picker.options];
            const preferred = options.find((o) => o.value === this.settings.library)
                || options.find((o) => /music/i.test(o.textContent));
            if (preferred) picker.value = preferred.value;
            if (this.library !== panel) return;
            if (!current) return showRoot();
            // Back goes from the album to its artist, then to the artist list
            tab = "Artists";
            markTab();
            if (options.some((o) => o.value === current.section)) picker.value = current.section;
            const toArtist = () => {
                delete panel.dataset.album;
                if (current.artist.ratingKey) open(current.artist, showRoot);
                else showRoot();
            };
            open(current.album, toArtist);
        } catch (err) {
            el("div", "pa-status", list, `Can't reach your Plex server: ${err.message}`);
        }
    }

    // Plex's repeat values: 0 off, 1 one song, 2 the whole queue
    showModes(shuffle, repeat) {
        this.shuffleButton.style.visibility = shuffle === null ? "hidden" : "";
        this.repeatButton.style.visibility = repeat === null ? "hidden" : "";
        this.shuffle = Number(shuffle);
        this.repeat = Number(repeat);
        this.shuffleButton.classList.toggle("pa-on", this.shuffle === 1);
        this.shuffleButton.title = this.shuffle ? "Shuffle: on" : "Shuffle: off";
        this.repeatButton.classList.toggle("pa-on", this.repeat !== 0);
        this.repeatButton.title = `Repeat: ${["off", "one", "all"][this.repeat]}`;
        const icon = this.repeat === 1 ? "repeatOne" : "repeat";
        if (this.repeatButton.dataset.icon !== icon) {
            this.repeatButton.dataset.icon = icon;
            this.repeatButton.innerHTML = ICONS[icon];
        }
    }

    toggleShuffle() {
        const shuffle = this.shuffle ? 0 : 1;
        this.showModes(shuffle, this.repeat);
        this.command("setParameters", { shuffle });
    }

    // Off, then all, then one
    cycleRepeat() {
        const repeat = { 0: 2, 2: 1, 1: 0 }[this.repeat];
        this.showModes(this.shuffle, repeat);
        this.command("setParameters", { repeat });
    }

    setProgress(time, duration) {
        this.progress = { time: time || 0, duration: duration || 0, at: Date.now() };
        this.tick();
    }

    stopScroll(el) {
        el.scroller?.cancel();
        el.scroller = el.scrollKey = null;
        el.style.textOverflow = "";
    }

    // Scrolls a library line back and forth, but only when its text doesn't fit
    scrollIfCut(el, pause = 2000) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const textWidth = Math.ceil(range.getBoundingClientRect?.().width || 0);
        const key = `${el.clientWidth}|${textWidth}|${el.textContent}`;
        if (el.scrollKey === key) return;
        this.stopScroll(el);
        el.scrollKey = key;
        const hidden = textWidth - el.clientWidth;
        if (hidden <= 0 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
        el.style.textOverflow = "clip";
        const travel = (hidden / 30) * 1000; // 30 pixels a second
        const duration = travel + pause * 2;
        el.scroller = el.animate?.([
            { textIndent: "0px", offset: 0 },
            { textIndent: "0px", offset: pause / duration },
            { textIndent: `-${hidden}px`, offset: 1 - pause / duration },
            { textIndent: `-${hidden}px`, offset: 1 },
        ], { duration, iterations: Infinity, direction: "alternate" });
    }

    tick() {
        const heading = this.library?.querySelector(".pa-head strong");
        if (heading) this.scrollIfCut(heading);
        if (!this.progress || this.seeking) return;
        const { time, duration, at } = this.progress;
        this.seekRow.style.visibility = duration ? "" : "hidden";
        const now = Math.min(duration, time + (this.playing ? Date.now() - at : 0));
        this.seek.max = duration;
        this.seek.value = now;
        this.paintProgress();
    }

    paintProgress() {
        const clock = (ms) => {
            const seconds = Math.floor(ms / 1000);
            const rest = String(seconds % 60).padStart(2, "0");
            if (seconds < 3600) return `${Math.floor(seconds / 60)}:${rest}`;
            return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${rest}`;
        };
        const max = Number(this.seek.max);
        this.seek.style.setProperty("--pa-fill", `${max ? (this.seek.value / max) * 100 : 0}%`);
        // Only write on change, so the page isn't touched twice a second
        for (const [el, text] of [[this.elapsed, clock(Number(this.seek.value))], [this.total, clock(max)]]) {
            if (el.textContent !== text) el.textContent = text;
        }
    }

    // Hovering the speaker opens a small pop-up. It lives on the page body so the panel can't clip it.
    toggleVolume(show) {
        clearTimeout(this.volumeTimer);
        if (!show) {
            this.volumeRow.hidden = true;
            return document.removeEventListener("mousedown", this.closeVolume);
        }
        this.volumeRow.hidden = false;
        const rect = this.volumeButton.getBoundingClientRect();
        const left = rect.left + rect.width / 2 - 22;
        this.volumeRow.style.left = `${Math.max(8, Math.min(left, window.innerWidth - 52))}px`;
        this.volumeRow.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        document.addEventListener("mousedown", this.closeVolume);
    }

    // The short delay lets the pointer cross the gap between the button and the pop-up
    closeVolumeSoon() {
        clearTimeout(this.volumeTimer);
        this.volumeTimer = setTimeout(() => {
            if (this.volume.matches(":active")) return this.closeVolumeSoon(); // still dragging
            this.toggleVolume(false);
        }, 400);
    }

    rememberVolume() {
        const level = Number(this.volume.value);
        if (level > 0) this.settings.volumeBeforeMute = level;
    }

    // Plexamp has no mute command, so muting sets the volume to 0 and remembers the old level
    toggleMute() {
        const muting = Number(this.volume.value) > 0;
        if (muting) {
            this.rememberVolume();
            this.save();
        }
        this.volume.value = muting ? 0 : this.settings.volumeBeforeMute || 25;
        this.paintVolume();
        this.command("setParameters", { volume: this.volume.value });
    }

    paintVolume() {
        this.volume.style.setProperty("--pa-fill", `${this.volume.value}%`);
        this.level.textContent = `${this.volume.value}%`;
        const state = Number(this.volume.value) === 0 ? "muted" : "volume";
        if (this.volumeButton.dataset.icon !== state) {
            this.volumeButton.dataset.icon = state;
            this.volumeButton.innerHTML = ICONS[state];
            this.volumeButton.title = state === "muted" ? "Unmute" : "Mute";
        }
    }

    buildWidget() {
        BdApi.DOM.addStyle(this.name, `
            #plexamp-widget { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%;
                contain: inline-size; align-self: stretch; padding: 8px 10px;
                color: var(--text-default, #f2f3f5); font-size: 13px;
                display: flex; flex-direction: column; border-bottom: 1px solid rgba(128,128,128,.25); }
            #plexamp-widget.pa-floating { position: fixed; left: 80px; bottom: 80px; z-index: 1000;
                width: 280px; border-radius: 8px; background: #1e1f22; }
            #plexamp-widget .pa-info { cursor: pointer; display: flex; align-items: center; gap: 8px; min-width: 0; }
            #plexamp-widget .pa-art { width: 56px; height: 56px; flex: none; border-radius: 4px; object-fit: cover; }
            #plexamp-widget .pa-art[hidden] { display: none; }
            #plexamp-widget .pa-text { flex: 1; min-width: 0; }
            #plexamp-widget .pa-info div { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
            #plexamp-widget .pa-title { font-weight: 600; font-size: 15px; }
            #plexamp-widget .pa-artist { opacity: .7; font-size: 13px; }
            #plexamp-widget button.pa-toggle { opacity: .55; }
            #plexamp-widget button.pa-toggle.pa-on { opacity: 1; color: var(--brand-500, #5865f2); }
            #plexamp-widget .pa-album { opacity: .5; font-size: 12px; }
            #plexamp-widget .pa-quality { text-align: center; font-size: 10px; opacity: .55; margin-top: 2px; }
            #plexamp-widget .pa-quality[hidden] { display: none; }
            #plexamp-widget .pa-controls { display: flex; justify-content: center; align-items: center; gap: 8px; margin-top: 4px; }
            #plexamp-widget .pa-controls button:first-child { margin-right: auto; }
            #plexamp-widget .pa-controls button:last-child { margin-left: auto; }
            #plexamp-widget button { background: none; border: 0; color: inherit; padding: 4px;
                border-radius: 4px; cursor: pointer; }
            #plexamp-widget button:hover { background: rgba(128,128,128,.2); }
            #plexamp-widget button:disabled { opacity: .35; cursor: default; background: none; }
            #plexamp-widget .pa-signin { grid-column: 1 / -1; font-size: 12px; margin-top: 4px;
                background: var(--brand-500, #5865f2); color: #fff; }
            #plexamp-widget .pa-signin:hover { filter: brightness(.9); }
            #plexamp-widget .pa-bar { grid-column: 1 / -1; display: flex; align-items: center; gap: 6px;
                margin-top: 4px; font-size: 11px; font-variant-numeric: tabular-nums; opacity: .95; }
            #plexamp-widget .pa-bar[hidden] { display: none; }
            :is(#plexamp-widget, #plexamp-volume) input { flex: 1; min-width: 0; height: 14px; margin: 0; padding: 0;
                -webkit-appearance: none; appearance: none; background: transparent; cursor: pointer; }
            :is(#plexamp-widget, #plexamp-volume) input::-webkit-slider-runnable-track { height: 6px; border-radius: 3px;
                background: linear-gradient(to right, var(--brand-500, #5865f2) var(--pa-fill, 0%),
                    rgba(128,128,128,.3) var(--pa-fill, 0%)); }
            :is(#plexamp-widget, #plexamp-volume) input::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px;
                margin-top: -4px; border: 0; border-radius: 50%; background: var(--brand-500, #5865f2); }
            #plexamp-widget button[data-icon="muted"] { color: var(--status-danger, #f23f43); }
            #plexamp-volume { position: fixed; z-index: 1002; width: 44px; box-sizing: border-box;
                display: flex; flex-direction: column-reverse; align-items: center; gap: 6px; padding: 10px 0 8px;
                border-radius: 8px; background: #1e1f22; color: #f2f3f5; font-size: 11px;
                box-shadow: 0 6px 20px rgba(0,0,0,.5); }
            #plexamp-volume[hidden] { display: none; }
            #plexamp-volume input { flex: none; writing-mode: vertical-lr; direction: rtl; width: 14px; height: 110px; }
            #plexamp-volume input::-webkit-slider-runnable-track { width: 6px; height: 100%; margin: 0 auto;
                background: linear-gradient(to top, var(--brand-500, #5865f2) var(--pa-fill, 0%),
                    rgba(128,128,128,.3) var(--pa-fill, 0%)); }
            #plexamp-volume input::-webkit-slider-thumb { margin: 0 0 0 -4px; }
            #plexamp-library { position: fixed; z-index: 1001; width: 340px; height: 480px;
                display: flex; flex-direction: column; gap: 6px; padding: 8px; box-sizing: border-box;
                border-radius: 8px; background: #1e1f22; color: #f2f3f5; font-size: 13px;
                box-shadow: 0 8px 28px rgba(0,0,0,.5); }
            #plexamp-library [hidden] { display: none; }
            #plexamp-library button { background: none; border: 0; color: inherit; cursor: pointer;
                border-radius: 4px; padding: 4px 8px; }
            #plexamp-library button:hover { background: rgba(128,128,128,.2); }
            #plexamp-library input, #plexamp-library select { background: #111214; color: inherit;
                border: 0; border-radius: 4px; padding: 6px 8px; }
            #plexamp-library .pa-tabs, #plexamp-library .pa-head { display: flex; align-items: center; gap: 2px; }
            #plexamp-library .pa-active { background: var(--brand-500, #5865f2); color: #fff; }
            #plexamp-library .pa-close { margin-left: auto; }
            #plexamp-library .pa-head strong { flex: 1; min-width: 0; overflow: hidden;
                white-space: nowrap; text-overflow: ellipsis; }
            #plexamp-library .pa-list { flex: 1; overflow-y: auto; min-height: 0; }
            #plexamp-library .pa-row { display: flex; align-items: center; }
            #plexamp-library .pa-name { flex: 1; min-width: 0; text-align: left; overflow: hidden;
                white-space: nowrap; text-overflow: ellipsis; }
            #plexamp-library .pa-name span { opacity: .6; margin-left: 8px; font-size: 12px; }
            #plexamp-library .pa-current .pa-name { color: var(--brand-500, #5865f2); font-weight: 600; }
            #plexamp-library .pa-status { padding: 8px; opacity: .7; }
        `);

        const make = (tag, className, parent) => {
            const el = document.createElement(tag);
            el.className = className;
            parent.appendChild(el);
            return el;
        };

        this.widget = make("div", "pa-floating", document.body);
        this.widget.id = "plexamp-widget";

        this.widget.oncontextmenu = (e) => {
            e.preventDefault();
            e.stopPropagation(); // keep Discord's own menu from opening
            BdApi.UI.showConfirmationModal("PlexampController settings", this.getSettingsPanel(), {
                confirmText: "Done",
                cancelText: null,
            });
        };

        const info = make("div", "pa-info", this.widget);
        this.art = make("img", "pa-art", info);
        this.art.alt = "";
        this.art.hidden = true;
        info.title = "Show this album";
        info.onclick = () => this.showCurrentAlbum();
        const text = make("div", "pa-text", info);
        this.title = make("div", "pa-title", text);
        this.artist = make("div", "pa-artist", text);
        this.albumLine = make("div", "pa-album", text);
        this.title.textContent = "Connecting…";

        const controls = make("div", "pa-controls", this.widget);
        const button = (label, tip, onClick) => {
            const b = make("button", "", controls);
            b.innerHTML = label;
            b.title = tip;
            b.onclick = onClick;
            return b;
        };
        button(ICONS.library, "Browse library", () => this.toggleLibrary());
        this.shuffleButton = button(ICONS.shuffle, "Shuffle", () => this.toggleShuffle());
        this.shuffleButton.className = "pa-toggle";
        button(ICONS.previous, "Previous", () => this.command("skipPrevious"));
        this.playButton = button(ICONS.play, "Play/Pause", () => this.command(this.playing ? "pause" : "play"));
        this.nextButton = button(ICONS.next, "Next", () => this.command("skipNext"));

        this.signInButton = make("button", "pa-signin", this.widget);
        this.signInButton.textContent = "Sign in with Plex";
        this.signInButton.title = "Shows track names";
        this.signInButton.onclick = () => this.signIn();
        this.signInButton.style.display = this.settings.token ? "none" : "";


        this.repeatButton = button(ICONS.repeat, "Repeat", () => this.cycleRepeat());
        this.repeatButton.className = "pa-toggle";
        this.showModes(0, 0);
        this.volumeButton = button(ICONS.volume, "Mute", () => this.toggleMute());
        this.volumeButton.onmouseenter = () => this.toggleVolume(true);
        this.volumeButton.onmouseleave = () => this.closeVolumeSoon();

        this.seekRow = make("div", "pa-bar", this.widget);
        this.elapsed = make("span", "", this.seekRow);
        this.seek = make("input", "", this.seekRow);
        this.seek.type = "range";
        this.seek.min = 0;
        this.total = make("span", "", this.seekRow);
        this.seek.oninput = () => {
            this.seeking = true;
            this.paintProgress();
        };
        this.seek.onchange = () => {
            this.seeking = false;
            const offset = Math.round(Number(this.seek.value));
            this.setProgress(offset, Number(this.seek.max));
            this.command("seekTo", { offset });
        };
        this.seeking = false;

        this.quality = make("div", "pa-quality", this.widget);
        this.quality.hidden = !this.settings.showQuality;

        this.volumeRow = make("div", "", document.body);
        this.volumeRow.id = "plexamp-volume";
        this.volumeRow.hidden = true;
        this.volumeRow.onmouseenter = () => clearTimeout(this.volumeTimer);
        this.volumeRow.onmouseleave = () => this.closeVolumeSoon();
        this.volume = make("input", "", this.volumeRow);
        this.level = make("span", "", this.volumeRow);
        this.volume.type = "range";
        this.volume.min = 0;
        this.volume.max = 100;
        const sendVolume = () => {
            clearTimeout(this.volumeSend);
            this.volumeSend = null;
            this.command("setParameters", { volume: this.volume.value });
        };
        this.volume.oninput = () => {
            this.paintVolume();
            // Follow the drag, but send at most ten updates a second
            this.volumeSend ||= setTimeout(sendVolume, 100);
        };
        this.closeVolume = (e) => {
            if (!this.volumeRow.contains(e.target) && !this.volumeButton.contains(e.target)) this.toggleVolume(false);
        };
        this.paintVolume();
        this.setProgress(0, 0);
        this.volume.onchange = () => {
            this.rememberVolume();
            sendVolume();
        };
    }

    // Dock above the username/mute panel; float in the corner if it can't be found
    attach() {
        const panels = document.querySelector('section[class^="panels_"], section[class*=" panels_"]');
        const target = panels || document.body;
        if (this.widget.parentElement === target) return;
        target.prepend(this.widget);
        this.widget.classList.toggle("pa-floating", !panels);
    }

    // BetterDiscord calls this on page changes; Discord can redraw the panel at any time
    observer() {
        // Page changes are frequent, so do nothing while the player is already docked
        const docked = this.widget?.isConnected && this.widget.parentElement !== document.body;
        if (this.running && !docked) this.attach();
    }

    getSettingsPanel() {
        const field = (id, name, note) => ({ type: "text", id, name, note, value: this.settings[id] });
        return BdApi.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "showQuality", name: "Show audio quality",
                    note: "The format of the file on your server", value: this.settings.showQuality },
                { type: "switch", id: "hideWhenClosed", name: "Hide when Plexamp is closed",
                    note: "Turn off to see connection errors", value: this.settings.hideWhenClosed },
                field("host", "Player address", "Leave as 127.0.0.1 if Plexamp is on this computer"),
                field("port", "Player port", "Usually 32500"),
                field("token", "Plex token", "Filled in by Sign in with Plex. Clear it to sign out. Keep it private."),
            ],
            onChange: (_category, id, value) => {
                this.settings[id] = typeof value === "string" ? value.trim() : value;
                if (id === "showQuality") this.quality.hidden = !value;
                if (id === "hideWhenClosed" && !value) this.widget.style.display = "";
                this.trackKey = null;
                if (id === "token") this.signInButton.style.display = this.settings.token ? "none" : "";
                this.save();
            },
        });
    }
};
