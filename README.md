# EspressU+ Link (web page)

Use a laptop or Chromebook as the TV or the gamepad while your phone runs EspressU+. This folder is the
web half. It is plain static files, so it can be hosted on GitHub Pages.

**Status:** the page is written, but the phone app does not have Link support yet, so a real session
cannot happen until it does. See `PROTOCOL.md` for what the phone side needs. Until then, the
**Try the demo** button pairs the page with a pretend phone inside the page, which is the quickest way
to check it works in your browser.

## Put it on GitHub Pages

1. On GitHub, create a new **public** repository, for example `EspressU-Link`.
2. Click **Add file → Upload files** and drag in `index.html`, `style.css`, `app.js` and `protocol.js`.
   (`PROTOCOL.md`, `README.md`, `package.json` and the `tests` folder are optional.) Commit.
3. Open the repository's **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a
   branch**, pick **main** and **/ (root)**, and save.
4. After a minute or two the site is live at `https://<your-username>.github.io/EspressU-Link/`.

## Try it

1. Open the site in Chrome and press **Try the demo (no phone)**. You should see a moving blue circle
   on a dark picture, a small bar with the delay and frame rate, and, in "TV and gamepad" mode, the
   keys you press echoed at the top.
2. Press **Keys** to see or change the keyboard controls. A controller works without any setup.

## Tests

The shared logic (pairing codes, key and controller mapping) has unit tests:

```
npm test
```

Needs Node 20 or newer. The page itself has not been run in a browser by its author.

## Notes

- Works in recent Chrome, Edge and Chrome on a Chromebook. Safari and Firefox are untested.
- The QR code image uses the `qrcode-generator` script from cdnjs. If it does not load, the text code
  still works.
- By default the page asks Google's public STUN server for its network address, which is needed when the
  phone is not on the same Wi-Fi. Tick **Same Wi-Fi only** to skip that.
- EspressU+ is not made by the developers of the original EspressU Emulator and is not affiliated with Nintendo.
