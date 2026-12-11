// -----------------------------------------------------------------------------
// User-facing texts, in the four languages of the manifest. Gladys picks the
// user's language from these multi-language objects (connection status,
// action results, widget texts).
// -----------------------------------------------------------------------------

import { ERROR_CODES } from './pyronix/errors.js';

export const ERROR_MESSAGES = {
  [ERROR_CODES.ACCESS_DENIED]: {
    en: 'Pyronix Cloud refused this client: allow the device in the Pyronix Cloud portal.',
    fr: 'Pyronix Cloud a refusé ce client : autorisez l’appareil dans le portail Pyronix Cloud.',
    de: 'Pyronix Cloud hat diesen Client abgelehnt: Gerät im Pyronix-Cloud-Portal freigeben.',
    es: 'Pyronix Cloud rechazó este cliente: autorice el dispositivo en el portal Pyronix Cloud.',
  },
  [ERROR_CODES.PANEL_BUSY]: {
    en: 'The panel is busy: close the HomeControl app and try again.',
    fr: 'La centrale est occupée : fermez l’application HomeControl et réessayez.',
    de: 'Die Zentrale ist belegt: HomeControl-App schließen und erneut versuchen.',
    es: 'La central está ocupada: cierre la aplicación HomeControl y vuelva a intentarlo.',
  },
  [ERROR_CODES.SUBSCRIPTION_EXPIRED]: {
    en: 'The Pyronix Cloud subscription of this panel has expired.',
    fr: 'L’abonnement Pyronix Cloud de cette centrale a expiré.',
    de: 'Das Pyronix-Cloud-Abonnement dieser Zentrale ist abgelaufen.',
    es: 'La suscripción Pyronix Cloud de esta central ha caducado.',
  },
  [ERROR_CODES.PANEL_OFFLINE]: {
    en: 'The panel is not connected to Pyronix Cloud.',
    fr: 'La centrale n’est pas connectée à Pyronix Cloud.',
    de: 'Die Zentrale ist nicht mit Pyronix Cloud verbunden.',
    es: 'La central no está conectada a Pyronix Cloud.',
  },
  [ERROR_CODES.WRONG_APP_PASSWORD]: {
    en: 'The panel rejected the app password.',
    fr: 'La centrale a refusé le mot de passe de l’application.',
    de: 'Die Zentrale hat das App-Passwort abgelehnt.',
    es: 'La central rechazó la contraseña de la aplicación.',
  },
  [ERROR_CODES.WRONG_USER_CODE]: {
    en: 'The panel rejected the user code.',
    fr: 'La centrale a refusé le code utilisateur.',
    de: 'Die Zentrale hat den Benutzercode abgelehnt.',
    es: 'La central rechazó el código de usuario.',
  },
  [ERROR_CODES.NOT_CONFIGURED]: {
    en: 'Fill in the System ID, the app password and the user code.',
    fr: 'Renseignez l’identifiant système, le mot de passe de l’application et le code utilisateur.',
    de: 'System-ID, App-Passwort und Benutzercode eingeben.',
    es: 'Introduzca el ID del sistema, la contraseña de la aplicación y el código de usuario.',
  },
  [ERROR_CODES.INVALID_CONFIG]: {
    en: 'The configuration is invalid: check the System ID (8 characters) and the user code (digits).',
    fr: 'La configuration est invalide : vérifiez l’identifiant système (8 caractères) et le code utilisateur (chiffres).',
    de: 'Die Konfiguration ist ungültig: System-ID (8 Zeichen) und Benutzercode (Ziffern) prüfen.',
    es: 'La configuración no es válida: compruebe el ID del sistema (8 caracteres) y el código de usuario (dígitos).',
  },
  [ERROR_CODES.NOT_PERMITTED]: {
    en: 'This user code may not arm or disarm this area.',
    fr: 'Ce code utilisateur ne peut pas armer ou désarmer ce secteur.',
    de: 'Dieser Benutzercode darf diesen Bereich nicht scharf- oder unscharfschalten.',
    es: 'Este código de usuario no puede armar ni desarmar esta zona.',
  },
  [ERROR_CODES.SET_REFUSED]: {
    en: 'The panel refused to arm: an input is open or a fault needs attention.',
    fr: 'La centrale refuse d’armer : une entrée est ouverte ou un défaut est présent.',
    de: 'Die Zentrale verweigert die Scharfschaltung: ein Eingang ist offen oder eine Störung liegt vor.',
    es: 'La central se niega a armar: una entrada está abierta o hay un fallo.',
  },
  [ERROR_CODES.TIMEOUT]: {
    en: 'The panel did not answer in time. Check its state before trying again.',
    fr: 'La centrale n’a pas répondu à temps. Vérifiez son état avant de réessayer.',
    de: 'Die Zentrale hat nicht rechtzeitig geantwortet. Zustand prüfen, bevor Sie es erneut versuchen.',
    es: 'La central no respondió a tiempo. Compruebe su estado antes de volver a intentarlo.',
  },
};

