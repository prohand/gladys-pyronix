// -----------------------------------------------------------------------------
// Application commands carried, encrypted, in `D` frames (PROTOCOL.md §5).
// -----------------------------------------------------------------------------

export const OPCODES = Object.freeze({
  HEARTBEAT: 0x20,
  SET_AREAS: 0x2d,
  UNSET_AREAS: 0x2f,
  OPERATE_OUTPUT: 0x31,
});

const FORCE_OMITS = 0x80;
const MAX_AREAS = 127;

/** Whether a user code has the shape the panel accepts: 1 to 8 digits. */
export function isValidUserCode(userCode) {
  return typeof userCode === 'string' && /^[0-9]{1,8}$/.test(userCode);
}

/** Login payload `"," + code + "\n"`. Contains the user code: never log it. */
export function login(userCode) {
  if (!isValidUserCode(userCode)) {
    throw new Error('the user code must be 1 to 8 digits');
  }
  return Buffer.from(`,${userCode}\n`, 'ascii');
}

export function heartbeat() {
  return Buffer.from([OPCODES.HEARTBEAT]);
}

function areaBytes(areas) {
  const unique = [...new Set(areas)].sort((a, b) => a - b);
  if (unique.length === 0 || unique.length > MAX_AREAS || unique.length !== areas.length) {
    throw new Error(`between 1 and ${MAX_AREAS} distinct areas are required`);
  }
  if (!unique.every((area) => Number.isInteger(area) && area >= 0 && area <= 0xff)) {
    throw new Error('area numbers must be between 0 and 255');
  }
  return unique;
}

/**
 * Set (arm) payload `[0x2D, n | 0x80 when forced, areas…]`. Forced, the panel
 * omits the open inputs instead of refusing to set (the app always forces).
 */
export function setAreas(areas, { force = false } = {}) {
  const numbers = areaBytes(areas);
  return Buffer.from([OPCODES.SET_AREAS, numbers.length | (force ? FORCE_OMITS : 0), ...numbers]);
}

/** Unset (disarm) payload `[0x2F, n, areas…]`. */
export function unsetAreas(areas) {
  const numbers = areaBytes(areas);
  return Buffer.from([OPCODES.UNSET_AREAS, numbers.length, ...numbers]);
}

/** Operate a user output ("automated control") `[0x31, output, on]`. */
export function operateOutput(output, on) {
  if (!Number.isInteger(output) || output < 0 || output > 0xff) {
    throw new Error('output numbers must be between 0 and 255');
  }
  return Buffer.from([OPCODES.OPERATE_OUTPUT, output, on ? 1 : 0]);
}
