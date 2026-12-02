# camunda-cli

camunda-cli interacts with Camunda 8 clusters to automates generic and/or time-consuming tasks. I created this mainly to fix chores I have to do constantly.

Currently camunda-cli supports camunda 8.7 clusters.

## Usage

Use **Node.js 24 or newer**. Run without installing or install globally to use the `camunda-cli` executable shown in the command examples below:

```sh
npx @lmoesle/camunda-cli <command>
npm install -g @lmoesle/camunda-cli
```

In usage blocks, `<...>` marks a value to replace and `[...]` marks optional input;
do not type the brackets. Quote values containing spaces.
All commands accept `-h, --help`. The root accepts `-V, --version` (uppercase `V`), which prints the CLI version.
`--profile` is command-specific, with no default profile or `-p` alias.
Add-variables, create-process-instance, usertask completion, deploy, migrate, and retry have no dry-run or confirmation prompt. Check your profile and inputs before running them. The `api` command supports only read-only cluster requests.

### add profile

Store a uniquely named connection profile for cluster commands.

```sh
camunda-cli add profile --name <name> --base-url <url> [options]
```

| Flag | Description |
| --- | --- |
| `--name <name>` | Required, unique, trimmed, case-sensitive name; duplicates fail rather than overwrite. |
| `--base-url <url>` | Required gateway REST root for usertasks, usertask completion, add-variables, create-process-instance, deploy, retry, and migrate. |
| `--client-id <id>` | Optional OAuth client ID. |
| `--client-secret <secret>` | Optional OAuth client secret, stored in cleartext. |
| `--audience <audience>` | Optional gateway OAuth audience; also the legacy Operate fallback. |
| `--operate-audience <audience>` | Optional Operate OAuth audience override. |
| `--oauth-url <url>` | Optional OAuth token endpoint for client-credentials authentication. |
| `--operate-url <url>` | Optional Operate service root; required by api, process-instances get, duplicates, incidents, migration-monitor, and migrate. |
| `--zeebe-url <url>` | Optional stored Zeebe URL; current commands do not use it. |
| `--no-auth` | Store `noAuth: true` to disable authentication. |

Creating a profile does not test connectivity or authentication.
Profiles default to `~/.lmoesle-camunda-cli/profiles.json`. If `.lmoesle-camunda-cli/profiles.json` exists in the invocation's current working directory, the CLI reads only that document instead. It never searches ancestor directories or merges profiles with home storage; `{ "profiles": [] }` overrides home with no profiles. Missing local storage falls back to home, but malformed, unreadable, or unsafe local storage fails instead of falling back.

`add profile` always appends to home storage and checks duplicates there, even with a local override. Newly added home profiles remain hidden while the local override is active. **Secrets are unencrypted**, and secret arguments can appear in shell history and process listings. Protect both profile files, their directories, and backups; keep project profile configuration out of version control.

For cluster commands, use HTTP(S) service roots including any SaaS cluster ID or reverse-proxy path prefix, without embedded credentials, query, or fragment.
Cluster commands do not fall back to `--zeebe-url` or environment settings.

- **OAuth:** Supply all three of `--client-id`, `--client-secret`, and `--oauth-url`; partial or blank configuration fails at use. SaaS gateway commands require an audience, normally `zeebe.camunda.io`; SaaS Operate also requires an audience, normally `operate.camunda.io`.
  For a shared SaaS migration profile, set **both** `--audience` and `--operate-audience` and grant access to both APIs. Self-Managed OAuth can omit audiences; incidents and Self-Managed migration use `--audience` when no Operate override is present.
- **No authentication:** Set the JSON boolean `noAuth: true`, or create a profile with `--no-auth`, for deliberately unauthenticated services. This is **not the default C8Run configuration**. All cluster command families (`usertasks`, `usertask`, `add-variables`, `create-process-instance`, `api`, `process-instances get`, `duplicates`, `incidents`, `migration-monitor`, `deploy`, `incident retry`, `migrate`) skip OAuth requests and send no authentication headers. Literal `true` overrides and ignores any retained OAuth settings, even partial or malformed ones. Required service URL validation still applies. Cookie and Basic authentication are not supported.
- **Unchanged defaults:** `noAuth: false` or an omitted `noAuth` preserves existing authentication behavior. Usertasks, usertask completion, add-variables, create-process-instance, deploy, retry, and Self-Managed migrate can still omit all OAuth fields (including audiences) for intentionally unauthenticated services; Operate-only commands otherwise require OAuth.

