# JARVIS

A personal voice assistant that runs in the browser, hosted on GitHub Pages.

- `index.html` and `app.js` are the app.
- `wake*` files handle "Hey Jarvis", on the device.
- `addon/` is the Firefox add-on. When it changes, Mozilla signs it and the result goes in `signed/`, where Firefox looks for updates.
- `relay/` is the Cloudflare Worker that holds the API keys. Cloudflare updates it from here.
- No keys or personal details belong in this repository. They are kept encrypted in the browser, on a private relay, or as GitHub secrets.
