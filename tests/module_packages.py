"""Install the two private client packages offline and exercise their public APIs."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import playwright

from controls import locked
from differential import PARITY
from server import ROOT

FILES = (
    'parity/lazy-file-api.test.mjs',
    'parity/file-storage-package.test.mjs',
)
TAR = (
    'parity/tar-package-api.test.mjs',
)
HTTP = (
    'parity/blood-header-objects.mjs',
    'parity/header-fields-api.test.mjs',
    'parity/header-validators-api.test.mjs',
    'parity/header-weighted-api.test.mjs',
    'parity/headers-installed.test.mjs',
    'parity/html-responses-api.test.mjs',
    'parity/response-file-api.test.mjs',
    'parity/mime-api.test.mjs',
)
FORMS = (
    'parity/multipart-package-api.test.mjs',
    'parity/form-data-package-api.test.mjs',
)
CONTRACTS = ('parity/blood-module-contracts.mjs', 'parity/hot-types.test.mjs',
             'parity/assert-types.test.mjs', 'parity/ui-manifest.test.mjs',
             'parity/declaration-surface.test.mjs')
COMPONENTS = (
    'parity/server-components.test.mjs', 'parity/server-fairness.test.mjs', 'parity/server-handles.test.mjs',
    'parity/server-lifecycle.test.mjs', 'parity/server-mixins.test.mjs', 'parity/server-readiness.test.mjs',
    'parity/server-stream-review.test.mjs', 'parity/server-stream.test.mjs', 'parity/server-types.test.mjs',
    'parity/host-render.test.mjs', 'parity/host-types.test.mjs')
RENDER = ('parity/blood-server-conversion.mjs', 'parity/package-render.test.mjs', 'parity/package-render-recheck.test.mjs',
          'parity/package-render-lifetime.test.mjs', 'parity/spa-installed.test.mjs')
ROUTES = (
    'parity/blood-query-client.mjs',
    'parity/route-href-api.test.mjs', 'parity/route-match-api.test.mjs', 'parity/route-pattern-api.test.mjs',
    'parity/routes-api.test.mjs', 'parity/router-segments.test.mjs', 'parity/router-method-work.test.mjs',
    'parity/route-public.test.mjs', 'parity/routes-installed.test.mjs', 'parity/package-context.test.mjs',
    'parity/package-router-edges.test.mjs', 'parity/package-router-lifetime.test.mjs',
    'parity/package-router.test.mjs', 'parity/package-router-types.test.mjs', 'parity/package-pattern.test.mjs')
SUITES = {
    'development': ('parity/blood-development-entry.mjs',),
    'asset-importer': ('parity/blood-asset-importer.mjs',),
    'asset-oracles': (
        'parity/blood-asset-oracles.mjs',
        'parity/blood-asset-limits.mjs',
    ),
    'asset-maps': (
        'parity/blood-asset-maps.mjs',
    ),
    'cli-starter': (
        'parity/blood-installed-cli-starter.mjs',
    ),
    'cli': (
        'parity/cli-installed.test.mjs',
        'parity/blood-installed-cli.mjs',
        'parity/cli-config-api.test.mjs',
    ),
    'asset-workspace': (
        'parity/asset-workspace-installed.test.mjs',
    ),
    'asset-watch': (
        'parity/asset-watch-installed.test.mjs',
        'parity/asset-bursts.test.mjs',
    ),
    'asset-host': (
        'parity/asset-host-installed.test.mjs',
    ),
    'assets': (
        'parity/asset-files-api.test.mjs',
        'parity/asset-options-api.test.mjs',
        'parity/asset-files-installed.test.mjs',
    ),
    's3': (
        'parity/s3-package-api.test.mjs',
        'parity/blood-s3-order.mjs',
        'parity/validation-installed.test.mjs',
    ),
    'runner': (
        'parity/package-runner.test.mjs',
        'parity/runner-cancel.test.mjs',
        'parity/runner-project.test.mjs',
    ),
    'coverage': (
        'parity/coverage-maps.mjs',
        'parity/coverage-browser.mjs',
    ),
    'test': (
        'parity/test-context-types.test.mjs',
        'parity/test-context.test.mjs',
        'parity/test-jsx.test.mjs',
        'parity/test-mocks.test.mjs',
        'parity/test-options.test.mjs',
        'parity/test-recovery.test.mjs',
        'parity/test-runner.test.mjs',
        'parity/test-cli.test.mjs',
        'parity/clocks.test.mjs',
        'parity/reporter-output.test.mjs',
    ),
    'edges': (
        'parity/hmr-edges.mjs',
    ),
    'bun-edges': ('parity/hmr-edges.mjs',),
    'bun': (
        'parity/package-hmr.mjs', 'parity/hmr-arguments.mjs', 'parity/hmr-signals.mjs',
        'parity/hmr-defaults.test.mjs', 'parity/bun-hmr-batches.mjs', 'parity/bun-hmr.mjs',
    ),
    'hmr': (
        'parity/bun-types.test.mjs', 'parity/hmr-arguments.mjs', 'parity/hmr-signals.mjs',
        'parity/hmr-defaults.test.mjs',
        'parity/hmr-batches.test.mjs',
        'parity/hmr-conditional.test.mjs',
        'parity/hmr-rename.test.mjs',
        'parity/hmr-watcher.test.mjs',
        'parity/node-hmr-lifecycle.test.mjs',
        'parity/supervisor.test.mjs',
        'parity/package-hmr.mjs',
    ),
    'loaders': (
        'parity/blood-installed-compilers.mjs',
        'parity/component-hmr-edges.test.mjs',
        'parity/evaluation.test.mjs',
        'parity/hot.test.mjs',
        'parity/loader.test.mjs',
        'parity/transform.test.mjs',
    ),
    'tables': (
        'parity/blood-installed-tables.mjs',
        'parity/table-cli-api.test.mjs',
        'parity/table-db-api.test.mjs',
        'parity/table-driver-api.test.mjs',
        'parity/table-driver-sqlite.test.mjs',
        'parity/table-helpers-api.test.mjs',
        'parity/table-installed.test.mjs',
        'parity/table-metadata-package.test.mjs',
        'parity/table-migrations-api.test.mjs',
        'parity/table-migrations-runner.test.mjs',
    ),
    'gateway': (
        'parity/auth-middleware-api.test.mjs',
        'parity/auth-package-api.test.mjs',
        'parity/guide-controller-scopes.test.mjs',
        'parity/uploads-installed.test.mjs',
        'parity/blood-firefox-upload.mjs',
        'parity/gateway-installed.test.mjs',
        'parity/blood-fetch-workflows.mjs',
        'parity/response-compress-api.test.mjs',
        'parity/terminal-api.test.mjs',
        'parity/fetch-middleware-api.test.mjs',
        'parity/origin-api.test.mjs',
    ),
    'sessions': (
        'parity/session-cache-api.test.mjs',
        'parity/session-cookie-api.test.mjs',
        'parity/session-installed.test.mjs',
        'parity/session-package-api.test.mjs',
        'parity/session-storage-fs-api.test.mjs',
        'parity/session-files.test.mjs',
        'parity/storage-installed.test.mjs',
    ),
    'network': (
        'parity/node-fetch-server.test.mjs',
        'parity/node-fetch-server.callbacks.test.mjs',
        'parity/node-fetch-server.boundaries.test.mjs',
        'parity/node-fetch-server.dispatch.test.mjs',
        'parity/static-proxy-api.test.mjs',
        'parity/package-fs-api.test.mjs',
        'parity/file-storage-fs-api.test.mjs',
    ),
    'routes': ROUTES, 'contracts': CONTRACTS, 'render': RENDER, 'components': COMPONENTS,
    'files': FILES, 'tar': TAR, 'http': HTTP, 'forms': FORMS,
}
EXTRAS = (
    'parity/asset-importer.mjs',
    'parity/asset-cold.mjs',
    'parity/asset-commonjs.mjs',
    'parity/asset-paths.mjs',
    'parity/asset-targets.mjs',
    'parity/asset-tsconfig.mjs',
    'parity/asset-suffixes.mjs',
    'parity/asset-mixed-helpers.mjs',
    'parity/asset-barrels.mjs',
    'parity/asset-importer-live.mjs',
    'parity/asset-updates.mjs',
    'parity/asset-loaders.mjs',
    'parity/asset-source-watch.mjs',
    'parity/asset-watch.mjs',
    'parity/cli-comparison.mjs',
    'parity/cli-interface.mjs',
    'parity/asset-reexports-browser.mjs',
    'parity/asset_example.mjs',
    'parity/s3_example.mjs',
    'parity/schema_example.mjs',
    'parity/archive_example.mjs',
    'parity/clocks.mjs',
    'parity/test-mocks.mjs',
    'parity/test-runner.mjs',
    'parity/compiler.mjs',
    'parity/hmr-reference.mjs',
    'parity/npm-command.mjs',
    'parity/table_example.mjs',
    'parity/upload_example.mjs',
    'parity/gateway_example.mjs',
    'parity/session_example.mjs',
    'parity/signed_session_example.mjs',
    'parity/static-boundaries.mjs',
    'parity/super.mjs',
    'parity/header-boundaries.mjs',
    'parity/date-inputs.mjs',
    'parity/headers_example.mjs',
    'parity/file-boundaries.mjs',
    'parity/route-query.mjs',
    'parity/server-components.mjs',
    'parity/server-mixins.mjs',
    'parity/render.mjs',
    'parity/render-boundaries.mjs',
    'parity/render-handoff.mjs',
    'parity/render-recheck.mjs',
    'parity/render_example.mjs',
    'parity/package-pattern.mjs',
    'parity/package-pattern-depth.mjs',
    'parity/large-routes.mjs',
    'parity/router-method-work.mjs',
    'parity/pattern_example.mjs',
    'parity/router_example.mjs',
    'parity/urls.mjs',
    'parity/ui-fixture.mjs',
)


def packages(root):
    binary = root / 'modules'
    output = root / 'output'
    subprocess.run(['blood', 'build', 'modules.main', '--frozen', '-o', binary], cwd=ROOT, check=True, timeout=240)
    for args, code in [([], 2), (['--bad'], 2), ([output], 0), ([output], 1)]:
        result = subprocess.run([binary, *args], cwd=ROOT, env=dict(os.environ, PATH=''), timeout=20)
        assert result.returncode == code, result
    assert {p.name for p in output.iterdir()} == {'plasma', 'plasma-ui'}
    for p in output.iterdir():
        assert (p / 'LICENSE').read_bytes() == (ROOT / 'LICENSE').read_bytes()
        assert (p / 'package.json').read_bytes() == (ROOT / 'modules' / (p.name + '.json')).read_bytes()
    return output


def install(root, output):
    for layout in ('both', 'standalone'):
        folder = root / layout
        folder.mkdir()
        (folder / 'package.json').write_text('{"type":"module","private":true}')
        names = ['plasma-ui', 'plasma'] if layout == 'both' else ['plasma-ui']
        subprocess.run(['npm', 'install', '--offline', '--ignore-scripts', '--install-links', '--no-audit',
                        '--no-fund', '--cache', root / 'cache', *(output / n for n in names)],
                       cwd=folder, check=True, timeout=45)
        modules = folder / 'node_modules'
        assert sorted(p.name for p in modules.iterdir() if p.is_dir()) == sorted(names)
        for name in names:
            installed = modules / name
            assert not installed.is_symlink()
            for file in (output / name).iterdir():
                assert file.read_bytes() == (installed / file.name).read_bytes()


def fixtures(root, output, files):
    # In this isolated tree, every ../src
    # import resolves to a Blood-generated file. Reuse the locked dev tools.
    stage = root / 'oracle' / 'parity'
    stage.mkdir(parents=True)
    # Shared inspection fixtures check for an executable at their historical
    # debug path. Point that path at the real Blood CLI. Only the CLI tests
    # spawn it, the installed asset adapter works entirely in process.
    binary = stage.parent / 'target/debug' / ('plasma.exe' if os.name == 'nt' else 'plasma')
    binary.parent.mkdir(parents=True)
    binary.symlink_to(ROOT / 'bin' / binary.name)
    source_root = stage.parent / 'src'
    source_root.mkdir()
    for path in (output / 'plasma').iterdir():
        (source_root / path.name).symlink_to(path)
    shutil.copyfile(PARITY / 'blood-stage.mjs', source_root / 'package.mjs')
    for runner in ('bun-hmr', 'node-hmr'):
        (source_root / (runner + '.d.ts')).symlink_to(source_root / 'hot-context.d.ts')
    # The unchanged MIME test enumerates independently licensed input data.
    (source_root / 'mime.json').symlink_to(PARITY.parent / 'src/mime.json')
    # The installed Python driver includes the JavaScript client paired with
    # its browser binaries. A mismatched Firefox transport loses new pages.
    modules = stage / 'node_modules'
    modules.mkdir()
    driver = Path(playwright.__file__).parent / 'driver/package'
    assert (driver / 'index.mjs').is_file()
    for dependency in (PARITY / 'node_modules').iterdir():
        if dependency.name in ('remix', '@remix-run') and 'parity/package-runner.test.mjs' in files:
            # The reference browser harness must physically reside within
            # its project root. Keep the other packages shared as usual.
            shutil.copytree(dependency, modules / dependency.name, symlinks=True)
        elif dependency.name == 'playwright':
            # Keep the locked test declarations. Pair only the automation
            # entry points with the browsers already in the local cache.
            binding = modules / dependency.name
            binding.mkdir()
            for entry in dependency.iterdir():
                source = driver / entry.name if entry.name in ('index.js', 'index.mjs') else entry
                (binding / entry.name).symlink_to(source, target_is_directory=source.is_dir())
        else:
            (modules / dependency.name).symlink_to(dependency, target_is_directory=dependency.is_dir())
    if 'parity/cli-installed.test.mjs' in files or 'parity/blood-asset-oracles.mjs' in files:
        (modules / 'plasma').symlink_to(root / 'both/node_modules/plasma', target_is_directory=True)
    for filename in files:
        name = Path(filename).name
        shutil.copyfile(PARITY / name, stage / name)
        if name == 'ui-fixture.mjs':
            # A new application may choose these optional compiler peers.
            # Keep the default two-consumer layout isolated for other APIs.
            with (stage / name).open('a') as fixture:
                fixture.write("""
