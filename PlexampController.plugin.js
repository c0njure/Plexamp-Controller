/**
 * @name PlexampController
 * @description Mini player above your user panel that controls a Plexamp player on your network.
 * @version 0.1.7
 * @author Conjure
 */

const icon = (path) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="${path}"/></svg>`;
const ICONS = {
    previous: icon("M6 5h2v14H6zM20 5v14L9 12z"),
    play: icon("M7 5v14l12-7z"),
    pause: icon("M6 5h4v14H6zM14 5h4v14h-4z"),
    next: icon("M16 5h2v14h-2zM4 5l11 7-11 7z"),
    library: icon("M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zM18 11l4 3-4 3z"),
};

module.exports = class PlexampController {
    constructor() {
        this.name = "PlexampController";
        this.defaults = { host: "127.0.0.1", port: "32500", token: "", hideWhenClosed: true };
    }

    start() {
        this.settings = { ...this.defaults, ...(BdApi.Data.load(this.name, "settings") || {}) };
        // 32501 was the old helper's port
        if (this.settings.port === "32501") this.settings.port = "32500";
        if (!this.settings.clientId) {
            this.settings.clientId = `betterdiscord-plexamp-${Math.random().toString(36).slice(2)}`;
            this.save();
        }
        this.commandID = 0;
        this.playing = false;
        this.trackKey = null;
        this.running = true;
        this.misses = 0;
        this.buildWidget();
        // Stay out of sight until Plexamp answers
        if (this.settings.hideWhenClosed) this.widget.style.display = "none";
        this.attach();
        this.poll();
    }

    stop() {
        this.running = false;
        clearTimeout(this.timer);
        this.widget?.remove();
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
            this.timer = setTimeout(() => this.poll(), 300);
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
            const volume = line.getAttribute("volume");
            this.volume.style.display = volume === null ? "none" : "";
            if (volume !== null && document.activeElement !== this.volume) {
                this.volume.value = volume;
                this.paintVolume();
            }
            this.misses = 0;
            this.widget.style.display = "";
            this.rememberServer(line);
            await this.updateTrack(line);
        } catch (err) {
            this.trackKey = null;
            this.art.hidden = true;
            this.title.textContent = "Plexamp not reachable";
            this.artist.textContent = err.message;
            // Wait for a second miss so one slow reply doesn't make it flicker
            if (++this.misses >= 2 && this.settings.hideWhenClosed) {
                this.widget.style.display = "none";
                this.closeLibrary();
            }
        }
        // stop() may have run while we were waiting
        if (this.running) {
            clearTimeout(this.timer);
            this.timer = setTimeout(() => this.poll(), 2000);
        }
    }

    // Track names come from the Plex server, which needs your token
    async updateTrack(line) {
        const key = line.getAttribute("key");
        if (!key) {
            this.trackKey = null;
            this.art.hidden = true;
            this.title.textContent = "Nothing playing";
            this.artist.textContent = "";
            return;
        }
        if (key === this.trackKey) return;
        this.art.hidden = true;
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

    // Fetched by the plugin and embedded, so the token never goes in an image address
    async showArt(base, thumb) {
        try {
            const query = new URLSearchParams({ width: 96, height: 96, minSize: 1, url: thumb });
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
                await new Promise((resolve) => setTimeout(resolve, 2000));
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

    // The player tells us which Plex server it uses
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

    // Make a play queue on the server, then hand it to Plexamp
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

    // Highlight the playing song in whatever list is open
    markCurrent() {
        for (const row of this.library?.querySelectorAll(".pa-row") || []) {
            row.classList.toggle("pa-current", row.dataset.key === this.trackKey);
        }
    }

    // Clicking the song or art opens its album; clicking again closes it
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
        let view = 0; // lets us drop replies that arrive after you've moved on

        const addRows = (items, parent, back) => {
            for (const item of items) {
                const row = el("div", "pa-row", list);
                const name = el("button", "pa-name", row, item.title);
                if (item.subtitle) el("span", "", name, item.subtitle);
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
                subtitle: node.getAttribute("originalTitle") || node.getAttribute("grandparentTitle")
                    || node.getAttribute("parentTitle"),
            }));

        // Shows one page of results, with a "Load more" button if there are more.
        // Several sets of params are searched together and duplicates dropped.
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
                // An album search matches the album title or the artist's name
                const queries = tab === "Albums" && title
                    ? [{ type, title }, { type, "artist.title": title }]
                    : { type, ...params };
                load(`/library/sections/${picker.value}/all`, queries, null, showRoot);
            }
            else el("div", "pa-status", list, "No music library found");
        };

        // Inside a playlist, album or artist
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
                load(`/library/sections/${picker.value}/all`, { type: 9, "artist.id": item.ratingKey }, null, again);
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

        let typing;
        search.oninput = () => {
            clearTimeout(typing);
            typing = setTimeout(() => {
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

    // Fill the slider up to its current value
    paintVolume() {
        this.volume.style.setProperty("--pa-fill", `${this.volume.value}%`);
    }

    buildWidget() {
        BdApi.DOM.addStyle(this.name, `
            #plexamp-widget { box-sizing: border-box; width: 100%; padding: 8px 10px;
                color: var(--text-default, #f2f3f5); font-size: 13px;
                display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
                column-gap: 8px; border-bottom: 1px solid rgba(128,128,128,.25); }
            #plexamp-widget.pa-floating { position: fixed; left: 80px; bottom: 80px; z-index: 1000;
                width: 280px; border-radius: 8px; background: #1e1f22; }
            #plexamp-widget .pa-info { cursor: pointer; display: flex; align-items: center; gap: 8px; min-width: 0; }
            #plexamp-widget .pa-art { width: 40px; height: 40px; flex: none; border-radius: 4px; object-fit: cover; }
            #plexamp-widget .pa-art[hidden] { display: none; }
            #plexamp-widget .pa-text { min-width: 0; }
            #plexamp-widget .pa-info div { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
            #plexamp-widget .pa-title { font-weight: 600; }
            #plexamp-widget .pa-artist { opacity: .7; font-size: 12px; }
            #plexamp-widget .pa-controls { display: flex; }
            #plexamp-widget button { background: none; border: 0; color: inherit; padding: 4px;
                border-radius: 4px; cursor: pointer; }
            #plexamp-widget button:hover { background: rgba(128,128,128,.2); }
            #plexamp-widget .pa-signin { grid-column: 1 / -1; font-size: 12px; margin-top: 4px;
                background: var(--brand-500, #5865f2); color: #fff; }
            #plexamp-widget .pa-signin:hover { filter: brightness(.9); }
            #plexamp-widget input { grid-column: 1 / -1; width: 100%; height: 14px; margin: 4px 0 0; padding: 0;
                -webkit-appearance: none; appearance: none; background: transparent; cursor: pointer; }
            #plexamp-widget input::-webkit-slider-runnable-track { height: 6px; border-radius: 3px;
                background: linear-gradient(to right, var(--brand-500, #5865f2) var(--pa-fill, 0%),
                    rgba(128,128,128,.3) var(--pa-fill, 0%)); }
            #plexamp-widget input::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px;
                margin-top: -4px; border: 0; border-radius: 50%; background: var(--brand-500, #5865f2); }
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

        const info = make("div", "pa-info", this.widget);
        this.art = make("img", "pa-art", info);
        this.art.alt = "";
        this.art.hidden = true;
        info.title = "Show this album";
        info.onclick = () => this.showCurrentAlbum();
        const text = make("div", "pa-text", info);
        this.title = make("div", "pa-title", text);
        this.artist = make("div", "pa-artist", text);
        this.title.textContent = "Connecting…";

        const controls = make("div", "pa-controls", this.widget);
        const button = (label, tip, onClick) => {
            const b = make("button", "", controls);
            b.innerHTML = label;
            b.title = tip;
            b.onclick = onClick;
            return b;
        };
        button(ICONS.previous, "Previous", () => this.command("skipPrevious"));
        this.playButton = button(ICONS.play, "Play/Pause", () => this.command(this.playing ? "pause" : "play"));
        button(ICONS.next, "Next", () => this.command("skipNext"));

        this.signInButton = make("button", "pa-signin", this.widget);
        this.signInButton.textContent = "Sign in with Plex";
        this.signInButton.title = "Shows track names";
        this.signInButton.onclick = () => this.signIn();
        this.signInButton.style.display = this.settings.token ? "none" : "";

        button(ICONS.library, "Browse library", () => this.toggleLibrary());

        this.volume = make("input", "", this.widget);
        this.volume.type = "range";
        this.volume.min = 0;
        this.volume.max = 100;
        this.volume.oninput = () => this.paintVolume();
        this.paintVolume();
        this.volume.onchange = () => this.command("setParameters", { volume: this.volume.value });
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
        if (this.running) this.attach();
    }

    getSettingsPanel() {
        const field = (id, name, note) => ({ type: "text", id, name, note, value: this.settings[id] });
        return BdApi.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "hideWhenClosed", name: "Hide when Plexamp is closed",
                    note: "Turn off to see connection errors", value: this.settings.hideWhenClosed },
                field("host", "Player address", "Leave as 127.0.0.1 if Plexamp is on this computer"),
                field("port", "Player port", "Usually 32500"),
                field("token", "Plex token", "Filled in by Sign in with Plex. Clear it to sign out. Keep it private."),
            ],
            onChange: (_category, id, value) => {
                this.settings[id] = typeof value === "string" ? value.trim() : value;
                if (id === "hideWhenClosed" && !value) this.widget.style.display = "";
                this.trackKey = null;
                if (id === "token") this.signInButton.style.display = this.settings.token ? "none" : "";
                this.save();
            },
        });
    }
};
