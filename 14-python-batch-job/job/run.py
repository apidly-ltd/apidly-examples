"""The work that runs on the GPU server: one result file per input file. Replace it with your own job.

Usage (on the server, from /workspace/batch): python3 job/run.py inputs outputs
Writes outputs/<name>.json for each inputs/<name>.txt and outputs/summary.json. Uses the GPU through PyTorch when present.
"""
import json
import sys
import time
from pathlib import Path


def gpu_name():
    try:
        import torch  # the pytorch template has it; the job still runs without it

        return torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    except ImportError:
        return None


def main(src, dst):
    src, dst = Path(src), Path(dst)
    dst.mkdir(parents=True, exist_ok=True)
    started = time.time()
    done = []
    for path in sorted(src.glob("*.txt")):
        text = path.read_text(encoding="utf-8")
        result = {"file": path.name, "lines": len(text.splitlines()), "words": len(text.split()), "chars": len(text)}
        (dst / f"{path.stem}.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        done.append(path.name)
    summary = {"files": done, "gpu": gpu_name(), "seconds": round(time.time() - started, 3)}
    (dst / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main(*(sys.argv[1:3] or ["inputs", "outputs"]))
