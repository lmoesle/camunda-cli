# Command discovery and catalogue

Use the installed CLI as the first discovery source:

```sh
camunda-cli --version
camunda-cli --help
camunda-cli help deploy
camunda-cli api --help
camunda-cli add profile --help
camunda-cli incident retry --help
camunda-cli incidents --help
camunda-cli process-instances get --help
```

All commands accept `-h, --help`. The root accepts `-V, --version`
(uppercase `V`) to print the CLI version; `create-process-instance --version`
selects a process version. There is no `version` subcommand or lowercase `-v` alias.
`help [command]` covers direct children; use nested help for subcommands.
`add`, `incident`, and `process-instances` are groups, not standalone actions.

In syntax below, replace `<...>` and omit optional `[...]` brackets. Quote
values containing spaces. Every cluster command requires explicit
`--profile <name>`; there is no `-p` alias or default profile.

| Command syntax | Purpose and cautions |
| --- | --- |
| `usertasks get --profile <profile> [--filter process-instance <key>] [--json]` | Read all native Camunda 8.7 CREATED tasks (assigned or unassigned). Standard SaaS URLs select Tasklist V1 with Tasklist audience/permission; Self-Managed gateway `/v2` requires Query API alpha opt-in. Follows all pages; default table or one JSON array, `[]` if empty. |
| `usertask <id> complete --profile <profile> --variablen <json>` | Manual execution only: complete one native task through gateway V2 with its configured audience, never Tasklist. Required inline variables object (`'{}'` is valid). ID precedes action. No confirmation, assignment, or retry; verify uncertain outcomes before rerunning. Do not execute under the skill's read-only boundary. |
| `add-variables --profile <profile> --process-instances <json> --variables <json>` | Upsert variables at supplied process instance root scopes. Mutates the cluster; obtain permission first. All three flags are required. |
| `create-process-instance --id <process-definition-id> --version <version> --variables <json> --profile <profile>` | Create one instance through the gateway, without waiting for completion. Mutates the cluster; obtain permission first. All four flags are required. |
| `api ls` | Offline catalogue of 20 supported read-only Operate operations; accepts neither request nor profile. |
| `api <operationId> <request-json> --profile <name>` | Execute a supported read-only Operate operation; see [API usage](api.md). Inline request required. POST searches are read-only. |
| `add profile --name <name> --base-url <url> [options]` | Store connection settings; see [profiles](profiles.md). Writes plaintext credentials locally, without testing them. |
| `incidents --profile <name> [--json]` | List all visible ACTIVE incidents through Operate. Requires OAuth unless `noAuth: true`. Default output is a table; JSON key fields are decimal strings to preserve precision. No process or tenant filter; non-job incidents have no job key. |
| `process-instances get --profile <name> [--filter <json>] [--json]` | Read all visible ACTIVE instances, including those with incidents. Default table skips variable loading; JSON includes all variable scopes and full values. |
| `duplicates --profile <name>` | Read-only report of visible ACTIVE instances (including those with incidents) with identical root and ACTIVE element-local variables in the same deployed definition and tenant. Ignores historical scopes. One row per group links every instance in Operate; no variable values are printed. Uses indexed, non-atomic data. |
| `migration-monitor --profile <name> [--json]` | One-shot read-only Camunda 8.7 report of processes with ACTIVE instances older than the latest visible deployed numeric version (even if that version has no instances). Counts incident-bearing ACTIVE instances. Default table shows name, BPMN process ID, latest version, total active count across versions, and Number of outdated instances (total active instances on older versions, excluding the latest); separates tenants. JSON includes counts per outdated version. Never migrates. |
| `deploy <path> --profile <name> [-r\|--recursive]` | Deploy eligible local files independently. Mutates the cluster. |
| `migrate --profile <name> --migrationPlan <json-or-path>` | Migrate ACTIVE instances of selected source definitions, including instances with incidents. Mutates the cluster. Capital `P` matters; no `--migration-plan` alias. |
| `create-migration-bundle --sourceDir <directory> [--target <file>]` | Recursively combine local migration plans; no profile or cluster required. Writes/replaces the target file. Capital `D` matters. |
| `incident retry --incident <incidentKey> --job <jobKey> --profile <name>` | Set the job's retries to 3, then request incident resolution through the gateway. Mutates the cluster; does not use Operate. |

