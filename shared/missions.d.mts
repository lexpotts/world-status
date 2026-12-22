export type MissionKind = 'orbiter' | 'flyby' | 'lander' | 'rover' | 'impactor' | 'probe' | 'crewed';
export interface Period { body: string; kind: 'orbit' | 'flyby' | 'cruise' | 'descent'; from: string; to: string | null; closest?: string; label?: string }
export interface Site { body: string; kind: 'landed' | 'impact' | 'entry'; lat: number; lon: number; at: string; end: string | null; label?: string }
export interface Mission {
  id: string; name: string; agency: string; kind: MissionKind; note: string;
  horizons?: string; at?: Period[]; sites?: Site[]; traverse?: 'MSL' | 'M20';
}
export const MISSIONS: Mission[];
export const MOMENTS: Record<string, [string, string][]>;
export function presentAt(body: string, t: number): { mission: Mission; period: Period }[];
export function sitesAt(body: string, t: number): { mission: Mission; site: Site; active: boolean }[];
export function missionsFor(body: string): { mission: Mission; from: number; to: number }[];
export const SOL_MS: number;
export const SOL0: Record<'MSL' | 'M20', number>;
