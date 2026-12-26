# Rebuild Folio’s browser components

Run these commands in this directory with Node 24 and npm on a development machine.

```sh
npm ci --ignore-scripts
node build.mjs --check
```

To update the six tracked outputs after reviewing a dependency change, run `node build.mjs` and inspect the diff in `../../tutorial/workspace/public/`. Rebuild the CLI and run the [generated app checks](../../CONTRIBUTING.md#test-folio).

- `editor-engine.js` exports the ProseMirror modules used by the editor.
- `engine.css` contains the editor and gap cursor styles.
- `markdown-engine.js` bundles markdown-it, loaded on demand for transfer.
- `inter.woff2` is Inter’s variable Latin font.
- `symbols.svg` includes the Lucide paths selected by the editor and icon picker.
- `third-party.txt` contains the licences of the components in those files.

The tool resolves packages in this directory and records the transitive packages used by esbuild. Keep the lockfile and notices with changes. Node, npm and esbuild are only needed to regenerate these components. The generated app and its native server use the files directly.
