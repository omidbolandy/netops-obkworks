from __future__ import annotations

import hashlib
import inspect
import json
import os
import stat
import subprocess
import tempfile
from types import SimpleNamespace
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path

import pytest
from pglast import ast, parse_sql

from runtime_grants_validator import validator
from runtime_grants_validator.cli import main
from runtime_grants_validator.models import ValidationIssue
from runtime_grants_validator.validator import (
    _IssueCollector,
    _canonical_mapping_hash,
    assert_unique_occurrence_assignments,
    crosscheck_section_d,
    parse_matrix,
    parse_section_d,
    validate_fixture_texts,
)

TABLE_NAMES = [
    "active_physical_connection_claims",
    "interface_vlan_memberships",
    *[f"t_{index:02d}" for index in range(2, 19)],
]
PRIVILEGES = ["SELECT"] * 124 + ["INSERT"] * 96 + ["UPDATE"] * 46


def build_mapping() -> dict:
    mapping = {
        "mapping_revision": "fixture-r1",
        "approval": {
            "authority": "Project Owner",
            "status": "APPROVED",
            "reference": "FIXTURE-ONLY-APPROVAL",
            "approver_identity": "fixture-owner",
            "approval_date": "2026-01-01",
        },
        "tables": [{"table": table, "schema": "public"} for table in TABLE_NAMES],
    }
    mapping["mapping_hash"] = _canonical_mapping_hash(mapping)
    return mapping


def build_inputs() -> tuple[str, str, str, dict]:
    entry_rows: list[tuple[str, str, str, str, str]] = []
    flat_columns = [(table, f"c_{column:02d}") for table in TABLE_NAMES for column in range(14)]
    for index, (table, scope) in enumerate(flat_columns):
        entry_rows.append((table, PRIVILEGES[index], scope, f"E-{index + 1:03d}", "RETAIN"))
    entry_rows.extend(
        [
            ("active_physical_connection_claims", "DELETE", "TABLE-LEVEL", "APC-D-001", "RETAIN"),
            ("interface_vlan_memberships", "DELETE", "TABLE-LEVEL", "IVM-D-001", "RETAIN"),
        ]
    )

    header = "| Table | Privilege | Column | Evidence ID | Exact repository-relative source | Line range | Evidence category | Justification | Disposition |"
    separator = "|---|---|---|---|---|---:|---|---|---|"
    matrix_lines = ["## C. Complete permission matrix", "", header, separator]
    for index, (table, privilege, scope, evidence_id, disposition) in enumerate(entry_rows):
        if index and index % 17 == 0:
            matrix_lines.extend(["", header, separator])
        matrix_lines.append(
            f"| {table} | {privilege} | {scope} | {evidence_id} | fixture/source.js | 1-2 | fixture | test row | {disposition} |"
        )
    matrix_lines.extend(
        [
            "",
            "## K. Non-table Runtime Privileges",
            "",
            "| Prerequisite | Exact source evidence |",
            "|---|---|",
            "| Database CONNECT | fixture only |",
            "",
            "## D. Evidence and provenance registry",
            "",
            "| Evidence ID | Table | Privilege | Column / scope | Exact SQL operation or query | Exact source path(s) | Exact line range(s) | Evidence category | Actual SQL expression or target use | Applicable PostgreSQL privilege rule | Disposition |",
            "|---|---|---|---|---|---|---|---|---|---|---|",
        ]
    )
    for table, privilege, scope, evidence_id, _ in entry_rows:
        matrix_lines.append(
            f"| {evidence_id} | {table} | {privilege} | {scope} | GRANT {privilege} ON {table} | "
            f"fixture/source.js | 1-2 | fixture | test row | fixture privilege rule | RETAIN |"
        )
    specification = "\n".join(matrix_lines) + "\n"

    grouped: dict[tuple[str, str], list[str]] = defaultdict(list)
    for table, privilege, scope, _, _ in entry_rows:
        if scope != "TABLE-LEVEL":
            grouped[(table, privilege)].append(scope)
    grant_lines = ["GRANT USAGE ON SCHEMA public TO obk_netops_runtime;"]
    for (table, privilege), columns in sorted(grouped.items()):
        grant_lines.append(
            f"GRANT {privilege} ({', '.join(sorted(columns))}) ON TABLE public.{table} TO obk_netops_runtime;"
        )
    grant_lines.extend(
        [
            "GRANT DELETE ON TABLE public.active_physical_connection_claims TO obk_netops_runtime;",
            "GRANT DELETE ON TABLE public.interface_vlan_memberships TO obk_netops_runtime;",
        ]
    )
    grant_sql = "\n".join(grant_lines) + "\n"

    migration_lines = []
    migration_lines.append("CREATE EXTENSION IF NOT EXISTS btree_gist;")
    migration_lines.append("")
    for table_index, table in enumerate(TABLE_NAMES):
        migration_lines.append(f"CREATE TABLE {table} (")
        migration_lines.extend(f"  c_{column:02d} text," for column in range(14))
        if table_index == 0:
            migration_lines.extend(
                [
                    "  CONSTRAINT ck_fixture CHECK (",
                    "    c_00 IS NULL OR (",
                    "      c_01 IS NULL AND length(c_02) >= 0",
                    "    )",
                    "  ),",
                    "  CONSTRAINT ex_fixture EXCLUDE USING gist (c_03 WITH =)",
                ]
            )
        else:
            migration_lines[-1] = migration_lines[-1].rstrip(",")
        migration_lines.append(");")
        migration_lines.append("")
    migration_lines.extend(
        [
            "CREATE INDEX fixture_index ON t_02 (c_00);",
            "",
            "CREATE FUNCTION fixture_trigger() RETURNS trigger",
            "LANGUAGE plpgsql AS $$",
            "BEGIN",
            "  PERFORM pg_advisory_xact_lock(1, 2);",
            "  RETURN NULL;",
            "END;",
            "$$;",
            "",
            "CREATE TRIGGER fixture_trigger AFTER INSERT ON t_02",
            "FOR EACH ROW EXECUTE FUNCTION fixture_trigger();",
        ]
    )
    migration = "\n".join(migration_lines)
    return specification, grant_sql, migration, build_mapping()


def refresh_mapping_hash(mapping: dict) -> dict:
    mapping.pop("mapping_hash", None)
    mapping["mapping_hash"] = _canonical_mapping_hash(mapping)
    return mapping


def change_section_c(specification: str, index: int, transform) -> str:
    lines = specification.splitlines()
    start = lines.index("## C. Complete permission matrix")
    end = lines.index("## K. Non-table Runtime Privileges")
    data_index = -1
    for line_index in range(start + 1, end):
        cells = [part.strip() for part in lines[line_index].strip("|").split("|")]
        if cells and cells[0] == "Table":
            continue
        if cells and cells[0].startswith("---"):
            continue
        if len(cells) >= 9 and cells[0] not in {"Prerequisite"}:
            data_index += 1
            if data_index == index:
                lines[line_index] = transform(lines[line_index])
                break
    return "\n".join(lines) + "\n"


def matrix_body_line_indices(specification: str) -> list[int]:
    lines = specification.splitlines()
    start = lines.index("## C. Complete permission matrix")
    end = lines.index("## K. Non-table Runtime Privileges")
    indices = []
    for line_index in range(start + 1, end):
        line = lines[line_index].strip()
        if not (line.startswith("|") and line.endswith("|")):
            continue
        cells = [part.strip() for part in line[1:-1].split("|")]
        if len(cells) == 9 and cells[0] in TABLE_NAMES and cells[1] in {"SELECT", "INSERT", "UPDATE", "DELETE"}:
            indices.append(line_index)
    return indices


def insert_after_matrix_entry(specification: str, entry_index: int, text: str) -> str:
    lines = specification.splitlines()
    line_index = matrix_body_line_indices(specification)[entry_index]
    lines.insert(line_index + 1, text)
    return "\n".join(lines) + "\n"


