# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `neonText(el, options)`: splits an element's text into letters that ignite with a neon stutter, flicker when knocked and fault at random while idle. Returns a controller with `ignite()`, `knock()` and `destroy()`.
- A shared `requestAnimationFrame` scheduler, driven by elapsed time, that pauses while the tab is hidden; effects also pause while their element is off-screen.
- Flash safety: an element larger than the WCAG 2.3.1 small-area limit never changes state more than six times a second (three flashes).
- `prefers-reduced-motion: reduce` support: shows the lit state with no flicker, and follows the setting if it changes.
