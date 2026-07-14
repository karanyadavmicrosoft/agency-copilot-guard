const CRITICAL_TERMS = /\b(auth(?:entication|orization)?|credential|secret|encrypt|payment|billing|permission|privilege|migration|schema|data loss|delete production|concurren|race condition)\b/i;
const HIGH_TERMS = /\b(api|public interface|database|transaction|cache|deployment|release|dependency upgrade|breaking change|refactor)\b/i;
const MECHANICAL_TERMS = /\b(typo|format|formatting|rename|version bump|changelog|documentation|docs|comment|lint fix|git push|git status)\b/i;
const OPERATION_TERMS = /\b(git (?:push|pull|fetch|status|branch|tag)|publish|release command|run (?:the )?(?:build|tests?|lint))\b/i;
const CRITICAL_PATH = /(^|\/)(auth|security|payments?|billing|migrations?|secrets?|permissions?|crypto)(\/|$)/i;
const HIGH_PATH = /(^|\/)(api|database|db|infra|deploy|\.github\/workflows)(\/|$)/i;
export function classifyTask(spec, override) {
    const text = [spec.objective, ...spec.interfaces, ...spec.constraints].join(" ");
    const paths = spec.files.map((path) => path.replaceAll("\\", "/"));
    const signals = [];
    let score = 0;
    if (CRITICAL_TERMS.test(text)) {
        score += 5;
        signals.push("critical objective or constraint keyword");
    }
    if (paths.some((path) => CRITICAL_PATH.test(path))) {
        score += 5;
        signals.push("security, data, or migration path");
    }
    if (HIGH_TERMS.test(text)) {
        score += 2;
        signals.push("shared interface or infrastructure keyword");
    }
    if (paths.some((path) => HIGH_PATH.test(path))) {
        score += 2;
        signals.push("API, database, infrastructure, or deployment path");
    }
    if (spec.interfaces.length > 0) {
        score += 2;
        signals.push("declared interface change");
    }
    if (paths.length > 5) {
        score += 2;
        signals.push("more than five declared files");
    }
    else if (paths.length > 1) {
        score += 1;
        signals.push("multiple declared files");
    }
    if (spec.verification.length === 0) {
        score += 1;
        signals.push("no deterministic verification supplied");
    }
    const operation = ((spec.operations?.length ?? 0) > 0 || OPERATION_TERMS.test(text)) && spec.interfaces.length === 0 && paths.length === 0;
    const mechanical = !operation && MECHANICAL_TERMS.test(text) && score < 3 && spec.interfaces.length === 0;
    const inferred = score >= 7 ? "critical" : score >= 3 ? "high" : mechanical && paths.length <= 1 ? "tiny" : "routine";
    const category = operation ? "operation" : mechanical ? "mechanical" : score >= 3 ? "architecture" : "implementation";
    return {
        risk: override ?? inferred,
        category,
        score,
        signals: signals.length > 0 ? signals : [operation ? "repository operation with no declared file edit" : mechanical ? "single-scope mechanical change" : "no elevated deterministic signal"],
        source: override ? "user-override" : "deterministic",
    };
}
//# sourceMappingURL=classification.js.map