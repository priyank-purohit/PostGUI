#!/usr/bin/env python3
"""Assemble the PostGUI modernization report into a single PDF.

Reads batches/*.md (markdown + simple front matter), inlines every referenced
image as a data URI, renders one self-contained HTML file, then prints it with
chrome-headless-shell. Never uses Google Chrome.app -- a managed sign-in policy
on this machine makes it hang forever.
"""
import base64
import datetime
import mimetypes
import pathlib
import re
import subprocess
import sys
import tempfile

import markdown

ROOT = pathlib.Path(__file__).resolve().parent
BATCHES = ROOT / "batches"
DEFAULT_OUT = pathlib.Path.home() / "Code" / "Reports" / "PostGUI-Modernization-Report.pdf"

STATUS_ORDER = {"complete": 0, "in progress": 1, "blocked": 2, "planned": 3}


def find_chrome() -> pathlib.Path:
    home = pathlib.Path.home()
    globs = [
        ".cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-mac-arm64/chrome-headless-shell",
        "Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell",
    ]
    for g in globs:
        found = sorted(home.glob(g))
        if found:
            return found[-1]
    raise SystemExit("No chrome-headless-shell found. Run: npx @puppeteer/browsers install chrome-headless-shell@stable")


def parse_fragment(path: pathlib.Path):
    text = path.read_text(encoding="utf-8")
    meta, body = {}, text
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) == 3:
            for line in parts[1].strip().splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    meta[k.strip()] = v.strip()
            body = parts[2]
    return meta, body.strip()


def figures_from_images(html: str) -> str:
    """Give `![caption](src)` on a line of its own the <figure> the older batches write by hand.

    Without one, nothing limits the picture's width, so it runs off the page and its
    caption is only an alt text nobody sees. The caption is hidden from a screen reader
    because the alt text already says it.
    """
    # `nl2br` and a missing blank line can put several in one paragraph.
    image = r'<img alt="[^"]+" src="[^"]+"\s*/?>'

    def repl(m):
        return "".join(
            f'<figure>{tag}<figcaption aria-hidden="true">'
            f'{re.search(r'alt="([^"]+)"', tag).group(1)}</figcaption></figure>'
            for tag in re.findall(image, m.group(0))
        )

    return re.sub(rf"<p>\s*{image}(?:\s*(?:<br\s*/?>)?\s*{image})*\s*</p>", repl, html)


def inline_images(html: str) -> str:
    """Replace src="..." with a data URI so the HTML is fully self-contained."""

    def repl(m):
        src = m.group(1)
        if src.startswith(("data:", "http://", "https://")):
            return m.group(0)
        candidate = (ROOT / src).resolve()
        if not candidate.is_file():
            candidate = pathlib.Path(src).expanduser().resolve()
        if not candidate.is_file():
            sys.stderr.write(f"  ! missing image: {src}\n")
            return 'src="" data-missing="%s"' % src
        mime = mimetypes.guess_type(candidate.name)[0] or "image/png"
        b64 = base64.b64encode(candidate.read_bytes()).decode("ascii")
        return f'src="data:{mime};base64,{b64}"'

    return re.sub(r'src="([^"]+)"', repl, html)


CSS = """
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body {
  font-family: -apple-system, "Helvetica Neue", Arial, sans-serif;
  font-size: 10.5pt; line-height: 1.5; color: #1a1a1a; margin: 0;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
h1, h2, h3, h4 { line-height: 1.25; margin: 0 0 .4em; font-weight: 650; }
h1 { font-size: 22pt; letter-spacing: -.01em; }
h2 { font-size: 14pt; margin-top: 1.4em; }
h3 { font-size: 11.5pt; margin-top: 1.2em; color: #333; }
p, ul, ol { margin: 0 0 .7em; }
li { margin-bottom: .25em; }
code { font-family: "SF Mono", Menlo, monospace; font-size: .88em;
       background: #f2f2f4; padding: .1em .35em; border-radius: 3px; }
pre { background: #f6f6f8; border: 1px solid #e2e2e6; border-left: 3px solid #888;
      border-radius: 4px; padding: .7em .9em; overflow-wrap: anywhere;
      white-space: pre-wrap; font-size: 8.8pt; page-break-inside: avoid; }
pre code { background: none; padding: 0; font-size: inherit; }
table { border-collapse: collapse; width: 100%; margin: .6em 0 1em; font-size: 9.5pt;
        page-break-inside: avoid; }
th, td { border: 1px solid #dcdce0; padding: .42em .6em; text-align: left;
         vertical-align: top; }
th { background: #f4f4f6; font-weight: 650; }
blockquote { margin: .7em 0; padding: .5em .9em; border-left: 3px solid #c9c9cf;
             background: #fafafb; color: #444; }
hr { border: 0; border-top: 1px solid #e0e0e4; margin: 1.4em 0; }

/* --- cover --- */
.cover { height: 247mm; display: flex; flex-direction: column;
         justify-content: center; page-break-after: always; }
.cover .eyebrow { text-transform: uppercase; letter-spacing: .14em;
                  font-size: 8.5pt; color: #777; margin-bottom: 1.4em; }
.cover h1 { font-size: 34pt; margin-bottom: .15em; }
.cover .sub { font-size: 13pt; color: #555; margin-bottom: 2.6em; }
.cover .meta { font-size: 9.5pt; color: #444; border-top: 2px solid #1a1a1a;
               padding-top: 1em; }
.cover .meta div { margin-bottom: .3em; }
.cover .meta b { display: inline-block; min-width: 5.5em; color: #777;
                 font-weight: 500; }

/* --- batch sections --- */
.batch { page-break-before: always; }
.batch-head { border-top: 2px solid #1a1a1a; padding-top: .7em; margin-bottom: 1.1em; }
.batch-head .num { text-transform: uppercase; letter-spacing: .12em;
                   font-size: 8.5pt; color: #777; }
.batch-head h2 { margin: .15em 0 .45em; font-size: 18pt; }
.badge { display: inline-block; font-size: 8pt; font-weight: 650; padding: .2em .6em;
         border-radius: 10px; text-transform: uppercase; letter-spacing: .06em; }
.badge.complete    { background: #d8f0dc; color: #17542a; }
.badge.inprogress  { background: #fdeecb; color: #6b4a05; }
.badge.planned     { background: #ececf0; color: #55555f; }
.badge.blocked     { background: #fadcdc; color: #6d1f1f; }
.facts { font-size: 9pt; color: #555; margin-top: .5em; }
.facts b { color: #777; font-weight: 500; }

figure { margin: 1em 0; page-break-inside: avoid; }
figure img { display: block; width: 100%; max-height: 115mm; object-fit: contain;
             border: 1px solid #d8d8de; border-radius: 4px; background: #fff; }
figcaption { font-size: 8.5pt; color: #666; margin-top: .45em; font-style: italic; }
.no-proof { color: #777; font-style: italic; }
"""


