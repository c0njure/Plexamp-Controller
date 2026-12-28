# Changelog

## 0.2.3 - 2026-12-28

### Changed
- Lighter on resources: the player checks less often while Plexamp is closed and skips updates when nothing is moving.

### Fixed
- Disabling the plugin now stops all of its pending timers.

## 0.2.2 - 2026-12-26

### Added
- Shuffle and repeat buttons on the player. Repeat cycles through off, all and one.

## 0.2.1 - 2026-12-26

### Added
- The player shows the album and release year under the artist.
- Optional audio quality line (off by default).

### Changed
- Larger album art.

## 0.2.0 - 2026-12-26

### Changed
- New player layout: album art and song details have their own row, with larger art and text and centered playback buttons below.

### Added
- Long names in the library scroll when you hover over them.
- Albums show their release year and are sorted by it, oldest first.

### Fixed
- Long titles now end in "..." instead of running past the edge of the panel.
- Volume now changes while you drag the slider, not only when you let go.

## 0.1.9 - 2026-12-26

### Added
- Progress bar with elapsed and total time. Drag or click it to seek.
- Right-click the player to open the plugin settings.
- Click the speaker button to mute or unmute.

### Changed
- Volume is now a pop-up slider that opens when you hover over the speaker button.
- The next button is greyed out on the last song of the play queue.

## 0.1.8 - 2026-12-26

### Changed
- Code cleanup: removed leftover setting fix from pre-release testing.

## 0.1.7 - 2026-12-26

### Added
- The player hides while Plexamp is closed and comes back when it reopens. You can turn this off in the settings.

## 0.1.6 - 2026-12-26

### Fixed
- The playing song's highlight now follows along when the track changes.
- Going back from an album opened through the player now shows that artist's releases.

## 0.1.5 - 2026-12-25

### Added
- Searching in the Albums tab also finds albums by artist name.

### Fixed
- Artist pages now include compilations, singles and other releases that were missing.

## 0.1.4 - 2026-12-25

### Added
- Click the current song or album art to open its album and pick another track.
- The playing track is highlighted in library lists.

## 0.1.3 - 2026-12-25

### Changed
- The volume slider, sign-in button and selected library tab now use your Discord accent color.
- The volume slider has a subtle gray background.

## 0.1.2 - 2026-12-25

### Changed
- The library browser now opens on a music library instead of the first one alphabetically.

### Added
- The library browser remembers the last library you picked.

## 0.1.1 - 2026-12-25

First release.

### Added
- Mini player docked above the Discord user panel.
- Play/pause, previous, next and volume controls.
- Track name, artist and album art.
- Library browser with Playlists, Artists, Albums and Songs tabs, and search.
- Play and shuffle for playlists, albums and artists.
- Sign in with Plex through your browser.
- Settings for player address, port and Plex token.
