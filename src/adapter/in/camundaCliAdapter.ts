import { Command, Option, InvalidArgumentError } from 'commander';
import { ListUserTasksInPort } from '../../application/ports/in/listUserTasksInPort';
import { CompleteUserTaskInPort } from '../../application/ports/in/completeUserTaskInPort';
import { userTaskFilter } from '../../domain/userTask';
import { AddVariablesCommand, AddVariablesInPort } from '../../application/ports/in/addVariablesInPort';
import { CreateProcessInstanceCommand, CreateProcessInstanceInPort } from '../../application/ports/in/createProcessInstanceInPort';
import { AddProfileCommand, AddProfileInPort } from '../../application/ports/in/addProfileInPort';
import { ListIncidentsCommand, ListIncidentsInPort } from '../../application/ports/in/listIncidentsInPort';
import { DeployFilesCommand, DeployFilesInPort } from '../../application/ports/in/deployFilesInPort';
import { MigrateProcessInstancesCommand, MigrateProcessInstancesInPort } from '../../application/ports/in/migrateProcessInstancesInPort';
import { RetryIncidentCommand, RetryIncidentInPort } from '../../application/ports/in/retryIncidentInPort';
import { CreateMigrationBundleCommand, CreateMigrationBundleInPort } from '../../application/ports/in/createMigrationBundleInPort';
import { OperateApiInPort } from '../../application/ports/in/operateApiInPort';
import { MigrationMonitorCommand, MigrationMonitorInPort } from '../../application/ports/in/migrationMonitorInPort';
import { GetProcessInstancesCommand, GetProcessInstancesInPort } from '../../application/ports/in/getProcessInstancesInPort';
import { DuplicatesCommand, DuplicatesInPort } from '../../application/ports/in/duplicatesInPort';

declare const CAMUNDA_CLI_VERSION: string | undefined;

const cliVersion = typeof CAMUNDA_CLI_VERSION === 'string'
    ? CAMUNDA_CLI_VERSION
    : process.env.npm_package_version ?? '0.1.0';

export interface CamundaCliDependencies {
    listUserTasksInPort?: ListUserTasksInPort;
    completeUserTaskInPort?: CompleteUserTaskInPort;
    getProcessInstancesInPort?: GetProcessInstancesInPort;
    duplicatesInPort?: DuplicatesInPort;
    addVariablesInPort?: AddVariablesInPort;
    createProcessInstanceInPort?: CreateProcessInstanceInPort;
    addProfileInPort?: AddProfileInPort;
    listIncidentsInPort?: ListIncidentsInPort;
    deployFilesInPort?: DeployFilesInPort;
    migrateProcessInstancesInPort?: MigrateProcessInstancesInPort;
    retryIncidentInPort?: RetryIncidentInPort;
    createMigrationBundleInPort?: CreateMigrationBundleInPort;
    operateApiInPort?: OperateApiInPort;
    migrationMonitorInPort?: MigrationMonitorInPort;
    version?: string;
}

