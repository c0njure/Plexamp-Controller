# Plexamp Controller for BetterDiscord

<img width="344" height="192" alt="image" src="https://github.com/user-attachments/assets/6f6a4b09-cdea-4eaa-90af-ab99620732ef" />

Control Plexamp without leaving Discord. A mini player sits above your username and mute buttons, with a library browser one click away.

> **Note:** Client modifications such as BetterDiscord are against Discord's Terms of Service. Use this plugin at your own risk. This project is not affiliated with or endorsed by Plex, Discord or BetterDiscord.

## Features

- Play/pause, previous, next and volume
- Track name, artist and album art
- Browse and search playlists, artists, albums and songs
- Play or shuffle a playlist, album or artist
- Sign in through your browser, with no token to copy and no helper program
- Hides itself while Plexamp is closed (can be turned off in Settings)
- Optional audio quality display (turn on in Settings)

## Requirements

- [BetterDiscord](https://betterdiscord.app/) on the Discord desktop app
- Plexamp running on the same computer
- A Plex account with access to a music library

| Platform | Status |
|---|---|
| Linux | Working (developed on CachyOS) |
| Windows | Working |
| macOS | Working |

## Installation

1. Download `PlexampController.plugin.js` from this repository.
2. In Discord, open **Settings → Plugins → Open Plugins Folder**.
3. Move the file into that folder.
4. Enable **PlexampController** in the plugin list.

## First-time setup

1. Open Plexamp and play any song. This tells the plugin where your Plex server is.
2. In the mini player, click **Sign in with Plex**.
3. Approve the request in your browser.

Playback controls work without signing in. Track names, album art and the library browser need it.

## Using it

| Control | What it does |
|---|---|
| ⏮ ⏯ ⏭ | Previous, play/pause, next |
| Slider | Plexamp's volume |
| Library button (next to ⏭) | Opens or closes the browser |

In the library browser:

- Pick a tab: **Playlists**, **Artists**, **Albums** or **Songs**.
- Type in the search box to filter by title.
- Click a song to play it.
- Click ▶ to play a whole playlist, album or artist.
- Click a name to open it, then choose **Play** or **Shuffle**.
- If you have more than one music library, choose it from the drop-down on the Artists, Albums and Songs tabs.
- Press **Esc** or click **✕** to close.

## Settings

Right-click the mini player, or open the plugin's settings on Discord's Plugins page. The defaults suit most people.

| Setting | Default | Notes |
|---|---|---|
| Show audio quality | off | Shows the format of the file on your server under the progress bar, such as `FLAC · 44.1/16`. |
| Hide when Plexamp is closed | on | Turn off to keep the player visible and see connection errors. |
| Player address | `127.0.0.1` | Leave as is if Plexamp is on this computer. Other devices are untested. |
| Player port | `32500` | Plexamp's control port, not your Plex server's port. |
| Plex token | empty | Filled in when you sign in. Clear it to sign out. |

## Troubleshooting

**"Plexamp not reachable"**
Check that Plexamp is open, then visit this address in a browser:

```
http://127.0.0.1:32500/player/timeline/poll?wait=0&commandID=1
```

You should see XML. If the connection is refused, Plexamp is not accepting control on this computer. Check the port in the plugin settings, and restart Plexamp.

**"Play any song in Plexamp once, then try again"**
The plugin doesn't know your server yet. Start a song in Plexamp.

**No track names or album art**
Sign in with Plex. If you're already signed in, clear the token in the settings and sign in again.

**The player floats instead of docking**
Discord's layout may have changed. Please open an issue with a screenshot.

**Library won't load**
Discord must be able to reach your Plex server. Check that Plexamp can browse your library from the same computer, then open an issue with the error message.

## Privacy and security

- The plugin never sees your Plex password. You sign in on Plex's own website.
- Your **Plex account token is saved in plain text** in `PlexampController.config.json` in your plugins folder. Never share or upload that file. Other BetterDiscord plugins can read it too.
- The plugin connects to Plexamp, your Plex server and `plex.tv`.
- To revoke access, remove **Plexamp Controller** from the authorized devices in your Plex account settings, then clear the token in the plugin settings.

## Updating and uninstalling

To update, replace `PlexampController.plugin.js` with the new version, then turn the plugin off and on.

To uninstall, delete `PlexampController.plugin.js` and `PlexampController.config.json` from the plugins folder.

## Reporting a problem

Open an issue with your operating system, Plexamp version, what you did and any error message. Remove tokens from anything you paste.
