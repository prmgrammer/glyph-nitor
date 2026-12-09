# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-08

### Added

- `glow` option for `neonText` and `neonFrame` (and a `glow` attribute on both elements): scales every glow layer, for a softer or stronger sign. A frame's glow masks grow with it, so a stronger glow is not cut off.
- `loose` and `looseInterval` options for `neonText` (attributes `loose` and `loose-interval`): letters that fault on their own timer, every 1.5 to 4 s by default, as well as in the page-wide faults.
- `ignite(steps)` on `neonText` and `<nitor-text>`: a scripted ignition, where each step plays a stutter on chosen letters from a chosen time. A letter holds its last state between steps, and the script always ends with every letter lit.
- `setFaultInterval(min, max?)`: sets the page-wide interval between idle faults.
- Colours may be CSS custom properties, such as `var(--tube)`, so themes can change them without script.
- `setHot(on)` on the `neonFrame` controller, and a `hot` attribute and property on `<nitor-frame>`: holds the hover glow on from a script, for example to mark the section in view on a touch screen. It combines with hover, and changing the attribute doesn't rebuild the frame.

### Changed

- A frame's hover glow ignores touch, since a finger only hovers while pressing. Mouse and pen work as before.

### Fixed

- `<nitor-frame after="id">` no longer stays dark when the page loads scrolled past the element it waits for, or is scrolled past it mid-ignition. That element is paused while off-screen, so the frame stops waiting for it then. The element still ignites once it's back in view.
- Effects that start watching an element after another effect have their visibility reported at once, rather than only on the next change.

## [0.1.0] - 2026-12-07

### Added

- `neonText(el, options)`: splits an element's text into letters that ignite with a neon stutter, flicker when knocked and fault at random while idle. Returns a controller with `ignite()`, `knock()` and `destroy()`.
- `neonFrame(el, options)`: draws neon tubes along the four edges of an element that trace on in order (top, right, bottom, left), optionally once a quarter of the frame is on screen. A heading can light with the top side, the glow grows on hover, and sides fault at random while idle. With a `radius`, the tubes bend round rounded corners. Returns a controller with `ignite()`, `knock()` and `destroy()`.
- A shared `requestAnimationFrame` scheduler, driven by elapsed time, that pauses while the tab is hidden; effects also pause while their element is off-screen.
- Flash safety: an element larger than the WCAG 2.3.1 small-area limit never changes state more than six times a second (three flashes).
- `<nitor-text>` and `<nitor-frame>` custom elements, registered by importing `glyph-nitor/elements`. They map attributes to options, build the effect on connect and remove it on disconnect. `<nitor-text ignite>` ignites on first connect, and `<nitor-frame after="id">` waits for that element to finish.
- `prefers-reduced-motion: reduce` support: shows the lit state with no flicker, and follows the setting if it changes.

[Unreleased]: https://github.com/prmgrammer/glyph-nitor/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/prmgrammer/glyph-nitor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/prmgrammer/glyph-nitor/releases/tag/v0.1.0