def insert_after_last_matrix_entry(specification: str, *lines_to_insert: str) -> str:
    lines = specification.splitlines()
    line_index = matrix_body_line_indices(specification)[-1]
    lines[line_index + 1:line_index + 1] = lines_to_insert
    return "\n".join(lines) + "\n"


def validate_case(specification: str, grants: str, migration: str, mapping: dict):
    with tempfile.TemporaryDirectory() as root:
        _write_fixture_source(Path(root))
        return validate_fixture_texts(
            specification,
            grants,
            migration,
            mapping,
            repository_root=Path(root),
            invocation="pytest isolated fixture",
        )


def _write_fixture_source(repository_root: Path) -> Path:
    source = repository_root / "fixture" / "source.js"
    source.parent.mkdir(parents=True, exist_ok=True)
    source.write_text("fixture line one\nfixture line two\n", encoding="utf-8")
    return source


def case_inputs(case_id: str):
    spec, grants, migration, mapping = build_inputs()
    if case_id == "T02-malformed-matrix-row":
        spec = change_section_c(spec, 0, lambda row: row.replace("| E-001 |", "|  |"))
    elif case_id == "T03-duplicate-evidence-id":
        spec = change_section_c(spec, 1, lambda row: row.replace("E-002", "E-001"))
    elif case_id == "T04-duplicate-permission-tuple":
        spec = change_section_c(spec, 1, lambda row: row.replace("c_01", "c_00"))
    elif case_id == "T05-invalid-column":
        spec = change_section_c(spec, 0, lambda row: row.replace("c_00", "missing_column"))
    elif case_id == "T06-invalid-table":
        spec = change_section_c(spec, 0, lambda row: row.replace("active_physical_connection_claims", "missing_table"))
    elif case_id == "T07-missing-grant":
        grants = grants.replace("c_00, ", "", 1)
    elif case_id == "T08-extra-grant":
        grants += "GRANT SELECT (extra_column) ON TABLE public.t_02 TO obk_netops_runtime;\n"
    elif case_id == "T09-duplicate-grant":
        first = next(line for line in grants.splitlines() if line.startswith("GRANT SELECT ("))
        grants += first + "\n"
    elif case_id == "T10-unexpected-grantee":
        lines = grants.splitlines()
        index = next(i for i, line in enumerate(lines) if line.startswith("GRANT SELECT ("))
        lines[index] = lines[index].replace("TO obk_netops_runtime;", "TO another_role;")
        grants = "\n".join(lines) + "\n"
    elif case_id == "T11-wrong-schema":
        grants = grants.replace("ON TABLE public.", "ON TABLE other_schema.", 1)
    elif case_id == "T12-wrong-privilege":
        grants = grants.replace("GRANT SELECT (", "GRANT UPDATE (", 1)
    elif case_id == "T13-wrong-scope":
        grants = grants.replace("c_00, ", "c_13, ", 1)
    elif case_id == "T14-missing-usage":
        grants = grants.replace("GRANT USAGE ON SCHEMA public TO obk_netops_runtime;\n", "", 1)
    elif case_id == "T15-duplicate-usage":
        grants = grants.replace(
            "GRANT USAGE ON SCHEMA public TO obk_netops_runtime;\n",
            "GRANT USAGE ON SCHEMA public TO obk_netops_runtime;\n"
            "GRANT USAGE ON SCHEMA public TO obk_netops_runtime;\n",
            1,
        )
    elif case_id == "T16-unsupported-grant":
        grants += "GRANT SELECT ON ALL TABLES IN SCHEMA public TO obk_netops_runtime;\n"
    elif case_id == "T21-unsupported-sql":
        grants += "SELECT 1;\n"
    elif case_id == "T22-dynamic-connect":
        grants += "DO $$ BEGIN EXECUTE 'GRANT CONNECT ON DATABASE sample TO obk_netops_runtime'; END $$;\n"
    elif case_id == "T23-unexpected-revoke":
        grants += "REVOKE SELECT (c_00) ON TABLE public.active_physical_connection_claims FROM obk_netops_runtime;\n"
    elif case_id == "T24-executable-placeholder":
        grants += "SELECT 'TODO';\n"
    elif case_id == "T25-unbalanced-syntax":
        grants += "GRANT SELECT (c_00 ON TABLE public.t_02 TO obk_netops_runtime;\n"
    elif case_id == "T26a-incomplete-mapping":
        mapping["tables"].pop()
        refresh_mapping_hash(mapping)
    elif case_id == "T26b-unverified-approval":
        mapping["approval"]["status"] = "PENDING"
        refresh_mapping_hash(mapping)
    elif case_id == "T27-unknown-mapping-table":
        mapping["tables"].append({"table": "not_in_migration", "schema": "public"})
        refresh_mapping_hash(mapping)
    elif case_id == "T28-unexpected-prerequisite":
        grants += "GRANT EXECUTE ON FUNCTION pg_catalog.pg_advisory_xact_lock(integer, integer) TO obk_netops_runtime;\n"
    elif case_id == "T30-duplicate-mapping":
        mapping["tables"].append(dict(mapping["tables"][0]))
        refresh_mapping_hash(mapping)
    elif case_id == "T31-conflicting-mapping":
        mapping["tables"].append({**mapping["tables"][0], "schema": "other_schema"})
        refresh_mapping_hash(mapping)
    elif case_id == "T32-mapping-hash-mismatch":
        mapping["mapping_hash"] = "0" * 64
    return spec, grants, migration, mapping


TEST_CASES = [
    ("T01-valid-268", set(), "PASS"),
    ("T02-malformed-matrix-row", {"MALFORMED_MATRIX_ROW"}, "FAIL"),
    ("T03-duplicate-evidence-id", {"DUPLICATE_EVIDENCE_ID"}, "FAIL"),
    ("T04-duplicate-permission-tuple", {"DUPLICATE_PERMISSION_TUPLE"}, "FAIL"),
    ("T05-invalid-column", {"UNKNOWN_MATRIX_COLUMN"}, "FAIL"),
    ("T06-invalid-table", {"UNKNOWN_MATRIX_TABLE"}, "FAIL"),
    ("T07-missing-grant", {"MISSING_GRANT"}, "FAIL"),
    ("T08-extra-grant", {"EXTRA_GRANT"}, "FAIL"),
    ("T09-duplicate-grant", {"DUPLICATE_GRANT_OCCURRENCE", "MULTIPLE_GRANTS"}, "FAIL"),
    ("T10-unexpected-grantee", {"UNEXPECTED_GRANTEE"}, "FAIL"),
    ("T11-wrong-schema", {"WRONG_SCHEMA"}, "FAIL"),
    ("T12-wrong-privilege", {"WRONG_PRIVILEGE"}, "FAIL"),
    ("T13-wrong-scope", {"WRONG_SCOPE"}, "FAIL"),
    ("T14-missing-usage", {"MISSING_PREREQUISITE_GRANT"}, "FAIL"),
    ("T15-duplicate-usage", {"DUPLICATE_PREREQUISITE_GRANT"}, "FAIL"),
    ("T16-unsupported-grant", {"UNSUPPORTED_GRANT_SYNTAX"}, "BLOCKED"),
    ("T17-multiline-constraint", set(), "PASS"),
    ("T18-parser-failure", {"PARSER_FAILURE"}, "BLOCKED"),
    ("T20-verdict-coverage-gap", {"VERDICT_COVERAGE_GAP"}, "FAIL"),
    ("T21-unsupported-sql", {"UNSUPPORTED_EXECUTABLE_SQL"}, "BLOCKED"),
    ("T22-dynamic-connect", {"DYNAMIC_CONNECT_GRANT"}, "FAIL"),
    ("T23-unexpected-revoke", {"UNEXPECTED_REVOKE"}, "FAIL"),
    ("T24-executable-placeholder", {"EXECUTABLE_PLACEHOLDER"}, "FAIL"),
    ("T25-unbalanced-syntax", {"SQL_PARSE_ERROR"}, "FAIL"),
    ("T26a-incomplete-mapping", {"SCHEMA_MAPPING_INCOMPLETE"}, "BLOCKED"),
    ("T26b-unverified-approval", {"SCHEMA_MAPPING_UNVERIFIED"}, "BLOCKED"),
    ("T27-unknown-mapping-table", {"SCHEMA_MAPPING_UNKNOWN_TABLE"}, "FAIL"),
    ("T28-unexpected-prerequisite", {"UNEXPECTED_PREREQUISITE_GRANT"}, "FAIL"),
    ("T29-occurrence-reuse", {"OCCURRENCE_REUSED"}, "FAIL"),
    ("T30-duplicate-mapping", {"DUPLICATE_SCHEMA_MAPPING"}, "FAIL"),
    ("T31-conflicting-mapping", {"SCHEMA_MAPPING_CONFLICT"}, "FAIL"),
    ("T32-mapping-hash-mismatch", {"SCHEMA_MAPPING_HASH_MISMATCH"}, "FAIL"),
]


