<p align="center">
  <img src="https://raw.githubusercontent.com/teagramhq/.github/main/assets/brand/png/t-primary-256.png" width="128" height="128" alt="Teagram">
</p>

<h1 align="center">Teagram website</h1>

<p align="center">The website of Teagram, published at <a href="https://teagram.io">teagram.io</a>.</p>

<p align="center">
  <a href="https://teagram.io">teagram.io</a> ·
  <a href="https://web.teagram.io">Open Teagram Web</a> ·
  <a href="https://github.com/teagramhq/teagram-server">Server</a> ·
  <a href="https://github.com/teagramhq/teagram-web">Web client</a> ·
  <a href="https://github.com/teagramhq/teagram-desktop">Mac app</a>
</p>

<p align="center">
  <a href="https://teagram.io"><img src="public/assets/teagram-social.png" alt="Visit teagram.io"></a>
</p>

## Status

Teagram is in early development. Expect breaking changes, and don't rely on it for anything important yet.

## Build

The site is the static files in `public/`, with nothing to install or compile. Checking it needs Node.js, in the version set in [the Pages workflow](.github/workflows/pages.yml). Previewing it needs Python 3.

Check the site:

```sh
node --test tests/site.test.mjs
```

Preview it:

```sh
python3 -m http.server 4173 --directory public
```

Then open `http://localhost:4173/`.

The site is published with GitHub Pages: a push to `main` publishes `public/` once the checks in the Pages workflow pass.

## License

The bundled Besley font in `public/assets/fonts/` is licensed under the [SIL Open Font License 1.1](public/assets/fonts/OFL.txt). The bundled Open Sans and Roboto fonts there, used in the drawn app windows, are licensed under the [Apache License 2.0](public/assets/fonts/Apache-2.0.txt).

## Not affiliated with Telegram

Teagram is an independent project. It is not affiliated with, endorsed by or connected to Telegram. "Telegram" is a trademark of its owner, used here only to describe protocol compatibility.
