import { Command } from 'commander';
import { ListUserTasksUseCase } from '../application/usecases/listUserTasksUseCase';
import { CompleteUserTaskUseCase } from '../application/usecases/completeUserTaskUseCase';
import { AxiosUserTaskAdapter } from '../adapter/out/axiosUserTaskAdapter';
import { ConsoleUserTasksPresenter } from '../adapter/out/consoleUserTasksPresenter';
import { AddVariablesUseCase } from '../application/usecases/addVariablesUseCase';
import { AxiosAddVariablesAdapter } from '../adapter/out/axiosAddVariablesAdapter';
import { ConsoleAddVariablesPresenter } from '../adapter/out/consoleAddVariablesPresenter';
import { CreateProcessInstanceUseCase } from '../application/usecases/createProcessInstanceUseCase';
import { AxiosProcessInstanceAdapter } from '../adapter/out/axiosProcessInstanceAdapter';
import { ConsoleProcessInstancePresenter } from '../adapter/out/consoleProcessInstancePresenter';
import { createCamundaCli } from '../adapter/in/camundaCliAdapter';
import { AddProfileUseCase } from '../application/usecases/addProfileUseCase';
import { JsonProfileRepositoryAdapter } from '../adapter/out/jsonProfileRepositoryAdapter';
import { ConsoleProfileNoticePresenter } from '../adapter/out/consoleProfileNoticePresenter';
import { LoadProfilesUseCase } from '../application/usecases/loadProfilesUseCase';
import { ProfileCache, ProfileReadApi } from '../shared/profileCache';
import { AxiosIncidentAdapter } from '../adapter/out/axiosIncidentAdapter';
import { ConsoleIncidentsPresenter } from '../adapter/out/consoleIncidentsPresenter';
import { ListIncidentsUseCase } from '../application/usecases/listIncidentsUseCase';
import { DeployFilesUseCase } from '../application/usecases/deployFilesUseCase';
import { LocalDeploymentFilesAdapter } from '../adapter/out/localDeploymentFilesAdapter';
import { AxiosDeploymentAdapter } from '../adapter/out/axiosDeploymentAdapter';
import { ConsoleDeploymentsPresenter } from '../adapter/out/consoleDeploymentsPresenter';
import { MigrateProcessInstancesUseCase } from '../application/usecases/migrateProcessInstancesUseCase';
import { AxiosMigrationAdapter } from '../adapter/out/axiosMigrationAdapter';
import { ConsoleMigrationsPresenter } from '../adapter/out/consoleMigrationsPresenter';
import { LocalMigrationPlanFileAdapter } from '../adapter/out/localMigrationPlanFileAdapter';
import { RetryIncidentUseCase } from '../application/usecases/retryIncidentUseCase';
import { AxiosIncidentRetryAdapter } from '../adapter/out/axiosIncidentRetryAdapter';
import { ConsoleIncidentRetryPresenter } from '../adapter/out/consoleIncidentRetryPresenter';
import { CreateMigrationBundleUseCase } from '../application/usecases/createMigrationBundleUseCase';
import { LocalMigrationBundleFilesAdapter } from '../adapter/out/localMigrationBundleFilesAdapter';
import { OperateApiUseCase } from '../application/usecases/operateApiUseCase';
import { AxiosOperateApiAdapter } from '../adapter/out/axiosOperateApiAdapter';
import { ConsoleApiResultPresenter } from '../adapter/out/consoleApiResultPresenter';
import { operateMetadata } from '../adapter/out/operateApiSpec';
import { MigrationMonitorUseCase } from '../application/usecases/migrationMonitorUseCase';
import { AxiosMigrationMonitorAdapter } from '../adapter/out/axiosMigrationMonitorAdapter';
import { ConsoleMigrationMonitorPresenter } from '../adapter/out/consoleMigrationMonitorPresenter';
import { GetProcessInstancesUseCase } from '../application/usecases/getProcessInstancesUseCase';
import { AxiosProcessInstanceSearchAdapter } from '../adapter/out/axiosProcessInstanceSearchAdapter';
import { ConsoleProcessInstancesPresenter } from '../adapter/out/consoleProcessInstancesPresenter';
import { DuplicatesUseCase } from '../application/usecases/duplicatesUseCase';
import { AxiosDuplicatesAdapter } from '../adapter/out/axiosDuplicatesAdapter';
import { ConsoleDuplicatesPresenter } from '../adapter/out/consoleDuplicatesPresenter';

export interface CamundaCliBootstrapOptions {
    writeLine?: (line: string) => void;
    writeDiagnostic?: (line: string) => void;
    version?: string;
    homeDirectory?: string;
    workingDirectory?: string;
}

export interface DefaultCamundaCli extends Command {
    initialize(): Promise<void>;
    readonly profiles: ProfileReadApi;
}

export function createDefaultCamundaCli(options: CamundaCliBootstrapOptions = {}): DefaultCamundaCli {
    return createRuntime(options, false).program;
}

