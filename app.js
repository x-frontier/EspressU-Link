// EspressU Link: the laptop / Chromebook side. See PROTOCOL.md for what the phone has to do.

import {
  VERSION, DEFAULT_KEYS, ACTION_LABELS,
  encodeCode, decodeCode, keysToState, gamepadToState, mergeStates, emptyState,
  stateKey, makeInputMessage, parseMessage, maskToButtons, mergeKeymap, keyLabel,
} from './protocol.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['screen-start', 'screen-pair', 'screen-session'];
const KEYMAP_STORAGE = 'espressu-link-keys';

let pc = null;
let ctl = null;
let inputChannel = null;
let tvStream = new MediaStream();
let mode = 'tv';
let inSession = false;
let demo = null;
let timers = [];
let scanning = false;
let scanStream = null;

const pressed = new Set();
let keymap = loadKeymap();
let capturing = null;
let seq = 0;
let lastKey = '';
let lastSentAt = 0;
let lastState = emptyState();
let rtt = null;
let lastBytes = 0;
let lastBytesAt = 0;

// ---- small helpers ---------------------------------------------------------------------------

function show(id) {
  for (const screen of SCREENS) $(screen).hidden = screen !== id;
}

function setPairStatus(text, isError = false) {
  const el = $('pair-status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadKeymap() {
  try {
    return mergeKeymap(JSON.parse(localStorage.getItem(KEYMAP_STORAGE)));
  } catch {
    return mergeKeymap(null);
  }
}

function saveKeymap() {
  try {
    localStorage.setItem(KEYMAP_STORAGE, JSON.stringify(keymap));
  } catch {
    // Private browsing can refuse storage; the bindings just last until the page closes.
  }
}

function waitForIce(connection, ms) {
  return new Promise((resolve) => {
    if (connection.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      connection.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (connection.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, ms);
    connection.addEventListener('icegatheringstatechange', check);
  });
}

// ---- pairing ---------------------------------------------------------------------------------

async function startPairing({ isDemo = false } = {}) {
  teardown();
  mode = document.querySelector('input[name="mode"]:checked').value;
  const iceServers = $('sameWifi').checked || isDemo ? [] : [{ urls: 'stun:stun.l.google.com:19302' }];

  pc = new RTCPeerConnection({ iceServers });
  tvStream = new MediaStream();
  ctl = pc.createDataChannel('ctl', { ordered: true });
  inputChannel = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
  wireChannels();

  if (mode !== 'pad') {
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  pc.ontrack = (event) => {
    tvStream.addTrack(event.track);
    if (event.track.kind === 'video') {
      try { event.receiver.jitterBufferTarget = 0; } catch { /* not supported */ }
      try { event.receiver.playoutDelayHint = 0; } catch { /* not supported */ }
    }
    const tv = $('tv');
    tv.srcObject = tvStream;
    tv.play().catch(() => { $('tap-play').hidden = false; });
  };
  pc.onconnectionstatechange = onConnectionState;

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIce(pc, 4000);

  const code = await encodeCode({ v: VERSION, mode, sdp: pc.localDescription.sdp });
  $('offer-code').value = code;
  $('answer-code').value = '';
  renderQr(code);
  setPairStatus('');
  show('screen-pair');
  return code;
}

function renderQr(text) {
  const img = $('offer-qr');
  img.hidden = true;
  if (typeof window.qrcode !== 'function') return;
  try {
    const qr = window.qrcode(0, 'L');
    qr.addData(text);
    qr.make();
    img.src = qr.createDataURL(5, 4);
    img.hidden = false;
  } catch {
    // Too long for a QR code: the text code still works.
  }
}

async function connectWithAnswer() {
  if (!pc) return;
  try {
    const answer = await decodeCode($('answer-code').value);
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    setPairStatus('Connecting…');
  } catch (error) {
    setPairStatus(error.message || 'Could not use that code.', true);
  }
}

function onConnectionState() {
  if (!pc) return;
  const state = pc.connectionState;
  if (state === 'connected') {
    enterSession();
  } else if (state === 'failed') {
    endSession('The connection failed. Check that both devices are on the same Wi-Fi, then try again.');
  } else if (state === 'disconnected') {
    $('hud-line').textContent = 'Connection lost… waiting';
    setTimeout(() => {
      if (pc && pc.connectionState === 'disconnected') endSession('The connection was lost.');
    }, 8000);
  } else if (state === 'closed' && inSession) {
    endSession('Disconnected.');
  }
}

function wireChannels() {
  ctl.onopen = () => ctl.send(JSON.stringify({ t: 'hello', v: VERSION, mode, client: 'web' }));
  ctl.onmessage = (event) => {
    const msg = parseMessage(event.data);
    if (!msg) return;
    if (msg.t === 'pong' && typeof msg.n === 'number') {
      rtt = Math.round(performance.now() - msg.n);
    } else if (msg.t === 'hello' && typeof msg.name === 'string') {
      $('hud-hint').textContent = msg.name.slice(0, 60);
    } else if (msg.t === 'bye') {
      endSession('Your phone ended the session.');
    }
  };
}

// ---- session ---------------------------------------------------------------------------------

function enterSession() {
  if (inSession) return;
  inSession = true;
  stopScan();
  show('screen-session');
  $('tv').hidden = mode === 'pad';
  $('pad-view').hidden = mode === 'tv';
  $('btn-fullscreen').hidden = mode === 'pad';
  $('btn-keys').hidden = mode === 'tv';
  $('hud-hint').textContent = mode === 'tv' ? 'Your phone is the gamepad' : mode === 'pad' ? 'Your phone is the TV' : '';
  $('pad-status').textContent = 'Keyboard ready. Connect a controller and press any button to use it.';
  $('demo-readout').hidden = !demo;
  rtt = null;
  lastBytes = 0;
  lastBytesAt = 0;

  if (mode !== 'tv') timers.push(setInterval(inputTick, 16));
  if (mode !== 'pad') timers.push(setInterval(pollStats, 1000));
  timers.push(setInterval(sendPing, 1000));
  updateHud(null);
}

function endSession(message) {
  teardown();
  $('start-note').textContent = message || '';
  show('screen-start');
}

function teardown() {
  for (const timer of timers) clearInterval(timer);
  timers = [];
  stopScan();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  try { if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ t: 'bye' })); } catch { /* closing anyway */ }
  if (pc) {
    pc.onconnectionstatechange = null;
    pc.close();
  }
  if (demo) {
    demo.stop();
    demo = null;
  }
  pc = ctl = inputChannel = null;
  inSession = false;
  pressed.clear();
  lastKey = '';
  const tv = $('tv');
  tv.srcObject = null;
  tvStream.getTracks().forEach((track) => track.stop());
  tvStream = new MediaStream();
  $('tap-play').hidden = true;
  $('demo-readout').hidden = true;
}

