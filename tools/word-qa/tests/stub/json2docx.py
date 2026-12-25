"""Stand-in for the engine: a copy, or a damaged one when STUB_DAMAGE is set."""
import os
import shutil
import sys
import zipfile

original, _model, saved = sys.argv[1:4]
damage = os.environ.get("STUB_DAMAGE")
if not damage:
    shutil.copyfile(original, saved)
else:
    with zipfile.ZipFile(original) as source, zipfile.ZipFile(saved, "w", zipfile.ZIP_DEFLATED) as target:
        for name in source.namelist():
            data = source.read(name)
            if name == "word/document.xml":
                if damage == "refuse":  # a table without the cells Word requires
                    data = data.replace(b"<w:body>", b"<w:body><w:tbl><w:tr><w:tc/></w:tr></w:tbl>", 1)
                elif damage == "bold":
                    data = data.replace(b"<w:b/>", b"")
            target.writestr(name, data)
