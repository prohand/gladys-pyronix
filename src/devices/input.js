// -----------------------------------------------------------------------------
// Device type: INPUT (a zone of the panel: detector, door contact, smoke...).
//
// The panel does not say what is wired on an input, only its type text
// ("Intruder", "Final Exit", "Fire"...) and the name the installer typed: the
// category is guessed from both, like the Home Assistant integrations do. It
// is read when the user creates the device, so it never changes afterwards.
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { INPUT_STATE } from '../pyronix/panelState.js';

export const INPUT_TYPE = 'input';
export const INPUT_FEATURES = Object.freeze({ OPEN: 'open', FAULT: 'fault' });

const SMOKE = /fire|smoke|feu|fum[ée]e|rauch|brand|humo|incendio/i;
const MOTION =
  /\bpir\b|\bdt\b|motion|mouvement|bewegung|movimiento|detector|d[ée]tecteur|melder|radar/i;

export function inputIds(gladys, config, inputId) {
  return gladys.externalIds(INPUT_TYPE, `${config.panel_id}-${inputId}`);
}

/** Category of the `open` feature: smoke, motion, or opening (the default). */
export function inputCategory(item) {
  if (SMOKE.test(item.type) || SMOKE.test(item.name)) {
    return DEVICE_FEATURE_CATEGORIES.SMOKE_SENSOR;
  }
  if (MOTION.test(item.name)) {
    return DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR;
  }
  return DEVICE_FEATURE_CATEGORIES.OPENING_SENSOR;
}

const OPEN_FEATURE_NAMES = {
  [DEVICE_FEATURE_CATEGORIES.SMOKE_SENSOR]: 'Smoke',
  [DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR]: 'Motion',
  [DEVICE_FEATURE_CATEGORIES.OPENING_SENSOR]: 'Open',
};

export const input = {
  key: INPUT_TYPE,

  buildDevice(gladys, config, item) {
    const ids = inputIds(gladys, config, item.id);
    const category = inputCategory(item);
    return {
      name: item.name || `Input ${item.id + 1}`,
      external_id: ids.device,
      params: [
        { name: 'input_type', value: item.type || '-' },
        { name: 'location', value: item.location || '-' },
      ],
      features: [
        {
          name: OPEN_FEATURE_NAMES[category],
          external_id: ids.feature(INPUT_FEATURES.OPEN),
          category,
          type: DEVICE_FEATURE_TYPES.SENSOR.BINARY,
          min: 0,
          max: 1,
          read_only: true,
          has_feedback: false,
          keep_history: true,
        },
        {
          name: 'Fault',
          external_id: ids.feature(INPUT_FEATURES.FAULT),
          category: DEVICE_FEATURE_CATEGORIES.TAMPER,
          type: DEVICE_FEATURE_TYPES.TAMPER.BINARY,
          min: 0,
          max: 1,
          read_only: true,
          has_feedback: false,
          keep_history: true,
        },
      ],
    };
  },

  states(gladys, config, item) {
    if (item.state === null) {
      return [];
    }
    const ids = inputIds(gladys, config, item.id);
    return [
      {
        device_feature_external_id: ids.feature(INPUT_FEATURES.OPEN),
        state: item.state === INPUT_STATE.OPEN ? 1 : 0,
      },
      {
        device_feature_external_id: ids.feature(INPUT_FEATURES.FAULT),
        state: item.state === INPUT_STATE.PROBLEM ? 1 : 0,
      },
    ];
  },
};