function sendPing() {
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ t: 'ping', n: performance.now() }));
}

async function pollStats() {
  if (!pc) return;
  let fps = null;
  let width = 0;
  let height = 0;
  let bytes = 0;
  try {
    const report = await pc.getStats();
    report.forEach((entry) => {
      if (entry.type === 'inbound-rtp' && entry.kind === 'video') {
        fps = entry.framesPerSecond ?? null;
        width = entry.frameWidth || 0;
        height = entry.frameHeight || 0;
        bytes = entry.bytesReceived || 0;
      }
    });
  } catch {
    return;
  }
  const now = performance.now();
  let mbps = null;
  if (lastBytesAt) mbps = ((bytes - lastBytes) * 8) / 1e6 / ((now - lastBytesAt) / 1000);
  lastBytes = bytes;
  lastBytesAt = now;
  updateHud({ fps, width, height, mbps });
}

function updateHud(stats) {
  const parts = [];
  if (rtt !== null) parts.push(`${rtt} ms`);
  if (stats) {
    if (stats.width) parts.push(`${stats.width}×${stats.height}`);
    if (stats.fps !== null) parts.push(`${Math.round(stats.fps)} fps`);
    if (stats.mbps !== null && stats.mbps >= 0) parts.push(`${stats.mbps.toFixed(1)} Mbit/s`);
  }
  $('hud-line').textContent = parts.length ? parts.join('  ·  ') : 'Connected';
}

// ---- input -----------------------------------------------------------------------------------

function activeGamepad() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
  return pads.find((pad) => pad && pad.connected && pad.mapping === 'standard')
    || pads.find((pad) => pad && pad.connected) || null;
}

