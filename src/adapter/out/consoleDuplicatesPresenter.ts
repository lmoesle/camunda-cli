import { ShowDuplicatesOutPort } from '../../application/ports/out/showDuplicatesOutPort';
import { DuplicateGroup } from '../../domain/duplicates';

export class ConsoleDuplicatesPresenter implements ShowDuplicatesOutPort {
    constructor(private readonly writeLine: (line: string) => void = console.log,
        private readonly interactive: () => boolean = () => process.stdout.isTTY === true && process.env.TERM !== 'dumb') {}

    showDuplicates(groups: DuplicateGroup[], operateRoot: string): void {
        if (!groups.length) {
            this.writeLine('No duplicate ACTIVE process instances found.');
            return;
        }
        const tenant = groups.some((group) => group.tenantId !== undefined);
        const tty = this.interactive();
        const rows = [
            ['BPMN ID', 'VERSION', ...(tenant ? ['TENANT'] : []), 'COUNT'],
            ...groups.map((group) => [safeCell(group.bpmnProcessId), String(group.version),
                ...(tenant ? [safeCell(group.tenantId ?? '(unspecified)')] : []), String(group.instanceKeys.length)]),
        ];
        const widths = rows.reduce((widths, row) => row.map((cell, column) => Math.max(widths[column], cell.length)), rows[0].map(() => 0));
        const links = ['INSTANCE KEYS (OPERATE)', ...groups.map((group) =>
            group.instanceKeys.map((key) => link(operateRoot, key, tty)).join('  '))];
        this.writeLine(rows.map((row, index) => [...row.map((cell, column) => cell.padEnd(widths[column])), links[index]].join(' | ')).join('\n'));
    }
}

function link(root: string, key: string, tty: boolean): string {
    const url = `${root}/processes/${key}`;
    // The use case supplies a validated, serialized HTTP(S) URL and decimal keys.
    return tty ? `\u001b]8;;${url}\u001b\\${key}\u001b]8;;\u001b\\` : url;
}

function safeCell(value: string): string {
    // eslint-disable-next-line no-control-regex -- terminal-safety boundary
    return value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
        (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
