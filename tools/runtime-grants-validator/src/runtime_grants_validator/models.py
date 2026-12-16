from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class MatrixEntry:
    evidence_id: str
    table: str
    privilege: str
    scope: str
    classification: str
    disposition: str
    source_path: str
    source_line: int
    raw_row: str

    @property
    def full_identity(self) -> tuple[str, str, str, str]:
        return (self.table, self.privilege, self.scope, self.evidence_id)

    @property
    def permission_identity(self) -> tuple[str, str, str]:
        return (self.table, self.privilege, self.scope)


@dataclass(frozen=True)
class SchemaColumn:
    name: str
    type_sql: str
    source_path: str
    source_line: int
    quoted_name: bool = False


@dataclass(frozen=True)
class SchemaTable:
    name: str
    schema_identity: str
    source_path: str
    source_line: int
    columns: tuple[SchemaColumn, ...] = ()
    quoted_name: bool = False

    @property
    def identity(self) -> tuple[str, str]:
        return (self.schema_identity, self.name)


@dataclass(frozen=True)
class GrantOccurrence:
    occurrence_id: str
    statement_id: str
    occurrence_index: int
    grantee: str
    schema: str
    table: str | None
    privilege: str
    scope: str
    object_kind: str
    source_path: str
    start_line: int
    end_line: int
    raw_statement: str
    evidence_ids: tuple[str, ...] = ()

    @property
    def identity(self) -> tuple[str, str, str | None, str, str]:
        return (self.grantee, self.schema, self.table, self.privilege, self.scope)


@dataclass(frozen=True)
class ValidationIssue:
    issue_id: str
    code: str
    severity: str
    message: str
    source_path: str | None = None
    source_line: int | None = None
    subject_identity: str | None = None
    evidence: dict[str, Any] = field(default_factory=dict)
    blocking: bool = True
    status: str = "FAIL"


@dataclass
class ValidationResult:
    run_id: str
    verdict: str
    validation_scope: str = field(default="INTERNAL", init=False)
    issues: list[ValidationIssue]
    check_states: dict[str, str]
    counts: dict[str, int]
    input_hashes: dict[str, str]
    integrity_hashes_after: dict[str, str]
    schema_mapping_provenance: dict[str, Any]
    validator_source_hashes: dict[str, str]
    authorization_notice: str
    tool_versions: dict[str, str]
    invocation: str
    start_time: str
    end_time: str
    exit_code: int
    evidence_written_to: str | None = None
    occurrences: list[GrantOccurrence] = field(default_factory=list)

    def __setattr__(self, name: str, value: Any) -> None:
        if name == "validation_scope" and hasattr(self, name):
            raise AttributeError("validation_scope is immutable")
        object.__setattr__(self, name, value)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