@pytest.mark.parametrize(
    ("case_id", "expected_codes", "expected_verdict"),
    TEST_CASES,
    ids=[case[0] for case in TEST_CASES],
)
def test_frozen_validation_matrix(case_id, expected_codes, expected_verdict, monkeypatch):
    if case_id == "T18-parser-failure":
        spec, grants, migration, mapping = build_inputs()
        monkeypatch.setattr(validator, "parse_sql", lambda _: (_ for _ in ()).throw(RuntimeError("fixture parser failure")))
        result = validate_case(spec, grants, migration, mapping)
    elif case_id == "T20-verdict-coverage-gap":
        issue = ValidationIssue(
            issue_id="fixture-unknown",
            code="UNDECLARED_TEST_ISSUE",
            severity="error",
            message="Injected issue without a verdict policy.",
        )
        collector = _IssueCollector([])
        states = {name: "PASS" for name in validator.REQUIRED_CHECKS}
        verdict = validator.derive_verdict([issue], states, collector)
        assert verdict == expected_verdict
        assert "VERDICT_COVERAGE_GAP" in {item.code for item in collector.issues}
        return
    elif case_id == "T29-occurrence-reuse":
        spec, grants, migration, mapping = build_inputs()
        first_select = next(line for line in grants.splitlines() if line.startswith("GRANT SELECT ("))
        grants = grants.replace(
            first_select,
            "-- Evidence IDs: T29-EVID-01, T29-EVID-02\n" + first_select,
            1,
        )
        original_parse_grants = validator.parse_grants

        def duplicate_occurrence_id(*args, **kwargs):
            occurrences, prerequisites = original_parse_grants(*args, **kwargs)
            occurrences[1] = replace(
                occurrences[1],
                occurrence_id=occurrences[0].occurrence_id,
            )
            return occurrences, prerequisites

        monkeypatch.setattr(validator, "parse_grants", duplicate_occurrence_id)
        with tempfile.TemporaryDirectory() as root:
            _write_fixture_source(Path(root))
            result = validate_fixture_texts(
                spec,
                grants,
                migration,
                mapping,
                repository_root=Path(root),
                invocation="pytest T29 end-to-end reconciliation fixture",
            )
    else:
        spec, grants, migration, mapping = case_inputs(case_id)
        result = validate_case(spec, grants, migration, mapping)
    issue_codes = {issue.code for issue in result.issues}
    assert expected_codes.issubset(issue_codes)
    assert result.verdict == expected_verdict
    if case_id == "T01-valid-268":
        assert result.counts["matrix_entries"] == 268
        assert result.counts["migration_tables"] == 19
        assert result.counts["column_grants"] == 266
        assert result.counts["table_grants"] == 2
        assert result.counts["schema_prerequisites"] == 1
        assert result.counts["grant_occurrences"] == 268
        assert result.tool_versions["pglast"] == "8.8"
        assert result.schema_mapping_provenance["static_attestation_only"] is True
    if case_id == "T09-duplicate-grant":
        identities = [item.identity for item in result.occurrences]
        assert len(identities) > len(set(identities))
    if case_id == "T29-occurrence-reuse":
        permission_occurrences = [
            item for item in result.occurrences
            if item.object_kind != "SCHEMA"
        ]
        repeated_ids = {
            occurrence_id
            for occurrence_id, count in Counter(item.occurrence_id for item in permission_occurrences).items()
            if count > 1
        }
        matching = [
            item for item in permission_occurrences
            if item.occurrence_id in repeated_ids
        ]
        assert result.counts["grant_occurrences"] == 268
        assert len(permission_occurrences) == result.counts["grant_occurrences"]
        assert repeated_ids
        assert len({item.occurrence_id for item in permission_occurrences}) < result.counts["grant_occurrences"]
        assert any(issue.code == "OCCURRENCE_REUSED" for issue in result.issues)
        assert all(item.statement_id and item.start_line > 0 and item.end_line >= item.start_line for item in matching)
        assert len({item.statement_id for item in matching}) == 1
        assert all(item.evidence_ids == ("T29-EVID-01", "T29-EVID-02") for item in matching)


def test_no_public_in_memory_api_can_claim_file_validation():
    spec, grants, migration, mapping = build_inputs()
    with tempfile.TemporaryDirectory() as root:
        _write_fixture_source(Path(root))
        result = validate_fixture_texts(spec, grants, migration, mapping, repository_root=Path(root))
    assert result.verdict == "PASS"
    assert result.check_states["input_integrity"] == "PASS"
    assert result.validation_scope == "FIXTURE"
    assert result.to_dict()["validation_scope"] == "FIXTURE"
    with pytest.raises(AttributeError, match="validation_scope is immutable"):
        result.validation_scope = "FILE_VALIDATION"
    assert result.to_dict()["validation_scope"] == "FIXTURE"
    assert result.verdict == "PASS"
    assert not hasattr(validator, "validate_texts")
    assert "validation_scope" not in inspect.signature(validator.ValidationResult).parameters
    assert "integrity_hashes_before" not in inspect.signature(validator.validate_files).parameters
    for api in (validator.validate_fixture_texts, validator.validate_files):
        repository_root_parameter = inspect.signature(api).parameters["repository_root"]
        assert repository_root_parameter.default is inspect.Parameter.empty
    with pytest.raises(TypeError):
        validator.validate_files(
            Path("unused"),
            Path("unused"),
            Path("unused"),
            Path("unused"),
            repository_root=Path.cwd(),
            invocation="caller hash bypass attempt",
            integrity_hashes_before={"forged": "0" * 64},
        )


@pytest.mark.parametrize(
    "header_change",
    [
        lambda value: value.replace(" | Disposition |", " |"),
        lambda value: value.replace("| Table | Privilege |", "| Privilege | Table |"),
        lambda value: value.replace("| Evidence ID |", "| Evidence Key |"),
        lambda value: value.replace("| Justification |", "| Evidence ID |"),
        lambda value: value.replace(" | Disposition |", " | Disposition | Extra |"),
        lambda value: "| " + " | ".join(cell.casefold() for cell in value.strip("| ").split(" | ")) + " |",
    ],
    ids=["missing", "reordered", "renamed", "duplicated", "unexpected", "case-changed"],
)
def test_matrix_rejects_noncanonical_full_headers(header_change):
    spec, grants, migration, mapping = build_inputs()
    lines = spec.splitlines()
    header_index = next(index for index, line in enumerate(lines) if line.startswith("| Table | Privilege |"))
    lines[header_index] = header_change(lines[header_index])
    result = validate_case("\n".join(lines) + "\n", grants, migration, mapping)
    assert result.verdict == "FAIL"
    assert "MATRIX_BOUNDARY_ERROR" in {issue.code for issue in result.issues}


def test_matrix_ignores_unrelated_section_table():
    spec, grants, migration, mapping = build_inputs()
    unrelated = "| Owner | Purpose |\n|---|---|\n| fixture | unrelated table |"
    spec = spec.replace(
        "## C. Complete permission matrix\n",
        "## C. Complete permission matrix\n\n" + unrelated + "\n",
        1,
    )
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.counts["matrix_entries"] == 268


