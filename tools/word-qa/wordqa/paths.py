from .wordapp import REPO_DIR, TOOL_DIR, WORK_DIR

CORPUS_DIR = REPO_DIR / "tests" / "docx-corpus"
FILES_DIR = CORPUS_DIR / "files"
REFERENCE_DIR = CORPUS_DIR / "reference"
MANIFEST = CORPUS_DIR / "manifest.json"
BASE_TEMPLATE = CORPUS_DIR / "generator" / "base.dotx"
DOCX_CRATE = REPO_DIR / "crates" / "docx"

__all__ = ["TOOL_DIR", "WORK_DIR", "REPO_DIR", "CORPUS_DIR", "FILES_DIR", "REFERENCE_DIR", "MANIFEST", "BASE_TEMPLATE", "DOCX_CRATE"]