import {symlinkSync} from 'node:fs'
if (/[/\\\\](?:asset-|cli-|blood-asset-|blood-installed-cli)/.test(process.argv[1] ?? '')) before(()=>{
  if(process.argv[1].includes('blood-installed-cli-starter')){
    for(const dep of ['@types','semver','v8-to-istanbul','istanbul-lib-coverage','istanbul-lib-report','istanbul-reports'])
      symlinkSync(join(here,'node_modules',dep),join(local,'node_modules',dep),'dir')
  }
  for(const dep of ['picomatch','oxc-parser','oxc-transform','oxc-minify','oxc-resolver',
                    'lightningcss','@typescript-eslint','get-tsconfig','magic-string','source-map-js','@oxc-project',
                    'playwright','esbuild','jsonc-parser','typescript']) {
    if(dep==='@oxc-project'&&process.argv[1].includes('cli-installed'))continue
    symlinkSync(join(here,'node_modules',dep),join(local,'node_modules',dep),'dir')
  }
})
""")
        if name == 'cli-installed.test.mjs':
            # Read the native Blood route entry and generated name. Keep
            # the assertions on diagnostics, app roots, repairs and flags.
            code = (stage / name).read_text()
            assert code.count("'src/studio.rs'") == 3
            code = code.replace("'src/studio.rs'", "'app/route_map.blood'")
            for var in ('project', 'path', 'created'):
                before = """readFileSync(join(%s,'Cargo.toml'),'utf8').match(/^name = "(.+?)"/m)[1]""" % var
                assert code.count(before) == 1
                code = code.replace(before, "readFileSync(join(%s,'APP_NAME'),'utf8').trim()" % var)
            # A repair writes the local framework import and version. Compare
            # all other source bytes and manifest fields with the oracle.
            repair = "assert.deepEqual(JSON.parse(readFileSync(pkg,'utf8')),repaired)"
            assert code.count(repair) == 1
            code = code.replace(repair, """
  assert.deepEqual(repaired.dependencies,{remix:'3.5.0'})
  repaired.dependencies={plasma:requireAt(local)('plasma/package.json').version}
  """ + repair)
            assertion = "assert.equal(readFileSync(file,'utf8'),created)"
            assert code.count(assertion) == 1
            code = code.replace(assertion, "assert.equal(readFileSync(file,'utf8'),created.replace('remix/routes','plasma/routes'))")
            # Cross the same nested Node tool boundary via a trusted loader.
            # Blood keeps project identity in plasma.json. Put the fixture's
            # independent doctor settings in the child tools directory.
            before = "const [missing,repair,child]=batch(api,tools,[\n      [['doctor','--json','--strict']],[['doctor','--json','--fix']],[['routes','--json']]\n    ])"
            assert code.count(before) == 1
            code = code.replace(before, before[:-1] + ",{comparison:false,foreign:dir===local?{environment:true}:undefined})")
            code = code.replace("join(project,dir===pinned?'remix.json':'plasma.json')",
                                "join(dir===pinned?project:tools,'remix.json')")
            code = code.replace("dir===pinned?'package.json':'Cargo.toml'", "dir===pinned?'package.json':'workspace.blood'")
            code = code.replace(r"""\n[package.metadata]\ndescription = "Albums"\n""", r"""\n// Albums\n""")
            code = code.replace("assert.match(absent.stderr,/RMX_ROUTES_FILE_NOT_FOUND/)",
                                "assert.match(absent.stderr,dir===pinned?/RMX_ROUTES_FILE_NOT_FOUND/:/Cannot read app\\/route_map/)")
            code = code.replace(r"/src\/studio\.rs/", r"/app\/route_map\.blood/")
            # A missing, known Blood route entry can be recreated in a
            # healthy workspace. Check all bytes and a second, idle repair.
            start = code.index("      // The native repair policy")
            end = code.index("    }\n    return reports.map", start)
            code = code[:start] + """
      const [repair,again]=cli(['doctor','--json','--fix'],['doctor','--json','--fix'])
      assert.equal(repair.code,0,repair.stderr)
      assert.equal(again.code,0,again.stderr)
      assert.deepEqual(JSON.parse(repair.stdout).appliedFixes,[{suite:'project',kind:'create-file',code:'routes-file-missing',path:file}])
      assert.deepEqual(JSON.parse(again.stdout).appliedFixes,[])
      assert.equal(readFileSync(file,'utf8'),readFileSync(file+'.saved','utf8'))
      assert.equal(readFileSync(manifest,'utf8'),changed)
""" + code[end:]
            # Blood can inspect main.blood without loading the route file.
            # Pin both complete suite results with identical exit codes.
            marker = "assert.deepEqual(expected.map(([code])=>code),[1,0,1,0])"
            assert code.count(marker) == 1
            code = code.replace(marker, marker + """
  for(const [,suites] of expected){
    assert.deepEqual(suites,['ok','issues','skipped'])
    suites[2]='ok'
  }""")
            (stage / name).write_text(code)

        if name == 'asset-workspace-installed.test.mjs':
            # The native Blood CLI never discovers a JS interpreter. Invoke
            # the private structured asset inspector with an explicit Node.
            code = (stage / name).read_text()
            previous = "spawnSync(process.env.PLASMA_BINARY, ["
            assert code.count(previous) == 2
            (stage / name).write_text(code.replace(previous,
                "spawnSync(process.execPath, [join(local,'node_modules/plasma/cli-assets.js'),"))
        if name == 'hmr-edges.mjs':
            # Check isolation first, then supply only the two loader peers
            # beside the copied module. The application still sees neither.
            code = (stage / name).read_text()
            marker = '      api=await import(new URL(\'node-hmr.mjs\',lib))'
            wasm = ",'hmr-parser.wasm.gz'"
            assert code.count(wasm) == code.count(marker) == 1
            code = code.replace(wasm, '').replace(marker, """
      const {symlinkSync}=await import('node:fs')
      mkdirSync(new URL('node_modules/',lib))
      for(const peer of ['oxc-parser','source-map-js']){
        symlinkSync(join(root,'node_modules',peer),new URL('node_modules/'+peer,lib),'dir')
        assert.throws(()=>createRequire(join(cwd,'entry.mjs')).resolve(peer),{code:'MODULE_NOT_FOUND'})
      }
""" + marker)
            (stage / name).write_text(code)
        if name == 'package-hmr.mjs':
            # Loaders use the project's compiler peers. No Rust/WASM parser.
            code = (stage / name).read_text()
            call = "stagePackages(join(root,'node_modules'))"
            assert code.count(call) == 1
            (stage / name).write_text(code.replace(call,
                "stagePackages(join(root,'node_modules'),{peers:platform==='node'?['oxc-parser','source-map-js']:[]})"))
        if name == 'uploads-installed.test.mjs':
            # Firefox 159 hides Request.body without the streaming upload
            # preference. Exercise all assertions with the feature enabled.
            # The dedicated negative comparison checks the disabled mode.
            code = (stage / name).read_text()
            assert code.count('await engine.launch()') == 1
            (stage / name).write_text(code.replace('await engine.launch()',
                "await engine.launch(engine === firefox ? {firefoxUserPrefs:{'dom.fetch.streaming_upload':true}} : {})"))
    for file in PARITY.glob('*.json'):
        (stage / file.name).symlink_to(file)
    # With PLASMA_TEST_PACKAGES the shared worker helper copies the two
    # preinstalled layouts. No Cargo package generation is involved.
    (stage / 'ui-install.mjs').symlink_to(PARITY / 'ui-install.mjs')
    return stage.parent


