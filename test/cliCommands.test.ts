import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { CamundaCliDependencies, createCamundaCli, createDefaultCamundaCli } from '../src';

function overrideExits(program: Command): Command {
    program.exitOverride().configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
    program.commands.forEach(overrideExits);
    return program;
}

describe('supported CLI commands', () => {
    let home: string;

    beforeEach(async () => {
        home = await mkdtemp(path.join(tmpdir(), 'camunda-commands-'));
        jest.spyOn(process, 'cwd').mockReturnValue(home);
    });
    afterEach(async () => {
        jest.restoreAllMocks();
        await rm(home, { recursive: true, force: true });
    });

    test.each(['injected', 'default'])('%s runtime exposes only supported commands without startup I/O', async (runtime) => {
        const writeLine = jest.fn();
        const program = overrideExits(runtime === 'default'
            ? createDefaultCamundaCli({ homeDirectory: home, writeLine }) : createCamundaCli({}));
        expect(program.commands.map((command) => command.name())).toEqual(['usertasks', 'usertask', 'add-variables', 'create-process-instance', 'api', 'process-instances', 'duplicates', 'migration-monitor', 'migrate', 'create-migration-bundle', 'deploy', 'incident', 'incidents', 'add']);
        expect(program.commands.find((command) => command.name() === 'process-instances')!.commands.map((command) => command.name()))
            .toEqual(['get']);
        expect(program.commands.find((command) => command.name() === 'incident')!.commands.map((command) => command.name()))
            .toEqual(['retry']);
        expect(program.commands.find((command) => command.name() === 'add')!.commands.map((command) => command.name()))
            .toEqual(['profile']);
        expect(program.helpInformation()).not.toMatch(/download|hello-world/);
        await expect(program.parseAsync(['--help'], { from: 'user' })).rejects.toMatchObject({ code: 'commander.helpDisplayed', exitCode: 0 });
        expect(writeLine).not.toHaveBeenCalled();
        expect(await readdir(home)).toEqual([]);
    });

    test.each([
        ['download'], ['download', 'files'], ['download', 'file', 'example-id'],
        ['hello-world'], ['hello-world', 'Camunda'],
    ])('rejects removed command argv %j in both runtimes', async (...args) => {
        for (const program of [createCamundaCli({}), createDefaultCamundaCli({ homeDirectory: home, writeLine: jest.fn() })]) {
            const writeErr = jest.fn();
            overrideExits(program).configureOutput({ writeErr });
            await expect(program.parseAsync(args, { from: 'user' })).rejects.toMatchObject({
                code: 'commander.unknownCommand', exitCode: 1,
            });
            expect(writeErr).toHaveBeenCalledWith(expect.stringContaining(`unknown command '${args[0]}'`));
        }
        expect(await readdir(home)).toEqual([]);
    });
});