For deliberately unauthenticated local services, create and select a profile:

```sh
camunda-cli add profile --name local --base-url http://localhost:8080 --operate-url http://localhost:8081 --zeebe-url http://localhost:26500 --no-auth
camunda-cli incidents --profile local
```

The equivalent entry in the `profiles` array is:

```json
{"name":"local","baseUrl":"http://localhost:8080","operateUrl":"http://localhost:8081","zeebeUrl":"http://localhost:26500","noAuth":true}
```

Use a JSON boolean, not the string `"true"`. `zeebeUrl` remains stored-only; no endpoint defaults or fallbacks apply. Select this profile explicitly with `--profile local` on each cluster command.

### api

List the **20 supported read-only operations** from the pinned official Operate 8.7 OpenAPI document, without a profile or network connection:

```sh
camunda-cli api ls
```

The JSON array includes each exact `operationId`, HTTP method, endpoint template, summary, and parameter/body schema references. Use the exact, case-sensitive `operationId` as the use case; names such as `search_3` come from the upstream document, not CLI aliases.

```sh
camunda-cli api <usecase> <request-json> --profile <name>

# Read a process instance; preserve the int64 key exactly.
camunda-cli api byKey_1 '{"path":{"key":9007199254740993}}' --profile local

# Search ACTIVE incidents (one response page; api does not auto-paginate).
camunda-cli api search_3 '{"body":{"filter":{"state":"ACTIVE"},"size":100,"sort":[{"field":"key","order":"ASC"}]}}' --profile local

# Retrieve BPMN XML as a JSON string.
camunda-cli api xmlByKey '{"path":{"key":9007199254740993}}' --profile local
```

Pass **inline JSON**, not a file path. The envelope accepts only these sections:

| Section | Meaning |
| --- | --- |
| `path` | Object mapping the endpoint's `{placeholder}` names to values. Required path parameters must be present; each value becomes one percent-encoded URL segment. |
| `query` | Object mapping spec-defined query parameter names to values. The pinned document currently defines **no query parameters**, so omit this section or use `{}`; unknown parameters fail. |
| `body` | The actual JSON request body, without another wrapper. Omit it to send no body. Explicit `null` is not omission and must satisfy the schema. |

For example, `{"path":{},"query":{},"body":{"size":10}}` invokes a search. Even operations without parameters or a body require a request envelope (`'{}'`). Unknown operationIds, envelope sections, and path/query parameters fail before OAuth or API requests. Validation follows the pinned schemas, including references, types, enums, and signed int32/int64 ranges. Additional body properties remain allowed where OpenAPI permits them. Supply integers as JSON numbers, not quoted strings; the CLI preserves their exact decimal value in requests and responses without JavaScript number rounding.

The pinned upstream schema declares `searchAfter` items as objects even though some upstream examples show primitive cursor values. Validation follows the schema, not those contradictory examples. `api` does not infer additional operations, correct upstream schemas, or use another API version.

Execution requires the selected profile's `operateUrl` and, unless `noAuth: true`, `oAuthUrl`, `clientId`, and `clientSecret`. For OAuth, `operateAudience` overrides the legacy `audience` fallback; SaaS requires an audience, while Self-Managed OAuth can omit it. The CLI preserves reverse-proxy/cluster path prefixes and avoids duplicating a trailing `/v1`. Request JSON cannot override the origin, authentication, or headers. Requests time out after 30 seconds and do not follow redirects.

Stdout contains one pretty-printed JSON value: parsed JSON (including lossless int64 numbers), a JSON string for text/XML, or `null` for an empty response. Startup notices and errors go to stderr.

