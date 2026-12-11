// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`), registered by index.js with
// `gladys.onSceneAction(key, ...)`. Fields arrive resolved; an `area` field is
// the chosen device external_id (`"source": "devices"`).
//
// A refusal by the panel (input open, user not allowed, no confirmation) is an
// OUTCOME, returned in the outputs so the scene author can gate on it; only a
// failure to reach the panel throws (the scene logs it and continues).
//
// The scene TRIGGERS are fired by the service when the panel state changes
// (src/service.js, fireSceneEvents).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { ERROR_CODES } from './pyronix/errors.js';
import { INPUT_STATE, areaStatusKey, isArmed } from './pyronix/panelState.js';

const logger = createLogger({ name: 'scenes' });

// Errors that are an answer of the panel, not a failure to reach it.
const OUTCOMES = new Set([
  ERROR_CODES.SET_REFUSED,
  ERROR_CODES.NOT_PERMITTED,
  ERROR_CODES.TIMEOUT,
  ERROR_CODES.UNKNOWN_AREA,
]);

function currentStatus(service, areaId) {
  return areaStatusKey(service.state?.areas.get(areaId)?.status);
}

export const SCENE_ACTIONS = {
  async arm_area(service, fields) {
    let areaId = null;
    try {
      areaId = service.areaIdOf(fields.area);
      logger.info(`Scene action arm_area <- area ${areaId}`);
      // An unticked `force` keeps the configuration's choice.
      const result = await service.arm(areaId, { force: fields.force === true ? true : undefined });
      return { armed: true, status: result.status, error: '' };
    } catch (err) {
      if (!OUTCOMES.has(err.code)) {
        throw err;
      }
      logger.warn(`arm_area: ${err.message}`);
      return { armed: false, status: currentStatus(service, areaId), error: err.code };
    }
  },

  async disarm_area(service, fields) {
    let areaId = null;
    try {
      areaId = service.areaIdOf(fields.area);
      logger.info(`Scene action disarm_area <- area ${areaId}`);
      const result = await service.disarm(areaId);
      return { disarmed: true, status: result.status, error: '' };
    } catch (err) {
      if (!OUTCOMES.has(err.code)) {
        throw err;
      }
      logger.warn(`disarm_area: ${err.message}`);
      return { disarmed: false, status: currentStatus(service, areaId), error: err.code };
    }
  },

  async refresh_panel(service) {
    logger.info('Scene action refresh_panel');
    const state = await service.refresh();
    const areas = state.visibleAreas();
    return {
      armed_areas: areas.filter((area) => isArmed(area.status)).length,
      open_inputs: [...state.inputs.values()].filter((input) => input.state === INPUT_STATE.OPEN)
        .length,
      faults: state.faults.length,
    };
  },
};
