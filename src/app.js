// -----------------------------------------------------------------------------
// SDK wiring: registers every handler of the integration on a Gladys client
// and delegates the work to the service (src/service.js). Called by index.js
// before connect(), and by the tests with the SDK's fake Gladys.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { buildDiscoveredDevices } from './devices/index.js';
import { TEXTS, errorMessage, format } from './messages.js';
import { SCENE_ACTIONS } from './scenes.js';
import { PyronixService } from './service.js';
import { WIDGETS } from './widgets.js';

const logger = createLogger({ name: 'app' });

/**
 * Register the handlers on `gladys` and return the service.
 * @param {object} gladys a GladysIntegration (or the fake Gladys)
 * @param {object} [serviceOptions] PyronixService options (tests)
 */
export function createApp(gladys, serviceOptions) {
  const service = new PyronixService(gladys, serviceOptions);

  // --- Discovery -----------------------------------------------------------------
  // The devices come from the panel itself: read it if nothing was read yet.
  gladys.onScanRequest(async () => {
    logger.info('onScanRequest -> publishing the panel devices');
    if (!service.state) {
      await service.refresh().catch((err) => logger.warn(`Scan: ${err.message}`));
    }
    if (service.state) {
      await gladys.publishDiscoveredDevices(
        buildDiscoveredDevices(gladys, service.config, service.state),
      );
    }
  });

  // --- Commands: arm/disarm an area, switch an output ------------------------------
  gladys.onSetValue(async (device, feature, value) => {
    logger.info(`onSetValue <- ${feature.external_id} = ${value}`);
    await service.setValue(device, feature, value);
  });

  // A created device starts empty: send it the states right away instead of
  // waiting for the next change.
  gladys.onDeviceCreated(async () => {
    await service.republishStates();
  });

  // --- Manifest action: "Test the connection" (Configuration screen) ------------
  gladys.onAction('test_connection', async () => {
    try {
      const state = await service.refresh();
      return format(TEXTS.connectionOk, {
        panel: state.panel?.siteName || service.config.panel_id,
        firmware: state.panel?.firmware ?? '?',
        areas: state.visibleAreas().length,
        inputs: state.inputs.size,
        outputs: state.outputs.size,
      });
    } catch (err) {
      return errorMessage(err);
    }
  });

  // --- Scene actions ----------------------------------------------------------------
  for (const [actionKey, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(actionKey, (fields) => handler(service, fields));
  }

  // --- Dashboard widgets -------------------------------------------------------------
  for (const [widgetKey, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(widgetKey, (request) => widget.get(service, request));
    gladys.onWidgetAction(widgetKey, (actionKey, params, { settings }) =>
      widget.action(service, { actionKey, params, settings }),
    );
  }

  // --- Configuration updated by the user --------------------------------------------
  gladys.onConfigUpdated(async (newConfig) => {
    logger.info('onConfigUpdated -> restarting with the new configuration');
    await service.start(normalizeConfig(newConfig));
  });

  // --- Connection lifecycle -----------------------------------------------------------
  // On every (re)connection: (re)start with the current configuration. With an
  // unchanged configuration the panel session is kept and everything is only
  // published again (the publications made while Gladys was away were lost).
  gladys.on('connected', async () => {
    try {
      await service.start(normalizeConfig(await gladys.getConfig()));
    } catch (err) {
      logger.error('Post-connection initialization failed', err);
      await gladys
        .setConnectionStatus(false, {
          en: 'Initialization failed, check the integration logs.',
          fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
          de: 'Initialisierung fehlgeschlagen, siehe Integrationsprotokolle.',
          es: 'La inicialización falló, consulte los registros de la integración.',
        })
        .catch(() => {});
    }
  });

  return service;
}