`api` permits only explicitly reviewed operationId/method/path combinations: 12 GET reads and 8 read-only POST searches. OAuth also uses POST; neither authentication nor search changes cluster state. The upstream document and generated SDK retain all 21 operations, but `api ls` excludes deletion. The CLI rejects deletion and unapproved operations before parsing the request, looking up a profile, authenticating, or contacting the cluster. There is no override flag. For write, change, or delete support, [submit a feature request](https://github.com/lmoesle/camunda-cli/issues/new). Dedicated mutation commands include `usertask <id> complete`, `add-variables`, `create-process-instance`, `deploy`, `migrate`, and `incident retry`; the camunda-cli agent skill must not execute them or use another HTTP client to bypass its read-only boundary.

For provenance, licensing, and regeneration instructions, see [the pinned spec README](resources/operate-8.7/README.md). The checked-in Axios clients come from `@openapitools/openapi-generator-cli generate`. Normal builds and tests run offline without Java; regeneration requires Java and may download the pinned generator. Tests check all 20 supported generated operation dispatches against the vendored document and verify rejection of deletion and unapproved operations.

### usertasks get

List all open native Camunda 8.7 user tasks in the selected profile:

```sh
camunda-cli usertasks get --profile on-prem
camunda-cli usertasks get --profile on-prem --filter process-instance 9007199254740993 --json
```

| Flag | Description |
| --- | --- |
| `--profile <profile>` | Required stored gateway profile; no default. |
| `--filter process-instance <key>` | Optional, at most once. Restrict to one process instance. No other filters are supported. |
| `--json` | Print only one JSON array, or `[]` when empty; default output is a table. |

For standard SaaS gateway URLs, the CLI automatically lists native `CREATED` tasks
through the regional Tasklist endpoint with audience `tasklist.camunda.io`.
Grant the stored client [Tasklist permission](https://docs.camunda.io/docs/8.7/apis-tools/tasklist-api-rest/tasklist-api-rest-authentication/).
Completion still uses the gateway and its configured audience. Self-Managed
listing requires the [8.7 Query API alpha opt-in](https://docs.camunda.io/docs/8.7/apis-tools/camunda-api-rest/specifications/query-user-tasks-alpha/).

### usertask complete

Complete one native user task with an inline variables object:

```sh
camunda-cli usertask 9007199254740993 complete --profile on-prem --variablen '{"vars":"alsJson"}'
camunda-cli usertask 9007199254740993 complete --profile on-prem --variablen '{}'
```

### add-variables

Upsert the same variables in each supplied process instance's root scope on Camunda 8.7.

```sh
camunda-cli add-variables --profile local --process-instances '["9007199254740993","9007199254740994"]' --variables '{"var1":"test","items":[1,2]}'
```

| Flag | Description |
| --- | --- |
| `--profile <profile>` | Required trimmed, case-sensitive stored profile name; no default. |
| `--process-instances <json>` | Required nonempty inline JSON array of process instance key **strings**. |
| `--variables <json>` | Required strict inline JSON object with quoted keys; `'{}'` is valid. No file paths, JSON5, arrays, null, or primitives. Nested JSON/null values and large numbers retain precision. |

### create-process-instance

Create one process instance on Camunda 8.7 without waiting for completion.

```sh
camunda-cli create-process-instance --id order-process --version -1 --variables '{"orderId":"A-123","items":[1,2]}' --profile local
```

| Flag | Description |
| --- | --- |
| `--id <process-definition-id>` | Required exact BPMN process ID, not a numeric definition key. Nonblank IDs retain their exact bytes. |
| `--version <version>` | Required deployed decimal integer version from `1` to `2147483647`, or `-1` for latest. Not a version tag; fractions, exponents, and `v1` fail. |
| `--variables <json>` | Required inline JSON object, including `'{}'`; not a file, array, null, or primitive. Nested content and large numbers retain precision. |
| `--profile <profile>` | Required trimmed, case-sensitive stored profile name. |

### deploy

Deploy each eligible resource file independently to the selected cluster.

```sh
camunda-cli deploy <path> --profile <name> [--recursive]
```

`<path>` is a required file or directory; only regular files with exact,
case-sensitive `.bpmn`, `.dmn`, or `.form` suffixes qualify.

| Flag | Description |
| --- | --- |
| `--profile <name>` | Required stored, case-sensitive profile name; uses its gateway REST root and authentication. |
| `-r, --recursive` | Include subdirectories; defaults to a shallow directory scan. |

Directory scans skip symlinks; explicitly supplied symlinks are rejected.
**Each file uses a separate deployment request and transaction**, so cross-file same-deployment bindings are unsupported.
Deployment stops on the first failure; earlier successes remain committed. Check cluster state before rerunning if the failed request's outcome is uncertain.

### process-instances get

List all visible **ACTIVE** process instances, including instances with incidents:

```sh
camunda-cli process-instances get --profile local
camunda-cli process-instances get --profile local --filter '{"processDefinition":"order"}'
camunda-cli process-instances get --profile local --filter '{"processDefinition":"order","activity":"reviewTask"}' --json
camunda-cli process-instances get --profile local --filter '{"process-instance":"9007199254740993"}' --json
camunda-cli process-instances get --profile local --filter '{"process-instance":"9007199254740993","processDefinition":"order","activity":"reviewTask"}' --json
```

`--profile` is required. Omitted filters and `{}` select all ACTIVE instances.
The optional `--filter` combines these selectors with **AND**:

- `process-instance`: positive decimal int64 **string** key.
- `processDefinition`: exact BPMN process ID (`bpmnProcessId`), not a numeric
  definition key or display name; matches all visible versions and tenants.
- `activity`: exact BPMN flow node ID; **requires `processDefinition`**. Matches
  currently ACTIVE flow nodes as indexed, not completed/terminated history.

### duplicates

```sh
camunda-cli duplicates --profile local
```

Find groups of two or more visible **ACTIVE** Camunda 8.7 process instances,
including instances with incidents, that have identical variables. The command
compares instances only within the same deployed process definition, version,
and tenant.

- Compares case-sensitive names and full JSON values in the root and **ACTIVE**
  element-local scopes. Ignores historical variables from completed or terminated
  scopes. Active local scopes match by BPMN element ID and type, with variables
  in the same scope kept together. Repeated scopes must have the same contents
  and multiplicity, but their order does not matter.
- Ignores JSON whitespace and object property order, but preserves array order,
  value types, and exact numeric magnitude (`1` equals `1.0`, but a missing
  variable does not equal `null`). Empty variable sets can match.
- Prints one row per group with the BPMN process ID, version, tenant if present,
  count, and a link for every exact instance key. Interactive terminals get
  key-labelled links; redirected output and dumb terminals get full copyable
  URLs based on the profile's `operateUrl`. The report never prints variable values.

The command is read-only and uses indexed Operate data, not an atomic snapshot.
Indexing delays or concurrent changes can affect findings. If a required read
fails or data is inconsistent, the command fails without printing a partial
report. Finding duplicates is not an error and does not change any instances.

### migration-monitor

```sh
camunda-cli migration-monitor --profile <name> [--json]
```

Run a one-shot, read-only Camunda report of processes with ACTIVE instances on
versions older than their latest visible deployed numeric version.

By default, print a table and summary. Add `--json` to print only a JSON array,
with no table or summary (`[]` when no processes have outdated ACTIVE instances).
Each row represents one process and tenant; `tenantId` is omitted when unspecified.
`activeInstances` counts ACTIVE instances across all versions, including the latest.
`outdatedVersions` lists only older versions with ACTIVE instances, sorted numerically,
with an ACTIVE instance count for each version. For example, four latest-version
instances contribute to the total of nine below, but not to `outdatedVersions`:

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

The flag changes only presentation; discovery remains read-only and includes
incident-bearing ACTIVE instances.

### migrate

Migrate all ACTIVE instances of each selected source definition, including instances with incidents.

```sh
camunda-cli migrate --profile <name> --migrationPlan <json-or-path>
```

| Flag | Description |
| --- | --- |
| `--profile <name>` | Required stored, case-sensitive profile name; gateway and Operate roots must address the same cluster. |
| `--migrationPlan <json-or-path>` | Required nonempty inline JSON array or UTF-8 JSON file path, absolute or relative to the current directory; the file must be regular and not a symlink. Capital `P` is required; there is no `--migration-plan` alias. |

For example, pass this array as a quoted inline value or save it in a JSON file:

```json
[
  {
    "processDefinition":"order-process",
    "sourceVersion":1,
    "targetVersion":2,
    "mappingInstructions":
    [
      {
        "sourceElementId":"Task_Old",
        "targetElementId":"Task_New"
        }
    ]
  }
]
```

- `processDefinition` is the exact BPMN process ID, not a definition key. Source and target must each resolve to exactly one visible definition and belong to the same tenant.
- Versions are **deployment versions, not version tags**: integers from `1` to `2147483647`, or strings such as `"1"` or `"v1"`; source and target must differ.
  Mappings use element IDs from the corresponding versions; an empty `mappingInstructions: []` is allowed.
- The CLI validates the plan and discovers **all plans before any mutation**.
  Chained plans use initial snapshots: a `v2 -> v3` plan does not pick up instances newly moved by a preceding `v1 -> v2` plan.

### create-migration-bundle

Combine local migration plan files into one plan without a cluster connection or profile.

```sh
camunda-cli create-migration-bundle --sourceDir <directory> [--target <file>]
camunda-cli migrate --profile <name> --migrationPlan <directory>/bundled-migrations.json
```

| Flag | Description |
| --- | --- |
| `--sourceDir <directory>` | Required existing non-symlink directory; recursively discover regular files with the exact `.json` suffix. Capital `D` is required. |
| `--target <file>` | Optional output path, relative to the current working directory or absolute. Defaults to `bundled-migrations.json` inside sourceDir. The parent directory must already exist. |

Every input file must contain a nonempty migration plan array using the schema described under `migrate`.
The command sorts file paths, preserves each array's entry order, and normalizes version strings to numbers.
It skips symlinks and non-JSON files and excludes the resolved target path on reruns.
Invalid JSON, invalid plans, duplicate process/source-version selectors (including across files), or no input files fail without changing the output.
After validating all inputs and the combined plan, the command atomically replaces a regular target file using a temporary file in the same directory. Symlink and special-file targets are rejected.

### incidents

List all ACTIVE incidents visible through the selected profile's Operate connection.

```sh
camunda-cli incidents --profile <name> [--json]
```

| Flag | Description |
| --- | --- |
| `--profile <name>` | Required stored, case-sensitive profile name with Operate root and either `noAuth: true` or OAuth token URL, client ID, and client secret. |
| `--json` | Print a JSON array instead of the default table; key fields are decimal strings to preserve precision. |

The listing has no process or tenant filter. Non-job incidents have no job key.

### incident retry

Set a failed job's retries to 3, then request resolution of its incident.

```sh
camunda-cli incident retry --incident <incidentKey> --job <jobKey> --profile <name>
```

| Flag | Description |
| --- | --- |
| `--incident <incidentKey>` | Required positive decimal int64 incident key (`1`–`9223372036854775807`). |
| `--job <jobKey>` | Required matching job key, with the same decimal int64 range; the CLI does not verify the relationship. |
| `--profile <name>` | Required stored, case-sensitive profile name; uses its gateway REST root and authentication, not Operate. |

Fix the underlying cause first; only job incidents are supported. The retry count is fixed, with no adjustable flag.
If resolution fails after the job update, retries remain updated with no rollback. Check state before rerunning.
Success means the requests were accepted, **not that the job completed**.

### Help and version

Show command help or the installed CLI version.

```sh
camunda-cli --help
camunda-cli help deploy
camunda-cli help duplicates
camunda-cli process-instances get --help
camunda-cli --version
```

`help [command]` covers direct children of the current command; use nested help as shown for subcommands. `add`, `incident`, and `process-instances` are command groups, not standalone actions.
Use `-h, --help` on any command and root `-V, --version`; there is no `version` subcommand or lowercase `-v` alias.