function inputTick() {
  const pad = activeGamepad();
  const state = mergeStates(keysToState(pressed, keymap), pad ? gamepadToState(pad) : emptyState());
  lastState = state;
  renderPad(state, pad);

  if (!inputChannel || inputChannel.readyState !== 'open') return;
  const key = stateKey(state);
  const now = performance.now();
  if (key !== lastKey || now - lastSentAt > 250) {
    inputChannel.send(makeInputMessage(++seq, state));
    lastKey = key;
    lastSentAt = now;
  }
}

function renderPad(state, pad) {
  if (mode === 'tv') return;
  const names = maskToButtons(state.mask);
  $('pad-pressed').textContent = names.length ? names.join('  ') : '\u00a0';
  $('ls-dot').style.transform = `translate(${state.ls[0] * 34}px, ${state.ls[1] * 34}px)`;
  $('rs-dot').style.transform = `translate(${state.rs[0] * 34}px, ${state.rs[1] * 34}px)`;
  if (pad) $('pad-status').textContent = `Controller: ${pad.id.slice(0, 60)}`;
}

window.addEventListener('keydown', (event) => {
  if (capturing) {
    event.preventDefault();
    rebind(capturing, event.code);
    return;
  }
  if (!inSession || mode === 'tv') return;
  if (event.target instanceof HTMLElement && ['TEXTAREA', 'INPUT'].includes(event.target.tagName)) return;
  if (Object.values(keymap).includes(event.code)) {
    event.preventDefault();
    pressed.add(event.code);
  }
});
window.addEventListener('keyup', (event) => pressed.delete(event.code));
window.addEventListener('blur', () => pressed.clear());

// ---- key bindings dialog ---------------------------------------------------------------------

function renderKeymap() {
  const list = $('keymap-list');
  list.replaceChildren();
  for (const action of Object.keys(DEFAULT_KEYS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    if (capturing === action) button.classList.add('waiting');
    const label = document.createElement('span');
    label.textContent = ACTION_LABELS[action];
    const key = document.createElement('kbd');
    key.textContent = capturing === action ? 'press a key' : keyLabel(keymap[action]);
    button.append(label, key);
    button.addEventListener('click', () => {
      capturing = action;
      renderKeymap();
    });
    list.append(button);
  }
}

function rebind(action, code) {
  if (code !== 'Escape') {
    const other = Object.keys(keymap).find((name) => name !== action && keymap[name] === code);
    if (other) keymap[other] = keymap[action];
    keymap[action] = code;
    saveKeymap();
  }
  capturing = null;
  renderKeymap();
}

// ---- QR scanning (only where the browser can read QR codes) ----------------------------------

async function supportsQrScan() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    return (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code');
  } catch {
    return false;
  }
}

async function startScan() {
  if (scanning) return;
  const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch {
    setPairStatus('The camera is not available. Paste the code instead.', true);
    return;
  }
  const video = $('scan-video');
  video.srcObject = scanStream;
  video.hidden = false;
  await video.play().catch(() => {});
  scanning = true;
  setPairStatus('Point the camera at the code on your phone…');
  while (scanning) {
    try {
      const found = await detector.detect(video);
      if (found.length) {
        $('answer-code').value = found[0].rawValue;
        stopScan();
        await connectWithAnswer();
        return;
      }
    } catch {
      // keep trying
    }
    await sleep(200);
  }
}

function stopScan() {
  scanning = false;
  if (scanStream) scanStream.getTracks().forEach((track) => track.stop());
  scanStream = null;
  const video = $('scan-video');
  video.srcObject = null;
  video.hidden = true;
}

// ---- demo: a pretend phone inside this page ----------------------------------------------------
// It is also a small reference for what the real phone does. See PROTOCOL.md.

