import { LosslessNumber, parse } from 'lossless-json';
import { MonitorDefinition } from './migrationMonitor';

export interface ScopedVariables {
    /** Undefined only for the process instance root. */
    element?: { id: string; type: string };
    /** Only scopes referenced by at least one variable are returned. */
    variables: { name: string; value: string }[];
}

export interface DuplicateGroup {
    bpmnProcessId: string;
    version: number;
    tenantId?: string;
    instanceKeys: string[];
}

export function inconsistentDuplicateData(): Error {
    return new Error('Operate returned inconsistent or incomplete duplicate-check data. Indexing may still be in progress; retry the report.');
}

export function variableSetSignature(scopes: ScopedVariables[]): string {
    const signatures = scopes.map(({ element, variables }) => {
        const names = new Set<string>();
        const entries = variables.map(({ name, value }) => {
            if (names.has(name)) throw inconsistentDuplicateData();
            names.add(name);
            return [name, canonicalValue(value)];
        });
        entries.sort(([a], [b]) => compareText(a, b));
        return JSON.stringify([element === undefined ? null : [element.id, element.type], entries]);
    });
    // Keep repeated executions as a multiset of entire scopes, never as a
    // flattened multiset of individual variables.
    return JSON.stringify(signatures.sort());
}

function canonicalValue(value: string): string {
    try { return JSON.stringify(canonicalJson(parse(value))); }
    catch { throw new Error('Operate returned an invalid variable JSON value. Retry the report.'); }
}

function canonicalJson(value: unknown): unknown {
    // Container tags are structural, so user property names cannot mimic numbers.
    if (value instanceof LosslessNumber) return ['number', canonicalNumber(value.value)];
    if (Array.isArray(value)) return ['array', value.map(canonicalJson)];
    if (value !== null && typeof value === 'object') {
        const object = value as Record<string, unknown>;
        return ['object', Object.keys(object).sort().map((key) => [key, canonicalJson(object[key])])];
    }
    return value;
}

function canonicalNumber(value: string): string {
    const [significand, exponent = '0'] = value.split(/[eE]/);
    const negative = significand.startsWith('-');
    const [whole, fraction = ''] = (negative ? significand.slice(1) : significand).split('.');
    const digits = `${whole}${fraction}`.replace(/^0+/, '');
    if (!digits) return '0';
    const coefficient = digits.replace(/0+$/, '');
    // Do not round through IEEE-754 or expand large positive/negative exponents.
    const scale = BigInt(exponent) + BigInt(digits.length - coefficient.length - fraction.length);
    return `${negative ? '-' : ''}${coefficient}e${scale}`;
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function compareKeys(a: string, b: string): number {
    return a.length - b.length || compareText(a, b);
}

export function makeDuplicateGroups(definition: MonitorDefinition, matches: Iterable<string[]>): DuplicateGroup[] {
    return [...matches].filter((keys) => keys.length > 1).map((instanceKeys) => ({
        bpmnProcessId: definition.bpmnProcessId, version: definition.version, tenantId: definition.tenantId,
        instanceKeys: instanceKeys.sort(compareKeys),
    }));
}

export function compareDuplicateGroups(a: DuplicateGroup, b: DuplicateGroup): number {
    return compareText(a.bpmnProcessId, b.bpmnProcessId) || a.version - b.version ||
        compareText(a.tenantId ?? '', b.tenantId ?? '') || compareKeys(a.instanceKeys[0], b.instanceKeys[0]);
}