function createRuntime(options: CamundaCliBootstrapOptions, deferNotices: boolean): {
    program: DefaultCamundaCli;
    flushNotices: () => void;
} {
    const writeLine = options.writeLine ?? console.log;
    const writeDiagnostic = options.writeDiagnostic ?? console.error;
    let diagnosticCommand = false;
    let deferred = deferNotices;
    const notices: string[] = [];
    const emitNotice = (line: string): void => {
        if (deferred) notices.push(line);
        else (diagnosticCommand ? writeDiagnostic : writeLine)(line);
    };
    const flushNotices = (): void => {
        deferred = false;
        for (const line of notices.splice(0)) emitNotice(line);
    };
    const repository = new JsonProfileRepositoryAdapter(options.homeDirectory, options.workingDirectory);
    const cache = new ProfileCache();
    const loadProfilesInPort = new LoadProfilesUseCase(repository, cache, new ConsoleProfileNoticePresenter(emitNotice));
    let initialization: Promise<void> | undefined;
    const initialize = (): Promise<void> => initialization ??= loadProfilesInPort.loadProfiles();
    const program = createCamundaCli({
        listUserTasksInPort: new ListUserTasksUseCase(cache, new AxiosUserTaskAdapter(), new ConsoleUserTasksPresenter(writeLine)),
        completeUserTaskInPort: new CompleteUserTaskUseCase(cache, new AxiosUserTaskAdapter(), new ConsoleUserTasksPresenter(writeLine)),
        getProcessInstancesInPort: new GetProcessInstancesUseCase(cache, new AxiosProcessInstanceSearchAdapter(), new ConsoleProcessInstancesPresenter(writeLine)),
        duplicatesInPort: new DuplicatesUseCase(cache, new AxiosDuplicatesAdapter(),
            new ConsoleDuplicatesPresenter(writeLine, options.writeLine ? () => false : undefined)),
        addVariablesInPort: new AddVariablesUseCase(cache, new AxiosAddVariablesAdapter(), new ConsoleAddVariablesPresenter(writeLine, writeDiagnostic)),
        createProcessInstanceInPort: new CreateProcessInstanceUseCase(cache, new AxiosProcessInstanceAdapter(), new ConsoleProcessInstancePresenter(writeLine)),
        migrationMonitorInPort: new MigrationMonitorUseCase(cache, new AxiosMigrationMonitorAdapter(), new ConsoleMigrationMonitorPresenter(writeLine)),
        operateApiInPort: new OperateApiUseCase(cache, new AxiosOperateApiAdapter(), new ConsoleApiResultPresenter(writeLine), operateMetadata),
        addProfileInPort: new AddProfileUseCase(repository),
        createMigrationBundleInPort: new CreateMigrationBundleUseCase(new LocalMigrationBundleFilesAdapter(), new LocalMigrationPlanFileAdapter()),
        listIncidentsInPort: new ListIncidentsUseCase(cache, new AxiosIncidentAdapter(), new ConsoleIncidentsPresenter(writeLine)),
        deployFilesInPort: new DeployFilesUseCase(cache, new LocalDeploymentFilesAdapter(), new AxiosDeploymentAdapter(),
            new ConsoleDeploymentsPresenter(writeLine)),
        retryIncidentInPort: new RetryIncidentUseCase(cache, new AxiosIncidentRetryAdapter(), new ConsoleIncidentRetryPresenter(writeLine)),
        version: options.version,
        migrateProcessInstancesInPort: new MigrateProcessInstancesUseCase(cache, new AxiosMigrationAdapter(),
            new ConsoleMigrationsPresenter(writeLine, writeDiagnostic), new LocalMigrationPlanFileAdapter()),
    });
    // Commander identifies the command before required-option checks and preAction.
    // Route startup diagnostics explicitly, without inspecting global process.argv.
    program.hook('preSubcommand', (_parent, command) => {
        if (_parent === program) diagnosticCommand = ['usertasks', 'usertask', 'add-variables', 'create-process-instance', 'api', 'process-instances', 'duplicates', 'incidents', 'incident', 'deploy', 'migrate', 'migration-monitor', 'create-migration-bundle'].includes(command.name());
        flushNotices();
    });
    if (deferNotices) {
        // Help/version may call process.exit before parseAsync returns. Flush root
        // notices before Commander writes those diagnostics, not in finally alone.
        const { writeOut, writeErr } = program.configureOutput();
        program.configureOutput({
            writeOut: (text) => { flushNotices(); writeOut!(text); },
            writeErr: (text) => { flushNotices(); writeErr!(text); },
        });
    }
    program.hook('preAction', initialize);
    // Expose only queries, not the cache's mutation methods, on the runtime.
    const runtime = Object.assign(program, {
        initialize,
        profiles: {
            getProfiles: () => cache.getProfiles(),
            getProfile: (name: string) => cache.getProfile(name),
        },
    });
    return { program: runtime, flushNotices };
}

export async function runDefaultCamundaCli(
    argv: string[] = process.argv,
    options: CamundaCliBootstrapOptions = {},
): Promise<void> {
    const { program, flushNotices } = createRuntime(options, true);
    await program.initialize();
    try {
        await program.parseAsync(argv);
    } finally {
        flushNotices();
    }
}
