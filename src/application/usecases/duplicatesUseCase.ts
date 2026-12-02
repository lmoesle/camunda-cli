import { compareDuplicateGroups, DuplicateGroup, inconsistentDuplicateData, makeDuplicateGroups, variableSetSignature } from '../../domain/duplicates';
import { activeInstancesByDefinition } from '../../domain/migrationMonitor';
import { operateConnection, operateUiRoot } from '../../domain/operateConnection';
import { DuplicatesCommand, DuplicatesInPort } from '../ports/in/duplicatesInPort';
import { DuplicatesOutPort } from '../ports/out/duplicatesOutPort';
import { ProcessInstanceProfileOutPort } from '../ports/out/processInstanceProfileOutPort';
import { ShowDuplicatesOutPort } from '../ports/out/showDuplicatesOutPort';

export class DuplicatesUseCase implements DuplicatesInPort {
    constructor(private readonly profiles: ProcessInstanceProfileOutPort,
        private readonly source: DuplicatesOutPort, private readonly presenter: ShowDuplicatesOutPort) {}

    async findDuplicates(command: DuplicatesCommand): Promise<void> {
        if (typeof command.profile !== 'string' || !command.profile.trim()) {
            throw new Error('The duplicates command requires a nonblank profile name.');
        }
        const profile = this.profiles.getProfile(command.profile.trim());
        if (!profile) throw new Error('The selected profile does not exist. Add it with the add profile command.');

        const connection = operateConnection(profile, 'duplicates');
        const session = await this.source.open(connection);
        const { definitions, instances } = await session.discover();
        const active = activeInstancesByDefinition(definitions, instances, inconsistentDuplicateData);
        const groups: DuplicateGroup[] = [];
        for (const [definition, candidates] of active) {
            if (candidates.length < 2) continue;
            const matches = new Map<string, string[]>();
            for (const instance of candidates) {
                const signature = variableSetSignature(await session.readScopedVariables(instance));
                const keys = matches.get(signature);
                if (keys) keys.push(instance.key);
                else matches.set(signature, [instance.key]);
            }
            for (const group of makeDuplicateGroups(definition, matches.values())) groups.push(group);
        }
        this.presenter.showDuplicates(groups.sort(compareDuplicateGroups), operateUiRoot(connection.operateUrl));
    }
}
