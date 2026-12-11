// -----------------------------------------------------------------------------
// Device type: AREA (a Pyronix area, or a level on a level-set panel).
//
// `armed` is the control: 1 arms (sets) the area, 0 disarms (unsets) it; the
// panel confirms through the state it pushes back. `status` tells the detail a
// switch cannot: arming (exit delay), alarm, not ready...
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { areaStatusKey, isArmed } from '../pyronix/panelState.js';
import { AREA_STATUS_LABELS } from '../messages.js';

export const AREA_TYPE = 'area';
export const AREA_FEATURES = Object.freeze({ ARMED: 'armed', STATUS: 'status' });

export function areaIds(gladys, config, areaId) {
  return gladys.externalIds(AREA_TYPE, `${config.panel_id}-${areaId}`);
}

export function areaName(area) {
  return area.name ? `${area.name} (${area.letter})` : `Area ${area.letter}`;
}

/** The status text published on the `status` feature (English: a text state has one language). */
export function areaStatusText(area) {
  return AREA_STATUS_LABELS[areaStatusKey(area.status)].en;
}

export const area = {
  key: AREA_TYPE,

  buildDevice(gladys, config, item) {
    const ids = areaIds(gladys, config, item.id);
    return {
      name: `Pyronix ${areaName(item)}`,
      external_id: ids.device,
      params: [{ name: 'area_letter', value: item.letter }],
      features: [
        {
          name: 'Armed',
          external_id: ids.feature(AREA_FEATURES.ARMED),
          category: DEVICE_FEATURE_CATEGORIES.SWITCH,
          type: DEVICE_FEATURE_TYPES.SWITCH.BINARY,
          min: 0,
          max: 1,
          read_only: false,
          has_feedback: true,
          keep_history: true,
        },
        {
          name: 'Status',
          external_id: ids.feature(AREA_FEATURES.STATUS),
          category: DEVICE_FEATURE_CATEGORIES.TEXT,
          type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
          min: 0,
          max: 0,
          read_only: true,
          has_feedback: false,
          keep_history: true,
        },
      ],
    };
  },

  states(gladys, config, item) {
    if (item.status === null) {
      return [];
    }
    const ids = areaIds(gladys, config, item.id);
    return [
      {
        device_feature_external_id: ids.feature(AREA_FEATURES.ARMED),
        state: isArmed(item.status) ? 1 : 0,
      },
      { device_feature_external_id: ids.feature(AREA_FEATURES.STATUS), text: areaStatusText(item) },
    ];
  },
};
