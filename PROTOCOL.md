# EspressU Link protocol (version 1)

How the web page (this folder) and the phone app talk to each other. The page always makes the
offer, and the phone answers. There is no server: pairing codes are copied or scanned by hand, and
everything after that is a direct WebRTC connection.

## 1. Pairing codes

A code is `EL1.` followed by base64url (no padding) of the raw-deflated UTF-8 JSON.
`EL0.` is the same without deflate, for browsers that cannot compress.

On iOS, raw deflate is `COMPRESSION_ZLIB` in the Compression framework.

| Direction | JSON |
| --- | --- |
| Page to phone (offer) | `{"v":1,"mode":"tv"\|"pad"\|"both","sdp":"<offer SDP>"}` |
| Phone to page (answer) | `{"v":1,"sdp":"<answer SDP>"}` |

ICE is not trickled. Both sides wait for gathering to finish (about 4 seconds at most) and put every
candidate into the SDP. Chrome hides local addresses behind `<uuid>.local` names, and libwebrtc on
iOS resolves those.

The phone shows its answer as a QR code and as text. The page can read the QR code with the camera
where the browser supports `BarcodeDetector`, or the text can be pasted.

## 2. What the offer contains

- Data channel `ctl`: ordered and reliable. JSON messages, section 4.
- Data channel `input`: unordered, `maxRetransmits: 0`. Input messages, section 3.
- If `mode` is `tv` or `both`: one receive-only video m-line and one receive-only audio m-line.
  The phone attaches its game video, and game audio if it has any, to those transceivers. If it
  has no audio yet, it can leave the audio m-line inactive.
- If `mode` is `pad`: no media. The phone is the TV and only needs the two channels.

| Mode | The laptop is | The phone is | Input messages |
| --- | --- | --- | --- |
| `tv` | the TV | the gamepad | none are sent |
| `pad` | the gamepad | the TV | sent at about 60 Hz |
| `both` | TV and gamepad | the gamepad, and the TV on its own screen | sent at about 60 Hz |

## 3. Input messages (channel `input`)

```json
{"t":"i","n":1234,"b":4097,"ls":[0.0,-1.0],"rs":[0.25,0.0]}
```

- `n`: sequence number. Drop anything that is not newer than the last one you applied.
- `b`: bitmask of pressed buttons.
- `ls`, `rs`: sticks as `[x, y]` from -1 to 1. x grows to the right and y grows downwards, as in the
  browser Gamepad API. A dead zone has already been applied.

A message is sent whenever the state changes, and at least every 250 ms while connected. If nothing
has arrived for about 500 ms the phone should release every button and centre the sticks.

| Bit | Button | Bit | Button |
| --- | --- | --- | --- |
| 0 | A | 9 | MINUS |
| 1 | B | 10 | HOME |
| 2 | X | 11 | L3 (left stick click) |
| 3 | Y | 12 | R3 (right stick click) |
| 4 | L | 13 | D-pad up |
| 5 | R | 14 | D-pad down |
| 6 | ZL | 15 | D-pad left |
| 7 | ZR | 16 | D-pad right |
| 8 | PLUS | | |

## 4. Control messages (channel `ctl`)

| Message | From | Meaning |
| --- | --- | --- |
| `{"t":"hello","v":1,"mode":"tv","client":"web"}` | page | Sent when the channel opens. |
| `{"t":"hello","v":1,"name":"Game or device name"}` | phone | Optional. The page shows `name` in its status line. |
| `{"t":"ping","n":12345.6}` | page | Every second. |
| `{"t":"pong","n":12345.6}` | phone | Must echo `n` unchanged. The page shows the round trip. |
| `{"t":"bye"}` | either | The session is over. Close the connection. |

Unknown message types must be ignored, so newer versions stay compatible.

## 5. What the phone side still needs

- A WebRTC library (for example the `stasel/WebRTC` Swift package).
- A Link screen: scan or paste the offer, then show the answer code.
- Video: the game frame as a `RTCVideoTrack`. Either ReplayKit in-app capture or a frame copied out of the
  Metal renderer, then hardware H.264.
- Input: feed `b`, `ls` and `rs` into the same place the on-screen controls write to.
- An on/off switch in Settings, and a way to see when someone is connected.

`app.js` contains a working pretend phone (`runDemoPhone`, behind the "Try the demo" button) that
follows this document, as a reference.
