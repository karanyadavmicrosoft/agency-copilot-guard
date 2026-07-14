import type { OrchestratorConfig, RoutePlan, TaskClassification } from "./types.js";
export declare function planRoute(config: OrchestratorConfig, classification: TaskClassification, verification?: string[]): RoutePlan;
