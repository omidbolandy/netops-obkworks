# Runtime Grants Static Validator

This tool statically parses a Runtime grants matrix, SQL grant artifact, migration source, and a separately supplied schema-mapping attestation. The grants artifact is limited to supported GRANT statements and explicitly supported prerequisites; arbitrary executable SQL, including SELECT statements, is intentionally rejected. Read-only inspection queries belong in the separate `docs/database/runtime-grants-verification.sql` artifact and are not an input to this validator. The tool has no database driver, network client, or deployment integration. It never executes SQL.

## Runtime and dependencies

- Python 3.13
- `pglast==8.8`
- Test extra: `pytest==8.4.2`
- `requirements-test.lock` pins the direct test/parser packages and resolved test dependencies.

PostgreSQL SQL is parsed through pglast's AST. Regex is used only for the bounded Markdown table structure and supplementary lexical safety diagnostics; it is never a SQL parsing fallback. Parser failure, an unsupported AST node, or unsupported executable SQL prevents PASS.

## Schema mapping input

Supply a separate UTF-8 JSON mapping. Do not generate or infer it from the grant artifact. Its shape is:

```json
{
  "mapping_revision": "OWNER-APPROVED-REVISION",
  "approval": {
    "authority": "Project Owner",
    "status": "APPROVED",
    "reference": "OWNER-APPROVAL-REFERENCE",
    "approver_identity": "OWNER-IDENTITY",
    "approval_date": "YYYY-MM-DD"
  },
  "tables": [
    { "table": "migration_table_name", "schema": "approved_schema_name" }
  ],
  "mapping_hash": "SHA-256 of canonical JSON with mapping_hash omitted"
}
```

The validator checks that the declared Project Owner approval fields are complete, the canonical mapping hash matches, and the mapping contains every parsed migration table exactly once. An unknown table, duplicate or conflicting mapping fails; incomplete or missing approval provenance blocks validation. A PASS only records that the supplied attestation fields met the static contract; it does not itself approve or authenticate the Project Owner, authorize SQL execution, or establish a deployed schema.

## Isolated tests

Run the deterministic validator suite from this directory:

```powershell
python -m pytest tests -q
```

Tests create synthetic in-memory Markdown, SQL, and mapping fixtures, with a focused parser regression that reads the current Permission Matrix specification. They do not run the CLI against or validate the project's actual grants artifact. The verification-query artifact is not a grants artifact and must not be passed to this CLI. Do not pass the actual grants artifact to the CLI without separate Project Owner authorization.

`validate_files` is the only normal public path that can produce an integrity-verified file-validation result. It reads and hashes the actual bytes of all four input files before parsing, re-reads and hashes each one afterward, and marks the result `validation_scope: "FILE_VALIDATION"` only when both complete snapshots match. A missing input, read/hash failure, incomplete snapshot, or changed hash prevents PASS and leaves the result scoped as `FILE_VALIDATION_BLOCKED`; that scope means file validation was attempted but integrity was not verified. The CLI calls this API.

`validate_fixture_texts` is available only for isolated synthetic tests. It computes snapshots of its in-memory fixture values and returns a result explicitly marked `validation_scope: "FIXTURE"`; a fixture PASS does not establish file-validation PASS. Result scope cannot be reassigned through ordinary attribute mutation, and the constructor does not accept a caller-selected scope. This is a result-integrity safeguard, not a security boundary against arbitrary Python reflection, deliberate internal-module manipulation, or code execution in the same process. No caller-supplied hash dictionary or mode flag can authorize verified file scope.