## Process instance query boundaries

```sh
camunda-cli process-instances get --profile local --filter '{"process-instance":"9007199254740993"}' --json
camunda-cli process-instances get --profile local --filter '{"processDefinition":"order"}'
camunda-cli process-instances get --profile local --filter '{"processDefinition":"order","activity":"reviewTask"}' --json
camunda-cli process-instances get --profile local --filter '{"process-instance":"9007199254740993","processDefinition":"order","activity":"reviewTask"}' --json
```

Omit `--filter` or use `{}` for all ACTIVE instances. All supplied filters combine
with **AND**; only these keys are accepted:

- `process-instance`: positive decimal signed-int64 string, never a JSON number.
  The CLI trims it and normalizes leading zeros.
- `processDefinition`: exact BPMN process ID (`bpmnProcessId`), not a numeric
  definition key or display name. Matches all visible versions and tenants.
- `activity`: exact BPMN flow node ID, **requires `processDefinition`**, even with
  an instance key. Matches currently ACTIVE nodes as indexed, not historical
  completed/terminated execution.

Definition/activity IDs must be nonblank strings and retain their exact bytes.
Validation runs before cached profile lookup or network requests, not startup
profile file loading. Filtering never includes non-ACTIVE instances;
incident-bearing ACTIVE nodes/instances count. Multiple executions of the same
activity never duplicate instance rows. Unknown combinations return no matches.
Activity filtering performs one sequential existence read per candidate
instance; only selected instances load variables in JSON mode.

Instance searches paginate until empty; JSON additionally paginates every
instance's variables across all scopes. Keys are exact decimal strings.
Each instance has `variables: []` when none exist; same-name variables in
different scopes remain separate entries with key and scope identity. Variable
`value` is the raw JSON-encoded string returned by Operate, not a decoded value.
Truncated values require detail retrieval; any failed or inconsistent response
aborts without publishing partial results. JSON prints `[]` for no matches.
The default table skips variables. Protect JSON output: it can contain secrets.
Operate is eventually consistent; this listing is not an atomic snapshot.

## Variable update boundaries

Ask the user for permission for the target instances and variable changes first:

```sh
camunda-cli add-variables --profile local --process-instances '["9007199254740993","9007199254740994"]' --variables '{"var1":"test"}'
```

`--process-instances` requires a nonempty inline JSON array of strings. Each key
must be a positive base-10 signed-int64 identifier (`1`–`9223372036854775807`).
The CLI trims key strings, removes leading zeros, rejects normalized duplicates,
and preserves input order. `--variables` requires a strict inline JSON object
with quoted keys, not a file, array, null, or primitive; `'{}'` is valid. Nested
JSON/null values, large numbers, and ordinary marker-like objects retain their
values. All inputs validate before profile lookup or network requests.

## Process instance creation boundaries

Ask the user for permission before creation. For example, after authorization:

```sh
camunda-cli create-process-instance --id order-process --version -1 --variables '{"orderId":"A-123"}' --profile local
```

Use the exact nonblank BPMN process ID, not a numeric definition key. The CLI
preserves ID bytes, including exterior whitespace. Version accepts a decimal
integer `1`–`2147483647` or `-1` for latest, with exterior whitespace trimmed.
It rejects version tags, `v1`, zero, other negatives, fractions, hex, and exponents.
Variables must be an inline JSON object, including `'{}'`, not a file, array,
null, or primitive. Nested JSON and large numbers retain precision. Inputs
validate before profile lookup or network requests; keep sensitive variables out
of shell history, process listings, and logs.

The selected profile supplies gateway `baseUrl` and authentication, not Operate
or `zeebeUrl`; proxy/cluster prefixes and an existing `/v2` remain intact. The
single creation POST sends `processDefinitionId`, `processDefinitionVersion`,
and `variables`, without waiting for completion. No custom tenant selection is
available. Requests time out after 30 seconds, never follow redirects, and never
automatically retry. Success prints the exact created instance key, not a
completion claim. Check cluster state before rerunning failed or uncertain
creation requests to avoid duplicate instances.