const COMMUNICATION_ERROR = {
  en: 'Communication with Pyronix Cloud failed, see the integration logs.',
  fr: 'La communication avec Pyronix Cloud a échoué, consultez les logs de l’intégration.',
  de: 'Die Kommunikation mit Pyronix Cloud ist fehlgeschlagen, siehe Integrationsprotokolle.',
  es: 'La comunicación con Pyronix Cloud falló, consulte los registros de la integración.',
};

/** The message shown to the user for an error (any error). */
export function errorMessage(error) {
  return ERROR_MESSAGES[error?.code] ?? COMMUNICATION_ERROR;
}

// Reasons of the `connection_lost` scene trigger: the options of its filter.
export const CONNECTION_LOST_REASONS = [
  'access_denied',
  'panel_busy',
  'subscription_expired',
  'panel_offline',
  'wrong_app_password',
  'wrong_user_code',
  'communication',
];

/** The `reason` key of the connection_lost trigger for an error. */
export function connectionLostReason(error) {
  return CONNECTION_LOST_REASONS.includes(error?.code) ? error.code : 'communication';
}

// Labels of the area statuses (keys of AREA_STATUS_KEYS).
export const AREA_STATUS_LABELS = {
  unset: { en: 'Disarmed', fr: 'Désarmé', de: 'Unscharf', es: 'Desarmado' },
  set: { en: 'Armed', fr: 'Armé', de: 'Scharf', es: 'Armado' },
  alarmed: { en: 'Alarm', fr: 'Alarme', de: 'Alarm', es: 'Alarma' },
  setting: { en: 'Arming', fr: 'Armement', de: 'Wird scharf', es: 'Armando' },
  cannot_set: {
    en: 'Cannot arm',
    fr: 'Armement impossible',
    de: 'Nicht scharfschaltbar',
    es: 'No armable',
  },
  not_ready: { en: 'Not ready', fr: 'Pas prêt', de: 'Nicht bereit', es: 'No lista' },
  set_cancelled: {
    en: 'Arming cancelled',
    fr: 'Armement annulé',
    de: 'Abgebrochen',
    es: 'Armado cancelado',
  },
  unknown: { en: 'Unknown', fr: 'Inconnu', de: 'Unbekannt', es: 'Desconocido' },
};

export const TEXTS = {
  connectionOk: {
    en: 'Connected to the panel {panel} (firmware {firmware}): {areas} area(s), {inputs} input(s), {outputs} output(s).',
    fr: 'Connecté à la centrale {panel} (firmware {firmware}) : {areas} secteur(s), {inputs} entrée(s), {outputs} sortie(s).',
    de: 'Mit der Zentrale {panel} verbunden (Firmware {firmware}): {areas} Bereich(e), {inputs} Eingang/Eingänge, {outputs} Ausgang/Ausgänge.',
    es: 'Conectado a la central {panel} (firmware {firmware}): {areas} zona(s), {inputs} entrada(s), {outputs} salida(s).',
  },
  refreshed: {
    en: 'Panel state refreshed.',
    fr: 'État de la centrale actualisé.',
    de: 'Zustand der Zentrale aktualisiert.',
    es: 'Estado de la central actualizado.',
  },
};

/** Fill the `{name}` placeholders of every language of a message. */
export function format(message, values) {
  return Object.fromEntries(
    Object.entries(message).map(([lang, text]) => [
      lang,
      text.replace(/\{(\w+)\}/g, (match, key) => String(values[key] ?? match)),
    ]),
  );
}
