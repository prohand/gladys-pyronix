// -----------------------------------------------------------------------------
// Device registry: turns the panel state into the Gladys devices and states,
// and routes a Gladys device back to the panel item it stands for.
//
// One device per panel, per area the user code may set or unset, per input and
// per output. External ids are built from the System ID and the panel's own
// numbers (area/input/output `R`): stable as long as the installer does not
// renumber the panel.
// -----------------------------------------------------------------------------

import { AREA_TYPE, area } from './area.js';
import { INPUT_TYPE, input } from './input.js';
import { OUTPUT_TYPE, output } from './output.js';
import { PANEL_TYPE, panel } from './panel.js';

export const DEVICE_TYPES = [panel, area, input, output];

function items(state) {
  return {
    areas: state.visibleAreas().sort((a, b) => a.id - b.id),
    inputs: [...state.inputs.values()].sort((a, b) => a.id - b.id),
    outputs: [...state.outputs.values()].sort((a, b) => a.id - b.id),
  };
}

/** The discovery payload: every device of the panel. */
export function buildDiscoveredDevices(gladys, config, state) {
  const { areas, inputs, outputs } = items(state);
  return [
    panel.buildDevice(gladys, config, state),
    ...areas.map((item) => area.buildDevice(gladys, config, item)),
    ...inputs.map((item) => input.buildDevice(gladys, config, item)),
    ...outputs.map((item) => output.buildDevice(gladys, config, item)),
  ];
}

/** The current states of every device (publishChangedStates format). */
export function buildStates(gladys, config, state) {
  const { areas, inputs, outputs } = items(state);
  return [
    ...panel.states(gladys, config, state),
    ...areas.flatMap((item) => area.states(gladys, config, item)),
    ...inputs.flatMap((item) => input.states(gladys, config, item)),
    ...outputs.flatMap((item) => output.states(gladys, config, item)),
  ];
}

/**
 * What changes the discovery payload: names, items, categories. Compared
 * between two reads to re-publish the devices only when needed.
 */
export function discoverySignature(gladys, config, state) {
  return JSON.stringify(buildDiscoveredDevices(gladys, config, state));
}

/**
 * Route a device external_id to `{ type, id }` (`id` = the panel's number of
 * the area, input or output; `null` for the panel), or `null` when the device
 * does not belong to the configured panel.
 */
export function routeDevice(gladys, config, externalId) {
  if (externalId === gladys.externalIds(PANEL_TYPE, config.panel_id).device) {
    return { type: PANEL_TYPE, id: null };
  }
  for (const type of [AREA_TYPE, INPUT_TYPE, OUTPUT_TYPE]) {
    const prefix = gladys.externalIds(type, `${config.panel_id}-`).device;
    if (externalId?.startsWith(prefix)) {
      const rest = externalId.slice(prefix.length);
      if (/^\d+$/.test(rest)) {
        return { type, id: Number(rest) };
      }
    }
  }
  return null;
}

export { AREA_TYPE, INPUT_TYPE, OUTPUT_TYPE, PANEL_TYPE };