const scenarios: {
    name: string;
    args: string[];
    dependencies: (action: jest.Mock) => CamundaCliDependencies;
    expected: object;
    missingPort: string;
}[] = [
    ...[{}, { json: true }, ...[
        '{}', '{"process-instance":"1"}', '{"processDefinition":"order"}',
        '{"process-instance":"1","processDefinition":"order"}', '{"processDefinition":"order","activity":"task"}',
        '{"process-instance":"1","processDefinition":"order","activity":"task"}',
    ].flatMap((filter) => [{ filter }, { json: true, filter }])].map((options: { json?: boolean; filter?: string }) => ({
        name: `process-instances get ${JSON.stringify(options)}`,
        args: ['process-instances', 'get', '--profile', 'local', ...(options.json ? ['--json'] : []),
            ...(options.filter ? ['--filter', options.filter] : [])],
        dependencies: (getProcessInstances: jest.Mock) => ({ getProcessInstancesInPort: { getProcessInstances } }),
        expected: { profile: 'local', ...options }, missingPort: 'GetProcessInstancesInPort',
    })),
    {
        name: 'usertasks get', args: ['usertasks', 'get', '--profile', 'on-prem', '--filter', 'process-instance', '123', '--json'],
        dependencies: (listUserTasks) => ({ listUserTasksInPort: { listUserTasks } }),
        expected: { profile: 'on-prem', processInstance: '123', json: true }, missingPort: 'ListUserTasksInPort',
    },
    {
        name: 'usertask complete', args: ['usertask', '123', 'complete', '--profile', 'on-prem', '--variablen', '{}'],
        dependencies: (completeUserTask) => ({ completeUserTaskInPort: { completeUserTask } }),
        expected: { id: '123', profile: 'on-prem', variables: '{}' }, missingPort: 'CompleteUserTaskInPort',
    },
    {
        name: 'add-variables', args: ['add-variables', '--profile', 'local', '--process-instances', '["1"]', '--variables', '{}'],
        dependencies: (addVariables) => ({ addVariablesInPort: { addVariables } }),
        expected: { profile: 'local', processInstances: '["1"]', variables: '{}' }, missingPort: 'AddVariablesInPort',
    },
    {
        name: 'create-process-instance', args: ['create-process-instance', '--id', 'p', '--version', '-1', '--variables', '{}', '--profile', 'local'],
        dependencies: (createProcessInstance) => ({ createProcessInstanceInPort: { createProcessInstance } }),
        expected: { id: 'p', version: '-1', variables: '{}', profile: 'local' }, missingPort: 'CreateProcessInstanceInPort',
    },
    {
        name: 'duplicates', args: ['duplicates', '--profile', 'local'],
        dependencies: (findDuplicates) => ({ duplicatesInPort: { findDuplicates } }),
        expected: { profile: 'local' }, missingPort: 'DuplicatesInPort',
    },
    {
        name: 'migration-monitor', args: ['migration-monitor', '--profile', 'local'],
        dependencies: (monitorMigration) => ({ migrationMonitorInPort: { monitorMigration } }),
        expected: { profile: 'local' }, missingPort: 'MigrationMonitorInPort',
    },
    {
        name: 'migration-monitor --json', args: ['migration-monitor', '--profile', 'local', '--json'],
        dependencies: (monitorMigration) => ({ migrationMonitorInPort: { monitorMigration } }),
        expected: { profile: 'local', json: true }, missingPort: 'MigrationMonitorInPort',
    },
    {
        name: 'api', args: ['api', 'byKey_1', '{"path":{"key":1}}', '--profile', 'local'],
        dependencies: (invokeApi) => ({ operateApiInPort: { invokeApi } }),
        expected: { usecase: 'byKey_1', requestJson: '{"path":{"key":1}}', profile: 'local' }, missingPort: 'OperateApiInPort',
    },
    {
        name: 'create-migration-bundle', args: ['create-migration-bundle', '--sourceDir', 'plans', '--target', 'bundle.json'],
        dependencies: (createMigrationBundle) => ({ createMigrationBundleInPort: { createMigrationBundle } }),
        expected: { sourceDir: 'plans', target: 'bundle.json' }, missingPort: 'CreateMigrationBundleInPort',
    },
    {
        name: 'add profile', args: ['add', 'profile', '--name', 'local', '--base-url', 'xxx'],
        dependencies: (addProfile) => ({ addProfileInPort: { addProfile } }),
        expected: { name: 'local', baseUrl: 'xxx', oAuthUrl: undefined }, missingPort: 'AddProfileInPort',
    },
    {
        name: 'incidents', args: ['incidents', '--profile', 'local', '--json'],
        dependencies: (listIncidents) => ({ listIncidentsInPort: { listIncidents } }),
        expected: { profile: 'local', json: true }, missingPort: 'ListIncidentsInPort',
    },
    {
        name: 'deploy', args: ['deploy', 'models', '--profile', 'local', '-r'],
        dependencies: (deployFiles) => ({ deployFilesInPort: { deployFiles } }),
        expected: { path: 'models', profile: 'local', recursive: true }, missingPort: 'DeployFilesInPort',
    },
    {
        name: 'migrate', args: ['migrate', '--profile', 'local', '--migrationPlan', '[]'],
        dependencies: (migrateProcessInstances) => ({ migrateProcessInstancesInPort: { migrateProcessInstances } }),
        expected: { profile: 'local', migrationPlan: '[]' }, missingPort: 'MigrateProcessInstancesInPort',
    },
    {
        name: 'incident retry', args: ['incident', 'retry', '--incident', '1', '--job', '2', '--profile', 'local'],
        dependencies: (retryIncident) => ({ retryIncidentInPort: { retryIncident } }),
        expected: { incident: '1', job: '2', profile: 'local' }, missingPort: 'RetryIncidentInPort',
    },
];

test.each(scenarios)('$name dispatches with only its own port and checks missing dependencies at invocation', async (scenario) => {
    const action = jest.fn().mockResolvedValue(undefined);
    await createCamundaCli(scenario.dependencies(action)).parseAsync(scenario.args, { from: 'user' });
    expect(action.mock.calls).toEqual([[scenario.expected]]);
    const program = createCamundaCli({});
    expect(program.helpInformation()).toContain(scenario.args[0]);
    await expect(program.parseAsync(scenario.args, { from: 'user' })).rejects.toThrow(scenario.missingPort);
});
