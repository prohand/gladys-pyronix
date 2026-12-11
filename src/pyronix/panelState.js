// -----------------------------------------------------------------------------
// Panel state, built from the JSON documents the panel pushes (PROTOCOL.md §6).
//
// After the login the panel sends a dump — panel, area pages, faults, input
// pages, outputs, user (always last) — then one document per change. Strings
// are space-padded, booleans travel as 0/1 and the same change is re-sent a
// few times: everything is normalized here, once.
// -----------------------------------------------------------------------------

export const AREA_STATUS = Object.freeze({
  UNSET: 0,
  SET: 1,
  ALARMED: 2,
  SETTING: 3,
  CANNOT_SET: 4,
  CAN_OVERRIDE: 5,
  SET_CANCELLED: 6,
});

// Stable keys of the area statuses: the `status` variable and filter of the
// scene triggers. Never rename one.
export const AREA_STATUS_KEYS = Object.freeze({
  [AREA_STATUS.UNSET]: 'unset',
  [AREA_STATUS.SET]: 'set',
  [AREA_STATUS.ALARMED]: 'alarmed',
  [AREA_STATUS.SETTING]: 'setting',
  [AREA_STATUS.CANNOT_SET]: 'cannot_set',
  [AREA_STATUS.CAN_OVERRIDE]: 'not_ready',
  [AREA_STATUS.SET_CANCELLED]: 'set_cancelled',
});

export const INPUT_STATE = Object.freeze({ CLOSED: 0, OPEN: 1, PROBLEM: 2 });

/** The status key of an area (`unknown` for a value the panel added later). */
export function areaStatusKey(status) {
  return AREA_STATUS_KEYS[status] ?? 'unknown';
}

