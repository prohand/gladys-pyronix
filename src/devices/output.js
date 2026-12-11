// -----------------------------------------------------------------------------
// Device type: OUTPUT (an "automated control" of the HomeControl app: a user
// output the installer allowed to switch remotely, e.g. a gate or a light).
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';

export const OUTPUT_TYPE = 'output';
export const OUTPUT_FEATURES = Object.freeze({ ON: 'on' });

export function outputIds(gladys, config, outputId) {
  return gladys.externalIds(OUTPUT_TYPE, `${config.panel_id}-${outputId}`);
}

export const output = {
  key: OUTPUT_TYPE,

  buildDevice(gladys, config, item) {
    const ids = outputIds(gladys, config, item.id);
    return {
      name: item.name || `Output ${item.id}`,
      external_id: ids.device,
      features: [
        {
          name: 'On/Off',
          external_id: ids.feature(OUTPUT_FEATURES.ON),
          category: DEVICE_FEATURE_CATEGORIES.SWITCH,
          type: DEVICE_FEATURE_TYPES.SWITCH.BINARY,
          min: 0,
          max: 1,
          read_only: false,
          has_feedback: true,
          keep_history: true,
        },
      ],
    };
  },

  states(gladys, config, item) {
    const ids = outputIds(gladys, config, item.id);
    return [
      { device_feature_external_id: ids.feature(OUTPUT_FEATURES.ON), state: item.on ? 1 : 0 },
    ];
  },
};