async function runDemoPhone(offerCode) {
  const offer = await decodeCode(offerCode);
  const phone = new RTCPeerConnection({ iceServers: [] });
  let latest = 'no input yet';
  let frame = 0;
  let canvas = null;
  let drawTimer = null;

  phone.ondatachannel = (event) => {
    const channel = event.channel;
    if (channel.label === 'ctl') {
      channel.onopen = () => channel.send(JSON.stringify({ t: 'hello', v: VERSION, name: 'Demo phone' }));
      channel.onmessage = (message) => {
        const msg = parseMessage(message.data);
        if (msg && msg.t === 'ping') channel.send(JSON.stringify({ t: 'pong', n: msg.n }));
      };
    } else if (channel.label === 'input') {
      channel.onmessage = (message) => {
        const msg = parseMessage(message.data);
        if (msg && msg.t === 'i') {
          const names = maskToButtons(msg.b);
          latest = `${names.join(' ') || '-'}  L(${msg.ls.join(', ')})  R(${msg.rs.join(', ')})`;
          $('demo-readout').textContent = `Phone received: ${latest}`;
        }
      };
    }
  };

  await phone.setRemoteDescription({ type: 'offer', sdp: offer.sdp });

  if (offer.mode !== 'pad') {
    canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    drawTimer = setInterval(() => {
      frame += 1;
      const t = frame / 30;
      context.fillStyle = '#1b2a3a';
      context.fillRect(0, 0, 1280, 720);
      context.fillStyle = '#3fa9f5';
      context.beginPath();
      context.arc(640 + Math.cos(t * 2) * 380, 360 + Math.sin(t * 3) * 180, 60, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#fff';
      context.font = '48px system-ui, sans-serif';
      context.textAlign = 'center';
      context.fillText('EspressU+ Link demo', 640, 330);
      context.font = '28px system-ui, sans-serif';
      context.fillText(`frame ${frame}`, 640, 380);
      context.fillText(latest, 640, 430);
    }, 1000 / 30);
    const stream = canvas.captureStream(30);
    stream.getTracks().forEach((track) => phone.addTrack(track, stream));
  }

  const answer = await phone.createAnswer();
  await phone.setLocalDescription(answer);
  await waitForIce(phone, 3000);
  const code = await encodeCode({ v: VERSION, sdp: phone.localDescription.sdp });

  demo = {
    stop() {
      if (drawTimer) clearInterval(drawTimer);
      phone.close();
    },
  };
  return code;
}

async function startDemo() {
  $('btn-demo').disabled = true;
  try {
    const offerCode = await startPairing({ isDemo: true });
    const answerCode = await runDemoPhone(offerCode);
    $('answer-code').value = answerCode;
    await connectWithAnswer();
  } catch (error) {
    teardown();
    show('screen-start');
    $('start-note').textContent = `The demo could not start: ${error.message || error}`;
  } finally {
    $('btn-demo').disabled = false;
  }
}

// ---- wiring ----------------------------------------------------------------------------------

$('btn-create').addEventListener('click', async () => {
  $('btn-create').disabled = true;
  $('start-note').textContent = '';
  try {
    await startPairing();
  } catch (error) {
    $('start-note').textContent = `Could not start pairing: ${error.message || error}`;
  } finally {
    $('btn-create').disabled = false;
  }
});

$('btn-demo').addEventListener('click', startDemo);
$('btn-connect').addEventListener('click', connectWithAnswer);
$('btn-back').addEventListener('click', () => endSession(''));
$('btn-disconnect').addEventListener('click', () => endSession('You disconnected.'));
$('btn-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('offer-code').value);
    setPairStatus('Code copied.');
  } catch {
    $('offer-code').select();
    setPairStatus('Press Ctrl+C to copy the selected code.');
  }
});
$('btn-paste').addEventListener('click', async () => {
  try {
    $('answer-code').value = await navigator.clipboard.readText();
  } catch {
    setPairStatus('Your browser blocked pasting. Click in the box and press Ctrl+V.', true);
  }
});
$('btn-scan').addEventListener('click', startScan);
$('btn-fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else $('screen-session').requestFullscreen().catch(() => {});
});
$('tap-play').addEventListener('click', () => {
  $('tv').play().then(() => { $('tap-play').hidden = true; }).catch(() => {});
});
$('btn-keys').addEventListener('click', () => {
  capturing = null;
  renderKeymap();
  $('keymap-dialog').showModal();
});
$('btn-keys-close').addEventListener('click', () => {
  capturing = null;
  $('keymap-dialog').close();
});
$('btn-keys-reset').addEventListener('click', () => {
  keymap = mergeKeymap(null);
  saveKeymap();
  capturing = null;
  renderKeymap();
});
$('keymap-dialog').addEventListener('close', () => { capturing = null; });

supportsQrScan().then((ok) => { $('btn-scan').hidden = !ok; });

if (!('RTCPeerConnection' in window)) {
  $('btn-create').disabled = true;
  $('btn-demo').disabled = true;
  $('start-note').textContent = 'This browser does not support WebRTC. Try a recent Chrome.';
  $('start-note').classList.add('error');
}
