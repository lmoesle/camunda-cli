import { ScopedVariables } from '../../../domain/duplicates';
import { MonitorDefinition, MonitorInstance } from '../../../domain/migrationMonitor';
import { OperateConnection } from '../../../domain/operateConnection';

export interface DuplicatesSession {
    discover(): Promise<{ definitions: MonitorDefinition[]; instances: MonitorInstance[] }>;
    /** Read current root and ACTIVE element-local variables only. */
    readScopedVariables(instance: MonitorInstance): Promise<ScopedVariables[]>;
}

export interface DuplicatesOutPort {
    open(connection: OperateConnection): Promise<DuplicatesSession>;
}
