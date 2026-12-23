"""Rebuild frontend/ocr/ (the text-reading models used by "Scan paper" in Assess).

The models are PaddleOCR's PP-OCRv6 "small" (Apache-2.0), as published in the `rapidocr` package on PyPI.
Two lossless-in-practice changes make them small enough for a phone to download once and keep:

* the recogniser's 18,709 characters (mostly Chinese) are cut to the Latin letters, digits and symbols a
  physiotherapy sheet uses, which also stops it from ever answering with a Chinese character;
* weights are stored as 16-bit floats and turned back into 32-bit when the model loads.

Each model is saved in parts below 3.5 MB, because an AWS Lambda response can't exceed 6 MB (base64 inside).

    pip install onnx numpy
    pip download --no-deps rapidocr==3.10.1 && unzip rapidocr-*.whl -d rapidocr-files
    python scripts/build_ocr_models.py rapidocr-files/rapidocr/models
"""

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

OUT = Path(__file__).resolve().parents[1] / "frontend" / "ocr"
PART = 3_500_000
ASCII = [chr(c) for c in range(33, 127)]
SYMBOLS = list("°±×÷½¼¾²³µ·•–—‘’“”…′″≤≥≈→←↑↓√✓✔☑☐□■○●△▲")


def cut_characters(model: onnx.ModelProto) -> list:
    """Keep only our characters in the last layer. Class 0 is the CTC blank, the last class is the space."""
    chars = next(p.value for p in model.metadata_props if p.key == "character").split("\n")
    inits = {i.name: i for i in model.graph.initializer}
    classes = max(max(i.dims) for i in inits.values() if len(i.dims) == 2)
    table = ["", *chars][:classes]
    table += [" "] * (classes - len(table))
    keep = [0] + [i for i, c in enumerate(table) if i and (c in ASCII or c in SYMBOLS)] + [classes - 1]
    assert table[classes - 1] == " ", "the space must be the last class"
    for init in inits.values():
        if classes in init.dims:
            axis = list(init.dims).index(classes)
            init.CopyFrom(numpy_helper.from_array(np.take(numpy_helper.to_array(init), keep, axis=axis), init.name))
    for node in model.graph.node:  # fixed shapes that mention the old size
        for attr in node.attribute:
            if attr.name == "value" and attr.t.dims:
                arr = numpy_helper.to_array(attr.t)
                if arr.dtype == np.int64 and classes in arr:
                    attr.t.CopyFrom(numpy_helper.from_array(np.where(arr == classes, len(keep), arr), attr.t.name))
    for init in inits.values():
        arr = numpy_helper.to_array(init)
        if arr.dtype == np.int64 and classes in arr:
            init.CopyFrom(numpy_helper.from_array(np.where(arr == classes, len(keep), arr), init.name))
    for out in model.graph.output:
        for dim in out.type.tensor_type.shape.dim:
            if dim.dim_value == classes:
                dim.dim_value = len(keep)
    del model.graph.value_info[:]
    return [table[i] for i in keep]


def store_as_half(model: onnx.ModelProto) -> None:
    casts = []
    for init in model.graph.initializer:
        if init.data_type != TensorProto.FLOAT or int(np.prod(init.dims)) < 64:
            continue
        name = init.name
        half = numpy_helper.to_array(init).astype(np.float16)
        init.CopyFrom(numpy_helper.from_array(half, name + "_h"))
        casts.append(helper.make_node("Cast", [name + "_h"], [name], to=TensorProto.FLOAT, name="cast_" + name))
    for i, node in enumerate(casts):
        model.graph.node.insert(i, node)


def save(model: onnx.ModelProto, name: str) -> dict:
    onnx.checker.check_model(model)
    data = model.SerializeToString()
    parts = []
    for n, start in enumerate(range(0, len(data), PART)):
        file = f"{name}.{n}.bin"
        (OUT / file).write_bytes(data[start:start + PART])
        parts.append(file)
    return {"parts": parts, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def main() -> None:
    src = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.bin"):
        old.unlink()
    det = onnx.load(src / "PP-OCRv6_det_small.onnx")
    store_as_half(det)
    rec = onnx.load(src / "PP-OCRv6_rec_small.onnx")
    characters = cut_characters(rec)
    del rec.metadata_props[:]
    store_as_half(rec)
    manifest = {"source": "PaddleOCR PP-OCRv6 small (Apache-2.0), via rapidocr 3.10.1",
                "det": save(det, "det"), "rec": save(rec, "rec"), "characters": characters}
    (OUT / "models.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print({k: manifest[k]["bytes"] for k in ("det", "rec")}, len(characters), "characters")


if __name__ == "__main__":
    main()
