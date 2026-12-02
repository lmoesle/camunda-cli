import { DuplicateGroup } from '../../../domain/duplicates';

export interface ShowDuplicatesOutPort {
    showDuplicates(groups: DuplicateGroup[], operateRoot: string): void;
}
