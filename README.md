# Pyronix

Arm, disarm and monitor Pyronix alarm panels (Euro 46, Enforcer) from [Gladys Assistant](https://gladysassistant.com), through Pyronix Cloud.

An external integration built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

- **Devices**: the panel (faults), one device per area (arm/disarm switch and status), per input (opening, motion or smoke sensor and fault) and per output.
- **Scenes**: triggers on alarm, area status change, new fault and lost connection; actions to arm, disarm and refresh.
- **Dashboard**: an overview widget of the areas, open inputs, faults and cloud connection.
- **Two connection modes**: short on-demand sessions (the HomeControl app stays usable) or one persistent session with instant updates.

> Unofficial, not affiliated with Pyronix or Hikvision. Not a substitute for a monitored alarm.

## Install

From Gladys: **Integrations** → external integrations store → **Pyronix** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## How it works

The panel has no local API: its communication module only connects out to Pyronix Cloud. The integration speaks the protocol of the HomeControl 2.0 app, in plain Node.js (`node:crypto` and the built-in WebSocket, no extra dependency):

```
Gladys ──WSS──▶ wss://app.pyronixcloud.com ──(panel uplink)──▶ Panel
   └──────── end-to-end session: ECDH P-256 + AES-128-CFB ────────┘
```

1. **Cloud relay** (`src/pyronix/cloud.js`): a small XML-like language finds the panel and opens a relay.
2. **Encrypted session** (`src/pyronix/session.js`, `frames.js`, `crypto.js`): binary frames, keys derived from an ECDH exchange and the panel app password.
3. **Application** (`src/pyronix/commands.js`, `panelState.js`): one-byte opcodes from Gladys (set, unset, outputs), JSON documents from the panel (areas, inputs, outputs, faults, user rights).

The protocol was reverse-engineered by the Home Assistant integrations [Pyronix Cloud](https://github.com/fregster/ha-pyronix-integration) (its [PROTOCOL.md](https://github.com/fregster/ha-pyronix-integration/blob/main/PROTOCOL.md) specification) and [Pyronix HomeControl](https://github.com/Herbertmt978/HA-Pyronix). The tests run the whole protocol against a simulated cloud and panel (`test/helpers/fakeCloud.js`), with byte-exact vectors from an independent implementation.

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

```
index.js                 SDK entry point: createApp(), shutdown, connect()
src/app.js               SDK handlers (scan, set value, actions, scenes, widgets, config)
src/service.js           sessions (on demand / persistent), publication, scene events
src/pyronix/             Pyronix Cloud client (protocol, crypto, panel state)
src/devices/             panel, area, input and output devices
src/scenes.js            scene actions        src/widgets.js   dashboard widget
```

Edit in the browser: https://github.dev/prohand/gladys-pyronix · Open in a codespace: https://codespaces.new/prohand/gladys-pyronix

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-pyronix:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
