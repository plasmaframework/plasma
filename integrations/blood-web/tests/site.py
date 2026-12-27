"""Exercise the native exporter against disposable copies of the prepared inputs."""
import argparse
import html
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET


ASSETS = {
    "components.wasm": "target/components.wasm",
    "blood-dom.js": "js/blood-dom.min.js",
    "mark.svg": "site/mark.svg",
    "plasma.txt": "PLASMA-LICENSE",
    "blood-web.txt": "LICENSE",
}
INPUTS = (*ASSETS.values(), "site/styles.css", "components/status.css", "site/filters.js")
ORIGIN = "https://studio.example:8443"


def snapshot(directory):
    return {p.relative_to(directory).as_posix(): p.read_bytes()
            for p in directory.rglob("*") if p.is_file()}


def check_build(root, output, origin, report):
    files = snapshot(root / output)
    manifest = json.loads(files["build-manifest.json"])
    assets = manifest["assets"]
    assert assets.keys() == {*ASSETS, "styles.css", "filters.js"}
    assert manifest["base_path"] == "" and manifest["runtime"] == assets["blood-dom.js"]
    assert files.keys() == {
        "index.html", "folio/index.html", "build-manifest.json", "_headers",
        "robots.txt", "sitemap.xml", *(url[1:] for url in assets.values()),
    }
    assert all(b"PRIVATE-CANARY" not in data for data in files.values())
    assert b"Cache-Control: public, max-age=31536000, immutable" in files["_headers"]
    assert f"Sitemap: {origin}/sitemap.xml" in files["robots.txt"].decode()
    sitemap = ET.fromstring(files["sitemap.xml"])
    assert [item.text for item in sitemap.iterfind(".//{*}loc")] == [origin + "/", origin + "/folio/"]

    for name, url in assets.items():
        stem, ext = name.split(".")
        assert re.fullmatch(rf"/assets/{stem}\.[0-9a-f]{{12}}\.{ext}", url), url
        if name in ASSETS:
            assert files[url[1:]] == (root / ASSETS[name]).read_bytes()
    dom = Path(manifest["runtime"]).name
    module = (root / "site/filters.js").read_text().replace("./blood-dom.js", "./" + dom)
    assert module.encode() == files[assets["filters.js"][1:]]
    css = files[assets["styles.css"][1:]]
    assert assets["mark.svg"].encode() in css and b"./mark.svg" not in css
    assert (root / "components/status.css").read_bytes() in css

    assert len(manifest["pages"]) == 2
    for page, route, filename, tier in zip(manifest["pages"], ("/", "/folio/"),
                                           ("index.html", "folio/index.html"), (0, 2)):
        text = files[filename].decode()
        assert page == dict(route=route, file=filename, tier=tier, html_bytes=len(files[filename]),
                            js_bytes=len(files[manifest["runtime"][1:]]) if tier else 0,
                            islands=1 if tier else 0)
        assert f"tier={tier} " in report and f"-> {filename}" in report
        assert f'rel="canonical" href="{origin}{route}"' in text
        for name in ("styles.css", "mark.svg", "plasma.txt", "blood-web.txt"):
            assert f'href="{assets[name]}"' in text
        assert "<style" not in text and "/api/" not in text
    home = files["index.html"].decode()
    assert 'href="/folio/"' in home and "<script" not in home and ".wasm" not in home
    folio = files["folio/index.html"].decode()
    assert folio.count("<script") == 2 and f'type="module" src="{assets["filters.js"]}"' in folio
    assert folio.count('type="radio"') == 5 and 'role="radiogroup"' in folio
    assert f'type="module" src="{manifest["runtime"]}"' in folio
    assert 'data-bw-island="status"' in folio and 'data-bw-on="manual"' in folio
    assert f'data-bw-src="{assets["components.wasm"]}"' in folio and 'href="/p/' not in folio
    props = json.loads(html.unescape(re.search(r'data-bw-state="([^"]+)"', folio)[1]))
    assert not props["links"] and props["label"] == "Projects" and len(props["rows"]) == 4
    table = folio.split("<tbody", 1)[1].split("</tbody>", 1)[0]
    assert table.count("data-row=") == 4 and "<!--b:" in table
    for row in props["rows"]:
        assert f'data-row="{row["id"]}"' in table and row["title"] in table and row["status"] in table
    assert "Harbour identity" in table and "Field guide" in table
    return assets


