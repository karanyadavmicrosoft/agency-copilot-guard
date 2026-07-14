import type { Capability, OrchestratorConfig, RoutePlan } from "./types.js";
type ModelCatalog = {
    fetchedAt?: string;
    models?: string[];
};
export declare function readUsableModelCache(catalog: ModelCatalog, maximumAgeMs: number, now?: number): string[] | undefined;
export declare function parseAvailableModelsFromLogs(logRoot: string): Promise<string[]>;
export declare function discoverAvailableModels(cwd?: string): Promise<string[]>;
export declare function validateRouteModels(config: OrchestratorConfig, plan: RoutePlan, availableModels: string[], includeArchitect?: boolean): void;
export declare function discoverCapabilities(): Promise<Capability[]>;
export {};
