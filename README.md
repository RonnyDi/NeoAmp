# NeoAmp

**A Winamp 2–style music player for your phone.** Hold it upright: the **player** on top, the
**equalizer** in the middle, the **playlist** below, all wearing a classic **Winamp skin (.wsz)**.
Plays your own music files and folders, and internet radio.

NeoAmp is based on [Soranix](https://github.com/mixooo/Soranix) (MIT), a desktop player, and keeps
only what makes sense on a phone.

![NeoAmp with the Classic skin, another built-in skin with an EQ preset, and the internet radio window](docs/screenshots/banner.png)

## Download

**Android:** get `NeoAmp-<version>.apk` from the [Releases](../../releases) page, open it on your
phone and allow "install unknown apps" once. Android 8 or newer.

Every APK is signed with the same NeoAmp key, so a newer one installs over the older one and keeps
your playlist, saved stations and music folders. (Only test APKs from before the first release were
signed differently: if Android says "App not installed", uninstall that old one once.)

NeoAmp is in **beta**: it works well day to day, but expect rough edges. Problems and ideas are
welcome under [Issues](../../issues).

## What it does

- Plays the music files you add (MP3, M4A/AAC, FLAC, OGG/Opus, WAV). NeoAmp keeps a copy, so your
  playlist is still there the next time you open it.
- Music folders (Android app): menu > *Music folders* > *Add a music folder*. NeoAmp looks in it and its
  subfolders for music (on every start, or when you ask), reads tags and `cover.jpg` / `folder.jpg`, and
  plays the songs from where they are: nothing is copied.
- Player: 7-segment time (tap: time left), scrolling title, small spectrum analyser / oscilloscope
  (tap to switch), volume, balance, seek, shuffle, repeat. The EQ and PL buttons show / hide those windows.
- Equalizer: Winamp's 10 bands with preamp, a real filter (Soranix's design), Winamp's presets and
  your own, AUTO (remembers the EQ per song). Double-tap a slider to set it to 0.
- Internet radio: *Internet radio...* (menu or ADD) opens a station browser on
  [Radio Browser](https://www.radio-browser.info/): search by name, popular stations, by country or
  genre; the star keeps a station in *My stations*. *Add internet radio by address* takes a stream's address or a `.pls` / `.m3u`
  playlist. Stations that allow it play through the equalizer; others play without it. The Android app
  and Electron show the song the station plays now (its ICY title, asked for every 15 seconds).
- Playlist: tap a song to play it, hold it for its menu (move, remove, select, info).
  ADD / REM / SEL / MISC / LIST buttons as in Winamp; sort, shuffle, reverse.
- Skins: Classic (and Amber, Cherry, Emerald) built in; load any `.wsz` from the
  [Winamp Skin Museum](https://skins.webamp.org/) via the menu (top-left button on the player) > Skins.
  Parts a skin leaves out come from the Classic skin.
- Android app: keeps playing when the app is not on screen or the screen is off, with a media
  notification and lock screen controls (previous, play/pause, next, stop, seek), headset / Bluetooth
  buttons, pauses for calls and other apps and when headphones are unplugged.
  Web version: lock screen controls where the browser offers them (Media Session).

Left out from Soranix (desktop-only): MilkDrop visualizer, lyrics, comments, Discord, docking windows,
downloads, global hotkeys, and the Spotify Premium, SoundCloud and YouTube Music integrations.
NeoAmp plays your own files and internet radio only.

## Three ways to run it

All three run the same code in `www/` (plain HTML, CSS and JavaScript, no build step).

**Android app (Capacitor).** Besides the releases, every push builds an APK on GitHub:
Actions > *Android APK* > latest run > Artifacts > `NeoAmp-apk`. Unzip, copy `NeoAmp.apk` to the phone and
open it (allow "install unknown apps" once). To build it yourself: Node 24, JDK 21 and the Android SDK, then

```
npm install
npm run android:build
```

That makes a debug APK signed with your own computer's debug key, so it won't install over the
official APK (uninstall one first).

**Desktop (Electron)**, to try things out on a PC in a phone-shaped window:

```
npm install
npm start
```

**Web app (PWA).** Serve `www/` over HTTPS (for example GitHub Pages) and on the phone choose
*Add to Home screen*. `npm run serve` serves it locally on port 8080.

## Files

| | |
|---|---|
| `www/js/app.js` | player, equalizer and playlist windows, playback, menus |
| `www/js/skin.js` | reads `.wsz` skins (from Soranix's `skin.js`) and draws them |
| `www/js/eq.js` | the sound path and the equalizer filter (from Soranix's `eq-frame.js`) |
| `www/js/tags.js` | reads tags and covers (a browser port of Soranix's `local-tags.js`) |
| `www/js/store.js` | IndexedDB / localStorage |
| `electron/` | the desktop window |
| `android/` | the Capacitor Android project; `PlaybackService.java` and `MediaPlugin.java` do the background playback |

## Known limits

- iOS (web app): Safari pauses the sound when the screen locks, because the equalizer uses Web Audio.

## Screenshots

| Classic skin | Another built-in skin, EQ on | Internet radio | Menu |
|---|---|---|---|
| ![](docs/screenshots/player-classic.png) | ![](docs/screenshots/player-amber.png) | ![](docs/screenshots/radio.png) | ![](docs/screenshots/menu.png) |

The songs and stations in the screenshots are made up.

## Code and sources used

| What | Used for | License |
|---|---|---|
| [Soranix](https://github.com/mixooo/Soranix) by mixooo and contributors | The starting point: the skin reader, the equalizer filter and presets, the tag reader | MIT |
| Classic, Classic Amber, Classic Cherry, Classic Emerald skins (Ted Steen, fdeox; shipped with Soranix) | The built-in skins | MIT, see `www/skins/CREDITS.txt` |
| [Capacitor](https://capacitorjs.com/) (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`) | Turns the web app into the Android app | MIT |
| [AndroidX](https://developer.android.com/jetpack/androidx) libraries (pulled in by Capacitor) | Android app support | Apache 2.0 |
| [Electron](https://www.electronjs.org/) | The desktop window | MIT |
| [Radio Browser](https://www.radio-browser.info/) | The station directory (a free community API; NeoAmp only reads from it and counts a click when you play a station) | Free public API |

Everything else (the phone layout, playlist, Android background playback, music folders, internet
radio and the station window) was written for NeoAmp. There are no trackers or ads, and NeoAmp contacts
nothing on the internet except the radio stations you play (and their logos) and the Radio Browser directory.

## Who made it

NeoAmp was dreamed up, tested and steered by [RonnyDi](https://github.com/RonnyDi). The programming was
done by Claude (Anthropic) through [Claude Code](https://claude.com/claude-code), as lead programmer.

## License

MIT, see `LICENSE`. Based on Soranix, (c) 2026 mixooo and Soranix contributors. Skins: see
`www/skins/CREDITS.txt`.

NeoAmp is an unofficial, fan-made project. It is not made by or connected to Winamp or its owners;
Winamp is a trademark of its owners. Skins you load belong to their authors.
