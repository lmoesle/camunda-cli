export interface DuplicatesCommand { profile: string }

export interface DuplicatesInPort {
    findDuplicates(command: DuplicatesCommand): Promise<void>;
}
