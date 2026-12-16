from __future__ import annotations

import argparse
import hashlib
import json
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path

from . import __version__
from .validator import validate_files


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Static validator for Runtime grant artifacts; never connects to a database.")
    parser.add_argument("--specification", type=Path, required=True)
    parser.add_argument("--grants", type=Path, required=True)
    parser.add_argument("--migration", type=Path, required=True)
    parser.add_argument("--schema-mapping", type=Path, required=True)
    parser.add_argument(
        "--repository-root",
        type=Path,
        required=True,
        help="Absolute repository root used to validate Evidence Registry citations.",
    )
    parser.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args(argv)
    if args.evidence.exists():
        parser.error(f"Evidence output already exists; refusing to overwrite: {args.evidence}")
    started = datetime.now(timezone.utc).isoformat()
    invocation = " ".join(sys.argv if argv is None else ["runtime-grants-validator", *argv])
    result = validate_files(
        args.specification,
        args.grants,
        args.migration,
        args.schema_mapping,
        repository_root=args.repository_root,
        invocation=invocation,
    )
    result.start_time = started
    result.tool_versions["python"] = platform.python_version()
    result.tool_versions["validator"] = __version__
    tool_root = Path(__file__).resolve().parents[2]
    source_files = sorted((tool_root / "src").rglob("*.py")) + [tool_root / "pyproject.toml"]
    result.validator_source_hashes = {
        str(path.relative_to(tool_root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in source_files
        if path.is_file()
    }
    result.evidence_written_to = str(args.evidence.resolve())
    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    args.evidence.write_text(json.dumps(result.to_dict(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(result.to_dict(), indent=2, ensure_ascii=False))
    return result.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
