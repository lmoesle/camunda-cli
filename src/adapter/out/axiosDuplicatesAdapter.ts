import axios, { AxiosInstance } from 'axios';
import { DuplicatesOutPort, DuplicatesSession } from '../../application/ports/out/duplicatesOutPort';
import { inconsistentDuplicateData, ScopedVariables } from '../../domain/duplicates';
import { MonitorInstance } from '../../domain/migrationMonitor';
import { OperateConnection } from '../../domain/operateConnection';
import { discoverActiveDeployments } from './axiosMigrationMonitorAdapter';
import { hydrateProcessInstanceVariable, searchProcessInstanceVariables } from './axiosProcessInstanceSearchAdapter';
import { FlowNodeInstanceTypeEnum } from './generated/operate/api';
import { OperateSearchSession, readOperateKey } from './operateSearchSession';

const localTypes = new Set<string>(Object.values(FlowNodeInstanceTypeEnum).filter((type) =>
    type !== 'PROCESS' && type !== 'UNSPECIFIED' && type !== 'UNKNOWN'));
// Operate 8.7 indexes this concrete type, but the vendored API enum omits it.
localTypes.add('AD_HOC_SUB_PROCESS');

export class AxiosDuplicatesAdapter implements DuplicatesOutPort {
    constructor(private readonly http: AxiosInstance = axios.create()) {}

    async open(connection: OperateConnection): Promise<DuplicatesSession> {
        // Request bytes so malformed UTF-8 cannot become a replacement character
        // and compare equal to a genuinely stored replacement character.
        const session = await OperateSearchSession.open(this.http, connection, inconsistentDuplicateData, 'report', 'arraybuffer');
        return {
            discover: () => discoverActiveDeployments(session, 'Operate duplicate-check discovery'),
            readScopedVariables: (instance) => readScopedVariables(session, instance),
        };
    }
}

async function readScopedVariables(session: OperateSearchSession, instance: MonitorInstance): Promise<ScopedVariables[]> {
    const variables = await searchProcessInstanceVariables(session, 'Operate duplicate-check variable search', instance);
    // Cache closed executions as null so repeated variables do not re-read them.
    const scopes = new Map<string, ScopedVariables | null>();
    for (const variable of variables) {
        if (foreignTenant(variable.tenantId, instance)) throw inconsistentDuplicateData();
        let scope = scopes.get(variable.scopeKey);
        if (scope === undefined) {
            const element = variable.scopeKey === instance.key ? undefined : await resolveActiveElement(session, instance, variable.scopeKey);
            scope = element === null ? null : { element, variables: [] };
            scopes.set(variable.scopeKey, scope);
        }
        if (scope === null) continue;
        const full = await hydrateProcessInstanceVariable(session, instance, variable);
        if (foreignTenant(full.tenantId, instance)) throw inconsistentDuplicateData();
        scope.variables.push({ name: full.name, value: full.value });
    }
    return [...scopes.values()].filter((scope) => scope !== null);
}

async function resolveActiveElement(session: OperateSearchSession, instance: MonitorInstance, key: string):
Promise<NonNullable<ScopedVariables['element']> | null> {
    const node = await session.read('byKey_4', 'Operate duplicate-check scope detail', { key });
    if (readOperateKey(node.key, inconsistentDuplicateData) !== key ||
        readOperateKey(node.processInstanceKey, inconsistentDuplicateData) !== instance.key ||
        foreignTenant(node.tenantId, instance)) throw inconsistentDuplicateData();
    // Historical executions may still point to the deployed definition they
    // completed on, even after the owning instance migrated.
    if (node.state === 'COMPLETED' || node.state === 'TERMINATED') return null;
    if (node.state !== 'ACTIVE' || (node.processDefinitionKey !== undefined &&
            readOperateKey(node.processDefinitionKey, inconsistentDuplicateData) !== instance.processDefinitionKey) ||
        typeof node.flowNodeId !== 'string' || !node.flowNodeId.trim() ||
        typeof node.type !== 'string' || !localTypes.has(node.type)) throw inconsistentDuplicateData();
    return { id: node.flowNodeId, type: node.type };
}

function foreignTenant(tenant: unknown, instance: MonitorInstance): boolean {
    // Older indexed entries can omit redundant tenant data. The instance key
    // remains required for ownership; reject any conflicting tenant that is present.
    return tenant !== undefined && tenant !== instance.tenantId;
}