export function createCamundaCli(dependencies: CamundaCliDependencies): Command {
    const program = new Command();

    program
        .name('camunda-cli')
        .description('CLI for interacting with Camunda 8')
        // Let child commands own their options, including process --version.
        .enablePositionalOptions()
        .version(dependencies.version ?? cliVersion);

    program.command('usertasks')
        .description('Inspect native Camunda 8.7 user tasks (SaaS: Tasklist; Self-Managed: Query API alpha opt-in)')
        .command('get')
        .description('List all CREATED user tasks, assigned or unassigned')
        .argument('[key]', 'process instance key, only with --filter process-instance')
        .requiredOption('--profile <profile>', 'stored gateway profile name')
        .addOption(new Option('--filter <type>', 'process-instance <key> (optional, once)')
            .argParser((value: string, previous?: string) => {
                if (previous !== undefined) throw new InvalidArgumentError('Use --filter process-instance <key> exactly once.');
                return value;
            }))
        .option('--json', 'print one JSON array instead of a table')
        .action(async (key: string | undefined, options: { profile: string; filter?: string; json?: boolean }) => {
            const processInstance = userTaskFilter(options.filter === undefined && key === undefined
                ? undefined : [options.filter ?? '', ...(key === undefined ? [] : [key])]);
            if (!dependencies.listUserTasksInPort) throw new Error('The usertasks get command requires a ListUserTasksInPort dependency.');
            await dependencies.listUserTasksInPort.listUserTasks({ profile: options.profile, processInstance, json: options.json });
        });

    program.command('usertask')
        .description('Complete a native Camunda 8.7 user task; no confirmation or automatic retry')
        .argument('<id>', 'positive signed-int64 user task key')
        .argument('<action>', 'complete')
        .requiredOption('--profile <profile>', 'stored gateway profile name')
        .requiredOption('--variablen <json>', 'inline JSON variables object ({} is valid)')
        .action(async (id: string, action: string, options: { profile: string; variablen: string }) => {
            if (action !== 'complete') throw new Error('The only supported usertask action is complete: usertask <id> complete.');
            if (!dependencies.completeUserTaskInPort) throw new Error('The usertask complete command requires a CompleteUserTaskInPort dependency.');
            await dependencies.completeUserTaskInPort.completeUserTask({ id, profile: options.profile, variables: options.variablen });
        });

    program.command('add-variables')
        .description('Upsert variables in each supplied process instance root scope (Camunda 8.7)')
        .requiredOption('--profile <profile>', 'stored gateway profile name')
        .requiredOption('--process-instances <json>', 'nonempty inline JSON array of process instance key strings')
        .requiredOption('--variables <json>', 'inline JSON object to upsert (no deep merge)')
        .action(async (options: AddVariablesCommand) => {
            if (!dependencies.addVariablesInPort) throw new Error('The add-variables command requires an AddVariablesInPort dependency.');
            await dependencies.addVariablesInPort.addVariables(options);
        });

    program.command('create-process-instance')
        .description('Create a Camunda 8.7 process instance without waiting for completion')
        .requiredOption('--id <process-definition-id>', 'BPMN process ID, not a numeric definition key')
        .requiredOption('--version <version>', 'deployed version (1..2147483647), or -1 for latest')
        .requiredOption('--variables <json>', 'inline JSON object')
        .requiredOption('--profile <profile>', 'stored gateway profile name')
        .action(async (options: CreateProcessInstanceCommand) => {
            if (!dependencies.createProcessInstanceInPort) throw new Error('The create-process-instance command requires a CreateProcessInstanceInPort dependency.');
            await dependencies.createProcessInstanceInPort.createProcessInstance(options);
        });

    program.command('api')
        .description('Call reviewed read-only Operate 8.7 operations; api ls lists supported operations offline')
        .argument('<usecase>', 'exact OpenAPI operationId, or ls')
        .argument('[request-json]', 'inline JSON object with path, query, and body sections')
        .option('--profile <name>', 'stored profile (required except for ls)')
        .addHelpText('after', '\nExamples:\n  api ls\n  api byKey_1 \'{"path":{"key":9007199254740993}}\' --profile local\n  api search_3 \'{"body":{"filter":{"state":"ACTIVE"}}}\' --profile local\n\nOnly read-only requests are supported, including POST searches. Request JSON cannot override endpoints or authentication. For write, change, or delete support, submit a feature request: https://github.com/lmoesle/camunda-cli/issues/new\n')
        .action(async (usecase: string, requestJson: string | undefined, options: { profile?: string }) => {
            if (!dependencies.operateApiInPort) throw new Error('The api command requires an OperateApiInPort dependency.');
            await dependencies.operateApiInPort.invokeApi({ usecase, requestJson, ...options });
        });

    program.command('process-instances')
        .description('Query Camunda 8.7 process instances (read-only)')
        .command('get')
        .description('List all ACTIVE process instances, including instances with incidents')
        .requiredOption('--profile <name>', 'stored Operate profile name (required)')
        .option('--filter <json>', 'AND filters: "process-instance" int64 key string, "processDefinition" BPMN process ID, "activity" ACTIVE flow node ID (requires processDefinition)')
        .option('--json', 'print a JSON array including all variables and full JSON-encoded value strings')
        .action(async (options: GetProcessInstancesCommand) => {
            if (!dependencies.getProcessInstancesInPort) throw new Error('The process-instances get command requires a GetProcessInstancesInPort dependency.');
            await dependencies.getProcessInstancesInPort.getProcessInstances(options);
        });

    program.command('duplicates')
        .description('Report ACTIVE instances with identical variables in the same deployed definition (read-only, Camunda 8.7)')
        .requiredOption('--profile <name>', 'stored Operate profile name', (value: string) => {
            if (!value.trim()) throw new InvalidArgumentError('The duplicates command requires a nonblank profile name.');
            return value;
        })
        .action(async (options: DuplicatesCommand) => {
            if (!dependencies.duplicatesInPort) throw new Error('The duplicates command requires a DuplicatesInPort dependency.');
            await dependencies.duplicatesInPort.findDuplicates(options);
        });

    program.command('migration-monitor')
        .description('Report ACTIVE instances on outdated deployed process versions (read-only, Camunda 8.7)')
        .requiredOption('--profile <name>', 'stored Operate profile name (required)')
        .option('--json', 'print a JSON array instead of a table')
        .action(async (options: MigrationMonitorCommand) => {
            if (!dependencies.migrationMonitorInPort) throw new Error('The migration-monitor command requires a MigrationMonitorInPort dependency.');
            await dependencies.migrationMonitorInPort.monitorMigration(options);
        });

    program.command('migrate')
        .description('Migrate ACTIVE process instances using Camunda 8.7 deployment versions')
        .requiredOption('--profile <name>', 'stored profile name (required)')
        .requiredOption('--migrationPlan <json-or-path>', 'JSON array of migration plan entries or path to a JSON file (required)')
        .action(async (options: MigrateProcessInstancesCommand) => {
            if (!dependencies.migrateProcessInstancesInPort) throw new Error('The migrate command requires a MigrateProcessInstancesInPort dependency.');
            await dependencies.migrateProcessInstancesInPort.migrateProcessInstances(options);
        });

    program.command('create-migration-bundle')
        .description('Combine local migration plan JSON files recursively into one validated array')
        .requiredOption('--sourceDir <directory>', 'directory containing migration plan JSON files (required)')
        .option('--target <file>', 'output file (default: sourceDir/bundled-migrations.json)')
        .action(async (options: CreateMigrationBundleCommand) => {
            if (!dependencies.createMigrationBundleInPort) throw new Error('The create-migration-bundle command requires a CreateMigrationBundleInPort dependency.');
            await dependencies.createMigrationBundleInPort.createMigrationBundle(options);
        });

    program.command('deploy')
        .description('Deploy each .bpmn, .dmn, or .form file independently to Camunda 8.7')
        .argument('<path>', 'file or directory to deploy')
        .requiredOption('--profile <name>', 'stored profile name (required)')
        .option('-r, --recursive', 'include subdirectories')
        .action(async (path: string, options: Omit<DeployFilesCommand, 'path'>) => {
            if (!dependencies.deployFilesInPort) throw new Error('The deploy command requires a DeployFilesInPort dependency.');
            await dependencies.deployFilesInPort.deployFiles({ ...options, path });
        });

    program.command('incident')
        .description('Manage Camunda 8.7 incidents')
        .command('retry')
        .description('Set job retries to 3, then request incident resolution')
        .requiredOption('--incident <incidentKey>', 'incident key (required)')
        .requiredOption('--job <jobKey>', 'failed job key (required)')
        .requiredOption('--profile <name>', 'stored profile name (required)')
        .action(async (options: RetryIncidentCommand) => {
            if (!dependencies.retryIncidentInPort) throw new Error('The incident retry command requires a RetryIncidentInPort dependency.');
            await dependencies.retryIncidentInPort.retryIncident(options);
        });

    program.command('incidents')
        .description('List all ACTIVE incidents through the Camunda 8.7 Operate API')
        .requiredOption('--profile <name>', 'stored profile name (required)')
        .option('--json', 'print a JSON array instead of a table')
        .action(async (options: ListIncidentsCommand) => {
            if (!dependencies.listIncidentsInPort) {
                throw new Error('The incidents command requires a ListIncidentsInPort dependency.');
            }
            await dependencies.listIncidentsInPort.listIncidents(options);
        });

    program.command('add')
        .description('Add stored configuration')
        .command('profile')
        .description('Store a named profile in ~/.lmoesle-camunda-cli/profiles.json (secrets are unencrypted)')
        .requiredOption('--name <name>', 'unique, case-sensitive profile name')
        .requiredOption('--base-url <url>', 'Camunda base URL')
        .option('--client-id <id>', 'OAuth client ID')
        .option('--client-secret <secret>', 'OAuth client secret (stored in cleartext)')
        .option('--audience <audience>', 'OAuth audience')
        .option('--operate-audience <audience>', 'Operate OAuth audience override')
        .option('--oauth-url <url>', 'OAuth URL')
        .option('--operate-url <url>', 'Operate URL')
        .option('--zeebe-url <url>', 'Zeebe URL')
        .option('--no-auth', 'disable authentication for deliberately unauthenticated services')
        .action(async (options: Omit<AddProfileCommand, 'oAuthUrl'> & { oauthUrl?: string; auth?: boolean }) => {
            if (!dependencies.addProfileInPort) {
                throw new Error('The add profile command requires an AddProfileInPort dependency.');
            }
            const { oauthUrl, auth, ...profile } = options;
            await dependencies.addProfileInPort.addProfile({ ...profile, oAuthUrl: oauthUrl, ...(auth === false ? { noAuth: true } : {}) });
        });

    return program;
}

export async function runCamundaCli(dependencies: CamundaCliDependencies, argv: string[] = process.argv): Promise<void> {
    await createCamundaCli(dependencies).parseAsync(argv);
}
