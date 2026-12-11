// -----------------------------------------------------------------------------
// Entry point of the Pyronix integration for Gladys Assistant.
//
// SDK wiring only: the handlers are registered before connect() (src/app.js),
// and every piece of work is done by the service (src/service.js), which owns
// the sessions with the panel through Pyronix Cloud.
//
// Environment variables provided by the Gladys supervisor (read by the SDK):
// GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN, GLADYS_INTEGRATION_SELECTOR.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { createApp } from './src/app.js';

const gladys = new GladysIntegration();
const service = createApp(gladys);

// Say goodbye to the panel on shutdown: an unclosed session keeps the
// HomeControl app out until the cloud notices.
gladys.handleShutdown(async (signal) => {
  logger.info(`Received ${signal} -> closing the panel session`);
  await service.stop();
});

logger.info('Starting the Pyronix integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