@pytest.mark.parametrize(
    "row_change",
    [
        lambda cells: cells[:-1],
        lambda cells: cells + ["unexpected"],
        lambda cells: cells + ["unexpected-1", "unexpected-2"],
        lambda cells: cells[:-1] + ["unexpected", cells[-1]],
        lambda cells: cells + ["unexpected-after-disposition"],
    ],
    ids=["eight-cells", "ten-cells", "multiple-extra-cells", "extra-before-disposition", "extra-after-disposition"],
)
def test_matrix_rejects_rows_with_other_than_nine_cells(row_change):
    spec, grants, migration, mapping = build_inputs()

    def malformed_row(row):
        cells = [cell.strip() for cell in row.strip().strip("|").split("|")]
        changed = row_change(cells)
        return "| " + " | ".join(changed) + " |"

    spec = change_section_c(spec, 0, malformed_row)
    result = validate_case(spec, grants, migration, mapping)
    issue = next(issue for issue in result.issues if issue.code == "MALFORMED_MATRIX_ROW")
    assert result.verdict == "FAIL"
    assert result.check_states["matrix_parse"] != "PASS"
    assert issue.evidence["cell_count"] != 9
    assert "exactly the nine" in issue.message


def test_matrix_accepts_valid_nine_cell_rows():
    spec, grants, migration, mapping = build_inputs()
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.counts["matrix_entries"] == 268
    collector = _IssueCollector([])
    entries = validator.parse_matrix(spec, "fixture-spec.md", collector)
    assert len(entries) == 268
    assert entries[0].full_identity == ("active_physical_connection_claims", "SELECT", "c_00", "E-001")
    assert entries[0].disposition == "RETAIN"
    assert not collector.issues


@pytest.mark.parametrize(
    "outer_pipe_change",
    [
        lambda row: row[1:],
        lambda row: row[:-1],
        lambda row: row[1:-1],
    ],
    ids=["missing-leading", "missing-trailing", "missing-both"],
)
def test_matrix_rejects_missing_outer_pipes(outer_pipe_change):
    spec, grants, migration, mapping = build_inputs()
    malformed = outer_pipe_change(next(
        line for line in spec.splitlines()
        if line.startswith("| active_physical_connection_claims | SELECT |")
    ))
    spec = insert_after_matrix_entry(spec, 0, malformed)
    result = validate_case(spec, grants, migration, mapping)
    issue = next(issue for issue in result.issues if issue.code == "MALFORMED_MATRIX_ROW")
    assert result.verdict != "PASS"
    assert result.check_states["matrix_parse"] != "PASS"
    assert issue.evidence["raw_row"].strip() == malformed.strip()


@pytest.mark.parametrize("placement", ["between-entries", "after-last-entry"])
def test_matrix_rejects_malformed_rows_inside_active_table(placement):
    spec, grants, migration, mapping = build_inputs()
    original = next(
        line for line in spec.splitlines()
        if line.startswith("| active_physical_connection_claims | SELECT |")
    )
    malformed = original[1:]
    entry_index = 0 if placement == "between-entries" else -1
    spec = insert_after_matrix_entry(spec, entry_index, malformed)
    result = validate_case(spec, grants, migration, mapping)
    issue = next(issue for issue in result.issues if issue.code == "MALFORMED_MATRIX_ROW")
    assert result.verdict != "PASS"
    assert result.check_states["matrix_parse"] != "PASS"
    assert issue.evidence["raw_row"].strip() == malformed.strip()


@pytest.mark.parametrize(
    "malformed",
    [
        "active_physical_connection_claims | SELECT | c_00 | E-001 | source | 1-2 | category",
        "| active_physical_connection_claims | SELECT | c_00 | E-001 | source | category",
        "active_physical_connection_claims | SELECT | E-001 | source | category",
        "| active_physical_connection_claims | SELECT",
        "active_physical_connection_claims | SELECT | E-001",
        "| E-001 | source",
        "| source | E-001 | c_00",
    ],
    ids=[
        "six-separators",
        "five-separators",
        "four-separators",
        "multiple-missing-cells",
        "missing-outer-with-few-separators",
        "recognizable-evidence-id",
        "recognizable-table-and-privilege",
    ],
)
@pytest.mark.parametrize("position", ["immediately-after-valid", "after-last-entry"])
def test_matrix_rejects_identifiable_short_rows(malformed, position):
    spec, grants, migration, mapping = build_inputs()
    entry_index = 0 if position == "immediately-after-valid" else -1
    spec = insert_after_matrix_entry(spec, entry_index, malformed)
    result = validate_case(spec, grants, migration, mapping)
    matching = [
        issue for issue in result.issues
        if issue.code == "MALFORMED_MATRIX_ROW"
        and issue.evidence.get("raw_row", "").strip() == malformed
    ]
    assert matching
    assert result.check_states["matrix_parse"] != "PASS"
    assert result.verdict != "PASS"


@pytest.mark.parametrize(
    ("prose", "malformed"),
    [
        (
            "An ordinary explanatory sentence.",
            "active_physical_connection_claims | SELECT | E-001",
        ),
        (
            "First unrelated explanatory sentence.\nAnother prose line.",
            "| E-001 | source",
        ),
        (
            "Text that documents a table name without forming a row.",
            "active_physical_connection_claims | SELECT",
        ),
    ],
    ids=["prose-before-table-privilege", "multiple-prose-before-evidence-id", "prose-before-short-row"],
)
def test_matrix_rejects_identifiable_rows_after_prose_boundary(prose, malformed):
    spec, grants, migration, mapping = build_inputs()
    lines = spec.splitlines()
    target_index = matrix_body_line_indices(spec)[0] + 1
    lines[target_index:target_index] = [prose, malformed]
    result = validate_case("\n".join(lines) + "\n", grants, migration, mapping)
    matching = [
        issue for issue in result.issues
        if issue.code == "MALFORMED_MATRIX_ROW"
        and issue.evidence.get("raw_row", "").strip() == malformed
    ]
    assert matching
    assert result.check_states["matrix_parse"] != "PASS"
    assert result.verdict != "PASS"


@pytest.mark.parametrize(
    ("malformed", "candidate_kind"),
    [
        ("| E-001 | source", "previously recognized Evidence ID"),
        ("| E-NEW-99 | source", "new Evidence-ID-shaped token"),
        ("| active_physical_connection_claims | incomplete", "known table name"),
        ("| active_physical_connection_claims | SELECT", "table name and privilege"),
        ("active_physical_connection_claims | SELECT", "missing leading delimiter"),
        ("| active_physical_connection_claims | SELECT | c_00 |", "multiple missing cells"),
        ("| explanatory text refers to E-NEW-42 | context", "prose-like Evidence-ID row"),
    ],
    ids=[
        "known-evidence-id",
        "new-evidence-id",
        "known-table",
        "table-and-privilege",
        "missing-outer-delimiter",
        "multiple-missing-cells",
        "prose-like-row-identity",
    ],
)
def test_matrix_candidate_categories_remain_blocking_after_prose(malformed, candidate_kind):
    spec, grants, migration, mapping = build_inputs()
    spec = insert_after_last_matrix_entry(
        spec,
        "Ordinary explanatory prose before an ambiguous candidate.",
        malformed,
    )
    result = validate_case(spec, grants, migration, mapping)
    issue = next(
        (
            item for item in result.issues
            if item.code == "MALFORMED_MATRIX_ROW"
            and item.evidence.get("raw_row", "").strip() == malformed
        ),
        None,
    )
    assert issue is not None, candidate_kind
    assert issue.blocking is True
    assert result.check_states["matrix_parse"] != "PASS"
    assert result.verdict != "PASS"


def test_matrix_ignores_unrelated_prose_outside_active_table_and_blank_lines():
    spec, grants, migration, mapping = build_inputs()
    marker = "\n## K. Non-table Runtime Privileges"
    spec = spec.replace(marker, "\nUnrelated explanatory prose with a single | separator.\n\n## K. Non-table Runtime Privileges", 1)
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.counts["matrix_entries"] == 268