## Migration monitor boundaries

The summary below the table totals active and outdated instances for displayed
processes only (those with outdated instances), not the entire cluster. An empty
report shows zero totals.

With `--json`, print only a JSON array, without a table, summary, or prose; an
empty report is `[]`. Each row contains `processName`, `bpmnProcessId`, optional
`tenantId` (omitted when unspecified), `latestVersion`, `activeInstances`, and
`outdatedVersions`. Keep tenants separate and include only processes with outdated
ACTIVE instances. `activeInstances` counts all versions, including the latest;
`outdatedVersions` contains only older versions with ACTIVE instances, sorted
numerically, with an ACTIVE instance count for each version:

```json
[
  {
    "processName": "Orders",
    "bpmnProcessId": "orders",
    "tenantId": "retail",
    "latestVersion": 3,
    "activeInstances": 9,
    "outdatedVersions": [
      { "version": 1, "activeInstances": 3 },
      { "version": 2, "activeInstances": 2 }
    ]
  }
]
```

Here, four instances on version 3 count only in the total of nine. The flag
changes presentation only, not read-only discovery.

The selected profile needs `operateUrl` and either `noAuth: true` or
`oAuthUrl`, `clientId`, and `clientSecret`; no gateway is used.
Explicit no-auth skips OAuth requests and authentication headers, even with retained
credentials. Use it only for deliberately unauthenticated services, not default C8Run;
false or omitted preserves existing behavior. See [profile examples](profiles.md).
For OAuth, `operateAudience` overrides `audience`, and SaaS requires an audience, as for
`incidents`. Discovery paginates all definitions and ACTIVE instances visible to
the profile, not just definitions with instances. Operate is eventually
consistent, not an atomic snapshot: missing or inconsistent data fails safely;
wait for indexing and retry rather than treating the failure as a clean report.

## Deploy boundaries

Only regular files with exact, case-sensitive `.bpmn`, `.dmn`, or `.form`
suffixes qualify. Directory scans are shallow unless `-r`/`--recursive` is
present. Scans skip symlinks; explicit symlinks fail.

## Migration plans and bundles

`--migrationPlan` accepts a nonempty inline JSON array or a UTF-8 JSON file
path, absolute or relative to the current directory. File inputs must be
regular files, not symlinks. Example plan structure:

```json
[
  {
    "processDefinition": "order-process",
    "sourceVersion": 1,
    "targetVersion": 2,
    "mappingInstructions": [
      { "sourceElementId": "Task_Old", "targetElementId": "Task_New" }
    ]
  }
]
```

- `processDefinition` is the exact BPMN process ID, not a definition key.
  Source and target must resolve to exactly one visible definition each and
  belong to the same tenant.
- Versions mean deployment versions, **not version tags**. Use integers
  `1`–`2147483647` or strings such as `"1"`/`"v1"`. Source and target must differ.
- Use element IDs from the corresponding versions. An empty
  `mappingInstructions: []` is allowed.
- The CLI validates and discovers all plans before mutating anything.
  Chained plans use initial snapshots: a `v2 -> v3` plan does not pick up
  instances newly moved by a preceding `v1 -> v2` plan.

The bundle command recursively reads exact `.json` files under a non-symlink
source directory. Each input must contain a nonempty valid plan array. It
sorts file paths, preserves entry order, normalizes version strings, skips
symlinks/non-JSON files, and excludes the resolved target on reruns.

The default target is `bundled-migrations.json` inside the source directory.
A custom target is absolute or relative to the current directory; its parent
must exist. After validation, bundling atomically replaces a regular target
file. It rejects symlink/special-file targets. Invalid inputs, duplicate
process/source-version selectors, or no inputs fail without changing output.
Bundling does **not** perform migration or validate the cluster's definitions.

## Incident retry boundaries

Before retrying incidents ask the user for permission.

Fix the underlying cause first. Only job incidents qualify. Supply the matching
incident and job keys as positive decimal int64 values
(`1`–`9223372036854775807`); the CLI does not verify their relationship.
The retry count is fixed at 3, with no adjustable flag.

If resolution fails after the job update, retries stay updated without
rollback. Success means the requests were accepted, not that the job
completed.
