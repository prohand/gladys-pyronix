// -----------------------------------------------------------------------------
// Device type: PANEL (the control panel itself): its current faults.
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';

export const PANEL_TYPE = 'panel';
export const PANEL_FEATURES = Object.freeze({ FAULTS: 'faults' });

// Long enough for a few faults, short enough for a dashboard tile.
const MAX_TEXT = 250;

export function panelIds(gladys, config) {
  return gladys.externalIds(PANEL_TYPE, config.panel_id);
}

/** The faults as one text: "None" when there is none. */
export function faultsText(state) {
  if (state.faults.length === 0) {
    return 'None';
  }
  const text = state.faults.map((fault) => fault.text).join(', ');
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

export const panel = {
  key: PANEL_TYPE,

  buildDevice(gladys, config, state) {
    const ids = panelIds(gladys, config);
    const params = [{ name: 'system_id', value: config.panel_id }];
    if (state.panel?.firmware) {
      params.push({ name: 'firmware', value: state.panel.firmware });
    }
    return {
      name: `Pyronix ${state.panel?.siteName || config.panel_id}`,
      external_id: ids.device,
      params,
      features: [
        {
          name: 'Faults',
          external_id: ids.feature(PANEL_FEATURES.FAULTS),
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

  states(gladys, config, state) {
    return [
      {
        device_feature_external_id: panelIds(gladys, config).feature(PANEL_FEATURES.FAULTS),
        text: faultsText(state),
      },
    ];
  },
};
