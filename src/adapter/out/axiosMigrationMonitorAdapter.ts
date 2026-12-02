import axios, { AxiosInstance } from 'axios';
import { LosslessNumber } from 'lossless-json';
import { MigrationMonitorOutPort } from '../../application/ports/out/migrationMonitorOutPort';
import { OperateConnection } from '../../domain/operateConnection';
import { inconsistentMonitorData, MonitorDefinition, MonitorInstance } from '../../domain/migrationMonitor';
import { OperateSearchSession, readOperateKey } from './operateSearchSession';

export class AxiosMigrationMonitorAdapter implements MigrationMonitorOutPort {
    constructor(private readonly http: AxiosInstance = axios.create()) {}

    async discover(connection: OperateConnection): Promise<{ definitions: MonitorDefinition[]; instances: MonitorInstance[] }> {
        const session = await OperateSearchSession.open(this.http, connection, inconsistentMonitorData, 'report');
        return discoverActiveDeployments(session, 'Operate migration monitor discovery');
    }
}

export async function discoverActiveDeployments(session: OperateSearchSession, operation: string):
Promise<{ definitions: MonitorDefinition[]; instances: MonitorInstance[] }> {
    const invalid = session.inconsistent;
    const definitions = await session.search('search_2', operation, {}, (item): MonitorDefinition => {
        if (item.name !== undefined && item.name !== null && typeof item.name !== 'string') throw invalid();
        return { key: readOperateKey(item.key, invalid), bpmnProcessId: processId(item.bpmnProcessId, invalid),
            version: numericVersion(item.version, invalid), name: typeof item.name === 'string' ? item.name : undefined,
            ...tenant(item, invalid) };
    });
    const instances = await session.search('search_1', operation, { state: 'ACTIVE' }, (item): MonitorInstance => {
        if (item.state !== 'ACTIVE') throw invalid();
        return { key: readOperateKey(item.key, invalid), processDefinitionKey: readOperateKey(item.processDefinitionKey, invalid),
            bpmnProcessId: processId(item.bpmnProcessId, invalid), processVersion: numericVersion(item.processVersion, invalid),
            ...tenant(item, invalid) };
    });
    return { definitions, instances };
}

function numericVersion(value: unknown, invalid: () => Error): number {
    if (!(value instanceof LosslessNumber) || !/^\d+$/.test(value.value)) throw invalid();
    const version = Number(value.value);
    if (version < 1 || version > 2147483647) throw invalid();
    return version;
}

function processId(value: unknown, invalid: () => Error): string {
    if (typeof value !== 'string' || !value.trim()) throw invalid();
    return value;
}

function tenant(item: Record<string, unknown>, invalid: () => Error): { tenantId?: string } {
    if (item.tenantId === undefined) return {};
    if (typeof item.tenantId !== 'string') throw invalid();
    return { tenantId: item.tenantId };
}
