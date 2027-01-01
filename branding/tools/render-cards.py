"""Renders the README banner and the preview cards from cards/source to PNG via headless Chrome.

Usage: python3 branding/tools/render-cards.py
Each source page is self-contained: edit its text or CSS, then run this script. Needs Pillow and Google Chrome.
"""
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
BRANDING = Path(__file__).resolve().parent.parent

# Source page name -> (width, height, output path in the branding folder).
CARDS = {
    "wendoo-banner": (1200, 300, "wendoo-banner.png"),
    "website-card": (1200, 630, "cards/website-card.png"),
    "ecosim-card": (1200, 630, "cards/ecosim-card.png"),
    "microbit-card": (1200, 630, "cards/microbit-card.png"),
}


def render(name):
    width, height, output = CARDS[name]
    target = BRANDING / output
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        shot = Path(profile) / "shot.png"
        subprocess.run(
            [
                CHROME,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                f"--user-data-dir={profile}/chrome",
                f"--window-size={width},{height}",
                f"--screenshot={shot}",
                (BRANDING / "cards/source" / f"{name}.html").as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=50,
        )
        image = Image.open(shot).convert("RGB")
    if image.size != (width, height):
        raise RuntimeError(f"{name} rendered at {image.size}, expected {(width, height)}")
    image.save(target, optimize=True)
    return output


if __name__ == "__main__":
    with ThreadPoolExecutor(4) as pool:
        for output in pool.map(render, CARDS):
            print(f"wrote {output}")