@pytest.mark.parametrize(
    "prose",
    [
        "Ordinary prose has | one separator.",
        "The public schema grants SELECT access in this general explanation.",
        "For example, E-NEW-99 is mentioned as a documentation identifier.",
    ],
    ids=["single-pipe-prose", "technical-terms-without-identity", "plain-evidence-token-without-pipes"],
)
def test_matrix_accepts_unrelated_prose_after_table(prose):
    spec, grants, migration, mapping = build_inputs()
    spec = insert_after_last_matrix_entry(spec, prose)
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.check_states["matrix_parse"] == "PASS"
    assert result.counts["matrix_entries"] == 268


def test_matrix_fails_closed_for_evidence_token_in_pipe_delimited_prose():
    spec, grants, migration, mapping = build_inputs()
    prose = "This prose mentions E-NEW-99 | as an illustrative identifier."
    spec = insert_after_last_matrix_entry(spec, prose)
    result = validate_case(spec, grants, migration, mapping)
    issue = next(
        item for item in result.issues
        if item.code == "MALFORMED_MATRIX_ROW"
        and item.evidence.get("raw_row", "").strip() == prose
    )
    assert issue.blocking is True
    assert result.check_states["matrix_parse"] != "PASS"
    assert result.verdict != "PASS"


@pytest.mark.parametrize(
    "separator_change",
    [
        lambda cells: cells[:-1],
        lambda cells: cells + ["---"],
        lambda cells: cells + ["---", "---"],
        lambda cells: cells[:-1] + ["invalid"],
        lambda cells: cells,
        lambda cells: cells,
        lambda cells: cells,
        lambda cells: [cell.replace("---", "--") for cell in cells],
    ],
    ids=[
        "eight-cells",
        "ten-cells",
        "multiple-extra-cells",
        "invalid-alignment",
        "missing-leading-pipe",
        "missing-trailing-pipe",
        "valid-separator-control",
        "short-alignment-markers",
    ],
)
def test_matrix_separator_validation(separator_change, request):
    spec, grants, migration, mapping = build_inputs()
    lines = spec.splitlines()
    separator_index = next(index for index, line in enumerate(lines) if line.startswith("|---|"))
    separator = lines[separator_index]
    cells = [cell.strip() for cell in separator.strip("|").split("|")]
    changed = separator_change(cells)
    mutated = "| " + " | ".join(changed) + " |"
    case = request.node.callspec.id
    if case == "missing-leading-pipe":
        mutated = mutated[1:]
    elif case == "missing-trailing-pipe":
        mutated = mutated[:-1]
    elif case == "valid-separator-control":
        pass
    lines[separator_index] = mutated
    result = validate_case("\n".join(lines) + "\n", grants, migration, mapping)
    if case == "valid-separator-control":
        assert result.verdict == "PASS"
        assert result.check_states["matrix_parse"] == "PASS"
        return
    issue = next(issue for issue in result.issues if issue.code == "MATRIX_BOUNDARY_ERROR")
    assert result.verdict != "PASS"
    assert result.check_states["matrix_parse"] != "PASS"
    assert issue.evidence["cell_count"] != 9 or "separator" in issue.message.lower()


def test_matrix_uses_exact_standalone_boundaries_and_crosschecks_section_d():
    spec, grants, migration, mapping = build_inputs()
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.counts["matrix_entries"] == 268
    assert result.check_states["section_d_crosscheck"] == "PASS"
    assert not {issue.code for issue in result.issues}.intersection(
        {"MATRIX_BOUNDARY_ERROR", "SECTION_D_MISMATCH", "SECTION_D_DUPLICATE_EVIDENCE_ID"}
    )


def _evidence_registry_boundary_fixture() -> str:
    fixture_path = Path(__file__).parent / "fixtures" / "evidence_registry_boundaries.md"
    return fixture_path.read_text(encoding="utf-8")


def _parse_fixture_evidence_registry(specification: str):
    collector = _IssueCollector([])
    source_path = "tests/fixtures/evidence_registry_boundaries.md"
    entries = parse_matrix(specification, source_path, collector)
    registry = parse_section_d(specification, source_path, collector)
    crosscheck_section_d(entries, registry, source_path, collector)
    return entries, registry, collector


REGISTRY_HEADER = (
    "| Evidence ID | Table | Privilege | Column / scope | Exact SQL operation or query | Exact source path(s) | "
    "Exact line range(s) | Evidence category | Actual SQL expression or target use | "
    "Applicable PostgreSQL privilege rule | Disposition |"
)


def _replace_first_registry_cell(specification: str, column_index: int, value: str) -> str:
    lines = specification.splitlines()
    header_index = lines.index(REGISTRY_HEADER)
    row_index = header_index + 2
    cells = [cell.strip() for cell in lines[row_index].strip("|").split("|")]
    cells[column_index] = value
    lines[row_index] = "| " + " | ".join(cells) + " |"
    return "\n".join(lines) + "\n"


def test_evidence_registry_stops_before_following_reference_table():
    specification = _evidence_registry_boundary_fixture()
    entries, registry, collector = _parse_fixture_evidence_registry(specification)

    assert len(entries) == 2
    assert len(registry) == 2
    assert not {
        "SECTION_D_MISMATCH",
        "SECTION_D_DUPLICATE_EVIDENCE_ID",
    }.intersection(issue.code for issue in collector.issues)


def test_locking_reference_table_is_not_registry_records():
    specification = _evidence_registry_boundary_fixture()
    lines = specification.splitlines()
    table_start = next(
        index
        for index, line in enumerate(lines)
        if line.strip() == "| Locked relation | Exact lock-query source | Existing UPDATE evidence |"
    )
    reference_rows = []
    for line in lines[table_start + 2:]:
        if not line.strip().startswith("|"):
            break
        reference_rows.append(line)
    entries, registry, _ = _parse_fixture_evidence_registry(specification)

    assert len(reference_rows) == 12
    assert len(registry) == len(entries) == 2
    assert set(registry) == {entry.evidence_id for entry in entries}
    assert not any(key in {"devices", "interfaces", "network_prefixes"} for key in registry)


def test_malformed_row_inside_evidence_registry_remains_blocking():
    lines = _evidence_registry_boundary_fixture().splitlines()
    header_index = lines.index(REGISTRY_HEADER)
    lines.insert(header_index + 3, "| BROKEN | row | SELECT |")
    _, _, collector = _parse_fixture_evidence_registry("\n".join(lines) + "\n")

    malformed = [issue for issue in collector.issues if issue.code == "SECTION_D_MISMATCH"]
    assert len(malformed) == 1
    assert malformed[0].blocking is True


def test_malformed_table_after_registry_boundary_is_not_a_registry_record():
    lines = _evidence_registry_boundary_fixture().splitlines()
    header_index = lines.index(REGISTRY_HEADER)
    table_end = header_index + 2
    while table_end < len(lines) and lines[table_end].strip().startswith("|"):
        table_end += 1
    assert table_end < len(lines) and not lines[table_end].strip()
    lines.insert(table_end + 1, "| outside | malformed |")
    entries, registry, collector = _parse_fixture_evidence_registry("\n".join(lines) + "\n")

    assert len(registry) == len(entries) == 2
    assert not {
        "SECTION_D_MISMATCH",
        "SECTION_D_DUPLICATE_EVIDENCE_ID",
    }.intersection(issue.code for issue in collector.issues)


@pytest.mark.parametrize("column_index", range(11), ids=[field.casefold().replace(" ", "-") for field in validator.EVIDENCE_HEADER])
def test_evidence_registry_rejects_each_blank_required_field(column_index):
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, column_index, "   ")

    result = validate_case(spec, grants, migration, mapping)

    assert result.verdict == "FAIL"
    assert result.check_states["section_d_crosscheck"] == "FAIL"
    issue = next(issue for issue in result.issues if issue.code == "REGISTRY_FIELD_MISSING")
    assert issue.subject_identity == (None if column_index == 0 else "E-001")


