export interface MonitorDefinition {
    key: string;
    bpmnProcessId: string;
    version: number;
    name?: string;
    tenantId?: string;
}

export interface MonitorInstance {
    key: string;
    processDefinitionKey: string;
    bpmnProcessId: string;
    processVersion: number;
    tenantId?: string;
}

export interface MigrationMonitorRow {
    processName: string;
    bpmnProcessId: string;
    tenantId?: string;
    latestVersion: number;
    activeInstances: number;
    outdatedVersions: { version: number; activeInstances: number }[];
}

export function inconsistentMonitorData(): Error {
    return new Error('Operate migration monitor discovery returned inconsistent or malformed data. Indexing may still be in progress; retry the report.');
}

function identity(item: { tenantId?: string; bpmnProcessId: string }): string {
    return JSON.stringify([item.tenantId ?? null, item.bpmnProcessId]);
}

export function activeInstancesByDefinition(definitions: MonitorDefinition[], instances: MonitorInstance[],
    invalid = inconsistentMonitorData): Map<MonitorDefinition, MonitorInstance[]> {
    const byKey = new Map<string, MonitorDefinition>();
    const versions = new Set<string>();
    const active = new Map<MonitorDefinition, MonitorInstance[]>();
    for (const definition of definitions) {
        if (byKey.has(definition.key)) throw invalid();
        byKey.set(definition.key, definition);
        const versionId = JSON.stringify([identity(definition), definition.version]);
        if (versions.has(versionId)) throw invalid();
        versions.add(versionId);
        active.set(definition, []);
    }
    const seen = new Set<string>();
    for (const instance of instances) {
        const definition = byKey.get(instance.processDefinitionKey);
        if (seen.has(instance.key) || !definition || instance.tenantId !== definition.tenantId ||
            instance.bpmnProcessId !== definition.bpmnProcessId || instance.processVersion !== definition.version) {
            throw invalid();
        }
        seen.add(instance.key);
        active.get(definition)!.push(instance);
    }
    return active;
}

export function migrationMonitorReport(definitions: MonitorDefinition[], instances: MonitorInstance[]): MigrationMonitorRow[] {
    const groups = new Map<string, { latest: MonitorDefinition; counts: Map<number, number> }>();
    for (const [definition, active] of activeInstancesByDefinition(definitions, instances)) {
        const id = identity(definition);
        let group = groups.get(id);
        if (!group) {
            group = { latest: definition, counts: new Map() };
            groups.set(id, group);
        } else if (definition.version > group.latest.version) group.latest = definition;
        if (active.length) group.counts.set(definition.version, active.length);
    }
    const rows: MigrationMonitorRow[] = [];
    for (const { latest, counts } of groups.values()) {
        const outdatedVersions = [...counts].filter(([version]) => version < latest.version)
            .sort(([a], [b]) => a - b).map(([version, activeInstances]) => ({ version, activeInstances }));
        if (!outdatedVersions.length) continue;
        rows.push({ processName: latest.name?.trim() ? latest.name : latest.bpmnProcessId, bpmnProcessId: latest.bpmnProcessId,
            tenantId: latest.tenantId, latestVersion: latest.version,
            activeInstances: [...counts.values()].reduce((sum, count) => sum + count, 0), outdatedVersions });
    }
    const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
    return rows.sort((a, b) => compare(a.tenantId ?? '', b.tenantId ?? '') || compare(a.bpmnProcessId, b.bpmnProcessId) ||
        compare(JSON.stringify(a.tenantId ?? null), JSON.stringify(b.tenantId ?? null)));
}
