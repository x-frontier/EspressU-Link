// EspressU Link: shared logic for pairing codes and controller input.
// Kept free of any browser-only APIs so it can be unit-tested with Node.

export const VERSION = 1;

// Wii U GamePad buttons. The bit number is the position in the `b` bitmask of an input message.
export const BUTTON_NAMES = [
  'A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR',
  'PLUS', 'MINUS', 'HOME', 'L3', 'R3',
  'UP', 'DOWN', 'LEFT', 'RIGHT',
];
export const BUTTON_BIT = Object.fromEntries(BUTTON_NAMES.map((name, i) => [name, i]));

// Standard Gamepad API button index -> GamePad button. Wii U buttons sit where Nintendo's do,
// so the east button on an Xbox pad is A, the south button is B, and so on.
export const GAMEPAD_MAP = {
  0: 'B', 1: 'A', 2: 'Y', 3: 'X',
  4: 'L', 5: 'R', 6: 'ZL', 7: 'ZR',
  8: 'MINUS', 9: 'PLUS', 10: 'L3', 11: 'R3',
  12: 'UP', 13: 'DOWN', 14: 'LEFT', 15: 'RIGHT',
  16: 'HOME',
};

// Default keyboard layout, as KeyboardEvent.code values.
export const DEFAULT_KEYS = {
  A: 'KeyK', B: 'KeyJ', X: 'KeyI', Y: 'KeyU',
  L: 'KeyQ', R: 'KeyE', ZL: 'KeyZ', ZR: 'KeyC',
  PLUS: 'Enter', MINUS: 'Backspace', HOME: 'Backquote', L3: 'KeyV', R3: 'KeyB',
  UP: 'KeyT', DOWN: 'KeyG', LEFT: 'KeyF', RIGHT: 'KeyH',
  LS_UP: 'KeyW', LS_DOWN: 'KeyS', LS_LEFT: 'KeyA', LS_RIGHT: 'KeyD',
  RS_UP: 'ArrowUp', RS_DOWN: 'ArrowDown', RS_LEFT: 'ArrowLeft', RS_RIGHT: 'ArrowRight',
};

export const ACTION_LABELS = {
  A: 'A', B: 'B', X: 'X', Y: 'Y', L: 'L', R: 'R', ZL: 'ZL', ZR: 'ZR',
  PLUS: '+', MINUS: '−', HOME: 'HOME', L3: 'Left stick click', R3: 'Right stick click',
  UP: 'D-pad up', DOWN: 'D-pad down', LEFT: 'D-pad left', RIGHT: 'D-pad right',
  LS_UP: 'Left stick up', LS_DOWN: 'Left stick down', LS_LEFT: 'Left stick left', LS_RIGHT: 'Left stick right',
  RS_UP: 'Right stick up', RS_DOWN: 'Right stick down', RS_LEFT: 'Right stick left', RS_RIGHT: 'Right stick right',
};

const round3 = (v) => Math.round(v * 1000) / 1000 + 0;

export function emptyState() {
  return { mask: 0, ls: [0, 0], rs: [0, 0] };
}

export function maskToButtons(mask) {
  return BUTTON_NAMES.filter((_, i) => ((mask >> i) & 1) === 1);
}

/** Radial dead zone, rescaled so a stick pushed to the edge still reads 1. */
export function applyDeadzone(x, y, deadzone = 0.12) {
  const magnitude = Math.hypot(x, y);
  if (magnitude < deadzone) return [0, 0];
  const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
  const k = scaled / magnitude;
  return [round3(x * k), round3(y * k)];
}

/** Stick axes follow the Gamepad API: x grows to the right and y grows downwards. */
export function keysToState(pressed, keymap) {
  let mask = 0;
  for (const name of BUTTON_NAMES) {
    if (pressed.has(keymap[name])) mask |= 1 << BUTTON_BIT[name];
  }
  const axis = (negative, positive) =>
    (pressed.has(keymap[positive]) ? 1 : 0) - (pressed.has(keymap[negative]) ? 1 : 0);
  const stick = (left, right, up, down) => {
    let x = axis(keymap[left] && left, keymap[right] && right);
    let y = axis(keymap[up] && up, keymap[down] && down);
    if (x !== 0 && y !== 0) {
      x *= Math.SQRT1_2;
      y *= Math.SQRT1_2;
    }
    return [round3(x), round3(y)];
  };
  return {
    mask,
    ls: stick('LS_LEFT', 'LS_RIGHT', 'LS_UP', 'LS_DOWN'),
    rs: stick('RS_LEFT', 'RS_RIGHT', 'RS_UP', 'RS_DOWN'),
  };
}

export function gamepadToState(gamepad) {
  let mask = 0;
  gamepad.buttons.forEach((button, index) => {
    const name = GAMEPAD_MAP[index];
    if (name && (button.pressed || button.value > 0.5)) mask |= 1 << BUTTON_BIT[name];
  });
  const axes = gamepad.axes || [];
  return {
    mask,
    ls: applyDeadzone(axes[0] || 0, axes[1] || 0),
    rs: applyDeadzone(axes[2] || 0, axes[3] || 0),
  };
}

export function mergeStates(a, b) {
  const stronger = (p, q) => (Math.hypot(p[0], p[1]) >= Math.hypot(q[0], q[1]) ? p : q);
  return { mask: a.mask | b.mask, ls: stronger(a.ls, b.ls), rs: stronger(a.rs, b.rs) };
}

export function stateKey(state) {
  return `${state.mask}|${state.ls.join(',')}|${state.rs.join(',')}`;
}

export function makeInputMessage(n, state) {
  return JSON.stringify({ t: 'i', n, b: state.mask, ls: state.ls, rs: state.rs });
}

export function parseMessage(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && typeof value.t === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Saved key bindings laid over the defaults, ignoring anything unknown or malformed. */
export function mergeKeymap(saved) {
  const merged = { ...DEFAULT_KEYS };
  if (saved && typeof saved === 'object') {
    for (const action of Object.keys(DEFAULT_KEYS)) {
      if (typeof saved[action] === 'string' && saved[action]) merged[action] = saved[action];
    }
  }
  return merged;
}

export function keyLabel(code) {
  const special = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Enter: 'Enter', Backspace: 'Backspace', Backquote: '`', Space: 'Space',
    ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', Tab: 'Tab',
  };
  if (special[code]) return special[code];
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}

// ---- Pairing codes ---------------------------------------------------------------------------
// A code is "EL1." followed by base64url of the raw-deflated JSON {v, mode?, sdp}.
// "EL0." is the same without compression, for browsers that cannot compress.

async function pump(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function encodeCode(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream === 'undefined') return `EL0.${toBase64Url(bytes)}`;
  return `EL1.${toBase64Url(await pump(bytes, new CompressionStream('deflate-raw')))}`;
}

export async function decodeCode(text) {
  const clean = String(text).trim().replace(/\s+/g, '');
  const match = /^(EL[01])\.([A-Za-z0-9_-]+)$/.exec(clean);
  if (!match) throw new Error('That does not look like an EspressU Link code.');
  let bytes = fromBase64Url(match[2]);
  if (match[1] === 'EL1') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot read compressed codes. Try Chrome.');
    }
    bytes = await pump(bytes, new DecompressionStream('deflate-raw'));
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('That code is damaged. Copy it again.');
  }
  if (!payload || payload.v !== VERSION || typeof payload.sdp !== 'string') {
    throw new Error('That code is from a different version of EspressU Link.');
  }
  return payload;
}
