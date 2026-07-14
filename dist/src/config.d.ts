import { type OrchestratorConfig } from "./types.js";
export declare const DEFAULT_CONFIG: OrchestratorConfig;
export declare function agencyGuardUserHome(): string;
export declare function userConfigPath(): string;
export declare function loadConfig(cwd: string, explicitPath?: string): Promise<OrchestratorConfig>;
