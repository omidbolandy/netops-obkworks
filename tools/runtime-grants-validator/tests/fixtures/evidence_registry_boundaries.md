## C. Complete permission matrix

| Table | Privilege | Column | Evidence ID | Exact repository-relative source | Line range | Evidence category | Justification | Disposition |
|---|---|---|---|---|---:|---|---|---|
| fixture_table | SELECT | c_00 | E-001 | fixture/source.js | 1 | fixture | test row | RETAIN |
| fixture_table | UPDATE | c_01 | E-002 | fixture/source.js | 2 | fixture | test row | RETAIN |

## K. Non-table Runtime Privileges

| Prerequisite | Exact source evidence |
|---|---|
| Database CONNECT | fixture only |

## D. Evidence and provenance registry

| Evidence ID | Table | Privilege | Column / scope | Exact SQL operation or query | Exact source path(s) | Exact line range(s) | Evidence category | Actual SQL expression or target use | Applicable PostgreSQL privilege rule | Disposition |
|---|---|---|---|---|---|---|---|---|---|---|
| E-001 | fixture_table | SELECT | c_00 | GRANT SELECT | fixture/source.js | 1 | fixture | test row | fixture privilege rule | RETAIN |
| E-002 | fixture_table | UPDATE | c_01 | GRANT UPDATE | fixture/source.js | 2 | fixture | test row | fixture privilege rule | RETAIN |

| Locked relation | Exact lock-query source | Existing UPDATE evidence |
|---|---|---|
| devices | fixture/locking.js | E-002 |
| interfaces | fixture/locking.js | E-002 |
| network_prefixes | fixture/locking.js | E-002 |
| relation_04 | fixture/locking.js | E-002 |
| relation_05 | fixture/locking.js | E-002 |
| relation_06 | fixture/locking.js | E-002 |
| relation_07 | fixture/locking.js | E-002 |
| relation_08 | fixture/locking.js | E-002 |
| relation_09 | fixture/locking.js | E-002 |
| relation_10 | fixture/locking.js | E-002 |
| relation_11 | fixture/locking.js | E-002 |
| relation_12 | fixture/locking.js | E-002 |
