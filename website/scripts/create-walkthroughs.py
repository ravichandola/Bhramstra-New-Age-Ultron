"""Create short opt-in walkthroughs from real extension screenshots (requires Pillow)."""
from pathlib import Path
from PIL import Image

screenshots = Path(__file__).resolve().parent.parent / 'public' / 'screenshots'
sequences = {
    'recording-flow.gif': ['02-ready.png', '03-recording.png', '04-checkpoint.png'],
    'review-flow.gif': ['05-review.png', '07-review-approval.png', '08-manual-suite.png'],
    'audit-flow.gif': ['11-scan-setup.png', '12-scan-results.png'],
    'blocks-flow.gif': ['26-save-block.png', '27-saved-block.png'],
    'data-flow.gif': ['24-optional-step.png', '25-data-rows.png'],
}
for filename, sources in sequences.items():
    frames = []
    for source in sources:
        with Image.open(screenshots / source) as image:
            image = image.convert('RGB')
            image.thumbnail((360, 772))
            frames.append(image.convert('P', palette=Image.Palette.ADAPTIVE, colors=160))
    frames[0].save(screenshots / filename, save_all=True, append_images=frames[1:], duration=1800, loop=0, optimize=True)