/** Whether an area counts as armed: set, setting (exit delay) or alarmed. */
export function isArmed(status) {
  return (
    status === AREA_STATUS.SET || status === AREA_STATUS.SETTING || status === AREA_STATUS.ALARMED
  );
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function int(value, fallback = null) {
  const number = Number(value);
  return Number.isInteger(number) ? number : fallback;
}

function flag(value) {
  return value === true || value === 1 || value === '1';
}

function idList(block) {
  return Array.isArray(block?.R) ? block.R.map((id) => int(id)).filter((id) => id !== null) : [];
}

// `00/00/00 00:00:00` means "never".
function lastEvent(block) {
  if (!block || typeof block !== 'object') {
    return null;
  }
  const date = text(block.D);
  return {
    user: text(block.U),
    date: date && !date.startsWith('00/00/00') ? date : null,
  };
}

function faultTexts(block) {
  if (!Array.isArray(block?.List)) {
    return [];
  }
  return block.List.map((fault) => text(fault?.I)).filter(Boolean);
}

export class PanelState {
  constructor() {
    this.panel = null;
    this.setType = null;
    this.areas = new Map();
    this.inputs = new Map();
    this.outputs = new Map();
    this.user = null;
    this.faults = [];
    this.dumpComplete = false;
    this.updatedAt = null;
  }

  /**
   * Merge one document. Resolves what it changed: `{ kind, ids }`, or `null`
   * for an ignored document (unknown type, `applevel`…).
   */
  apply(document, now = new Date()) {
    if (!document || typeof document !== 'object') {
      return null;
    }
    const handler = {
      panel: () => this.applyPanel(document),
      area: () => this.applyAreas(document),
      input: () => this.applyInputs(document),
      output: () => this.applyOutputs(document),
      user: () => this.applyUser(document),
      fault: () => this.applyFaults(document),
    }[document.type];
    if (!handler) {
      return null;
    }
    const ids = handler();
    this.updatedAt = now;
    return { kind: document.type, ids };
  }

  applyPanel(doc) {
    const hi = int(doc.VersionHi);
    const lo = int(doc.VersionLo);
    this.panel = {
      siteName: text(doc.SiteName),
      firmware: hi === null ? null : `${hi}.${String(lo ?? 0).padStart(2, '0')}`,
      areaCount: int(doc.Areas),
      inputCount: int(doc.Inputs),
      outputCount: int(doc.Outputs),
    };
    return [];
  }

  applyAreas(doc) {
    if (typeof doc.SetType === 'string') {
      this.setType = doc.SetType;
    }
    const ids = [];
    for (const detail of Array.isArray(doc.Detail) ? doc.Detail : []) {
      const id = int(detail?.R);
      if (id === null) {
        continue;
      }
      const previous = this.areas.get(id);
      this.areas.set(id, {
        id,
        letter: text(detail.C) || previous?.letter || String.fromCharCode(65 + (id % 26)),
        name: text(detail.N) || previous?.name || '',
        status: int(detail.V, previous?.status ?? null),
        statusText: text(detail.S),
        faults: faultTexts(detail.Faults),
        lastSet: lastEvent(detail.LastSet) ?? previous?.lastSet ?? null,
        lastUnset: lastEvent(detail.LastUnSet) ?? previous?.lastUnset ?? null,
      });
      ids.push(id);
    }
    return ids;
  }

  applyInputs(doc) {
    const ids = [];
    for (const detail of Array.isArray(doc.Detail) ? doc.Detail : []) {
      const id = int(detail?.R);
      if (id === null) {
        continue;
      }
      const previous = this.inputs.get(id);
      this.inputs.set(id, {
        id,
        name: text(detail.N) || previous?.name || '',
        location: text(detail.L) || previous?.location || '',
        type: text(detail.T) || previous?.type || '',
        state: int(detail.V, previous?.state ?? null),
        canOmit: detail.O === undefined ? (previous?.canOmit ?? false) : flag(detail.O),
        omitted: detail.B === undefined ? (previous?.omitted ?? false) : flag(detail.B),
        areas: detail.A === undefined ? (previous?.areas ?? []) : idList(detail.A),
      });
      ids.push(id);
    }
    return ids;
  }

  applyOutputs(doc) {
    const ids = [];
    for (const detail of Array.isArray(doc.Detail) ? doc.Detail : []) {
      const id = int(detail?.R);
      if (id === null) {
        continue;
      }
      const previous = this.outputs.get(id);
      this.outputs.set(id, {
        id,
        name: text(detail.N) || previous?.name || '',
        type: text(detail.T) || previous?.type || '',
        on: detail.E === undefined ? (previous?.on ?? false) : flag(detail.E),
      });
      ids.push(id);
    }
    return ids;
  }

  applyUser(doc) {
    this.user = {
      name: text(doc.U),
      setAreas: new Set(idList(doc.SetAreas)),
      unsetAreas: new Set(idList(doc.UnsetAreas)),
    };
    // The user document always closes the login dump.
    this.dumpComplete = true;
    return [];
  }

  applyFaults(doc) {
    this.faults = (Array.isArray(doc.Detail) ? doc.Detail : [])
      .map((fault) => ({ text: text(fault?.I), areas: idList(fault?.A) }))
      .filter((fault) => fault.text);
    return [];
  }

  /**
   * The areas the logged-in user may set or unset (all of them before the
   * user document arrived): the others are unused or out of reach.
   */
  visibleAreas() {
    const areas = [...this.areas.values()];
    if (!this.user) {
      return areas;
    }
    return areas.filter(
      (area) => this.user.setAreas.has(area.id) || this.user.unsetAreas.has(area.id),
    );
  }

  canSet(areaId) {
    return !this.user || this.user.setAreas.has(areaId);
  }

  canUnset(areaId) {
    return !this.user || this.user.unsetAreas.has(areaId);
  }

  /** A deep copy, to compare two moments (scene triggers). */
  clone() {
    const copy = new PanelState();
    copy.panel = this.panel && { ...this.panel };
    copy.setType = this.setType;
    copy.areas = new Map(
      [...this.areas].map(([id, area]) => [id, { ...area, faults: [...area.faults] }]),
    );
    copy.inputs = new Map([...this.inputs].map(([id, input]) => [id, { ...input }]));
    copy.outputs = new Map([...this.outputs].map(([id, output]) => [id, { ...output }]));
    copy.user = this.user && {
      ...this.user,
      setAreas: new Set(this.user.setAreas),
      unsetAreas: new Set(this.user.unsetAreas),
    };
    copy.faults = this.faults.map((fault) => ({ ...fault, areas: [...fault.areas] }));
    copy.dumpComplete = this.dumpComplete;
    copy.updatedAt = this.updatedAt;
    return copy;
  }
}