def test_evidence_registry_disposition_is_reconciled_with_matrix():
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, 10, "PENDING")

    result = validate_case(spec, grants, migration, mapping)

    assert result.verdict == "FAIL"
    assert result.check_states["section_d_crosscheck"] == "FAIL"
    assert "REGISTRY_DISPOSITION_MISMATCH" in {issue.code for issue in result.issues}


@pytest.mark.parametrize(
    ("column_index", "replacement"),
    [
        (0, "E-OTHER"),
        (1, "other_table"),
        (2, "INSERT"),
        (3, "other_scope"),
    ],
    ids=["evidence-id", "table", "privilege", "column-scope"],
)
def test_evidence_registry_identity_fields_reconcile_with_matrix(column_index, replacement):
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, column_index, replacement)

    result = validate_case(spec, grants, migration, mapping)

    assert result.verdict == "FAIL"
    assert result.check_states["section_d_crosscheck"] == "FAIL"
    assert "SECTION_D_MISMATCH" in {issue.code for issue in result.issues}


def test_evidence_registry_rejects_markup_only_required_value():
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, 4, "` ** `")

    result = validate_case(spec, grants, migration, mapping)

    assert result.verdict == "FAIL"
    assert "REGISTRY_FIELD_MISSING" in {issue.code for issue in result.issues}


def test_nonempty_descriptive_registry_fields_remain_human_review_evidence():
    spec, grants, migration, mapping = build_inputs()
    for column_index, value in {
        4: "custom explanatory operation",
        7: "owner-defined evidence category",
        8: "descriptive target-use text",
        9: "descriptive privilege-rule citation",
    }.items():
        spec = _replace_first_registry_cell(spec, column_index, value)

    result = validate_case(spec, grants, migration, mapping)

    assert result.verdict == "PASS"
    assert result.check_states["section_d_crosscheck"] == "PASS"
    assert result.check_states["registry_sources"] == "PASS"


def test_evidence_registry_citations_accept_paired_paths_and_ranges(tmp_path):
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, 5, "fixture/source.js;fixture/second.js")
    spec = _replace_first_registry_cell(spec, 6, "1-2,2;1-5")
    _write_fixture_source(tmp_path)
    second_source = tmp_path / "fixture" / "second.js"
    second_source.write_text("1\n2\n3\n4\n5\n", encoding="utf-8")

    result = validate_fixture_texts(
        spec,
        grants,
        migration,
        mapping,
        repository_root=tmp_path,
    )

    assert result.verdict == "PASS"
    assert result.check_states["registry_sources"] == "PASS"


@pytest.mark.parametrize(
    ("link_kind", "target_inside_root"),
    [
        ("file", False),
        ("file", True),
        ("parent", False),
        ("parent", True),
    ],
    ids=["file-outside-root", "file-in-repository", "parent-outside-root", "parent-in-repository"],
)
def test_evidence_registry_rejects_symlink_files_and_parent_directories(
    tmp_path,
    link_kind,
    target_inside_root,
):
    repository_root = tmp_path / "repo"
    _write_fixture_source(repository_root)
    spec, grants, migration, mapping = build_inputs()
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    (outside_dir / "source.js").write_text("outside\n", encoding="utf-8")

    if link_kind == "file":
        target = (
            repository_root / "fixture" / "source.js"
            if target_inside_root
            else outside_dir / "source.js"
        )
        linked_source = repository_root / "fixture" / "linked.js"
        cited_path = "fixture/linked.js"
    else:
        target = repository_root / "fixture" if target_inside_root else outside_dir
        linked_source = repository_root / "linked-dir"
        cited_path = "linked-dir/source.js"
    linked_source.parent.mkdir(parents=True, exist_ok=True)
    try:
        linked_source.symlink_to(target, target_is_directory=link_kind == "parent")
    except OSError as error:
        pytest.skip(f"Could not create {link_kind} symlink for this case: {error}")
    spec = _replace_first_registry_cell(spec, 5, cited_path)
    spec = _replace_first_registry_cell(spec, 6, "1")

    result = validate_fixture_texts(
        spec,
        grants,
        migration,
        mapping,
        repository_root=repository_root,
    )

    assert result.verdict == "FAIL"
    assert result.check_states["registry_sources"] == "FAIL"
    assert "REGISTRY_FIELD_INVALID" in {issue.code for issue in result.issues}


