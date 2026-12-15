import type { SlipTable } from '../src/engines/chunk-slips';

type Pairs = readonly (readonly [typed: string, right: string])[];
export declare function learnSlips(pairs: Pairs): SlipTable;
export declare function formatSlipTable(table: SlipTable): string;
export declare function foldOf(word: string): number;
export declare function crossFittedTables(pairs: Pairs): readonly SlipTable[];
