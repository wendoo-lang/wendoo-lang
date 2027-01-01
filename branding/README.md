# Wendoo Branding

The Wendoo logo, mascot, eye, favicon, README banner, and preview cards, in
the Grape palette. This folder is the one source for Wendoo's brand files.

## Which file to use

| Need | File |
| --- | --- |
| Logo on white or a light color | `logo/wendoo-logo.svg` |
| Logo on grape or a dark color | `logo/wendoo-logo-on-dark.svg` |
| Logo in one color | `logo/wendoo-logo-black.svg`, `logo/wendoo-logo-white.svg` |
| Logo that follows the text color (inline SVG) | `logo/wendoo-logo-currentcolor.svg` |
| Mascot on white or a light color | `mascot/wendoo-mascot.svg` |
| Mascot on grape | `mascot/wendoo-mascot-on-grape.svg` |
| Mascot on a dark color | `mascot/wendoo-mascot-on-dark.svg` |
| Mascot at 48px tall or less | `mascot/wendoo-mascot-small*.svg` |
| Mascot in one color | `mascot/wendoo-mascot-black.svg`, `mascot/wendoo-mascot-white.svg` |
| Mascot moods, for light backgrounds | `mascot/moods/*.svg` |
| Mascot moods, for grape | `mascot/moods-on-grape/*.svg` |
| Small one-color icon: toolbars, sidebars, editor icons | `eye/wendoo-eye-black.svg`, `eye/wendoo-eye-white.svg` |
| Small one-color icon that follows the text color (inline SVG) | `eye/wendoo-eye-currentcolor.svg` |
| Browser tab icon | `favicon/favicon.svg`, `favicon/favicon.ico`, `favicon/favicon-*.png` |
| iPhone and iPad home screen icon | `favicon/apple-touch-icon.png` |
| App store and other square icons | `favicon/app-icon-1024.png`, `favicon/app-icon-square.svg` |
| VS Code Marketplace listing | `favicon/favicon-256.png` |
| Top of a README, 1200 x 300 | `wendoo-banner.png` |
| Link preview for wendoo.com, 1200 x 630 | `cards/website-card.png` |
| Link preview for the Ecosystem Simulator, 1200 x 630 | `cards/ecosim-card.png` |
| Link preview for the micro:bit editor, 1200 x 630 | `cards/microbit-card.png` |

SVG is the master format. PNG copies have transparent backgrounds, except the
square icons.

## Color

| Name | Value | Use |
| --- | --- | --- |
| Grape | `#7B55F2` | Main brand color, large areas, the logo's glance on light |
| Ink | `#1C0F42` | Text, goggles, dark backgrounds |
| Pink | `#FFB9DE` | Accent, the mascot's head on grape, the logo's glance on dark |
| Mist | `#F4F1FB` | Quiet backgrounds |
| White | `#FFFFFF` | Backgrounds, eyes |

White text on grape has a contrast ratio of 4.7:1. Ink text on grape is 3.7:1,
so use it only at large sizes. Ink text on pink is 11.1:1.

## Type

- Lexend for headings and text: weight 600 for headings, 400 for body text,
  500 for buttons and navigation.
- Roboto Mono for code and for labels on program tiles.

These are the same fonts the Ecosystem Sim and the micro:bit editor use. The
letters in the logo are custom drawn and do not come from a font.

## Logo and mascot

- The logo says who is speaking: headers, docs, banners, slides.
- The mascot shows what is happening: empty screens, loading, success, errors,
  stickers, social posts.
- The mascot never replaces the o's in the logo, and the two never sit side by
  side at the same size.
- Leave clear space around the logo equal to the width of one o.
- Keep the logo at least 80px wide on screen.
- The mascot's antenna leans the way its eyes look.

## Eye

- The eye is one ring from the logo, with a larger pupil so it reads at 16px.
- Use it at 16px to 48px where only one color is available.
- Where color is available, use the favicon or app icon.

## Favicon markup

```html
<link rel="icon" href="/favicon.ico" sizes="48x48" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
```

## Apps that integrate Wendoo

- The Wendoo brand identifies the language, not the app. An app that
  integrates Wendoo is not required to show the logo or the mascot.
- Apps are encouraged to link to <https://wendoo.com> somewhere convenient,
  such as an about screen, a footer, or a help menu.
- Take the app's favicon from its own art. A favicon identifies the app.
- Keep the app's own typeface.

## Where this repository uses them

- `packages/ui/src/wendoo-logo/WendooLogo.tsx` holds the logo for apps, with the
  geometry of `logo/wendoo-logo.svg`.
- `apps/ecosim/public/og-image.png` is a copy of `cards/ecosim-card.png`.
- `apps/vscode-extension/assets/wendoo_256.png` is a copy of
  `favicon/favicon-256.png`, and `assets/wendoo-eye.svg` is a copy of
  `eye/wendoo-eye-black.svg`.
- This repository's README and the VS Code extension's README open with
  `wendoo-banner.png`.

## Making changes

Both scripts need Python 3 with Pillow, and Google Chrome on macOS.

- Logo, mascot, eye, and favicon: edit `tools/build-brand-files.py`, then run
  it. It writes every SVG, PNG, and ICO file in those four folders.
- Banner and preview cards: edit the page in `cards/source/`, then run
  `tools/render-cards.py`. Each page carries its own fonts and pictures.

```bash
python3 branding/tools/build-brand-files.py
python3 branding/tools/render-cards.py
```

Copies of these files are served from wendoo.com's `public/` folder: the
favicon files, `apple-touch-icon.png`, and `cards/website-card.png` as
`og-image.png`. Update the copies when the originals change.
