<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logotype-dark.svg">
    <img src="assets/logotype-light.svg" width="420" alt="nullwave">
  </picture>
</p>

# nullwave editor

A browser editor for the FM-1 running nullwave. It connects over USB with Web MIDI (Chrome, Edge, Opera), or to the
firmware's browser emulator open in another tab of the same site, and:

- shows every parameter of the selected channel, grouped as the firmware describes them (osc, filter, env, lfo, fx,
  mod), live in both directions;
- draws the oscillator from the firmware's waveform hint and live shape, the envelopes with their curves, both LFOs, and the mod slots as a matrix of sources by targets (eight slots with VIA from nullwave 0.1.4, four before);
- tells the FM-1 which panel is open, so its knobs set it and its keys play the channel shown; the FM-1's buttons on
  its EDITOR page move the editor's channel and pages;
- shows what the FM-1 is doing (transport, tempo, bar and step, scene, battery) and each channel's engine, sound,
  level, mute and solo, live;
- edits patterns on a piano roll: the whole pattern on a keyboard (a drum channel on its kit's lanes), notes drawn,
  moved and lengthened with the mouse, a velocity lane, the playhead while the FM-1 plays, and a pattern picker; or a
  bar at a time on the step grid;
- edits the sixteen scenes and the song: the scenes in a grid of eight by two, the picked one edited in a panel
  beside it, and an arrangement timeline of sections (scenes dragged in from a palette and around, each as long as
  its bars and repeats, with the pattern each channel plays; the picked one's scene, bars and repeats set right there);
- opens any file from one Open file button in the top bar, told by what it is: a song (`nullwave-song`: tempo, sounds,
  patterns, scenes, sections, loaded in one go), a sound pack, a sound or preset, a backup;
- has one Library for every sound: the FM-1's factory sounds, the sound packs, your presets kept in the browser and
  the FM-1's user slots, filtered by where they come from and by type, searched, a page at a time; a selected sound
  loads on the selected channel (also while the FM-1 plays), goes into a user slot, into a pack of your own or your
  presets, or out as `.fm1sound.json`;
- has an FM-1 tab: its settings (key, MIDI, clock), backup into one zip and restore of only what changed, its files by
  kind (download, upload, delete), its diagnostics, the editor's own settings, and what this FM-1 and the editor are;
- keeps presets: imports them as JSON (the fm1 repo's `presets/` format), as `.fm1sound.json` files (the
  [FM-1 sounds standard](https://github.com/nullwave-cc/fm1-sounds-standard)) and as DX7 `.syx` voices and banks (FM6
  sounds); exports a preset, or the selected channel's sound, as `.fm1sound.json` (exact for nullwave, with a DX7 voice
  for FM6 and a description in real units for other firmwares); plays one on a channel, keeps one in a user slot;
- lists the FM-1's own factory sounds, every engine's, by type with a search (shown without an FM-1 too): play one on
  the selected channel, load ticked ones on channels 1–6, or put a new song's default sounds back;
- lists the soundbank's FM-1 sound packs, in the FM-1 sounds standard (or a file opened from the computer: a `.fm1pack`,
  a pack's JSON from before the standard, a `.fm1sound.json`, a DX7 `.syx`), a card each: play any sound on a
  channel, add it to your presets, and send one pack whole, every pack at once (each to its own block of user slots),
  or the sounds ticked across the packs, and if asked load them on channels 1–6. It reads the user slots first and
  says which ones it replaces. Packs of your own are made right there (a name, a start slot, sounds added from any
  source), kept in the browser, and sent or exported like the others. A pack exports as a `.fm1pack`.

It never sends a firmware update; the installer does that. Anything that writes the FM-1's flash asks first.

The protocol is in [docs/EDITOR-PROTOCOL.md](https://github.com/nullwave-cc/fm1/blob/main/docs/EDITOR-PROTOCOL.md)
in nullwave-cc/fm1, on top of fm1-base's companion services (`base/docs/COMPANION.md` there). `src/protocol/` holds
all of it with no DOM code, so other apps can use it as it is.

## Run it

```sh
npm i
npm run dev        # http://localhost:5178/fm1/editor/
npm test           # unit tests
npm run e2e        # end-to-end tests against the emulator
npm run build      # static build in dist/, served at /fm1/editor/ (BASE=/other/ to change)
```

The dev server also serves the firmware's browser emulator at `/fm1/emulator/`, from `../fm1/app/build/emu` (build it
with `./build.sh --web` in the fm1 tree) or from the folder `FM1_EMU` names. Open the emulator, switch it on, then
connect the editor. It serves the soundbank too, at `/soundbank/`, from `../soundbank` (or the folder `SOUNDBANK_DIR`
names), and the dev build reads the sound packs there. `?emulator` on the editor's address skips Web MIDI and uses the emulator only; the end-to-end
tests use it, so they never touch a real FM-1 plugged into the computer.

## Build

```sh
npm ci
npm run build      # dist/, for /fm1/editor/ (BASE=/other/ to change)
```

`EDITOR_VERSION` and `FM1_VERSION` stamp the editor's version (else package.json's) and the firmware it goes with
into the build (FM-1 tab, About). `SOUNDBANK_URL` is where a build reads the sound packs (the soundbank's root, ending
in `/`; by default its 1.5.0 release on raw.githubusercontent.com, which allows any origin). `FM1_EMU` names the emulator the dev server and the end-to-end tests use, `NW_PORT` the dev server's port
(default 5178).

The editor is served at https://nullwave.cc/fm1/editor/, beside the emulator at /fm1/emulator/ and the installer at
/fm1/installer/. It reads `/fm1/versions.json` there (`fm1`, `editor`, `protocol`): when the FM-1 connected runs an
older firmware than the site offers, it says so and links the installer. `.github/workflows/ci.yml` runs the unit
tests and the build on every push and pull request.

## Layout

```
src/protocol/    framing, the request queue, 0x60 capability, 0x61 files, 0x62 parameters,
                 0x70..0x73 views (state, steps, song and scenes, presets), 0x74..0x76 follow, presets (device and JSON), sound packs, backup zips, waveforms
src/transport/   Web MIDI (FM-1 ports only) and the emulator's port
src/ui/          the page
tests/unit/      encoders and decoders against the host simulator's own bytes
tests/e2e/       Playwright against the emulator
```

## Licence

MPL-2.0. See [LICENSE](LICENSE) and [CREDITS.md](CREDITS.md).