def test_evidence_registry_rejects_windows_junction_escape_when_available(tmp_path):
    if os.name != "nt":
        pytest.skip("Windows junctions are only available on Windows.")

    repository_root = tmp_path / "repo"
    _write_fixture_source(repository_root)
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    (outside_dir / "source.js").write_text("outside\n", encoding="utf-8")
    junction = repository_root / "junction"
    created = subprocess.run(
        ["cmd.exe", "/c", "mklink", "/J", str(junction), str(outside_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    if created.returncode != 0:
        pytest.skip(
            "Could not create a temporary Windows junction: "
            + (created.stderr.strip() or created.stdout.strip() or f"exit code {created.returncode}")
        )

    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, 5, "junction/source.js")
    spec = _replace_first_registry_cell(spec, 6, "1")
    try:
        result = validate_fixture_texts(
            spec,
            grants,
            migration,
            mapping,
            repository_root=repository_root,
        )
    finally:
        junction.rmdir()

    assert result.verdict == "FAIL"
    assert result.check_states["registry_sources"] == "FAIL"
    assert "REGISTRY_FIELD_INVALID" in {issue.code for issue in result.issues}


def test_detects_windows_reparse_point_metadata(monkeypatch, tmp_path):
    path = tmp_path / "synthetic-reparse-point"
    monkeypatch.setattr(
        Path,
        "lstat",
        lambda self: SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=0x400, st_reparse_tag=0),
    )

    assert validator._is_link_or_junction(path) is True


@pytest.mark.parametrize(
    ("path_value", "range_value"),
    [
        ("../outside.js", "1-2"),
        ("C:/outside.js", "1-2"),
        ("/absolute/source.js", "1-2"),
        ("//server/share/source.js", "1-2"),
        ("fixture/../source.js", "1-2"),
        ("fixture/./source.js", "1-2"),
        ("fixture//source.js", "1-2"),
        (".env", "1"),
        (".aws/credentials", "1"),
        ("fixture/private.pem", "1"),
        ("fixture/user-token.json", "1"),
        ("fixture/missing.js", "1"),
        ("fixture", "1"),
        ("fixture/source.js", "0-2"),
        ("fixture/source.js", "2-1"),
        ("fixture/source.js", "invalid"),
        ("fixture/source.js", "3-3"),
        ("fixture/source.js", "1-3"),
        ("fixture/source.js;fixture/second.js", "1-2"),
    ],
)
def test_evidence_registry_rejects_unsafe_or_invalid_citations(tmp_path, path_value, range_value):
    spec, grants, migration, mapping = build_inputs()
    spec = _replace_first_registry_cell(spec, 5, path_value)
    spec = _replace_first_registry_cell(spec, 6, range_value)
    _write_fixture_source(tmp_path)

    result = validate_fixture_texts(
        spec,
        grants,
        migration,
        mapping,
        repository_root=tmp_path,
    )

    assert result.verdict == "FAIL"
    assert result.check_states["registry_sources"] == "FAIL"
    assert "REGISTRY_FIELD_INVALID" in {issue.code for issue in result.issues}


def test_evidence_registry_requires_explicit_absolute_repository_root():
    spec, grants, migration, mapping = build_inputs()

    with pytest.raises(TypeError, match="repository_root"):
        validate_fixture_texts(spec, grants, migration, mapping)
    with pytest.raises(TypeError, match="repository_root"):
        validator.validate_files(
            Path("unused-spec.md"),
            Path("unused-grants.sql"),
            Path("unused-migration.sql"),
            Path("unused-mapping.json"),
            invocation="missing root contract",
        )

    result = validate_fixture_texts(
        spec,
        grants,
        migration,
        mapping,
        repository_root=Path("relative-root"),
    )

    assert result.verdict == "BLOCKED"
    assert result.check_states["registry_sources"] == "BLOCKED"
    assert "REGISTRY_SOURCE_ROOT_INVALID" in {issue.code for issue in result.issues}


@pytest.mark.parametrize("root_kind", ["missing", "file"], ids=["missing-root", "file-not-directory"])
def test_evidence_registry_rejects_unusable_absolute_repository_roots(tmp_path, root_kind):
    spec, grants, migration, mapping = build_inputs()
    if root_kind == "missing":
        root = tmp_path / "missing-root"
    else:
        root = tmp_path / "not-a-directory"
        root.write_text("file\n", encoding="utf-8")

    result = validate_fixture_texts(
        spec,
        grants,
        migration,
        mapping,
        repository_root=root,
    )

    assert result.verdict == "BLOCKED"
    assert result.check_states["registry_sources"] == "BLOCKED"
    assert "REGISTRY_SOURCE_ROOT_INVALID" in {issue.code for issue in result.issues}


@pytest.mark.parametrize(
    ("mutation", "expected_issue"),
    [
        ("c_in_prose", "MATRIX_BOUNDARY_ERROR"),
        ("k_in_prose", "MATRIX_BOUNDARY_ERROR"),
        ("c_in_fence", "MATRIX_BOUNDARY_ERROR"),
        ("k_in_fence", "MATRIX_BOUNDARY_ERROR"),
        ("duplicate_c", "MATRIX_BOUNDARY_ERROR"),
        ("duplicate_k", "MATRIX_BOUNDARY_ERROR"),
        ("reversed", "MATRIX_BOUNDARY_ERROR"),
        ("missing_c", "MATRIX_BOUNDARY_ERROR"),
        ("missing_k", "MATRIX_BOUNDARY_ERROR"),
    ],
)
def test_matrix_rejects_nonstructural_or_ambiguous_boundaries(mutation, expected_issue):
    spec, grants, migration, mapping = build_inputs()
    c_heading = "## C. Complete permission matrix"
    k_heading = "## K. Non-table Runtime Privileges"
    if mutation == "c_in_prose":
        spec = spec.replace(c_heading, "Introductory prose includes `## C. Complete permission matrix`.", 1)
    elif mutation == "k_in_prose":
        spec = spec.replace(k_heading, "The marker ## K. Non-table Runtime Privileges appears in prose.", 1)
    elif mutation == "c_in_fence":
        spec = spec.replace(c_heading, "```\n" + c_heading + "\n```", 1)
    elif mutation == "k_in_fence":
        spec = spec.replace(k_heading, "~~~markdown\n" + k_heading + "\n~~~", 1)
    elif mutation == "duplicate_c":
        spec = spec.replace(c_heading, c_heading + "\n" + c_heading, 1)
    elif mutation == "duplicate_k":
        spec = spec.replace(k_heading, k_heading + "\n" + k_heading, 1)
    elif mutation == "reversed":
        spec = spec.replace(c_heading, "## C. Matrix moved after K", 1)
        spec = spec.replace(k_heading, c_heading, 1)
        spec = spec.replace("## C. Matrix moved after K", k_heading, 1)
    elif mutation == "missing_c":
        spec = spec.replace(c_heading, "## C. Permission matrix", 1)
    else:
        spec = spec.replace(k_heading, "## K. Runtime Privileges", 1)
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "FAIL"
    assert expected_issue in {issue.code for issue in result.issues}


@pytest.mark.parametrize("heading_kind", ["c", "k"])
def test_heading_like_text_does_not_override_valid_boundaries(heading_kind):
    spec, grants, migration, mapping = build_inputs()
    fake_heading = "## C. Complete permission matrix" if heading_kind == "c" else "## K. Non-table Runtime Privileges"
    spec = spec.replace(
        "## C. Complete permission matrix\n",
        "Intro text: " + fake_heading + "\n\n## C. Complete permission matrix\n",
        1,
    )
    actual_k = "## K. Non-table Runtime Privileges"
    actual_k_offset = spec.rfind(actual_k)
    spec = (
        spec[:actual_k_offset]
        + "```\n"
        + fake_heading
        + "\n```\n\n"
        + spec[actual_k_offset:]
    )
    result = validate_case(spec, grants, migration, mapping)
    assert result.verdict == "PASS"
    assert result.counts["matrix_entries"] == 268


def test_pglast_ast_node_compatibility_and_quoted_identifiers():
    sql = (
        'CREATE TABLE "CaseTable" ("CaseCol" text, CONSTRAINT ck CHECK '
        '(("CaseCol" IS NULL) OR (length("CaseCol") >= 0))); '
        'GRANT SELECT ("CaseCol", id) ON TABLE "public"."CaseTable" TO obk_netops_runtime; '
        'GRANT USAGE ON SCHEMA "public" TO obk_netops_runtime;'
    )
    statements = parse_sql(sql)
    create = statements[0].stmt
    grant = statements[1].stmt
    usage = statements[2].stmt
    assert isinstance(create, ast.CreateStmt)
    assert sum(isinstance(item, ast.ColumnDef) for item in create.tableElts) == 1
    assert isinstance(grant, ast.GrantStmt)
    assert len(grant.privileges[0].cols) == 2
    assert isinstance(usage, ast.GrantStmt)
    assert validator._enum_name(usage.objtype) == "OBJECT_SCHEMA"
    assert grant.objects[0].relname == "CaseTable"
    multiline_grant = (
        "GRANT SELECT (\n"
        '  "CaseCol",\n'
        "  id\n"
        ') ON TABLE "public"."CaseTable" TO obk_netops_runtime;\n'
    )
    collector = _IssueCollector([])
    expanded, _ = validator.parse_grants(multiline_grant, "fixture-grants.sql", collector)
    assert len(expanded) == 2
    assert all(item.start_line == 1 and item.end_line == 4 for item in expanded)
    evidence_sql = (
        "-- Classification: COLUMN_GRANT; Evidence IDs: FIXTURE-S-001, FIXTURE-S-002\n"
        "GRANT SELECT (id) ON TABLE public.fixture_table TO obk_netops_runtime;\n"
    )
    evidence_occurrences, _ = validator.parse_grants(evidence_sql, "fixture-grants.sql", collector)
    assert evidence_occurrences[0].evidence_ids == ("FIXTURE-S-001", "FIXTURE-S-002")


def test_migration_constraint_expressions_are_not_columns():
    _, _, migration, _ = build_inputs()
    collector = _IssueCollector([])
    tables = validator.parse_migration(migration, "fixture-migration.sql", collector)
    assert len(tables) == 19
    assert all(table.schema_identity == "UNQUALIFIED" for table in tables)
    assert sum(len(table.columns) for table in tables) == 266
    assert all(not column.name.startswith(("CONSTRAINT", "length", "IS")) for table in tables for column in table.columns)
    assert not collector.issues


def test_T19_input_mutation_is_blocking(tmp_path, monkeypatch):
    spec, grants, migration, mapping = build_inputs()
    inputs = {
        "spec.md": spec.encode(),
        "grants.sql": grants.encode(),
        "migration.sql": migration.encode(),
        "mapping.json": (json.dumps(mapping) + "\n").encode(),
    }
    paths = {}
    for name, content in inputs.items():
        path = tmp_path / name
        path.write_bytes(content)
        paths[name] = path
    _write_fixture_source(tmp_path)
    original_read_bytes = Path.read_bytes
    reads = {"grants.sql": 0}

    def mutating_read(path: Path):
        data = original_read_bytes(path)
        if path.name == "grants.sql":
            reads["grants.sql"] += 1
            if reads["grants.sql"] == 2:
                return data + b"-- changed during test\n"
        return data

    monkeypatch.setattr(Path, "read_bytes", mutating_read)
    result = validator.validate_files(
        paths["spec.md"],
        paths["grants.sql"],
        paths["migration.sql"],
        paths["mapping.json"],
        repository_root=tmp_path,
        invocation="pytest input mutation fixture",
    )
    assert result.verdict == "BLOCKED"
    assert result.check_states["input_integrity"] == "BLOCKED"
    assert result.validation_scope == "FILE_VALIDATION_BLOCKED"
    assert result.to_dict()["validation_scope"] == "FILE_VALIDATION_BLOCKED"
    assert "INPUT_MUTATED_DURING_RUN" in {issue.code for issue in result.issues}


def test_validate_files_hashes_all_four_inputs_before_and_after(tmp_path, monkeypatch):
    spec, grants, migration, mapping = build_inputs()
    contents = {
        "specification": ("spec.md", spec.encode("utf-8")),
        "grants": ("grants.sql", grants.encode("utf-8")),
        "migration": ("migration.sql", migration.encode("utf-8")),
        "schema_mapping": ("mapping.json", (json.dumps(mapping) + "\n").encode("utf-8")),
    }
    paths = {}
    expected_hashes = {}
    for key, (name, data) in contents.items():
        path = tmp_path / name
        path.write_bytes(data)
        paths[key] = path
        expected_hashes[key] = hashlib.sha256(data).hexdigest()
    _write_fixture_source(tmp_path)

    original_read_bytes = Path.read_bytes
    reads = Counter()

    def tracking_read(path: Path):
        if path.resolve() in {item.resolve() for item in paths.values()}:
            reads[path.resolve()] += 1
        return original_read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", tracking_read)
    result = validator.validate_files(
        paths["specification"],
        paths["grants"],
        paths["migration"],
        paths["schema_mapping"],
        repository_root=tmp_path,
        invocation="pytest file-integrity fixture",
    )
    assert result.verdict == "PASS"
    assert result.validation_scope == "FILE_VALIDATION"
    assert result.to_dict()["validation_scope"] == "FILE_VALIDATION"
    assert result.input_hashes == expected_hashes
    assert result.integrity_hashes_after == expected_hashes
    assert all(reads[path.resolve()] == 2 for path in paths.values())


@pytest.mark.parametrize("failure_read", [1, 2], ids=["before", "after"])
def test_validate_files_read_failure_blocks_pass(tmp_path, monkeypatch, failure_read):
    spec, grants, migration, mapping = build_inputs()
    paths = {}
    for name, data in {
        "spec.md": spec,
        "grants.sql": grants,
        "migration.sql": migration,
        "mapping.json": json.dumps(mapping),
    }.items():
        path = tmp_path / name
        path.write_text(data, encoding="utf-8")
        paths[name] = path
    _write_fixture_source(tmp_path)
    original_read_bytes = Path.read_bytes
    reads = Counter()

    def failing_read(path: Path):
        if path.name == "grants.sql":
            reads[path.name] += 1
            if reads[path.name] == failure_read:
                raise OSError("injected fixture read failure")
        return original_read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", failing_read)
    result = validator.validate_files(
        paths["spec.md"],
        paths["grants.sql"],
        paths["migration.sql"],
        paths["mapping.json"],
        repository_root=tmp_path,
        invocation="pytest file-read failure fixture",
    )
    assert result.verdict == "BLOCKED"
    assert result.validation_scope == "FILE_VALIDATION_BLOCKED"
    assert result.to_dict()["validation_scope"] == "FILE_VALIDATION_BLOCKED"
    assert result.exit_code == 1


def test_validate_files_hash_failure_blocks_pass(tmp_path, monkeypatch):
    spec, grants, migration, mapping = build_inputs()
    contents = {
        "spec.md": spec.encode("utf-8"),
        "grants.sql": grants.encode("utf-8"),
        "migration.sql": migration.encode("utf-8"),
        "mapping.json": (json.dumps(mapping) + "\n").encode("utf-8"),
    }
    paths = {}
    for name, data in contents.items():
        path = tmp_path / name
        path.write_bytes(data)
        paths[name] = path
    _write_fixture_source(tmp_path)
    original_sha256 = hashlib.sha256
    failing_bytes = contents["spec.md"]

    def failing_sha256(data=b""):
        if data == failing_bytes:
            raise RuntimeError("injected fixture hash failure")
        return original_sha256(data)

    monkeypatch.setattr(validator.hashlib, "sha256", failing_sha256)
    result = validator.validate_files(
        paths["spec.md"],
        paths["grants.sql"],
        paths["migration.sql"],
        paths["mapping.json"],
        repository_root=tmp_path,
        invocation="pytest file-hash failure fixture",
    )
    assert result.verdict == "BLOCKED"
    assert result.validation_scope == "FILE_VALIDATION_BLOCKED"
    assert result.to_dict()["validation_scope"] == "FILE_VALIDATION_BLOCKED"
    assert result.exit_code == 1


def test_validate_files_missing_input_blocks_pass(tmp_path):
    spec, grants, migration, mapping = build_inputs()
    paths = {
        "specification": tmp_path / "spec.md",
        "grants": tmp_path / "grants.sql",
        "migration": tmp_path / "migration.sql",
        "schema_mapping": tmp_path / "mapping.json",
    }
    paths["specification"].write_text(spec, encoding="utf-8")
    paths["grants"].write_text(grants, encoding="utf-8")
    paths["migration"].write_text(migration, encoding="utf-8")
    _write_fixture_source(tmp_path)
    result = validator.validate_files(
        paths["specification"],
        paths["grants"],
        paths["migration"],
        paths["schema_mapping"],
        repository_root=tmp_path,
        invocation="pytest missing input fixture",
    )
    assert result.verdict == "BLOCKED"
    assert result.validation_scope == "FILE_VALIDATION_BLOCKED"
    assert result.to_dict()["validation_scope"] == "FILE_VALIDATION_BLOCKED"
    assert result.exit_code == 1
    assert "INPUT_LOAD_ERROR" in {issue.code for issue in result.issues}


def test_evidence_cli_records_hashes_versions_and_complete_result(tmp_path, capsys):
    spec, grants, migration, mapping = build_inputs()
    files = {
        "spec.md": spec,
        "grants.sql": grants,
        "migration.sql": migration,
        "mapping.json": json.dumps(mapping),
    }
    for name, content in files.items():
        (tmp_path / name).write_text(content, encoding="utf-8")
    _write_fixture_source(tmp_path)
    evidence_path = tmp_path / "evidence.json"
    exit_code = main(
        [
            "--specification", str(tmp_path / "spec.md"),
            "--grants", str(tmp_path / "grants.sql"),
            "--migration", str(tmp_path / "migration.sql"),
            "--schema-mapping", str(tmp_path / "mapping.json"),
            "--repository-root", str(tmp_path),
            "--evidence", str(evidence_path),
        ]
    )
    payload = json.loads(evidence_path.read_text(encoding="utf-8"))
    terminal_payload = json.loads(capsys.readouterr().out)
    assert exit_code == 0
    assert payload["verdict"] == terminal_payload["verdict"] == "PASS"
    assert payload["validation_scope"] == "FILE_VALIDATION"
    assert set(payload["input_hashes"]) == {"specification", "grants", "migration", "schema_mapping"}
    assert payload["integrity_hashes_after"] == payload["input_hashes"]
    assert payload["check_states"]["input_integrity"] == "PASS"
    assert payload["tool_versions"]["python"]
    assert payload["tool_versions"]["pglast"] == "8.8"
    assert payload["validator_source_hashes"]
    assert payload["authorization_notice"].startswith("The Validator does not approve")
    assert len(payload["occurrences"]) == payload["counts"]["grant_occurrences"] + 1


def test_evidence_cli_requires_repository_root(tmp_path):
    with pytest.raises(SystemExit) as error:
        main(
            [
                "--specification", str(tmp_path / "spec.md"),
                "--grants", str(tmp_path / "grants.sql"),
                "--migration", str(tmp_path / "migration.sql"),
                "--schema-mapping", str(tmp_path / "mapping.json"),
                "--evidence", str(tmp_path / "evidence.json"),
            ]
        )

    assert error.value.code == 2
