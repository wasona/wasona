"""Render the four font samples as standalone SVG paths.

Requires fonttools and uharfbuzz. The fonts come from the local Linku font set.
"""

from pathlib import Path
import argparse

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parent.parent
LINES = ("olin li tawa jan ale", "sina ken ala ante e olin")
FONTS = {
    "nasin-nanpa": ("nasin-nanpa.otf", 438, 189),
    "sitelen-seli-kiwen": ("sitelenselikiwenasuki.ttf", 324, 185),
    "pu-mono": ("nasin-sitelen-pu-mono.otf", 371, 181),
    "linja-pona": ("linja-pona.otf", 367, 165),
}


def shape(font, value):
    buffer = hb.Buffer()
    buffer.add_str(value)
    buffer.guess_segment_properties()
    hb.shape(font, buffer)
    return zip(buffer.glyph_infos, buffer.glyph_positions)


def render(source, width, height):
    data = source.read_bytes()
    tt = TTFont(source)
    glyph_set = tt.getGlyphSet()
    font = hb.Font(hb.Face(data))
    upem = tt["head"].unitsPerEm
    font.scale = (upem, upem)

    # A word must be shaped into exactly one visible glyph, not Latin letters.
    for line in LINES:
        for word in line.split():
            glyphs = list(shape(font, word))
            assert len(glyphs) == 1, (source.name, word, len(glyphs))

    rows = []
    bounds = []
    for row, line in enumerate(LINES):
        x = 0
        baseline = row * 1.25 * upem
        paths = []
        for info, pos in shape(font, line):
            name = tt.getGlyphName(info.codepoint)
            glyph = glyph_set[name]
            pen = SVGPathPen(glyph_set)
            glyph.draw(pen)
            d = pen.getCommands()
            if d:
                gx = x + pos.x_offset
                gy = baseline - pos.y_offset
                paths.append((gx, gy, d))
                box_pen = BoundsPen(glyph_set)
                glyph.draw(box_pen)
                if box_pen.bounds:
                    x0, y0, x1, y1 = box_pen.bounds
                    bounds.append((gx + x0, gy - y1, gx + x1, gy - y0))
            x += pos.x_advance
        rows.append(paths)

    x0 = min(b[0] for b in bounds)
    y0 = min(b[1] for b in bounds)
    x1 = max(b[2] for b in bounds)
    y1 = max(b[3] for b in bounds)
    pad = upem * 0.08
    x0 -= pad
    y0 -= pad
    x1 += pad
    y1 += pad
    # Keep the old image proportions, without stretching the font outlines.
    ratio = width / height
    if (x1 - x0) / (y1 - y0) < ratio:
        extra = ((y1 - y0) * ratio - (x1 - x0)) / 2
        x0 -= extra
        x1 += extra
    else:
        extra = ((x1 - x0) / ratio - (y1 - y0)) / 2
        y0 -= extra
        y1 += extra

    result = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="{x0:.2f} {y0:.2f} {x1-x0:.2f} {y1-y0:.2f}" role="img" aria-label="{LINES[0]}; {LINES[1]}" fill="#000">'
    ]
    for paths in rows:
        for x, y, d in paths:
            result.append(f'<path transform="translate({x:.2f} {y:.2f}) scale(1 -1)" d="{d}"/>')
    result.append("</svg>")
    return "\n".join(result) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("font_dir", type=Path, help="directory containing the four Linku fonts")
    args = parser.parse_args()
    out = ROOT / "src/assets/font-examples"
    out.mkdir(parents=True, exist_ok=True)
    for name, (filename, width, height) in FONTS.items():
        output_name = "nasin-sitelen-pu-mono" if name == "pu-mono" else name
        (out / f"{output_name}.svg").write_text(
            render(args.font_dir / filename, width, height)
        )


if __name__ == "__main__":
    main()
