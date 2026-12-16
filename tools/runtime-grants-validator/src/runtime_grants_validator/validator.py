from __future__ import annotations

import hashlib
import json
import platform
import re
import stat
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timezone
from importlib.metadata import version as installed_version
from pathlib import Path
from typing import Any

from pglast import ast, parse_sql
from pglast.parser import ParseError
from pglast.stream import RawStream

from .models import (
    GrantOccurrence,
    MatrixEntry,
    SchemaColumn,
    SchemaTable,
    ValidationIssue,
    ValidationResult,
)

EXPECTED_ENTRY_COUNT = 268
EXPECTED_CATEGORY_COUNTS = {
    "COLUMN_GRANT": 266,
    "TABLE_GRANT": 2,
    "PENDING": 0,
    "INTENTIONALLY_NOT_GRANTED": 0,
}
EXPECTED_GRANTEE = "obk_netops_runtime"
PGLAST_PACKAGE_VERSION = installed_version("pglast")
EXPECTED_TABLE_DELETE = {
    ("active_physical_connection_claims", "DELETE", "TABLE-LEVEL", "APC-D-001"),
    ("interface_vlan_memberships", "DELETE", "TABLE-LEVEL", "IVM-D-001"),
}
MATRIX_START = "## C. Complete permission matrix"
MATRIX_END = "## K. Non-table Runtime Privileges"
EVIDENCE_START = "## D. Evidence and provenance registry"
MATRIX_HEADER = (
    "Table",
    "Privilege",
    "Column",
    "Evidence ID",
    "Exact repository-relative source",
    "Line range",
    "Evidence category",
    "Justification",
    "Disposition",
)
MATRIX_HEADER_NORMALIZED = tuple(value.casefold() for value in MATRIX_HEADER)
INTEGRITY_INPUTS = {"specification", "grants", "migration", "schema_mapping"}
EVIDENCE_HEADER = (
    "Evidence ID",
    "Table",
    "Privilege",
    "Column / scope",
    "Exact SQL operation or query",
    "Exact source path(s)",
    "Exact line range(s)",
    "Evidence category",
    "Actual SQL expression or target use",
    "Applicable PostgreSQL privilege rule",
    "Disposition",
)
EVIDENCE_HEADER_NORMALIZED = tuple(value.casefold() for value in EVIDENCE_HEADER)
SENSITIVE_SOURCE_COMPONENTS = {
    ".aws",
    ".git",
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".ssh",
    "credential",
    "credentials",
    "secret",
    "secrets",
    "token",
    "tokens",
}
SENSITIVE_SOURCE_SUFFIXES = {".key", ".pem", ".p12", ".pfx", ".ppk"}

ISSUE_POLICIES: dict[str, tuple[str, str, bool]] = {
    "MALFORMED_MATRIX_ROW": ("error", "FAIL", True),
    "MATRIX_BOUNDARY_ERROR": ("error", "FAIL", True),
    "MATRIX_COUNT_MISMATCH": ("error", "FAIL", True),
    "MIGRATION_TABLE_COUNT_MISMATCH": ("error", "FAIL", True),
    "UNEXPECTED_PRIVILEGE": ("error", "FAIL", True),
    "DUPLICATE_EVIDENCE_ID": ("error", "FAIL", True),
    "DUPLICATE_FULL_MATRIX_IDENTITY": ("error", "FAIL", True),
    "DUPLICATE_PERMISSION_TUPLE": ("error", "FAIL", True),
    "SECTION_D_MISMATCH": ("error", "FAIL", True),
    "SECTION_D_DUPLICATE_EVIDENCE_ID": ("error", "FAIL", True),
    "REGISTRY_FIELD_MISSING": ("error", "FAIL", True),
    "REGISTRY_FIELD_INVALID": ("error", "FAIL", True),
    "REGISTRY_DISPOSITION_MISMATCH": ("error", "FAIL", True),
    "REGISTRY_SOURCE_ROOT_INVALID": ("error", "BLOCKED", True),
    "UNKNOWN_MATRIX_TABLE": ("error", "FAIL", True),
    "UNKNOWN_MATRIX_COLUMN": ("error", "FAIL", True),
    "UNKNOWN_GRANT_TABLE": ("error", "FAIL", True),
    "UNKNOWN_GRANT_COLUMN": ("error", "FAIL", True),
    "UNEXPECTED_SCHEMA": ("error", "FAIL", True),
    "INVALID_MATRIX_SCOPE": ("error", "FAIL", True),
    "INVALID_TABLE_LEVEL_GRANT": ("error", "FAIL", True),
    "SCHEMA_MAPPING_INCOMPLETE": ("error", "BLOCKED", True),
    "SCHEMA_MAPPING_UNVERIFIED": ("error", "BLOCKED", True),
    "SCHEMA_MAPPING_UNKNOWN_TABLE": ("error", "FAIL", True),
    "DUPLICATE_SCHEMA_MAPPING": ("error", "FAIL", True),
    "SCHEMA_MAPPING_CONFLICT": ("error", "FAIL", True),
    "SCHEMA_MAPPING_HASH_MISMATCH": ("error", "FAIL", True),
    "PARSER_FAILURE": ("error", "BLOCKED", True),
    "UNSUPPORTED_AST_NODE": ("error", "BLOCKED", True),
    "UNSUPPORTED_EXECUTABLE_SQL": ("error", "BLOCKED", True),
    "UNSUPPORTED_GRANT_SYNTAX": ("error", "BLOCKED", True),
    "SQL_PARSE_ERROR": ("error", "FAIL", True),
    "UNEXPECTED_GRANTEE": ("error", "FAIL", True),
    "UNEXPECTED_SCHEMA": ("error", "FAIL", True),
    "UNEXPECTED_PRIVILEGE": ("error", "FAIL", True),
    "UNEXPECTED_PREREQUISITE_GRANT": ("error", "FAIL", True),
    "MISSING_PREREQUISITE_GRANT": ("error", "FAIL", True),
    "DUPLICATE_PREREQUISITE_GRANT": ("error", "FAIL", True),
    "MISSING_GRANT": ("error", "FAIL", True),
    "MULTIPLE_GRANTS": ("error", "FAIL", True),
    "EXTRA_GRANT": ("error", "FAIL", True),
    "DUPLICATE_GRANT_OCCURRENCE": ("error", "FAIL", True),
    "WRONG_SCHEMA": ("error", "FAIL", True),
    "WRONG_TABLE": ("error", "FAIL", True),
    "WRONG_PRIVILEGE": ("error", "FAIL", True),
    "WRONG_SCOPE": ("error", "FAIL", True),
    "UNEXPECTED_REVOKE": ("error", "FAIL", True),
    "DYNAMIC_CONNECT_GRANT": ("error", "FAIL", True),
    "DYNAMIC_SQL_UNVERIFIED": ("error", "BLOCKED", True),
    "EXECUTABLE_PLACEHOLDER": ("error", "FAIL", True),
    "LEXICAL_UNBALANCED_SYNTAX": ("error", "FAIL", True),
    "INPUT_MUTATED_DURING_RUN": ("error", "BLOCKED", True),
    "INPUT_INTEGRITY_UNVERIFIED": ("error", "BLOCKED", True),
    "INPUT_LOAD_ERROR": ("error", "BLOCKED", True),
    "INPUT_DECODE_ERROR": ("error", "BLOCKED", True),
    "OCCURRENCE_REUSED": ("error", "FAIL", True),
    "VERDICT_COVERAGE_GAP": ("error", "FAIL", True),
    "MISSING_REQUIRED_CHECK": ("error", "BLOCKED", True),
    "STATIC_FINDING": ("warning", "PASS WITH FINDINGS", False),
}

REQUIRED_CHECKS = (
    "matrix_parse",
    "section_d_crosscheck",
    "registry_sources",
    "migration_parse",
    "schema_mapping",
    "grant_parse",
    "prerequisite_check",
    "reconciliation",
    "static_safety",
    "input_integrity",
)


