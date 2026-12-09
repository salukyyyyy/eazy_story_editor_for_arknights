import sys
from pathlib import Path

_WS = Path(__file__).resolve().parent.parent.parent
_PYLIBS = _WS / "tools" / "pylibs"
if _PYLIBS.exists():
    sys.path.insert(0, str(_PYLIBS))

__version__ = "0.1.1"
