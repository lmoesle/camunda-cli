import axios, { AxiosInstance } from 'axios';
import { LosslessNumber, stringify } from 'lossless-json';
import { ProcessInstanceSearchOutPort } from '../../application/ports/out/processInstanceSearchOutPort';
import { OperateConnection } from '../../domain/operateConnection';
import { ProcessInstanceQuery, ProcessInstanceVariable, QueriedProcessInstance } from '../../domain/processInstanceQuery';
import { asRecord, OperateSearchSession, readOperateKey } from './operateSearchSession';

const queryOperation = 'Operate process instance query';

export class AxiosProcessInstanceSearchAdapter implements ProcessInstanceSearchOutPort {
    constructor(private readonly http: AxiosInstance = axios.create()) {}

    async searchActiveProcessInstances(connection: OperateConnection, query: ProcessInstanceQuery): Promise<QueriedProcessInstance[]> {
        const session = await OperateSearchSession.open(this.http, connection, inconsistent, 'query');
        const candidates = await session.search('search_1', queryOperation,
            { state: 'ACTIVE', ...(query.key ? { key: new LosslessNumber(query.key) } : {}),
                ...(query.processDefinition !== undefined ? { bpmnProcessId: query.processDefinition } : {}) }, (item) => {
                const instance = decodeInstance(item);
                if (query.key !== undefined && instance.key !== query.key) throw inconsistent();
                if (query.processDefinition !== undefined && instance.bpmnProcessId !== query.processDefinition) throw inconsistent();
                return instance;
            });
        const instances: QueriedProcessInstance[] = [];
        for (const instance of candidates) {
            if (query.activity === undefined || await this.hasActiveActivity(session, instance, query.activity)) {
                instances.push(instance);
            }
        }
        if (query.includeVariables) {
            for (const instance of instances) {
                for (const variable of await searchProcessInstanceVariables(session, queryOperation, instance)) {
                    instance.variables.push(await hydrateProcessInstanceVariable(session, instance, variable));
                }
            }
        }
        return instances;
    }

    private async hasActiveActivity(session: OperateSearchSession, instance: QueriedProcessInstance, activity: string): Promise<boolean> {
        // Existence only: do not paginate duplicate/multi-instance executions.
        // Instance ownership also covers legacy nodes without definition metadata.
        const body = stringify({ filter: { processInstanceKey: new LosslessNumber(instance.key), flowNodeId: activity, state: 'ACTIVE' },
            size: 1, sort: [{ field: 'key', order: 'ASC' }] })!;
        const page = await session.read('search_4', 'Operate activity query', { body });
        if (!Array.isArray(page.items)) throw inconsistent();
        for (const value of page.items) {
            const node = asRecord(value, inconsistent);
            decimalKey(node.key);
            if (decimalKey(node.processInstanceKey) !== instance.key || node.flowNodeId !== activity || node.state !== 'ACTIVE') throw inconsistent();
            if (node.processDefinitionKey !== undefined) {
                const definitionKey = decimalKey(node.processDefinitionKey);
                if (instance.processDefinitionKey !== undefined && definitionKey !== instance.processDefinitionKey) throw inconsistent();
            }
            const nodeTenant = tenant(node).tenantId;
            if (nodeTenant !== undefined && instance.tenantId !== undefined && nodeTenant !== instance.tenantId) throw inconsistent();
            if (node.incident !== undefined && typeof node.incident !== 'boolean') throw inconsistent();
        }
        return page.items.length > 0;
    }
}

type InstanceOwner = Pick<QueriedProcessInstance, 'key' | 'tenantId'>;
type IndexedVariable = Omit<ProcessInstanceVariable, 'truncated'> & { truncated: boolean };

export function searchProcessInstanceVariables(session: OperateSearchSession, operation: string,
    instance: InstanceOwner): Promise<IndexedVariable[]> {
    return session.search('search', operation, { processInstanceKey: new LosslessNumber(instance.key) },
        (item) => decodeVariable(item, instance, session.inconsistent));
}

export async function hydrateProcessInstanceVariable(session: OperateSearchSession, instance: InstanceOwner,
    variable: IndexedVariable): Promise<ProcessInstanceVariable> {
    if (!variable.truncated) return { ...variable, truncated: false };
    const invalid = session.inconsistent;
    const detail = decodeVariable(await session.read('byKey', 'Operate variable detail', { key: variable.key }), instance, invalid);
    if (detail.truncated || detail.key !== variable.key || detail.processInstanceKey !== variable.processInstanceKey ||
        detail.scopeKey !== variable.scopeKey || detail.name !== variable.name ||
        (detail.tenantId !== undefined && variable.tenantId !== undefined && detail.tenantId !== variable.tenantId)) {
        throw invalid();
    }
    return { ...variable, ...detail, truncated: false };
}

function inconsistent(): Error {
    return new Error('Operate returned inconsistent or incomplete process instance query data. Retry the query.');
}
function decimalKey(value: unknown): string {
    return readOperateKey(value, inconsistent);
}
function text(value: unknown, invalid = inconsistent): string {
    if (typeof value !== 'string') throw invalid();
    return value;
}
function tenant(item: Record<string, unknown>, invalid = inconsistent): { tenantId?: string } {
    return item.tenantId === undefined ? {} : { tenantId: text(item.tenantId, invalid) };
}
function decodeInstance(item: Record<string, unknown>): QueriedProcessInstance {
    if (item.state !== 'ACTIVE' || typeof item.incident !== 'boolean') throw inconsistent();
    const bpmnProcessId = text(item.bpmnProcessId);
    const startDate = text(item.startDate);
    if (!bpmnProcessId.trim() || !startDate.trim() || !Number.isFinite(Date.parse(startDate))) throw inconsistent();
    const version = item.processVersion;
    if (!(version instanceof LosslessNumber) || !/^\d+$/.test(version.value) ||
        Number(version.value) < 1 || Number(version.value) > 2147483647) throw inconsistent();
    const instance: QueriedProcessInstance = {
        key: decimalKey(item.key), bpmnProcessId, processVersion: Number(version.value),
        state: 'ACTIVE', incident: item.incident, startDate, ...tenant(item), variables: [],
    };
    if (item.processDefinitionKey !== undefined) instance.processDefinitionKey = decimalKey(item.processDefinitionKey);
    for (const field of ['parentKey', 'parentFlowNodeInstanceKey'] as const) {
        const value = item[field];
        if (value !== undefined) {
            const root = value === '-1' || (value instanceof LosslessNumber && value.value === '-1');
            instance[field] = value === null ? null : root ? '-1' : decimalKey(value);
        }
    }
    if (item.processVersionTag !== undefined) instance.processVersionTag = text(item.processVersionTag);
    if (item.endDate !== undefined) instance.endDate = item.endDate === null ? null : text(item.endDate);
    return instance;
}
function decodeVariable(item: Record<string, unknown>, instance: InstanceOwner, invalid: () => Error): IndexedVariable {
    if (typeof item.truncated !== 'boolean') throw invalid();
    const variable = {
        key: readOperateKey(item.key, invalid), processInstanceKey: readOperateKey(item.processInstanceKey, invalid),
        scopeKey: readOperateKey(item.scopeKey, invalid), name: text(item.name, invalid), value: text(item.value, invalid),
        truncated: item.truncated, ...tenant(item, invalid),
    };
    if (!variable.name || variable.processInstanceKey !== instance.key ||
        (variable.tenantId !== undefined && instance.tenantId !== undefined && variable.tenantId !== instance.tenantId)) throw invalid();
    return variable;
}
