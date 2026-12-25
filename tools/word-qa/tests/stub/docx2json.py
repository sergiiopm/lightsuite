"""Stand-in for the engine: an empty model."""
import sys
from pathlib import Path

Path(sys.argv[2]).write_text('{"stub": true}', encoding="utf-8")
