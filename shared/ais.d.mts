export function flagFromMmsi(mmsi: number | string): { mid: string; country: string } | null;
export function mmsiKind(mmsi: number | string): string;
export function aisTypeLabel(type: number | null | undefined): string | null;
