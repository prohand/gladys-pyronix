// -----------------------------------------------------------------------------
// Dashboard widget `alarm_overview` (manifest `widgets`): the state of every
// area, the open inputs, the faults and the cloud connection, plus a refresh
// button. Content in the core vocabulary, rendered by Gladys (no HTML).
//
// No arm/disarm button on purpose: a dashboard may hang on a wall and its
// actions are anonymous. Arming goes through the area devices (Gladys
// permissions) and the scenes.
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { AREA_STATUS_LABELS, TEXTS, errorMessage } from './messages.js';
import { ALARM_OVERVIEW_WIDGET } from './widgetKeys.js';

const logger = createLogger({ name: 'widgets' });

export { ALARM_OVERVIEW_WIDGET };

const ACTIONS = { REFRESH: 'refresh' };

// The status list holds 10 rows: the connection, then up to 9 areas.
const MAX_AREAS = 9;

const STATUS_COLORS = {
  unset: WIDGET_COLORS.SUCCESS,
  set: WIDGET_COLORS.PRIMARY,
  alarmed: WIDGET_COLORS.DANGER,
  setting: WIDGET_COLORS.WARNING,
  cannot_set: WIDGET_COLORS.NEUTRAL,
  not_ready: WIDGET_COLORS.WARNING,
  set_cancelled: WIDGET_COLORS.WARNING,
  unknown: WIDGET_COLORS.NEUTRAL,
};

const LABELS = {
  armed: { en: 'Armed', fr: 'Armés', de: 'Scharf', es: 'Armadas' },
  openInputs: {
    en: 'Open inputs',
    fr: 'Entrées ouvertes',
    de: 'Offene Eingänge',
    es: 'Entradas abiertas',
  },
  faults: { en: 'Faults', fr: 'Défauts', de: 'Störungen', es: 'Fallos' },
  cloud: { en: 'Pyronix Cloud', fr: 'Pyronix Cloud', de: 'Pyronix Cloud', es: 'Pyronix Cloud' },
  connected: { en: 'Connected', fr: 'Connecté', de: 'Verbunden', es: 'Conectado' },
  waiting: { en: 'Waiting', fr: 'En attente', de: 'Wartet', es: 'En espera' },
  error: { en: 'Error', fr: 'Erreur', de: 'Fehler', es: 'Error' },
  refresh: { en: 'Refresh', fr: 'Actualiser', de: 'Aktualisieren', es: 'Actualizar' },
  noData: {
    en: 'No data from the panel yet.',
    fr: 'Pas encore de données de la centrale.',
    de: 'Noch keine Daten von der Zentrale.',
    es: 'Todavía no hay datos de la central.',
  },
};

function connectionItem(summary) {
  if (summary.connected) {
    return {
      label: LABELS.cloud,
      icon: 'cloud',
      value: LABELS.connected,
      color: WIDGET_COLORS.SUCCESS,
    };
  }
  if (summary.error) {
    return {
      label: LABELS.cloud,
      icon: 'cloud-off',
      value: LABELS.error,
      color: WIDGET_COLORS.DANGER,
    };
  }
  return {
    label: LABELS.cloud,
    icon: 'cloud',
    value: LABELS.waiting,
    color: WIDGET_COLORS.NEUTRAL,
  };
}

/** Build the widget content from the service summary. */
export function buildOverview(summary) {
  const components = [];
  if (!summary.hasData) {
    const text =
      summary.error || !summary.configured
        ? errorMessage({ code: summary.error ?? 'not_configured' })
        : LABELS.noData;
    components.push({ type: 'text', variant: 'body', text });
  } else {
    const armed = summary.areas.filter((area) => area.armed).length;
    components.push(
      {
        type: 'value',
        label: LABELS.armed,
        icon: 'shield',
        value: `${armed}/${summary.areas.length}`,
        color: armed > 0 ? WIDGET_COLORS.PRIMARY : WIDGET_COLORS.NEUTRAL,
      },
      {
        type: 'value',
        label: LABELS.openInputs,
        icon: 'unlock',
        value: summary.openInputs,
        color: summary.openInputs > 0 ? WIDGET_COLORS.WARNING : WIDGET_COLORS.SUCCESS,
      },
      {
        type: 'value',
        label: LABELS.faults,
        icon: 'alert-triangle',
        value: summary.faults,
        color: summary.faults > 0 ? WIDGET_COLORS.DANGER : WIDGET_COLORS.SUCCESS,
      },
    );
  }
  components.push({
    type: 'status',
    items: [
      connectionItem(summary),
      ...summary.areas.slice(0, MAX_AREAS).map((area) => ({
        label: area.name,
        icon: area.armed ? 'lock' : 'unlock',
        value: AREA_STATUS_LABELS[area.status] ?? AREA_STATUS_LABELS.unknown,
        color: STATUS_COLORS[area.status] ?? WIDGET_COLORS.NEUTRAL,
      })),
    ],
  });
  if (summary.configured) {
    components.push({
      type: 'button',
      label: LABELS.refresh,
      icon: 'refresh-cw',
      style: 'secondary',
      action: { key: ACTIONS.REFRESH },
    });
  }
  return {
    // The service nudges the widget on every change (refreshWidgets): the TTL
    // is a safety net.
    ttl_seconds: 120,
    components,
  };
}

export const WIDGETS = {
  [ALARM_OVERVIEW_WIDGET]: {
    async get(service) {
      logger.debug(`onWidgetGet <- ${ALARM_OVERVIEW_WIDGET}`);
      return buildOverview(service.summary());
    },

    async action(service, { actionKey }) {
      logger.info(`onWidgetAction <- ${ALARM_OVERVIEW_WIDGET}.${actionKey}`);
      if (actionKey === ACTIONS.REFRESH) {
        await service.refresh();
        return TEXTS.refreshed;
      }
      throw new Error(`Unknown widget action: ${actionKey}`);
    },
  },
};
