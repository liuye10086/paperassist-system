"""In-memory visual and audible versions of a five-digit challenge."""
import base64
import math
import secrets
import wave
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont


def image_url(answer: str) -> str:
    canvas = Image.new("RGB", (196, 64), "#f2f6ff")
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default(size=43)
    for _ in range(10):
        draw.line((0, secrets.randbelow(64), 196, secrets.randbelow(64)), fill="#c1d4e8", width=2)
    for i, digit in enumerate(answer):
        glyph = Image.new("L", (40, 58))
        ImageDraw.Draw(glyph).text((20, 27), digit, font=font, fill=255, anchor="mm")
        glyph = glyph.rotate(secrets.randbelow(29) - 14, resample=Image.Resampling.BICUBIC)
        draw.bitmap((5 + i * 36, 1 + secrets.randbelow(6)), glyph, fill="#163e61")
    for _ in range(140):
        draw.point((secrets.randbelow(196), secrets.randbelow(64)), fill="#7e94af")
    output = BytesIO()
    canvas.save(output, "PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")


def audio_url(answer: str) -> str:
    """Each digit is a group of 1–9 beeps. Pitch changes and pauses mark groups."""
    output = BytesIO()
    rate = 8000
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 1, rate, 0, "NONE", "not compressed"))
        wav.writeframesraw(b"\x80" * 1600)
        for group, digit in enumerate(answer):
            frequency = 490 + 200 * (group % 2) + secrets.randbelow(70)
            tone = bytes(
                128 + round(80 * math.sin(math.tau * frequency * i / rate) * min(1, i / 48, (799 - i) / 48))
                for i in range(800)
            )
            wav.writeframesraw((tone + b"\x80" * 1040) * int(digit))
            wav.writeframesraw(b"\x80" * 4800)
    return "data:audio/wav;base64," + base64.b64encode(output.getvalue()).decode("ascii")
