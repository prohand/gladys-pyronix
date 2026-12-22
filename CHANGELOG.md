# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

- Maintenance release, no functional change.

## [1.1.0] - 2026-12-11

### Added

- First version of the Pyronix integration: Pyronix alarm panels (Euro 46, Enforcer) reached through Pyronix Cloud, with the protocol of the HomeControl 2.0 app (cloud relay, ECDH P-256 and AES-128-CFB session) implemented without any extra dependency.
- Devices: the panel (faults), one device per area the user code may arm or disarm (arm/disarm switch confirmed by the panel, status text), one per input (opening, motion or smoke sensor, fault) and one per output (on/off switch).
- Two connection modes: short on-demand sessions (default, every 2 minutes and for each command, the HomeControl app stays usable) or one persistent session with instant updates and automatic reconnection.
- Optional forced arming (open inputs omitted), from the configuration or per scene action.
- Scene triggers: alarm triggered, area status changed, new panel fault, panel unreachable.
- Scene actions: arm an area, disarm an area, refresh the panel.
- Dashboard widget "Pyronix alarm": armed areas, open inputs, faults, the status of each area and the cloud connection, with a refresh button.
- "Test the connection" button in the Configuration screen.
- Manifest, messages and documentation in English, French, German and Spanish; cover image.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version, 0.16.1 (the version of the template).

### Removed

- The example devices, the Open-Meteo weather driver, the demo scene trigger, scene action and widget of the template.

[Unreleased]: https://github.com/prohand/gladys-pyronix/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-pyronix/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-pyronix/releases/tag/v1.1.0