def check_contracts(oracle, env):
    subprocess.run(['node', oracle / CONTRACTS[0]], cwd=oracle.parent / 'both', env=env, check=True, timeout=180)
    # The manifest test compares the standalone controller fixture with
    # the exports installed in both consumers.
    # Both of its package consumers still install the Blood exports.
    manifest = 'parity/ui-manifest.test.mjs'
    with TemporaryDirectory(dir=oracle) as directory:
        controls = Path(directory)
        (controls / 'parity').mkdir()
        (controls / 'src').symlink_to(PARITY.parent / 'src', target_is_directory=True)
        for name in ('ui-fixture.mjs', 'export-contracts.json'):
            (controls / 'parity' / name).symlink_to(oracle / 'parity' / name)
        shutil.copyfile(oracle / manifest, controls / manifest)
        tests = [controls / name if name == manifest else oracle / name for name in CONTRACTS[2:]]
        subprocess.run(['node', '--test', *tests], cwd=oracle, env=env, check=True, timeout=240)


def run(root, selected):
    output = packages(root)
    install(root, output)
    # Only the exporter contract consumer and direct source probes get
    # these peers. Copies of either layout still start fully isolated.
    for name in ('picomatch', 'oxc-minify', 'oxc-resolver', 'lightningcss', '@typescript-eslint/scope-manager',
                 '@types/pg', 'mysql2', 'pg', 'typescript', 'oxc-parser', 'source-map-js',
                 'get-tsconfig', 'oxc-transform', '@oxc-project/runtime', 'magic-string',
                 'playwright', 'playwright-core', 'esbuild', 'jsonc-parser', 'v8-to-istanbul',
                 'istanbul-lib-coverage', 'istanbul-lib-report', 'istanbul-reports'):
        link = root / 'node_modules' / name
        link.parent.mkdir(exist_ok=True, parents=True)
        link.symlink_to(PARITY / 'node_modules' / name, target_is_directory=True)
    scripts = [f for key in selected for f in SUITES[key]]
    oracle = fixtures(root, output, dict.fromkeys([*scripts, *EXTRAS]))
    env = dict(os.environ, PLASMA_TEST_PACKAGES=str(root))
    if 'contracts' in selected:
        check_contracts(oracle, env)
    drivers = list(dict.fromkeys(f for key in selected if key not in ('bun', 'bun-edges', 'contracts') for f in SUITES[key]))
    if 'coverage' in selected:
        report = 'parity/coverage-browser.mjs'
        drivers.remove(report)
        automation = oracle / 'parity/node_modules/playwright/index.mjs'
        subprocess.run(['node', report, automation.as_uri()], cwd=oracle, env=env, check=True, timeout=180)
    if drivers:
        subprocess.run(['node', '--test', '--test-concurrency=2', *drivers], cwd=oracle, env=env,
                       check=True, timeout=720)
    if 'asset-importer' in selected:
        # The shared SSE comparison resolves served module paths and checks
        # they stay inside the source directory. Use the exported tree itself.
        with TemporaryDirectory(dir=root) as folder:
            stage = Path(folder)
            (stage / 'src').symlink_to(output / 'plasma', target_is_directory=True)
            (stage / 'parity').symlink_to(oracle / 'parity', target_is_directory=True)
            subprocess.run([sys.executable, '-Bu', PARITY.parent / 'tests/asset_hot.py'],
                           cwd=stage, check=True, timeout=120)
    bun_files = [f for key in selected if key in ('bun', 'bun-edges') for f in SUITES[key]]
    if bun_files:
        bun = os.environ.get('BUN', 'bun')
        version = subprocess.check_output([bun, '--version'], text=True, timeout=10).strip()
        assert tuple(map(int, version.split('.'))) >= (1, 4, 3), 'Set BUN to Bun 1.4.3 or later'
        for filename in bun_files:
            subprocess.run([bun, '--no-install', filename], cwd=oracle, env=env, check=True, timeout=480)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--suite', action='append', choices=SUITES)
    args = parser.parse_args()
    locked()
    with TemporaryDirectory(prefix='plasma-client-') as directory:
        run(Path(directory).resolve(), args.suite or SUITES)
