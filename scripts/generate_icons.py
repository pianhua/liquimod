"""Regenerate bundle icons from the approved icon.png and icon.ico using Pillow."""

from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "app" / "src-tauri" / "icons"


def main():
    with Image.open(ICONS / "icon.png") as source, Image.open(ICONS / "icon.ico") as ico:
        master = source.convert("RGBA")

        # Preserve the exported ICO frames, including the small-size artwork.
        for size, name in [(32, "32x32.png"), (128, "128x128.png"), (256, "128x128@2x.png")]:
            ico.ico.getimage((size, size)).save(ICONS / name)
        ico.ico.getimage((64, 64)).save(ROOT / "assets" / "ui" / "favicon.png")

        for size in (30, 44, 71, 89, 107, 142, 150, 284, 310):
            master.resize((size, size), Image.Resampling.LANCZOS).save(
                ICONS / f"Square{size}x{size}Logo.png"
            )
        master.resize((50, 50), Image.Resampling.LANCZOS).save(ICONS / "StoreLogo.png")
        master.save(ICONS / "icon.icns")


if __name__ == "__main__":
    main()
