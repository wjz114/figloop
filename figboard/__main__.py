"""Run with `python -m figboard` or `python path/to/figboard`."""
import sys
from pathlib import Path

if sys.version_info < (3, 9):
    sys.exit("FigLoop needs Python 3.9 or newer; this is " + sys.version.split()[0] + ".")

if __package__ in (None, ""):  # started as `python path/to/figboard`
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from figboard.cli import main

sys.exit(main())
