# Notices and credits

## Plasma

Plasma’s original code, templates and documentation text are covered by the [MIT licence](LICENSE). Keep the copyright and permission notice with copies or substantial portions. A generated project has a copy at `licenses/Plasma.txt`. You choose how to license code you add.

## Blood

The [workspace](package.lock) and [tutorial](tutorial/package.lock) pin packages from [Blood 0.0.28](https://github.com/anomalyco/blood/tree/c3b7430d145ebedb7248e0b92a86780d14c8c211). The build fetches those dependencies. We include the upstream [MIT licence](licenses/blood/LICENSE), [third-party notices](licenses/blood/THIRD-PARTY-NOTICES.md) and [Unicode licence](licenses/blood/UNICODE-LICENSE.txt) with the source and generated projects. The upstream inventory covers Blood as a whole. Individual builds use a subset.

Keep the applicable notices with redistributed builds. The static site includes the texts in `notices.txt`. Its file references use paths from the source repository.

## Import maps

The optional [browser loader](runtime/browser_applications.blood) includes the minimal JavaScript build of `es-module-lexer` 2.3.2, copyright 2018–2022 Guy Bedford. Keep the MIT licence and copyright notice at the start of `module-lexer.js` when redistributing it.

## MIME catalogue

The [portable defaults](runtime/mime_data.blood) include the MIT licence and attribution for the data from `@remix-run/mime` 1.0.1. The [generator](tools/mime_catalogue.py) reads the [existing licensed table](framework/src/mime.json). Applications need only the Blood sources. Preserve the notice when redistributing the table.

## Weather data

Weather data by [Open-Meteo](https://open-meteo.com/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The forecast snapshot is indexed by city. The Sydney archive adapts ERA5 data from the Copernicus Climate Change Service into compressed CSV and SQLite. See the [data notes](data/README.md) for the sources, dates, transformations and credits. Preserve attribution and indicate further changes. The [service terms](https://open-meteo.com/en/terms) apply to live requests. The free API is for non-commercial use.

## Airspace data and imagery

Flight data © [ADSB.lol contributors](https://www.adsb.lol/docs/open-data/historical), adapted under the [Open Database Licence 1.0](tutorial/airspace/data/LICENSE-ODbL.txt). The [data notes](tutorial/airspace/data/README.md) describe the source day, filters, interpolation, inferred links, download paths and binary format. The replay, inferred connections and local flight recordings are shared under this licence. Airport coordinates come from [OurAirports](https://ourairports.com/data/) in the public domain.

Earth imagery courtesy of NASA Earth Observatory. Reto Stöckli created the December 2004 Blue Marble and Joshua Stevens the 2016 Black Marble using Suomi NPP VIIRS data. The app reprojects and shades both images. See the [complete credits](tutorial/airspace/public/credits.txt). Screenshots in `tutorial/airspace/screens/` show the same sources.

Device pairing uses [Project Nayuki’s QR Code generator 1.8.0](https://www.nayuki.io/page/qr-code-generator-library) under the MIT licence. Its copyright and permission notice appear in [the local module](tutorial/airspace/public/qr.js).

## Folio

The [workspace starter](tutorial/workspace/README.md) includes locally bundled ProseMirror and markdown-it modules, Lucide icons and the Inter variable font. Keep [the full notices](tutorial/workspace/public/third-party.txt) with the project. The [asset tool](tools/workspace-assets/README.md) pins and checks the browser components. Plasma’s MIT licence covers the original Folio illustrations, starter code and sample pages.

## Fonts

The site, Airspace and all three standalone tutorials use two families under the SIL Open Font License 1.1. Each tutorial embeds both licences under **Licences**. Keep the corresponding notices with the fonts.

- `mono.woff` is DM Mono, copyright 2020 The DM Mono Project Authors. [Licence](site/web/assets/OFL-dm-mono.txt)
- `space.woff` and `bold.woff` are Space Grotesk, copyright 2020 The Space Grotesk Project Authors. [Licence](site/web/assets/OFL-space-grotesk.txt)

## Branding, artwork and music

The Plasma name, mark and wordmark, the player artwork in `site/web/assets/`, the original *Copper Spill* score, the generated Sydney Harbour illustration in `public/harbour.webp` and the screenshots in `tutorial/screens/` are separate from the MIT grant for code. They are included to present Plasma and demonstrate Cirrus. Check permission before reusing them in another product or replace them with your own assets.

## Development comparisons

[Remix 3.5.0](https://www.npmjs.com/package/remix/v/3.5.0) and [@remix-run/ui 0.16.0](https://www.npmjs.com/package/@remix-run/ui/v/0.16.0) are MIT-licensed development references. The [comparison project](framework/parity/package.json) installs them separately. Plasma and the generated applications run independently of those packages.
