# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-07

### Added

- `neonText(el, options)`: splits an element's text into letters that ignite with a neon stutter, flicker when knocked and fault at random while idle. Returns a controller with `ignite()`, `knock()` and `destroy()`.
- `neonFrame(el, options)`: draws neon tubes along the four edges of an element that trace on in order (top, right, bottom, left), optionally once a quarter of the frame is on screen. A heading can light with the top side, the glow grows on hover, and sides fault at random while idle. With a `radius`, the tubes bend round rounded corners. Returns a controller with `ignite()`, `knock()` and `destroy()`.
- A shared `requestAnimationFrame` scheduler, driven by elapsed time, that pauses while the tab is hidden; effects also pause while their element is off-screen.
- Flash safety: an element larger than the WCAG 2.3.1 small-area limit never changes state more than six times a second (three flashes).
- `<nitor-text>` and `<nitor-frame>` custom elements, registered by importing `glyph-nitor/elements`. They map attributes to options, build the effect on connect and remove it on disconnect. `<nitor-text ignite>` ignites on first connect, and `<nitor-frame after="id">` waits for that element to finish.
- `prefers-reduced-motion: reduce` support: shows the lit state with no flicker, and follows the setting if it changes.

[Unreleased]: https://github.com/prmgrammer/glyph-nitor/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/prmgrammer/glyph-nitor/releases/tag/v0.1.0
