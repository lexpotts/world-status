export const GIBS_DATED: Record<string, [layer: string, level: number]>;
type Source = [layer: string, level: number, satellite?: string];
export const GIBS_BACKUP: Record<string, Source[]>;
export const gibsSources: (id: string) => Source[];