def exercise(workspace, root):
    for path in INPUTS:
        (root / path).parent.mkdir(exist_ok=True)
        shutil.copyfile(workspace / path, root / path)
    # A public directory or configured native database must never become an input.
    (root / "public").mkdir()
    private = root / "public" / "workspace.sqlite"
    private.write_bytes(b"PRIVATE-CANARY")

    def export(*args, ok=True):
        process = subprocess.run(
            [workspace / "target/export-site", *args], cwd=root, capture_output=True, text=True,
            env={"PATH": "", "FOLIO_DB": str(private)}, timeout=20,
        )
        assert process.returncode == (0 if ok else 1), (args, process.stdout, process.stderr)
        if not ok:
            assert "Static export failed" in process.stderr
        return process.stdout

    assets = check_build(root, "dist", "https://plasma.example", export())
    saved = snapshot(root / "dist")
    export(ok=False)
    assert snapshot(root / "dist") == saved
    export(ORIGIN, "dist/missing/..", ok=False)
    assert not (root / "dist/missing").exists() and snapshot(root / "dist") == saved
    (root / "repeat").mkdir()
    export("https://plasma.example/", "repeat")
    assert snapshot(root / "repeat") == saved

    export(ORIGIN, "out/tide", "/tide")
    mounted = snapshot(root / "out/tide")
    assert set(mounted) - {p for p in mounted if p.startswith("assets/")} == {
        "index.html", "folio/index.html", "sitemap.xml",
    }
    for path in ("index.html", "folio/index.html"):
        page = mounted[path].decode()
        assert f'href="{ORIGIN}/tide/' in page
        assert 'href="/tide/"' in page and 'href="/tide/folio/"' in page
        for url in re.findall(r'(?:href|src)="(/[^"]*)"', page):
            assert url.startswith("/tide/") and (root / "out" / url[1:]).exists()
    sitemap = ET.fromstring(mounted["sitemap.xml"])
    assert [item.text for item in sitemap.iterfind(".//{*}loc")] == [
        ORIGIN + "/tide/", ORIGIN + "/tide/folio/",
    ]
    css = next(data for path, data in mounted.items() if path.endswith(".css"))
    assert ("/tide" + assets["mark.svg"]).encode() in css

    # Rewrite and fingerprint in dependency order. Changing only the mark also
    # invalidates CSS which refers to it, leaving all other asset URLs stable.
    with (root / "site/mark.svg").open("ab") as mark:
        mark.write(b"\n")
    changed = check_build(root, "custom", ORIGIN, export(ORIGIN, "custom"))
    assert {name for name in assets if assets[name] != changed[name]} == {"mark.svg", "styles.css"}

    for value in ("", "/relative", "file:///tmp", "https://user@host", ORIGIN + "/path",
                  ORIGIN + "?draft", ORIGIN + "#notes", ORIGIN + "\nUser-agent: other"):
        export(value, "bad", ok=False)
        assert not (root / "bad").exists()
    for value in ("", "tide", "//host", "/tide/", "/tide//example", "/../test", "/tide?", "/a#b", "/a%2fb"):
        export(ORIGIN, "bad", value, ok=False)
        assert not (root / "bad").exists()
    for path in INPUTS:
        target = root / path
        original = target.read_bytes()
        target.unlink()
        export(ORIGIN, "bad", ok=False)
        assert not (root / "bad").exists()
        target.write_bytes(original)
    for path, content in (("target/components.wasm", b"invalid"), ("site/styles.css", b"\xff"),
                          ("js/blood-dom.min.js", b"")):
        target = root / path
        original = target.read_bytes()
        target.write_bytes(content)
        export(ORIGIN, "bad", ok=False)
        assert not (root / "bad").exists()
        target.write_bytes(original)
    assert snapshot(root / "dist") == saved and private.read_bytes() == b"PRIVATE-CANARY"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="plasma-static-") as tmp:
        exercise(args.workspace.resolve(), Path(tmp))
    print("Static export passed, including the report, asset graph, SSR and failure cases.")
