# Notices and credits

## Plasma

Plasma’s original code, templates and documentation text are covered by the [MIT licence](LICENSE). Keep the copyright and permission notice with copies or substantial portions. A generated project has a copy at `licenses/Plasma.txt`. You choose how to license code you add.

## Blood

The [workspace](package.lock) and [tutorial](tutorial/package.lock) pin packages from [Blood 0.0.19](https://github.com/anomalyco/blood/tree/2d107f137191b2c89b36998034017627a48fbf34). The build fetches those dependencies. We include the upstream [MIT licence](licenses/blood/LICENSE), [third-party notices](licenses/blood/THIRD-PARTY-NOTICES.md) and [Unicode licence](licenses/blood/UNICODE-LICENSE.txt) with the source and generated projects. The upstream inventory covers Blood as a whole. Individual builds use a subset.

Keep the applicable notices with redistributed builds. The static site includes the texts in `notices.txt`. Its file references use paths from the source repository.

## Weather data

Weather data by [Open-Meteo](https://open-meteo.com/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The forecast snapshot is indexed by city. The Sydney archive adapts ERA5 data from the Copernicus Climate Change Service into compressed CSV and SQLite. See the [data notes](data/README.md) for the sources, dates, transformations and credits. Preserve attribution and indicate further changes. The [service terms](https://open-meteo.com/en/terms) apply to live requests. The free API is for non-commercial use.

## Fonts

The site and the standalone Cirrus tutorial use two families under the SIL Open Font License 1.1. The tutorial embeds both licences under **Licences**. Keep the corresponding notices with the fonts.

- `mono.woff` is DM Mono, copyright 2020 The DM Mono Project Authors. [Licence](site/web/assets/OFL-dm-mono.txt)
- `space.woff` and `bold.woff` are Space Grotesk, copyright 2020 The Space Grotesk Project Authors. [Licence](site/web/assets/OFL-space-grotesk.txt)

## Branding, artwork and music

The Plasma name, mark and wordmark, the player artwork in `site/web/assets/`, the original *Copper Spill* score, the generated Sydney Harbour illustration in `public/harbour.webp` and the screenshots in `tutorial/screens/` are separate from the MIT grant for code. They are included to present Plasma and demonstrate Cirrus. Check permission before reusing them in another product or replace them with your own assets.

## Development comparisons

[Remix 3.5.0](https://www.npmjs.com/package/remix/v/3.5.0) and [@remix-run/ui 0.16.0](https://www.npmjs.com/package/@remix-run/ui/v/0.16.0) are MIT-licensed development references. The [comparison project](framework/parity/package.json) installs them separately. Plasma and the generated applications run independently of those packages.
