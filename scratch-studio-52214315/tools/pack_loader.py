"""Put the three runners (web/media/run-*.png, two drawings each) into index.html as the loading picture.

    python tools/pack_loader.py        # run again after replacing the drawings

They travel inside the page itself, so they are on screen before anything else has loaded.
"""
import base64
import io
import re
from pathlib import Path

from PIL import Image

WEB = Path(__file__).resolve().parent.parent / "web"
CELL = 168


def main():
    sheet = Image.new("RGBA", (CELL * 3, CELL * 2))
    for x, who in enumerate(("rin", "tera", "neko")):
        for y in (0, 1):
            drawing = Image.open(WEB / "media" / f"run-{who}-{y + 1}.png").convert("RGBA")
            sheet.paste(drawing.resize((CELL, CELL), Image.LANCZOS), (x * CELL, y * CELL))
    data = io.BytesIO()
    sheet.save(data, "WEBP", quality=55, alpha_quality=60, method=6)
    page = WEB / "index.html"
    text = page.read_text("utf-8")
    text, found = re.subn(r"--runners: url\([^)]*\)",
                          f"--runners: url(data:image/webp;base64,{base64.b64encode(data.getvalue()).decode()})", text)
    assert found == 1
    page.write_text(text, "utf-8", newline="\n")
    print(len(data.getvalue()), "bytes")


if __name__ == "__main__":
    main()
