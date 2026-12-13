# NeoAmp

Classic-style music player for phones, based on [Soranix](https://github.com/mixooo/Soranix) (MIT).
Held upright: the **player** on top, the **equalizer** in the middle, the **playlist** below, all three
wearing a classic **Winamp 2 skin (.wsz)**.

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
  buttons, pauses for calls and other apps (audio focus) and when headphones are unplugged.
  Web version: lock screen controls where the browser offers them (Media Session).

Left out from Soranix (desktop-only): MilkDrop visualizer, lyrics, comments, Discord, docking windows,
downloads, global hotkeys, the streaming services.

## Three ways to run it

All three run the same code in `www/` (plain HTML, CSS and JavaScript, no build step).

**Android app (Capacitor).** Every push builds a debug APK on GitHub:
Actions > *Android APK* > latest run > Artifacts > `NeoAmp-apk`. Unzip, copy `app-debug.apk` to the phone and
open it (allow "install unknown apps" once). To build it yourself: Node 24, JDK 21 and the Android SDK, then

```
npm install
npm run android:build
```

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

## License

MIT, see `LICENSE`. Based on Soranix, (c) 2026 mixooo and Soranix contributors. Skins: see
`www/skins/CREDITS.txt`. Winamp is a trademark of its owners; NeoAmp is an unofficial fan-made project.