@dataclass
class _IssueCollector:
    issues: list[ValidationIssue]

    def add(
        self,
        code: str,
        message: str,
        *,
        source_path: str | None = None,
        source_line: int | None = None,
        subject_identity: str | None = None,
        evidence: dict[str, Any] | None = None,
    ) -> None:
        policy = ISSUE_POLICIES.get(code)
        if policy is None:
            code = "VERDICT_COVERAGE_GAP"
            policy = ISSUE_POLICIES[code]
            message = f"Unclassified issue code was produced: {message}"
        severity, status, blocking = policy
        issue_id = hashlib.sha256(
            json.dumps(
                [code, source_path, source_line, subject_identity, message],
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()[:16]
        self.issues.append(
            ValidationIssue(
                issue_id=issue_id,
                code=code,
                severity=severity,
                message=message,
                source_path=source_path,
                source_line=source_line,
                subject_identity=subject_identity,
                evidence=evidence or {},
                blocking=blocking,
                status=status,
            )
        )


def _enum_name(value: Any) -> str:
    return getattr(value, "name", str(value))


def _offset_line(text: str, offset: int | None) -> int:
    if offset is None or offset < 0:
        return 1
    return text.count("\n", 0, offset) + 1


def _line_for_node(text: str, node: Any) -> int:
    return _offset_line(text, getattr(node, "location", None))


def _source_statement(text: str, raw_stmt: Any) -> tuple[str, int, int]:
    start = max(0, int(raw_stmt.stmt_location or 0))
    length = int(raw_stmt.stmt_len or 0)
    end = len(text) if length == 0 else min(len(text), start + length)
    raw = text[start:end].strip()
    start_line = _offset_line(text, start)
    end_line = _offset_line(text, max(start, end - 1))
    return raw, start_line, end_line


def _markdown_cells(line: str) -> list[str]:
    trimmed = line.strip()
    if not (trimmed.startswith("|") and trimmed.endswith("|")):
        return []
    return [cell.strip() for cell in trimmed[1:-1].split("|")]


def _pipe_row_parts(line: str) -> tuple[list[str], bool, bool]:
    trimmed = line.strip()
    has_leading_pipe = trimmed.startswith("|")
    has_trailing_pipe = trimmed.endswith("|")
    if "|" not in trimmed:
        return [], has_leading_pipe, has_trailing_pipe
    parts = trimmed.split("|")
    if has_leading_pipe:
        parts.pop(0)
    if has_trailing_pipe:
        parts.pop()
    return [part.strip() for part in parts], has_leading_pipe, has_trailing_pipe


def _is_alignment_cell(cell: str) -> bool:
    return bool(re.fullmatch(r":?-{3,}:?", cell.replace(" ", "")))


def _is_separator_candidate(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r"[:\- ]*", cell) for cell in cells) and any("-" in cell for cell in cells)


def _is_matrix_row_candidate(
    line: str,
    cells: list[str],
    known_tables: set[str],
    known_evidence_ids: set[str],
) -> bool:
    if line.count("|") >= len(MATRIX_HEADER) - 2:
        return True
    if any(cell.strip().strip("`") in known_tables for cell in cells):
        return True
    if any(cell.strip().strip("`") in known_evidence_ids for cell in cells):
        return True
    if any(re.search(r"\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b", cell, re.IGNORECASE) for cell in cells):
        return True
    return (
        len(cells) >= 2
        and bool(re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", cells[0]))
        and cells[1].upper() in {"SELECT", "INSERT", "UPDATE", "DELETE"}
    )


def _header_key(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().strip("`").casefold())


def _markdown_headings(text: str, expected_headings: set[str]) -> dict[str, list[tuple[int, int]]]:
    found = {heading: [] for heading in expected_headings}
    offset = 0
    fence_char = ""
    fence_length = 0
    for line_number, line in enumerate(text.splitlines(keepends=True), start=1):
        content = line.rstrip("\r\n")
        fence = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", content)
        if fence_char:
            if fence and fence.group(1)[0] == fence_char and len(fence.group(1)) >= fence_length and not fence.group(2).strip():
                fence_char = ""
                fence_length = 0
        elif fence:
            fence_char = fence.group(1)[0]
            fence_length = len(fence.group(1))
        elif content in found:
            found[content].append((offset, line_number))
        offset += len(line)
    return found


def _markdown_lines_outside_fences(text: str, base_offset: int = 0):
    offset = 0
    fence_char = ""
    fence_length = 0
    for line_number, line in enumerate(text.splitlines(keepends=True), start=1):
        content = line.rstrip("\r\n")
        fence = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", content)
        inside_fence = bool(fence_char)
        if fence_char:
            if fence and fence.group(1)[0] == fence_char and len(fence.group(1)) >= fence_length and not fence.group(2).strip():
                fence_char = ""
                fence_length = 0
        elif fence:
            fence_char = fence.group(1)[0]
            fence_length = len(fence.group(1))
            inside_fence = True
        if not inside_fence:
            yield base_offset + offset, line_number, content
        offset += len(line)


def parse_matrix(
    specification: str,
    source_path: str,
    collector: _IssueCollector,
) -> list[MatrixEntry]:
    headings = _markdown_headings(specification, {MATRIX_START, MATRIX_END})
    starts = headings[MATRIX_START]
    ends = headings[MATRIX_END]
    if len(starts) != 1 or len(ends) != 1 or starts[0][0] >= ends[0][0]:
        collector.add(
            "MATRIX_BOUNDARY_ERROR",
            "Section C and Section K must each occur exactly once as standalone headings, with C before K.",
            source_path=source_path,
            evidence={"section_c_count": len(starts), "section_k_count": len(ends)},
        )
        return []
    start = starts[0][0]
    end = ends[0][0]
    section = specification[start + len(MATRIX_START) : end]
    entries: list[MatrixEntry] = []
    in_matrix_table = False
    in_unrelated_table = False
    awaiting_matrix_separator = False
    saw_header = False
    known_tables: set[str] = set()
    known_evidence_ids: set[str] = set()
    for _, relative_line, raw_line in _markdown_lines_outside_fences(section, start + len(MATRIX_START)):
        line_number = specification.count("\n", 0, start + len(MATRIX_START)) + relative_line
        stripped = raw_line.strip()
        if not stripped:
            if in_matrix_table and awaiting_matrix_separator:
                collector.add(
                    "MATRIX_BOUNDARY_ERROR",
                    "Approved matrix header is not followed by a Markdown table separator.",
                    source_path=source_path,
                    source_line=line_number,
                )
                awaiting_matrix_separator = False
            in_matrix_table = False
            in_unrelated_table = False
            continue

        cells, has_leading_pipe, has_trailing_pipe = _pipe_row_parts(raw_line)
        if not has_leading_pipe:
            if in_matrix_table and awaiting_matrix_separator:
                collector.add(
                    "MATRIX_BOUNDARY_ERROR",
                    "Approved matrix header must be followed by an exactly nine-cell Markdown alignment separator.",
                    source_path=source_path,
                    source_line=line_number,
                    evidence={"raw_row": raw_line, "cell_count": len(cells)},
                )
                awaiting_matrix_separator = False
            elif saw_header and _is_matrix_row_candidate(raw_line, cells, known_tables, known_evidence_ids):
                collector.add(
                    "MALFORMED_MATRIX_ROW",
                    "Matrix-like row is missing its leading outer pipe or appears after the matrix table ended.",
                    source_path=source_path,
                    source_line=line_number,
                    evidence={"raw_row": raw_line, "cell_count": len(cells)},
                )
            in_matrix_table = False
            in_unrelated_table = False
            continue

        normalized = tuple(_header_key(cell) for cell in cells)
        if has_leading_pipe and has_trailing_pipe and tuple(cells) == MATRIX_HEADER:
            in_matrix_table = True
            in_unrelated_table = False
            awaiting_matrix_separator = True
            saw_header = True
            continue
        normalized_set = set(normalized)
        if len(normalized_set.intersection(MATRIX_HEADER_NORMALIZED[:4])) >= 2:
            if in_matrix_table or not in_unrelated_table:
                collector.add(
                    "MATRIX_BOUNDARY_ERROR",
                    "Matrix-like table header does not exactly match the complete approved Section C header.",
                    source_path=source_path,
                    source_line=line_number,
                    evidence={"header": list(normalized), "expected": list(MATRIX_HEADER)},
                )
            in_matrix_table = False
            in_unrelated_table = True
            continue

        separator_candidate = _is_separator_candidate(cells)
        valid_separator = (
            has_leading_pipe
            and has_trailing_pipe
            and len(cells) == len(MATRIX_HEADER)
            and all(_is_alignment_cell(cell) for cell in cells)
        )
        if awaiting_matrix_separator:
            if valid_separator:
                awaiting_matrix_separator = False
                continue
            collector.add(
                "MATRIX_BOUNDARY_ERROR",
                "Approved matrix header must be followed by an exactly nine-cell Markdown alignment separator.",
                source_path=source_path,
                source_line=line_number,
                evidence={"raw_row": raw_line, "cell_count": len(cells)},
            )
            awaiting_matrix_separator = False
            if separator_candidate or _is_matrix_row_candidate(
                raw_line,
                cells,
                known_tables,
                known_evidence_ids,
            ):
                if not separator_candidate:
                    collector.add(
                        "MALFORMED_MATRIX_ROW",
                        "Matrix-like row appears where the required separator is missing or malformed.",
                        source_path=source_path,
                        source_line=line_number,
                        evidence={"raw_row": raw_line, "cell_count": len(cells)},
                    )
                continue

        if separator_candidate:
            if in_matrix_table:
                collector.add(
                    "MATRIX_BOUNDARY_ERROR",
                    "Unexpected or malformed alignment separator in the permission matrix.",
                    source_path=source_path,
                    source_line=line_number,
                    evidence={"raw_row": raw_line, "cell_count": len(cells)},
                )
            continue

        if not in_matrix_table:
            if saw_header and _is_matrix_row_candidate(raw_line, cells, known_tables, known_evidence_ids):
                collector.add(
                    "MALFORMED_MATRIX_ROW",
                    "Matrix-like row appears outside the active permission table before Section K.",
                    source_path=source_path,
                    source_line=line_number,
                    evidence={"raw_row": raw_line, "cell_count": len(cells)},
                )
            continue
        if len(cells) != len(MATRIX_HEADER) or not has_leading_pipe or not has_trailing_pipe:
            collector.add(
                "MALFORMED_MATRIX_ROW",
                "Matrix row must use both outer pipes and contain exactly the nine approved table fields.",
                source_path=source_path,
                source_line=line_number,
                evidence={"raw_row": raw_line, "cell_count": len(cells)},
            )
            continue
        table, privilege, scope, evidence_id = (cell.strip().strip("`") for cell in cells[:4])
        if not all((table, privilege, scope, evidence_id)):
            collector.add(
                "MALFORMED_MATRIX_ROW",
                "Matrix identity fields must be nonempty.",
                source_path=source_path,
                source_line=line_number,
                subject_identity="|".join((table, privilege, scope, evidence_id)),
                evidence={"raw_row": raw_line},
            )
            continue
        if privilege.upper() not in {"SELECT", "INSERT", "UPDATE", "DELETE"}:
            collector.add(
                "UNEXPECTED_PRIVILEGE",
                f"Privilege {privilege!r} is not permitted in the approved matrix.",
                source_path=source_path,
                source_line=line_number,
                subject_identity=f"{table}|{privilege}|{scope}|{evidence_id}",
            )
        disposition = cells[-1].strip().upper()
        entries.append(
            MatrixEntry(
                evidence_id=evidence_id,
                table=table,
                privilege=privilege.upper(),
                scope=scope,
                classification="UNCLASSIFIED",
                disposition=disposition,
                source_path=source_path,
                source_line=line_number,
                raw_row=raw_line,
            )
        )
        known_tables.add(table)
        known_evidence_ids.add(evidence_id)
    if not saw_header:
        collector.add("MATRIX_BOUNDARY_ERROR", "No approved matrix table header was found.", source_path=source_path)
    if len(entries) != EXPECTED_ENTRY_COUNT:
        collector.add(
            "MATRIX_COUNT_MISMATCH",
            f"Parsed {len(entries)} matrix entries; expected exactly {EXPECTED_ENTRY_COUNT}.",
            source_path=source_path,
            evidence={"parsed": len(entries), "expected": EXPECTED_ENTRY_COUNT},
        )
    _check_matrix_duplicates(entries, collector)
    return entries


def _check_matrix_duplicates(entries: list[MatrixEntry], collector: _IssueCollector) -> None:
    evidence_groups: dict[str, list[MatrixEntry]] = defaultdict(list)
    full_groups: dict[tuple[str, str, str, str], list[MatrixEntry]] = defaultdict(list)
    permission_groups: dict[tuple[str, str, str], list[MatrixEntry]] = defaultdict(list)
    for entry in entries:
        evidence_groups[entry.evidence_id].append(entry)
        full_groups[entry.full_identity].append(entry)
        permission_groups[entry.permission_identity].append(entry)
    for evidence_id, group in evidence_groups.items():
        if len(group) > 1:
            collector.add(
                "DUPLICATE_EVIDENCE_ID",
                f"Evidence ID {evidence_id!r} occurs {len(group)} times.",
                source_path=group[0].source_path,
                source_line=group[0].source_line,
                subject_identity=evidence_id,
                evidence={"lines": [item.source_line for item in group]},
            )
    for identity, group in full_groups.items():
        if len(group) > 1:
            collector.add(
                "DUPLICATE_FULL_MATRIX_IDENTITY",
                f"Full matrix identity occurs {len(group)} times.",
                source_path=group[0].source_path,
                source_line=group[0].source_line,
                subject_identity="|".join(identity),
                evidence={"lines": [item.source_line for item in group]},
            )
    for identity, group in permission_groups.items():
        if len(group) > 1:
            collector.add(
                "DUPLICATE_PERMISSION_TUPLE",
                f"Permission tuple occurs {len(group)} times and is ambiguous.",
                source_path=group[0].source_path,
                source_line=group[0].source_line,
                subject_identity="|".join(identity),
                evidence={"evidence_ids": [item.evidence_id for item in group]},
            )


def parse_section_d(specification: str, source_path: str, collector: _IssueCollector) -> dict[str, tuple[str, ...]]:
    headings = _markdown_headings(specification, {EVIDENCE_START})
    section_d_headings = headings[EVIDENCE_START]
    if len(section_d_headings) != 1:
        collector.add(
            "SECTION_D_MISMATCH",
            "Section D evidence registry must occur exactly once as a standalone heading.",
            source_path=source_path,
            evidence={"section_d_count": len(section_d_headings)},
        )
        return {}
    start = section_d_headings[0][0]
    content_start = start + len(EVIDENCE_START)
    end = len(specification)
    for line_offset, _, line in _markdown_lines_outside_fences(specification[content_start:], content_start):
        if re.match(r"^##\s+", line):
            end = line_offset
            break
    section = specification[start:end]
    expected_header = list(EVIDENCE_HEADER_NORMALIZED)
    registry: dict[str, tuple[str, str, str]] = {}
    in_registry = False
    header_width = 0
    separator_seen = False
    for _, relative_line, raw_line in _markdown_lines_outside_fences(section, start):
        line_number = specification.count("\n", 0, start) + relative_line
        cells = _markdown_cells(raw_line)
        if not in_registry:
            if cells and [_header_key(cell) for cell in cells[:4]] == expected_header[:4]:
                if tuple(_header_key(cell) for cell in cells) != tuple(expected_header):
                    collector.add(
                        "SECTION_D_MISMATCH",
                        "Evidence Registry header must contain the exact approved eleven columns.",
                        source_path=source_path,
                        source_line=line_number,
                    )
                    return {}
                in_registry = True
                header_width = len(cells)
            continue
        if not raw_line.strip():
            break
        if not cells:
            if "|" in raw_line:
                collector.add("SECTION_D_MISMATCH", "Malformed Section D registry row.", source_path=source_path, source_line=line_number)
                continue
            break
        if all(re.fullmatch(r":?-{3,}:?", cell.replace(" ", "")) for cell in cells):
            if separator_seen or len(cells) != header_width:
                collector.add("SECTION_D_MISMATCH", "Malformed Section D registry separator.", source_path=source_path, source_line=line_number)
            else:
                separator_seen = True
            continue
        if not separator_seen or len(cells) != header_width or len(cells) != len(EVIDENCE_HEADER):
            collector.add("SECTION_D_MISMATCH", "Malformed Section D registry row.", source_path=source_path, source_line=line_number)
            continue
        values = tuple(cell.strip() for cell in cells)
        evidence_id, table, privilege, scope = (cell.strip("`") for cell in values[:4])
        for field_name, value in zip(EVIDENCE_HEADER, values):
            if not any(character.isalnum() for character in value):
                collector.add(
                    "REGISTRY_FIELD_MISSING",
                    f"Evidence Registry field {field_name!r} must not be blank.",
                    source_path=source_path,
                    source_line=line_number,
                    subject_identity=evidence_id or None,
                )
        if not evidence_id or evidence_id in registry:
            collector.add(
                "SECTION_D_DUPLICATE_EVIDENCE_ID",
                f"Section D Evidence ID {evidence_id!r} is empty or duplicated.",
                source_path=source_path,
                source_line=line_number,
                subject_identity=evidence_id,
            )
            continue
        registry[evidence_id] = (
            table,
            privilege.upper(),
            scope,
            *values[4:10],
            values[10].upper(),
        )
    return registry


def _is_link_or_junction(path: Path) -> bool:
    metadata = path.lstat()
    if stat.S_ISLNK(metadata.st_mode):
        return True
    reparse_attribute = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    if getattr(metadata, "st_file_attributes", 0) & reparse_attribute:
        return True
    if getattr(metadata, "st_reparse_tag", 0):
        return True
    is_junction = getattr(path, "is_junction", None)
    return bool(is_junction and is_junction())


def _canonical_repository_root(
    repository_root: Path,
    source_path: str,
    collector: _IssueCollector,
) -> Path | None:
    if not isinstance(repository_root, Path) or not repository_root.is_absolute():
        collector.add(
            "REGISTRY_SOURCE_ROOT_INVALID",
            "An explicit absolute repository root is required for Registry source validation.",
            source_path=source_path,
        )
        return None
    try:
        root = repository_root.resolve(strict=True)
        if not root.is_dir():
            raise OSError("repository root is not a directory")
    except (OSError, RuntimeError, ValueError):
        collector.add(
            "REGISTRY_SOURCE_ROOT_INVALID",
            "The explicit repository root could not be safely canonicalized as a directory.",
            source_path=source_path,
        )
        return None
    return root


def _source_path_parts(raw_path: str) -> tuple[str, ...] | None:
    if not raw_path or "\x00" in raw_path or "\\" in raw_path or ":" in raw_path:
        return None
    if raw_path.startswith("/") or raw_path.endswith("/"):
        return None
    parts = tuple(raw_path.split("/"))
    if any(part in {"", ".", ".."} for part in parts):
        return None
    if Path(raw_path).is_absolute():
        return None
    for part in parts:
        folded = part.casefold()
        if folded in SENSITIVE_SOURCE_COMPONENTS or folded.startswith(".env"):
            return None
        if Path(part).suffix.casefold() in SENSITIVE_SOURCE_SUFFIXES:
            return None
        if re.search(r"(?:credential|secret|token)", Path(part).stem, re.IGNORECASE):
            return None
    return parts


def _parse_line_ranges(raw_ranges: str) -> tuple[tuple[int, int], ...] | None:
    if not raw_ranges:
        return None
    parsed = []
    for raw_range in raw_ranges.split(","):
        match = re.fullmatch(r"\s*([1-9]\d*)(?:\s*-\s*([1-9]\d*))?\s*", raw_range)
        if match is None:
            return None
        start = int(match.group(1))
        end = int(match.group(2) or start)
        if start > end:
            return None
        parsed.append((start, end))
    return tuple(parsed)


def _validate_registry_source_citations(
    registry: dict[str, tuple[str, ...]],
    repository_root: Path | None,
    source_path: str,
    collector: _IssueCollector,
) -> None:
    if repository_root is None:
        return
    line_count_cache: dict[Path, int] = {}
    for evidence_id, record in registry.items():
        raw_paths, raw_range_groups = record[4], record[5]
        source_paths = [item.strip() for item in raw_paths.split(";")]
        range_groups = [item.strip() for item in raw_range_groups.split(";")]
        if (
            not source_paths
            or any(not item for item in source_paths)
            or not range_groups
            or any(not item for item in range_groups)
            or len(source_paths) != len(range_groups)
        ):
            collector.add(
                "REGISTRY_FIELD_INVALID",
                "Evidence Registry source paths and line-range groups must be nonempty and paired.",
                source_path=source_path,
                subject_identity=evidence_id,
            )
            continue
        for cited_path, raw_ranges in zip(source_paths, range_groups):
            parts = _source_path_parts(cited_path)
            if parts is None:
                collector.add(
                    "REGISTRY_FIELD_INVALID",
                    "Evidence Registry source path is unsafe or is not a repository-relative path.",
                    source_path=source_path,
                    subject_identity=evidence_id,
                )
                continue
            line_ranges = _parse_line_ranges(raw_ranges)
            if line_ranges is None:
                collector.add(
                    "REGISTRY_FIELD_INVALID",
                    "Evidence Registry line range has invalid syntax or ordering.",
                    source_path=source_path,
                    subject_identity=evidence_id,
                )
                continue
            candidate = repository_root.joinpath(*parts)
            current = repository_root
            unsafe_link = False
            try:
                for part in parts:
                    current = current / part
                    if _is_link_or_junction(current):
                        unsafe_link = True
                        break
                if unsafe_link:
                    raise ValueError("source path contains a symbolic link, junction, or reparse point")
                resolved = candidate.resolve(strict=True)
                resolved.relative_to(repository_root)
                if not resolved.is_file():
                    raise ValueError("source path is not a regular file")
                if resolved not in line_count_cache:
                    with resolved.open("r", encoding="utf-8-sig", newline=None) as source_file:
                        line_count_cache[resolved] = sum(1 for _ in source_file)
                line_count = line_count_cache[resolved]
            except (OSError, RuntimeError, ValueError):
                collector.add(
                    "REGISTRY_FIELD_INVALID",
                    "Evidence Registry source path does not resolve to a safe file within the repository root.",
                    source_path=source_path,
                    subject_identity=evidence_id,
                )
                continue
            if any(end > line_count for _, end in line_ranges):
                collector.add(
                    "REGISTRY_FIELD_INVALID",
                    "Evidence Registry line range exceeds the cited file's line count.",
                    source_path=source_path,
                    subject_identity=evidence_id,
                )


def crosscheck_section_d(
    entries: list[MatrixEntry],
    registry: dict[str, tuple[str, ...]],
    source_path: str,
    collector: _IssueCollector,
) -> None:
    matrix_by_id: dict[str, list[MatrixEntry]] = defaultdict(list)
    for entry in entries:
        matrix_by_id[entry.evidence_id].append(entry)
    for evidence_id, group in matrix_by_id.items():
        if len(group) != 1:
            continue
        entry = group[0]
        registry_entry = registry.get(evidence_id)
        if registry_entry is None or registry_entry[:3] != (entry.table, entry.privilege, entry.scope):
            collector.add(
                "SECTION_D_MISMATCH",
                f"Section D is missing or disagrees with matrix Evidence ID {evidence_id!r}.",
                source_path=source_path,
                source_line=entry.source_line,
                subject_identity=evidence_id,
                evidence={"matrix": [entry.table, entry.privilege, entry.scope], "registry": registry_entry[:3] if registry_entry else None},
            )
        elif registry_entry[9] != entry.disposition:
            collector.add(
                "REGISTRY_DISPOSITION_MISMATCH",
                f"Evidence Registry Disposition for {evidence_id!r} does not match the approved Permission Matrix.",
                source_path=source_path,
                source_line=entry.source_line,
                subject_identity=evidence_id,
                evidence={"matrix_disposition": entry.disposition, "registry_disposition": registry_entry[9]},
            )
    for evidence_id in registry.keys() - matrix_by_id.keys():
        collector.add(
            "SECTION_D_MISMATCH",
            f"Section D contains Evidence ID {evidence_id!r} absent from Section C.",
            source_path=source_path,
            subject_identity=evidence_id,
        )


def parse_migration(
    migration_sql: str,
    source_path: str,
    collector: _IssueCollector,
) -> list[SchemaTable]:
    try:
        statements = parse_sql(migration_sql)
    except ParseError as error:
        collector.add("SQL_PARSE_ERROR", f"Migration SQL parse failed: {error}", source_path=source_path)
        return []
    except Exception as error:
        collector.add("PARSER_FAILURE", f"pglast failed to parse migration input: {error}", source_path=source_path)
        return []
    tables: list[SchemaTable] = []
    for raw_stmt in statements:
        node = raw_stmt.stmt
        if not isinstance(node, ast.CreateStmt):
            continue
        relation = node.relation
        schema_name = relation.schemaname or "UNQUALIFIED"
        columns: list[SchemaColumn] = []
        for element in node.tableElts or ():
            if not isinstance(element, ast.ColumnDef):
                continue
            if not element.colname or element.typeName is None:
                collector.add(
                    "UNSUPPORTED_AST_NODE",
                    "Column definition is missing a confident name or type.",
                    source_path=source_path,
                    source_line=_line_for_node(migration_sql, element),
                    subject_identity=getattr(element, "colname", None),
                )
                continue
            columns.append(
                SchemaColumn(
                    name=element.colname,
                    type_sql=RawStream()(element.typeName),
                    source_path=source_path,
                    source_line=_line_for_node(migration_sql, element),
                    quoted_name=False,
                )
            )
        tables.append(
            SchemaTable(
                name=relation.relname,
                schema_identity=schema_name,
                source_path=source_path,
                source_line=_line_for_node(migration_sql, relation),
                columns=tuple(columns),
            )
        )
    if not tables:
        collector.add("UNSUPPORTED_AST_NODE", "Migration contains no extractable CREATE TABLE definitions.", source_path=source_path)
    if tables and len(tables) != 19:
        collector.add(
            "MIGRATION_TABLE_COUNT_MISMATCH",
            f"Parsed {len(tables)} migration tables; expected exactly 19.",
            source_path=source_path,
            evidence={"parsed": len(tables), "expected": 19},
        )
    table_groups: dict[str, list[SchemaTable]] = defaultdict(list)
    for table in tables:
        table_groups[table.name].append(table)
        col_groups = Counter(column.name for column in table.columns)
        for col, count in col_groups.items():
            if count > 1:
                collector.add(
                    "UNSUPPORTED_AST_NODE",
                    f"Duplicate column definition {table.name}.{col}.",
                    source_path=source_path,
                    source_line=table.source_line,
                    subject_identity=f"{table.name}.{col}",
                )
    for name, group in table_groups.items():
        if len(group) > 1:
            collector.add(
                "UNSUPPORTED_AST_NODE",
                f"Duplicate table definition {name!r}.",
                source_path=source_path,
                source_line=group[0].source_line,
                subject_identity=name,
            )
    return tables


def _canonical_mapping_hash(mapping: dict[str, Any]) -> str:
    payload = {key: value for key, value in mapping.items() if key != "mapping_hash"}
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def validate_schema_mapping(
    mapping: dict[str, Any] | None,
    tables: list[SchemaTable],
    collector: _IssueCollector,
) -> dict[str, str]:
    if not tables:
        return {}
    if not isinstance(mapping, dict):
        collector.add("SCHEMA_MAPPING_UNVERIFIED", "No separately supplied schema mapping was provided.")
        return {}
    approval = mapping.get("approval")
    provenance_ok = isinstance(approval, dict) and (
        approval.get("authority") == "Project Owner"
        and approval.get("status") == "APPROVED"
        and bool(approval.get("reference"))
        and bool(approval.get("approver_identity"))
        and bool(approval.get("approval_date"))
        and bool(mapping.get("mapping_revision"))
    )
    if provenance_ok:
        try:
            date.fromisoformat(str(approval["approval_date"]))
        except ValueError:
            provenance_ok = False
    if not provenance_ok:
        collector.add(
            "SCHEMA_MAPPING_UNVERIFIED",
            "Schema mapping lacks complete, declared Project Owner approval provenance.",
        )
    actual_hash = _canonical_mapping_hash(mapping)
    if mapping.get("mapping_hash") != actual_hash:
        collector.add(
            "SCHEMA_MAPPING_HASH_MISMATCH",
            "Declared mapping hash does not match canonical mapping content.",
            evidence={"declared": mapping.get("mapping_hash"), "computed": actual_hash},
        )
    raw_records = mapping.get("tables")
    if not isinstance(raw_records, list):
        collector.add("SCHEMA_MAPPING_INCOMPLETE", "Schema mapping tables must be an array.")
        return {}
    expected_names = [table.name for table in tables]
    records_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in raw_records:
        if isinstance(record, dict) and isinstance(record.get("table"), str) and isinstance(record.get("schema"), str):
            if not record["table"] or not record["schema"]:
                collector.add("SCHEMA_MAPPING_INCOMPLETE", "Mapping table and schema names must be nonempty.")
            else:
                records_by_name[record["table"]].append(record)
        else:
            collector.add("SCHEMA_MAPPING_INCOMPLETE", "Mapping contains a malformed table mapping record.")
    mapping_out: dict[str, str] = {}
    for name in expected_names:
        matches = records_by_name.get(name, [])
        if not matches:
            collector.add("SCHEMA_MAPPING_INCOMPLETE", f"Migration table {name!r} has no mapping.", subject_identity=name)
            continue
        if len(matches) > 1:
            schemas = sorted({entry["schema"] for entry in matches})
            collector.add(
                "DUPLICATE_SCHEMA_MAPPING",
                f"Migration table {name!r} has {len(matches)} mapping records.",
                subject_identity=name,
                evidence={"schemas": schemas},
            )
            if len(schemas) > 1:
                collector.add(
                    "SCHEMA_MAPPING_CONFLICT",
                    f"Migration table {name!r} maps to conflicting schemas.",
                    subject_identity=name,
                    evidence={"schemas": schemas},
                )
            continue
        mapping_out[name] = matches[0]["schema"]
    for name in records_by_name.keys() - set(expected_names):
        collector.add(
            "SCHEMA_MAPPING_UNKNOWN_TABLE",
            f"Schema mapping contains unknown table {name!r}.",
            subject_identity=name,
        )
    return mapping_out


def classify_matrix(
    entries: list[MatrixEntry],
    tables: list[SchemaTable],
    schema_mapping: dict[str, str],
    collector: _IssueCollector,
) -> list[MatrixEntry]:
    if not tables:
        return [
            MatrixEntry(
                evidence_id=entry.evidence_id,
                table=entry.table,
                privilege=entry.privilege,
                scope=entry.scope,
                classification="PENDING",
                disposition=entry.disposition,
                source_path=entry.source_path,
                source_line=entry.source_line,
                raw_row=entry.raw_row,
            )
            for entry in entries
        ]
    table_lookup = {table.name: table for table in tables}
    classified: list[MatrixEntry] = []
    for entry in entries:
        category = "PENDING"
        if entry.table not in table_lookup:
            collector.add(
                "UNKNOWN_MATRIX_TABLE",
                f"Matrix table {entry.table!r} does not exist in the migration.",
                source_path=entry.source_path,
                source_line=entry.source_line,
                subject_identity=entry.evidence_id,
            )
        elif entry.scope == "TABLE-LEVEL":
            identity = (entry.table, entry.privilege, entry.scope, entry.evidence_id)
            if identity in EXPECTED_TABLE_DELETE:
                category = "TABLE_GRANT"
            else:
                collector.add(
                    "INVALID_TABLE_LEVEL_GRANT",
                    "TABLE-LEVEL is valid only for the two approved DELETE matrix identities.",
                    source_path=entry.source_path,
                    source_line=entry.source_line,
                    subject_identity="|".join(identity),
                )
        elif entry.privilege in {"SELECT", "INSERT", "UPDATE"}:
            table = table_lookup[entry.table]
            if not any(column.name == entry.scope for column in table.columns):
                collector.add(
                    "UNKNOWN_MATRIX_COLUMN",
                    f"Column {entry.scope!r} does not exist on migration table {entry.table!r}.",
                    source_path=entry.source_path,
                    source_line=entry.source_line,
                    subject_identity=entry.evidence_id,
                )
            else:
                category = "COLUMN_GRANT"
            if entry.table not in schema_mapping:
                collector.add(
                    "SCHEMA_MAPPING_INCOMPLETE",
                    f"No approved schema mapping is available for {entry.table!r}.",
                    source_path=entry.source_path,
                    source_line=entry.source_line,
                    subject_identity=entry.evidence_id,
                )
        else:
            collector.add(
                "INVALID_MATRIX_SCOPE",
                f"Privilege {entry.privilege!r} is not compatible with column scope {entry.scope!r}.",
                source_path=entry.source_path,
                source_line=entry.source_line,
                subject_identity=entry.evidence_id,
            )
        if entry.disposition in {"EXCLUDE", "EXCLUDED", "INTENTIONALLY_NOT_GRANTED"}:
            category = "INTENTIONALLY_NOT_GRANTED"
        classified.append(
            MatrixEntry(
                evidence_id=entry.evidence_id,
                table=entry.table,
                privilege=entry.privilege,
                scope=entry.scope,
                classification=category,
                disposition=entry.disposition,
                source_path=entry.source_path,
                source_line=entry.source_line,
                raw_row=entry.raw_row,
            )
        )
    category_counts = Counter(entry.classification for entry in classified)
    for category, expected in EXPECTED_CATEGORY_COUNTS.items():
        actual = category_counts.get(category, 0)
        if actual != expected:
            collector.add(
                "MATRIX_COUNT_MISMATCH",
                f"Derived {category} count {actual}; expected {expected}.",
                evidence={"category": category, "actual": actual, "expected": expected},
            )
    found_deletes = {
        entry.full_identity for entry in classified if entry.classification == "TABLE_GRANT"
    }
    if found_deletes != EXPECTED_TABLE_DELETE:
        collector.add(
            "INVALID_TABLE_LEVEL_GRANT",
            "Derived table-level DELETE identities do not equal the two approved entries.",
            evidence={"actual": sorted(found_deletes), "expected": sorted(EXPECTED_TABLE_DELETE)},
        )
    return classified


def _statement_body_text(raw: str) -> str:
    return raw.strip()


def parse_grants(
    grant_sql: str,
    source_path: str,
    collector: _IssueCollector,
) -> tuple[list[GrantOccurrence], list[GrantOccurrence]]:
    try:
        statements = parse_sql(grant_sql)
    except ParseError as error:
        collector.add("SQL_PARSE_ERROR", f"Grant artifact SQL parse failed: {error}", source_path=source_path)
        return [], []
    except Exception as error:
        collector.add("PARSER_FAILURE", f"pglast failed to parse grant artifact: {error}", source_path=source_path)
        return [], []
    occurrences: list[GrantOccurrence] = []
    prerequisites: list[GrantOccurrence] = []
    statement_fingerprints: Counter[str] = Counter()
    previous_statement_end = 0
    for statement_number, raw_stmt in enumerate(statements, start=1):
        node = raw_stmt.stmt
        raw, start_line, end_line = _source_statement(grant_sql, raw_stmt)
        statement_start = max(0, int(raw_stmt.stmt_location or 0))
        evidence_gap = grant_sql[previous_statement_end:statement_start]
        evidence_match = re.search(r"Evidence IDs:\s*([A-Za-z0-9_, -]+)", evidence_gap)
        evidence_ids = tuple(
            item.strip()
            for item in evidence_match.group(1).split(",")
            if item.strip()
        ) if evidence_match else ()
        previous_statement_end = statement_start + int(raw_stmt.stmt_len or 0)
        if re.search(r"<[^>]+>|\b(?:TODO|TBD)\b|\.\.\.", raw, re.IGNORECASE):
            collector.add("EXECUTABLE_PLACEHOLDER", "Executable SQL contains an unresolved placeholder.", source_path=source_path, source_line=start_line)
        fingerprint = hashlib.sha256(RawStream()(node).encode("utf-8")).hexdigest()
        statement_fingerprints[fingerprint] += 1
        statement_id = f"{Path(source_path).name}:{statement_number}:{start_line}"
        if isinstance(node, ast.GrantStmt):
            if not node.is_grant:
                collector.add("UNEXPECTED_REVOKE", "Executable REVOKE is not allowed in this artifact.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
                continue
            _expand_grant_node(
                node,
                raw,
                statement_id,
                source_path,
                start_line,
                end_line,
                evidence_ids,
                occurrences,
                prerequisites,
                collector,
            )
            continue
        body = _statement_body_text(raw)
        if isinstance(node, (ast.DoStmt, ast.ExecuteStmt)) and re.search(r"\bCONNECT\b", body, re.IGNORECASE):
            collector.add("DYNAMIC_CONNECT_GRANT", "Dynamic executable statement references CONNECT.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
        if isinstance(node, (ast.DoStmt, ast.ExecuteStmt, ast.CreateFunctionStmt)) and re.search(r"\b(?:EXECUTE|EXEC)\b", body, re.IGNORECASE):
            collector.add("DYNAMIC_SQL_UNVERIFIED", "Dynamic SQL cannot be statically reconciled.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
        collector.add(
            "UNSUPPORTED_EXECUTABLE_SQL",
            f"Executable SQL statement {type(node).__name__} is outside the grant artifact allowlist.",
            source_path=source_path,
            source_line=start_line,
            subject_identity=statement_id,
        )
    for fingerprint, count in statement_fingerprints.items():
        if count > 1:
            collector.add(
                "DUPLICATE_GRANT_OCCURRENCE",
                f"Executable statement occurs {count} times.",
                source_path=source_path,
                subject_identity=fingerprint,
                evidence={"count": count},
            )
    occurrence_counts = Counter(item.identity for item in occurrences)
    for identity, count in occurrence_counts.items():
        if count > 1:
            collector.add(
                "DUPLICATE_GRANT_OCCURRENCE",
                f"Permission occurrence appears {count} times.",
                source_path=source_path,
                subject_identity="|".join(str(part) for part in identity),
                evidence={"count": count},
            )
    return occurrences, prerequisites


def _role_name(role: Any) -> str:
    role_type = _enum_name(role.roletype)
    if role_type == "ROLESPEC_PUBLIC":
        return "PUBLIC"
    if role_type == "ROLESPEC_CURRENT_USER":
        return "CURRENT_USER"
    if role_type == "ROLESPEC_SESSION_USER":
        return "SESSION_USER"
    return getattr(role, "rolename", None) or role_type


def _expand_grant_node(
    node: Any,
    raw: str,
    statement_id: str,
    source_path: str,
    start_line: int,
    end_line: int,
    evidence_ids: tuple[str, ...],
    occurrences: list[GrantOccurrence],
    prerequisites: list[GrantOccurrence],
    collector: _IssueCollector,
) -> None:
    objtype = _enum_name(node.objtype)
    target_type = _enum_name(node.targtype)
    if target_type != "ACL_TARGET_OBJECT" or node.grant_option:
        collector.add("UNSUPPORTED_GRANT_SYNTAX", "Grant target or grant option is unsupported.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
        return
    grantees = [_role_name(role) for role in (node.grantees or ())]
    if len(grantees) != 1:
        collector.add("UNSUPPORTED_GRANT_SYNTAX", "Exactly one explicit grantee is required.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
        return
    grantee = grantees[0]
    if grantee != EXPECTED_GRANTEE:
        collector.add("UNEXPECTED_GRANTEE", f"Grant targets unapproved grantee {grantee!r}.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
    privileges = list(node.privileges or ())
    objects = list(node.objects or ())
    if not privileges or not objects:
        collector.add("UNSUPPORTED_GRANT_SYNTAX", "GRANT lacks explicit privilege or object identities.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
        return
    for obj_index, target in enumerate(objects, start=1):
        if objtype == "OBJECT_SCHEMA":
            schema = getattr(target, "sval", None)
            for privilege in privileges:
                name = (privilege.priv_name or "").upper()
                if name != "USAGE" or len(privileges) != 1:
                    collector.add("UNEXPECTED_PREREQUISITE_GRANT", f"Schema privilege {name!r} is not allowlisted.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
                occurrence = GrantOccurrence(
                    occurrence_id=f"{statement_id}:schema:{obj_index}:{name}",
                    statement_id=statement_id,
                    occurrence_index=obj_index,
                    grantee=grantee,
                    schema=schema or "",
                    table=None,
                    privilege=name,
                    scope="SCHEMA-LEVEL",
                    object_kind="SCHEMA",
                    source_path=source_path,
                    start_line=start_line,
                    end_line=end_line,
                    raw_statement=raw,
                    evidence_ids=evidence_ids,
                )
                prerequisites.append(occurrence)
            continue
        if objtype != "OBJECT_TABLE":
            collector.add(
                "UNEXPECTED_PREREQUISITE_GRANT",
                f"Grant object type {objtype!r} is outside the artifact allowlist.",
                source_path=source_path,
                source_line=start_line,
                subject_identity=statement_id,
            )
            continue
        if objtype != "OBJECT_TABLE" or not isinstance(target, ast.RangeVar):
            collector.add("UNSUPPORTED_GRANT_SYNTAX", f"Grant object type {objtype!r} is unsupported.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
            continue
        schema = target.schemaname or "UNQUALIFIED"
        table = target.relname
        for privilege in privileges:
            name = (privilege.priv_name or "").upper()
            columns = [column.sval for column in (privilege.cols or ())]
            if columns:
                if name not in {"SELECT", "INSERT", "UPDATE"}:
                    collector.add("UNEXPECTED_PRIVILEGE", f"Column-level privilege {name!r} is unsupported.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
                for column_index, scope in enumerate(columns, start=1):
                    occurrence = GrantOccurrence(
                        occurrence_id=f"{statement_id}:table:{obj_index}:{name}:column:{column_index}",
                        statement_id=statement_id,
                        occurrence_index=column_index,
                        grantee=grantee,
                        schema=schema,
                        table=table,
                        privilege=name,
                        scope=scope,
                        object_kind="TABLE_COLUMN",
                        source_path=source_path,
                        start_line=start_line,
                        end_line=end_line,
                        raw_statement=raw,
                        evidence_ids=evidence_ids,
                    )
                    occurrences.append(occurrence)
            else:
                if name != "DELETE":
                    collector.add("UNEXPECTED_PRIVILEGE", f"Table-level privilege {name!r} is not allowlisted.", source_path=source_path, source_line=start_line, subject_identity=statement_id)
                occurrence = GrantOccurrence(
                    occurrence_id=f"{statement_id}:table:{obj_index}:{name}:TABLE-LEVEL",
                    statement_id=statement_id,
                    occurrence_index=obj_index,
                    grantee=grantee,
                    schema=schema,
                    table=table,
                    privilege=name,
                    scope="TABLE-LEVEL",
                    object_kind="TABLE",
                    source_path=source_path,
                    start_line=start_line,
                    end_line=end_line,
                    raw_statement=raw,
                    evidence_ids=evidence_ids,
                )
                occurrences.append(occurrence)


def _validate_prerequisites(prerequisites: list[GrantOccurrence], collector: _IssueCollector) -> None:
    exact = [
        item
        for item in prerequisites
        if item.privilege == "USAGE" and item.schema == "public" and item.grantee == EXPECTED_GRANTEE
    ]
    unexpected = [item for item in prerequisites if item not in exact]
    for item in unexpected:
        collector.add(
            "UNEXPECTED_PREREQUISITE_GRANT",
            "Schema prerequisite does not exactly match the allowlist.",
            source_path=item.source_path,
            source_line=item.start_line,
            subject_identity="|".join(str(part) for part in item.identity),
        )
    if len(exact) == 0:
        collector.add("MISSING_PREREQUISITE_GRANT", "Expected one schema USAGE grant; found none.")
    elif len(exact) > 1:
        collector.add(
            "DUPLICATE_PREREQUISITE_GRANT",
            f"Expected exactly one schema USAGE grant; found {len(exact)}.",
            evidence={"occurrence_ids": [item.occurrence_id for item in exact]},
        )


def reconcile(
    entries: list[MatrixEntry],
    occurrences: list[GrantOccurrence],
    mapping: dict[str, str],
    collector: _IssueCollector,
) -> None:
    permission_groups: dict[tuple[str, str, str], list[MatrixEntry]] = defaultdict(list)
    for entry in entries:
        if entry.classification in {"COLUMN_GRANT", "TABLE_GRANT"}:
            permission_groups[entry.permission_identity].append(entry)
    expected_to_occurrence: dict[tuple[str, str, str, str, str], str] = {}
    actual_by_identity: dict[tuple[str, str, str | None, str, str], list[GrantOccurrence]] = defaultdict(list)
    mapped_table_names = {
        entry.table for entry in entries if entry.classification in {"COLUMN_GRANT", "TABLE_GRANT"}
    }
    unmapped_tables = mapped_table_names - mapping.keys()
    for occurrence in occurrences:
        actual_by_identity[occurrence.identity].append(occurrence)
    matched_occurrence_ids: set[str] = set()
    for permission_identity, group in permission_groups.items():
        if len(group) != 1:
            continue
        entry = group[0]
        schema = mapping.get(entry.table)
        if not schema:
            continue
        expected = (EXPECTED_GRANTEE, schema, entry.table, entry.privilege, entry.scope)
        matches = actual_by_identity.get(expected, [])
        if not matches:
            _classify_near_miss(expected, occurrences, entry, collector)
            collector.add(
                "MISSING_GRANT",
                "Expected permission has no exact executable GRANT occurrence.",
                source_path=entry.source_path,
                source_line=entry.source_line,
                subject_identity="|".join(expected),
            )
        elif len(matches) > 1:
            collector.add(
                "MULTIPLE_GRANTS",
                f"Expected exactly one occurrence; found {len(matches)}.",
                source_path=entry.source_path,
                source_line=entry.source_line,
                subject_identity="|".join(expected),
                evidence={"occurrence_ids": [item.occurrence_id for item in matches]},
            )
        else:
            occurrence = matches[0]
            if occurrence.occurrence_id in matched_occurrence_ids:
                collector.add(
                    "OCCURRENCE_REUSED",
                    "One executable grant occurrence was assigned to multiple expected entries.",
                    source_path=occurrence.source_path,
                    source_line=occurrence.start_line,
                    subject_identity=occurrence.occurrence_id,
                )
            matched_occurrence_ids.add(occurrence.occurrence_id)
            expected_to_occurrence[expected] = occurrence.occurrence_id
    assert_unique_occurrence_assignments(expected_to_occurrence, collector)
    for occurrence in occurrences:
        if occurrence.occurrence_id in matched_occurrence_ids:
            continue
        identity = occurrence.identity
        duplicate_expected = permission_groups.get(
            (occurrence.table or "", occurrence.privilege, occurrence.scope), []
        )
        if len(duplicate_expected) > 1:
            continue
        if occurrence.table in unmapped_tables:
            continue
        if occurrence.table in mapping and occurrence.schema != mapping[occurrence.table]:
            collector.add(
                "WRONG_SCHEMA",
                "Executable grant schema differs from approved schema mapping.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity="|".join(str(part) for part in identity),
            )
            collector.add(
                "UNEXPECTED_SCHEMA",
                "Executable grant schema is not the approved mapping for its table.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity="|".join(str(part) for part in identity),
            )
        expected_set = {
            (EXPECTED_GRANTEE, mapping.get(entry.table), entry.table, entry.privilege, entry.scope)
            for entry in entries
            if entry.classification in {"COLUMN_GRANT", "TABLE_GRANT"} and entry.table in mapping
        }
        if identity not in expected_set:
            collector.add(
                "EXTRA_GRANT",
                "Executable permission occurrence is not authorized by a unique matrix entry.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity="|".join(str(part) for part in identity),
            )


def validate_grant_targets(
    occurrences: list[GrantOccurrence],
    tables: list[SchemaTable],
    mapping: dict[str, str],
    collector: _IssueCollector,
) -> None:
    table_lookup = {table.name: table for table in tables}
    for occurrence in occurrences:
        if occurrence.object_kind == "SCHEMA":
            if occurrence.schema != "public":
                collector.add(
                    "UNEXPECTED_SCHEMA",
                    f"Schema prerequisite targets unexpected schema {occurrence.schema!r}.",
                    source_path=occurrence.source_path,
                    source_line=occurrence.start_line,
                    subject_identity=occurrence.occurrence_id,
                )
            continue
        table = table_lookup.get(occurrence.table or "")
        if table is None:
            collector.add(
                "UNKNOWN_GRANT_TABLE",
                f"Grant targets unknown migration table {occurrence.table!r}.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity=occurrence.occurrence_id,
            )
            continue
        if occurrence.schema == "UNQUALIFIED" or (
            occurrence.table in mapping and occurrence.schema != mapping[occurrence.table]
        ):
            collector.add(
                "UNEXPECTED_SCHEMA",
                "Grant target is unqualified or differs from the approved schema mapping.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity=occurrence.occurrence_id,
            )
        if occurrence.scope != "TABLE-LEVEL" and not any(
            column.name == occurrence.scope for column in table.columns
        ):
            collector.add(
                "UNKNOWN_GRANT_COLUMN",
                f"Grant targets unknown column {occurrence.scope!r} on {table.name!r}.",
                source_path=occurrence.source_path,
                source_line=occurrence.start_line,
                subject_identity=occurrence.occurrence_id,
            )


def _classify_near_miss(
    expected: tuple[str, str, str, str, str],
    occurrences: list[GrantOccurrence],
    entry: MatrixEntry,
    collector: _IssueCollector,
) -> None:
    same = [item for item in occurrences if item.table == entry.table and item.grantee == expected[0]]
    for item in same:
        if item.schema != expected[1]:
            collector.add("WRONG_SCHEMA", "Grant has the expected table but the wrong schema.", source_path=item.source_path, source_line=item.start_line, subject_identity=item.occurrence_id)
        elif item.privilege != expected[3]:
            collector.add("WRONG_PRIVILEGE", "Grant has the expected table but the wrong privilege.", source_path=item.source_path, source_line=item.start_line, subject_identity=item.occurrence_id)
        elif item.scope != expected[4]:
            collector.add("WRONG_SCOPE", "Grant has the expected table and privilege but the wrong scope.", source_path=item.source_path, source_line=item.start_line, subject_identity=item.occurrence_id)
    if not same:
        wrong_table = [item for item in occurrences if item.grantee == expected[0] and item.privilege == expected[3] and item.scope == expected[4]]
        if wrong_table:
            collector.add("WRONG_TABLE", "Grant identity has the expected privilege and scope but the wrong table.", source_path=wrong_table[0].source_path, source_line=wrong_table[0].start_line, subject_identity=wrong_table[0].occurrence_id)


def assert_unique_occurrence_assignments(
    assignments: dict[Any, str],
    collector: _IssueCollector,
) -> None:
    seen: dict[str, str] = {}
    for expected_identity, occurrence_id in assignments.items():
        previous = seen.get(occurrence_id)
        if previous is not None:
            collector.add(
                "OCCURRENCE_REUSED",
                "One executable grant occurrence was assigned to multiple expected entries.",
                subject_identity=occurrence_id,
                evidence={"first_expected": previous, "second_expected": expected_identity},
            )
        else:
            seen[occurrence_id] = expected_identity


def _check_static_safety(grant_sql: str, collector: _IssueCollector, source_path: str) -> None:
    try:
        parsed = parse_sql(grant_sql)
    except Exception:
        return
    for raw_stmt in parsed:
        node = raw_stmt.stmt
        raw, line, _ = _source_statement(grant_sql, raw_stmt)
        if isinstance(node, ast.GrantStmt) and _enum_name(node.objtype) == "OBJECT_DATABASE":
            collector.add(
                "UNEXPECTED_PREREQUISITE_GRANT",
                "Database-level CONNECT or other database grant is outside the artifact allowlist.",
                source_path=source_path,
                source_line=line,
            )
        if isinstance(node, (ast.DoStmt, ast.ExecuteStmt)) and (
            "current_database" in raw.casefold() and "connect" in raw.casefold()
        ):
            collector.add("DYNAMIC_CONNECT_GRANT", "Executable SQL combines current_database with CONNECT.", source_path=source_path, source_line=line)
def derive_verdict(
    issues: list[ValidationIssue],
    check_states: dict[str, str],
    collector: _IssueCollector,
) -> str:
    for check in REQUIRED_CHECKS:
        if check_states.get(check) not in {"PASS", "PASS_WITH_FINDINGS"}:
            collector.add(
                "MISSING_REQUIRED_CHECK",
                f"Required validation check {check!r} did not complete successfully.",
                subject_identity=check,
            )
    known_codes = set(ISSUE_POLICIES)
    for issue in issues:
        if issue.code not in known_codes:
            collector.add(
                "VERDICT_COVERAGE_GAP",
                f"Issue {issue.code!r} has no verdict policy.",
                subject_identity=issue.issue_id,
            )
    if any(issue.status == "FAIL" for issue in collector.issues):
        return "FAIL"
    if any(issue.status == "BLOCKED" for issue in collector.issues):
        return "BLOCKED"
    if any(issue.status == "PASS WITH FINDINGS" for issue in collector.issues):
        return "PASS WITH FINDINGS"
    return "PASS"


def _check_parentheses(sql_text: str, source_path: str, collector: _IssueCollector) -> None:
    # Parsing is authoritative; this lexical check is an additional diagnostic only.
    # It ignores quoted strings, quoted identifiers, line comments, and block comments.
    depth = 0
    index = 0
    state = "normal"
    dollar_delimiter = ""
    block_depth = 0
    while index < len(sql_text):
        char = sql_text[index]
        nxt = sql_text[index + 1] if index + 1 < len(sql_text) else ""
        if state == "normal":
            dollar_match = re.match(r"\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$", sql_text[index:])
            if dollar_match:
                dollar_delimiter = dollar_match.group(0)
                state = "dollar"
                index += len(dollar_delimiter) - 1
            elif char == "'":
                state = "single"
            elif char == '"':
                state = "double"
            elif char == "-" and nxt == "-":
                state = "line_comment"
                index += 1
            elif char == "/" and nxt == "*":
                state = "block_comment"
                block_depth = 1
                index += 1
            elif char == "(":
                depth += 1
            elif char == ")":
                depth -= 1
                if depth < 0:
                    collector.add("LEXICAL_UNBALANCED_SYNTAX", "Closing parenthesis has no matching opener.", source_path=source_path, source_line=_offset_line(sql_text, index))
                    return
        elif state == "single":
            if char == "\\" and nxt:
                index += 1
            elif char == "'" and nxt == "'":
                index += 1
            elif char == "'":
                state = "normal"
        elif state == "double":
            if char == '"' and nxt == '"':
                index += 1
            elif char == '"':
                state = "normal"
        elif state == "line_comment" and char == "\n":
            state = "normal"
        elif state == "block_comment" and char == "*" and nxt == "/":
            block_depth -= 1
            if block_depth == 0:
                state = "normal"
            index += 1
        elif state == "block_comment" and char == "/" and nxt == "*":
            block_depth += 1
            index += 1
        elif state == "dollar" and sql_text.startswith(dollar_delimiter, index):
            state = "normal"
            index += len(dollar_delimiter) - 1
        index += 1
    if depth != 0 or state in {"single", "double", "block_comment", "dollar"}:
        collector.add("LEXICAL_UNBALANCED_SYNTAX", "SQL contains unbalanced delimiters or unterminated quoting/comment.", source_path=source_path)


def _required_check_states(collector: _IssueCollector) -> dict[str, str]:
    states = {}
    mapping_codes = {
        "matrix_parse": {"MALFORMED_MATRIX_ROW", "MATRIX_BOUNDARY_ERROR", "MATRIX_COUNT_MISMATCH", "UNEXPECTED_PRIVILEGE", "DUPLICATE_EVIDENCE_ID", "DUPLICATE_FULL_MATRIX_IDENTITY", "DUPLICATE_PERMISSION_TUPLE", "UNKNOWN_MATRIX_TABLE", "UNKNOWN_MATRIX_COLUMN", "INVALID_MATRIX_SCOPE", "INVALID_TABLE_LEVEL_GRANT"},
        "section_d_crosscheck": {"SECTION_D_MISMATCH", "SECTION_D_DUPLICATE_EVIDENCE_ID", "REGISTRY_FIELD_MISSING", "REGISTRY_DISPOSITION_MISMATCH"},
        "registry_sources": {"REGISTRY_FIELD_INVALID", "REGISTRY_SOURCE_ROOT_INVALID"},
        "migration_parse": {"SQL_PARSE_ERROR", "PARSER_FAILURE", "UNSUPPORTED_AST_NODE", "MIGRATION_TABLE_COUNT_MISMATCH", "LEXICAL_UNBALANCED_SYNTAX"},
        "schema_mapping": {"SCHEMA_MAPPING_INCOMPLETE", "SCHEMA_MAPPING_UNVERIFIED", "SCHEMA_MAPPING_UNKNOWN_TABLE", "DUPLICATE_SCHEMA_MAPPING", "SCHEMA_MAPPING_CONFLICT", "SCHEMA_MAPPING_HASH_MISMATCH"},
        "grant_parse": {"SQL_PARSE_ERROR", "PARSER_FAILURE", "UNSUPPORTED_GRANT_SYNTAX", "UNSUPPORTED_EXECUTABLE_SQL", "UNEXPECTED_GRANTEE", "UNEXPECTED_PRIVILEGE", "UNEXPECTED_REVOKE", "UNKNOWN_GRANT_TABLE", "UNKNOWN_GRANT_COLUMN", "UNEXPECTED_SCHEMA", "EXECUTABLE_PLACEHOLDER", "DYNAMIC_CONNECT_GRANT", "DYNAMIC_SQL_UNVERIFIED"},
        "prerequisite_check": {"MISSING_PREREQUISITE_GRANT", "DUPLICATE_PREREQUISITE_GRANT", "UNEXPECTED_PREREQUISITE_GRANT", "SQL_PARSE_ERROR", "PARSER_FAILURE"},
        "reconciliation": {"MISSING_GRANT", "MULTIPLE_GRANTS", "EXTRA_GRANT", "DUPLICATE_GRANT_OCCURRENCE", "WRONG_SCHEMA", "WRONG_TABLE", "WRONG_PRIVILEGE", "WRONG_SCOPE", "OCCURRENCE_REUSED", "UNEXPECTED_SCHEMA", "UNKNOWN_GRANT_TABLE", "UNKNOWN_GRANT_COLUMN", "SQL_PARSE_ERROR", "PARSER_FAILURE"},
        "static_safety": {"DYNAMIC_CONNECT_GRANT", "DYNAMIC_SQL_UNVERIFIED", "EXECUTABLE_PLACEHOLDER", "LEXICAL_UNBALANCED_SYNTAX", "UNEXPECTED_REVOKE"},
        "input_integrity": {"INPUT_MUTATED_DURING_RUN"},
    }
    for check, codes in mapping_codes.items():
        related = [issue for issue in collector.issues if issue.code in codes]
        if any(issue.status == "FAIL" for issue in related):
            states[check] = "FAIL"
        elif any(issue.status == "BLOCKED" for issue in related):
            states[check] = "BLOCKED"
        else:
            states[check] = "PASS"
    states["input_integrity"] = "BLOCKED"
    return states


def _text_input_hashes(
    specification: str,
    grant_sql: str,
    migration_sql: str,
    schema_mapping: dict[str, Any] | None,
) -> dict[str, str]:
    mapping_bytes = json.dumps(
        schema_mapping,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    values = {
        "specification": specification.encode("utf-8"),
        "grants": grant_sql.encode("utf-8"),
        "migration": migration_sql.encode("utf-8"),
        "schema_mapping": mapping_bytes,
    }
    return {key: hashlib.sha256(value).hexdigest() for key, value in values.items()}


def _hash_snapshot_valid(snapshot: Any) -> bool:
    return (
        isinstance(snapshot, dict)
        and set(snapshot) == INTEGRITY_INPUTS
        and all(
            isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value)
            for value in snapshot.values()
        )
    )


def _finish_integrity(
    result: ValidationResult,
    before_hashes: dict[str, str],
    after_hashes: dict[str, str],
) -> ValidationResult:
    collector = _IssueCollector(result.issues)
    snapshots_valid = _hash_snapshot_valid(before_hashes) and _hash_snapshot_valid(after_hashes)
    if not snapshots_valid:
        collector.add(
            "INPUT_INTEGRITY_UNVERIFIED",
            "Complete, valid before/after input hash evidence was not supplied or did not match the inputs.",
        )
        result.check_states["input_integrity"] = "BLOCKED"
    elif before_hashes != after_hashes:
        collector.add(
            "INPUT_MUTATED_DURING_RUN",
            "At least one input changed between the before and after integrity snapshots.",
            evidence={"before": before_hashes, "after": after_hashes},
        )
        result.check_states["input_integrity"] = "BLOCKED"
    else:
        result.check_states["input_integrity"] = "PASS"
    result.input_hashes = before_hashes if _hash_snapshot_valid(before_hashes) else {}
    result.integrity_hashes_after = after_hashes if _hash_snapshot_valid(after_hashes) else {}
    result.issues = collector.issues
    result.verdict = derive_verdict(result.issues, result.check_states, collector)
    result.issues = collector.issues
    result.exit_code = 0 if result.verdict in {"PASS", "PASS WITH FINDINGS"} else 1
    result.counts["issues"] = len(result.issues)
    return result


def _validate_texts_core(
    specification: str,
    grant_sql: str,
    migration_sql: str,
    schema_mapping: dict[str, Any] | None,
    *,
    repository_root: Path,
    source_paths: dict[str, str] | None = None,
    input_hashes: dict[str, str] | None = None,
    invocation: str = "fixture",
    start_time: str | None = None,
) -> ValidationResult:
    started = start_time or datetime.now(timezone.utc).isoformat()
    paths = source_paths or {"specification": "spec.md", "grants": "grants.sql", "migration": "migration.sql"}
    collector = _IssueCollector([])
    canonical_root = _canonical_repository_root(repository_root, paths["specification"], collector)
    _check_parentheses(grant_sql, paths["grants"], collector)
    _check_static_safety(grant_sql, collector, paths["grants"])
    entries = parse_matrix(specification, paths["specification"], collector)
    section_d = parse_section_d(specification, paths["specification"], collector)
    crosscheck_section_d(entries, section_d, paths["specification"], collector)
    _validate_registry_source_citations(section_d, canonical_root, paths["specification"], collector)
    tables = parse_migration(migration_sql, paths["migration"], collector)
    schema_map = validate_schema_mapping(schema_mapping, tables, collector)
    classified = classify_matrix(entries, tables, schema_map, collector)
    occurrences, prerequisites = parse_grants(grant_sql, paths["grants"], collector)
    grant_parse_failed = any(
        issue.source_path == paths["grants"] and issue.code in {"SQL_PARSE_ERROR", "PARSER_FAILURE"}
        for issue in collector.issues
    )
    if not grant_parse_failed:
        _validate_prerequisites(prerequisites, collector)
    _check_parentheses(migration_sql, paths["migration"], collector)
    if not grant_parse_failed:
        validate_grant_targets(occurrences, tables, schema_map, collector)
        reconcile(classified, occurrences, schema_map, collector)
    counts = {
        "matrix_entries": len(entries),
        "migration_tables": len(tables),
        "migration_columns": sum(len(table.columns) for table in tables),
        "column_grants": sum(item.classification == "COLUMN_GRANT" for item in classified),
        "table_grants": sum(item.classification == "TABLE_GRANT" for item in classified),
        "pending": sum(item.classification == "PENDING" for item in classified),
        "grant_occurrences": len(occurrences),
        "schema_prerequisites": len(prerequisites),
        "issues": len(collector.issues),
    }
    states = _required_check_states(collector)
    counts["issues"] = len(collector.issues)
    finished = datetime.now(timezone.utc).isoformat()
    provenance = {}
    if schema_mapping:
        approval = schema_mapping.get("approval", {})
        provenance = {
            "approval_reference": approval.get("reference"),
            "approver_identity": approval.get("approver_identity"),
            "approval_date": approval.get("approval_date"),
            "approval_authority": approval.get("authority"),
            "declared_status": approval.get("status"),
            "mapping_revision": schema_mapping.get("mapping_revision"),
            "mapping_hash": schema_mapping.get("mapping_hash"),
            "static_attestation_only": True,
        }
    return ValidationResult(
        run_id=hashlib.sha256(f"{started}|{paths}|{invocation}".encode()).hexdigest()[:16],
        verdict="BLOCKED",
        issues=collector.issues,
        check_states=states,
        counts=counts,
        input_hashes=input_hashes or {},
        integrity_hashes_after={},
        schema_mapping_provenance=provenance,
        validator_source_hashes={},
        authorization_notice="The Validator does not approve schema mappings or authorize SQL or database operations.",
        tool_versions={"python": platform.python_version(), "pglast": PGLAST_PACKAGE_VERSION, "validator": "0.1.0"},
        invocation=invocation,
        start_time=started,
        end_time=finished,
        exit_code=1,
        occurrences=occurrences + prerequisites,
    )


def validate_fixture_texts(
    specification: str,
    grant_sql: str,
    migration_sql: str,
    schema_mapping: dict[str, Any] | None,
    *,
    repository_root: Path,
    source_paths: dict[str, str] | None = None,
    invocation: str = "fixture",
) -> ValidationResult:
    before_hashes = _text_input_hashes(specification, grant_sql, migration_sql, schema_mapping)
    result = _validate_texts_core(
        specification,
        grant_sql,
        migration_sql,
        schema_mapping,
        repository_root=repository_root,
        source_paths=source_paths,
        input_hashes=before_hashes,
        invocation=invocation,
    )
    after_hashes = _text_input_hashes(specification, grant_sql, migration_sql, schema_mapping)
    result = _finish_integrity(result, before_hashes, after_hashes)
    object.__setattr__(result, "validation_scope", "FIXTURE")
    return result


def validate_files(
    specification_path: Path,
    grants_path: Path,
    migration_path: Path,
    mapping_path: Path,
    *,
    repository_root: Path,
    invocation: str,
) -> ValidationResult:
    paths = {
        "specification": str(specification_path.resolve()),
        "grants": str(grants_path.resolve()),
        "migration": str(migration_path.resolve()),
        "schema_mapping": str(mapping_path.resolve()),
    }
    inputs = {
        "specification": specification_path,
        "grants": grants_path,
        "migration": migration_path,
        "schema_mapping": mapping_path,
    }
    started = datetime.now(timezone.utc).isoformat()
    try:
        before_bytes = {key: path.read_bytes() for key, path in inputs.items()}
    except Exception as error:
        collector = _IssueCollector([])
        collector.add("INPUT_LOAD_ERROR", f"Could not load a required validator input: {error}")
        return _failed_result(
            collector,
            paths,
            invocation,
            started,
            {"python": "", "pglast": PGLAST_PACKAGE_VERSION, "validator": "0.1.0"},
        )
    try:
        before_hashes = {key: hashlib.sha256(data).hexdigest() for key, data in before_bytes.items()}
    except Exception as error:
        collector = _IssueCollector([])
        collector.add("INPUT_INTEGRITY_UNVERIFIED", f"Could not hash a required validator input: {error}")
        return _failed_result(
            collector,
            paths,
            invocation,
            started,
            {"python": platform.python_version(), "pglast": PGLAST_PACKAGE_VERSION, "validator": "0.1.0"},
        )
    try:
        decoded = {
            "specification": before_bytes["specification"].decode("utf-8-sig"),
            "grants": before_bytes["grants"].decode("utf-8-sig"),
            "migration": before_bytes["migration"].decode("utf-8-sig"),
        }
    except UnicodeDecodeError as error:
        collector = _IssueCollector([])
        collector.add("INPUT_DECODE_ERROR", f"Required text input is not valid UTF-8: {error}")
        return _failed_result(
            collector,
            paths,
            invocation,
            started,
            {"python": "", "pglast": PGLAST_PACKAGE_VERSION, "validator": "0.1.0"},
            before_hashes,
        )
    try:
        mapping = json.loads(before_bytes["schema_mapping"].decode("utf-8"))
        mapping_error = None
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        mapping = None
        mapping_error = str(error)
    result = _validate_texts_core(
        decoded.get("specification", ""),
        decoded.get("grants", ""),
        decoded.get("migration", ""),
        mapping,
        repository_root=repository_root,
        source_paths=paths,
        input_hashes=before_hashes,
        invocation=invocation,
    )
    if mapping_error is not None:
        collector = _IssueCollector(result.issues)
        collector.add("SCHEMA_MAPPING_UNVERIFIED", f"Schema mapping JSON is invalid: {mapping_error}", source_path=paths["schema_mapping"])
        result.issues = collector.issues
    after_bytes: dict[str, bytes] = {}
    after_read_errors: list[str] = []
    for key, path in inputs.items():
        try:
            after_bytes[key] = path.read_bytes()
        except Exception as error:
            after_read_errors.append(f"{key}: {error}")
    try:
        after_hashes = {key: hashlib.sha256(data).hexdigest() for key, data in after_bytes.items()}
    except Exception as error:
        after_hashes = {}
        after_read_errors.append(f"hashing after snapshot: {error}")
    if after_read_errors:
        collector = _IssueCollector(result.issues)
        collector.add(
            "INPUT_INTEGRITY_UNVERIFIED",
            "Could not read or hash every required input after validation.",
            evidence={"errors": after_read_errors},
        )
        result.issues = collector.issues
    result = _finish_integrity(result, before_hashes, after_hashes)
    integrity_verified = (
        _hash_snapshot_valid(before_hashes)
        and _hash_snapshot_valid(after_hashes)
        and before_hashes == after_hashes
        and result.check_states.get("input_integrity") == "PASS"
    )
    object.__setattr__(
        result,
        "validation_scope",
        "FILE_VALIDATION" if integrity_verified else "FILE_VALIDATION_BLOCKED",
    )
    result.end_time = datetime.now(timezone.utc).isoformat()
    result.counts["issues"] = len(result.issues)
    return result


def _failed_result(
    collector: _IssueCollector,
    paths: dict[str, str],
    invocation: str,
    started: str,
    tool_versions: dict[str, str],
    input_hashes: dict[str, str] | None = None,
) -> ValidationResult:
    states = {name: "BLOCKED" for name in REQUIRED_CHECKS}
    verdict = derive_verdict(collector.issues, states, collector)
    result = ValidationResult(
        run_id=hashlib.sha256(f"{started}|{paths}|{invocation}".encode()).hexdigest()[:16],
        verdict=verdict,
        issues=collector.issues,
        check_states=states,
        counts={"issues": len(collector.issues)},
        input_hashes=input_hashes or {},
        integrity_hashes_after={},
        schema_mapping_provenance={},
        validator_source_hashes={},
        authorization_notice="The Validator does not approve schema mappings or authorize SQL or database operations.",
        tool_versions=tool_versions,
        invocation=invocation,
        start_time=started,
        end_time=datetime.now(timezone.utc).isoformat(),
        exit_code=1,
        occurrences=[],
    )
    object.__setattr__(result, "validation_scope", "FILE_VALIDATION_BLOCKED")
    return result