The Section C parser recognizes the exact standalone Section C and Section K heading lines outside fenced code blocks. Each must occur exactly once, in order. Embedded prose, inline code, fenced content, duplicates, missing headings, and reversed boundaries do not select a matrix region. Within those boundaries, it accepts only the complete nine-column approved matrix header. A recognized table's body rows must have both outer pipes and exactly nine cells. The table ends on a blank or unrelated prose line, but identifiable permission-row candidates remain checked until Section K: candidates include lines with at least seven pipe separators, a known table name or Evidence ID from a parsed matrix entry, an Evidence ID-shaped token, or a table-name-like first cell followed by an approved privilege. This catches truncated rows with fewer than seven separators and candidates after prose without rejecting ordinary prose that has none of these features. The rule is intentionally conservative: pipe-heavy prose or prose containing Evidence ID-shaped tokens inside the Section C–K region may be treated as malformed candidates. Alignment separators are accepted only immediately after the matrix header, with both outer pipes, exactly nine cells, and every cell matching the supported `---`, `:---`, `---:`, or `:---:` form (at least three hyphens). Missing, malformed, wrong-width, or unexpected separator-like rows produce a blocking parser issue. This documents the fixture's tested Markdown subset; it does not claim general-purpose Markdown compliance. Other Markdown tables are ignored unless their header resembles a malformed matrix header, in which case validation fails rather than interpreting it as matrix data. Section D remains independently parsed and cross-checked by Evidence ID.

Section D requires the exact eleven-column Evidence Registry header and parses only the contiguous Markdown table following it. Every Registry cell must be nonblank. The parser cross-checks Evidence ID, Table, Privilege, Column / scope, and Disposition against Section C; it does not semantically authenticate the descriptive operation, category, SQL-expression, or privilege-rule text. Those descriptions remain evidence for human review.

The CLI and public validation APIs require an explicit absolute `--repository-root` / `repository_root`; the root is never inferred from the current directory or another input. Registry source paths must be repository-relative, resolve to existing regular files under that root, and must not traverse symlinks, junctions, or detectable Windows reparse points, escape the root, or cite sensitive credential/secret paths covered by the deny list. Their paired line ranges are syntax-checked and must remain within the cited file's line count. Paths and ranges use semicolon-separated pairs; ranges for each path may be comma-separated, with inclusive `N` or `N-M` notation. Cited files are opened only as UTF-8 text to count lines and are never executed. These structural checks establish only that the cited locations exist; they do not prove that the cited content supports the Registry claim.

Path-link detection, canonical resolution, containment checking, and opening are separate filesystem operations. A concurrent filesystem namespace change between these operations could cause a time-of-check/time-of-use (TOCTOU) race. The current implementation does not provide race-free or TOCTOU-safe symlink/reparse-point protection and does not guarantee security against concurrent filesystem changes. The explicitly supplied repository root is the trust boundary for this structural citation validation; low-level handle-relative traversal is intentionally not implemented.

Candidate inspection continues through Section K after prose or blank lines end the active table. A malformed line is an identifiable permission candidate when it has at least seven pipe separators, contains a table name or Evidence ID from an already parsed matrix entry, contains an Evidence-ID-shaped token in a pipe-delimited field, or begins with a table-name-like field followed by an approved privilege. This also catches short rows with fewer than seven separators through known table/Evidence ID or table/privilege structure. Ordinary prose with a single pipe, technical terms, or a plain Evidence-ID-shaped token without pipe delimiters remains prose. Pipe-delimited prose containing an Evidence-ID-shaped token is intentionally treated as ambiguous and blocked; prose formatted like a permission identity can therefore produce a false positive. This limited structural rule is tested but is not general-purpose Markdown parsing.

T29 injects a duplicate occurrence ID into the output of the real GRANT parser to exercise the complete downstream validation and reconciliation path. It verifies preservation and traceability of both affected occurrences; it does not claim the parser naturally creates duplicate IDs.

## Future authorized use

The CLI requires explicit paths for all inputs, an explicit repository root for Registry citations, and an evidence output path. It records input hashes before and after validation, parser/runtime versions, validator source hashes, invocation details, issue collection, occurrence records, verdict, and exit code. It refuses to delete its source or evidence. Evidence output paths should be new and access-controlled.

The validator's schema mapping metadata is supplied by the Project Owner. This tool performs no identity authentication or external approval lookup; human review of the approval reference and approver identity remains a prerequisite. Its static verdict does not authorize role/grant changes, SQL execution, migrations, seeds, bootstrap, Neon/PostgreSQL operations, or deployment.