def main() -> int:
    out_pdf = pathlib.Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DEFAULT_OUT
    out_pdf.parent.mkdir(parents=True, exist_ok=True)

    md = markdown.Markdown(extensions=["extra", "sane_lists", "nl2br"])

    fragments = sorted(BATCHES.glob("*.md"))
    if not fragments:
        raise SystemExit(f"No fragments found in {BATCHES}")

    overview_html, rows, sections = "", [], []
    for frag in fragments:
        meta, body = parse_fragment(frag)
        md.reset()
        body_html = figures_from_images(md.convert(body))

        if meta.get("kind") == "overview":
            overview_html = body_html
            continue

        num = meta.get("batch", "?")
        name = meta.get("name", frag.stem)
        status = meta.get("status", "planned").lower()
        badge_cls = status.replace(" ", "")
        phase = meta.get("phase", "")
        commits = meta.get("commits", "")

        facts = []
        if phase:
            facts.append(f"<b>Phase:</b> {phase}")
        if commits:
            facts.append(f"<b>Commits:</b> <code>{commits}</code>")
        facts_html = f'<div class="facts">{" &nbsp;·&nbsp; ".join(facts)}</div>' if facts else ""

        sections.append(
            f'<section class="batch">'
            f'<div class="batch-head"><div class="num">Batch {num}</div>'
            f'<h2>{name}</h2>'
            f'<span class="badge {badge_cls}">{status}</span>'
            f'{facts_html}</div>{body_html}</section>'
        )
        rows.append(
            f"<tr><td>{num}</td><td>{name}</td><td>{phase}</td>"
            f'<td><span class="badge {badge_cls}">{status}</span></td></tr>'
        )

    today = datetime.date.today().isoformat()
    cover = f"""
    <div class="cover">
      <div class="eyebrow">Modernization Programme</div>
      <h1>PostGUI</h1>
      <div class="sub">Batch-by-batch record of work, rationale, and verification</div>
      <div class="meta">
        <div><b>Repository</b> ~/Code/github/PostGUI</div>
        <div><b>Branch</b> modernization</div>
        <div><b>Generated</b> {today}</div>
        <div><b>Scope</b> Create React App 3.4.1 / React 16 / Material-UI v4 &rarr; Vite / React 19 / MUI v9</div>
      </div>
    </div>
    <h1>Programme overview</h1>
    {overview_html}
    <h2>Batch status</h2>
    <table><thead><tr><th style="width:3em">#</th><th>Batch</th><th>Phase</th>
    <th style="width:7em">Status</th></tr></thead><tbody>{''.join(rows)}</tbody></table>
    """

    html = (
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>PostGUI Modernization Report</title><style>{CSS}</style></head>"
        f"<body>{cover}{''.join(sections)}</body></html>"
    )
    html = inline_images(html)

    html_path = ROOT / "report.html"
    html_path.write_text(html, encoding="utf-8")

    chrome = find_chrome()
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run(
            [
                str(chrome),
                f"--user-data-dir={profile}",
                "--no-pdf-header-footer",
                "--virtual-time-budget=8000",
                f"--print-to-pdf={out_pdf}",
                html_path.as_uri(),
            ],
            check=True,
            timeout=180,
            capture_output=True,
        )

    size_kb = out_pdf.stat().st_size / 1024
    print(f"  html  {html_path}")
    print(f"  pdf   {out_pdf}  ({size_kb:.0f} KB, {len(sections)} batches)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
