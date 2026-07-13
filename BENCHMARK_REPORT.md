# Agency Orchestrator Benchmark Report

Date: 2026-07-14

## Scope and honesty statement

No finite benchmark can prove that a workflow is always cheaper or always equal-quality on every future repository and task. This report provides reproducible empirical evidence for the tested workload. It does not claim universal certainty.

## Standard benchmark selection

SWE-bench was evaluated first. The official harness requires Docker, recommends x86-64, about 120 GB free storage, 16 GB RAM, and 8 CPU cores. The available machine is Windows ARM64 and Docker's Linux daemon was not running; upstream documents ARM64 support as experimental. Running SWE-bench here would not be a reproducible official evaluation.

The evaluation therefore used the MIT-licensed QuixBugs program-repair benchmark at upstream commit:

- `jkoppel/QuixBugs`
- Upstream commit: `4257f44b0ff1181dedaedee6a447e133219fcebf`
- Sanitized source-only benchmark commit: `68bed26722076b73c42af3ca92a61e41a82f1889`

The sanitized repository excluded all corrected/reference implementations before its first commit. Five real buggy Python programs and their public tests were retained:

- `quicksort`
- `pascal`
- `max_sublist_sum`
- `possible_change`
- `lis`

Each failed its public tests and a separate hidden property oracle before evaluation.

## Evaluation controls

- 5 tasks, 3 repetitions: 15 paired trials
- Auto and orchestrator started from the same immutable commit
- Same task specification, public acceptance test, hidden checks, and 30-credit session cap
- Lane order alternated by trial
- Transient infrastructure failures were retried symmetrically
- Auto resolved to `gpt-5.3-codex`
- Balanced implementation was pinned to `gpt-5.3-codex`
- Therefore this experiment measures workflow/prompt effects, not different model families
- Hidden oracles were outside the repository and not visible to agents
- Public and hidden checks were replayed independently against all 30 preserved patches

## Hidden property coverage per patch

| Task | Hidden cases |
|---|---:|
| quicksort | 19,531 exhaustive arrays |
| pascal | 20 rows checked using `math.comb` |
| max_sublist_sum | 137,257 exhaustive arrays |
| possible_change | 1,736 dynamic-programming oracle cases |
| lis | 2,250 deterministic random unique arrays |

All 30 patches passed their public tests and hidden functional oracles.

## Repeated paired results

| Metric | Auto | Balanced orchestrator | Difference |
|---|---:|---:|---:|
| Functional passes | 15/15 | 15/15 | tie |
| Strict passes including `git diff HEAD --check` | 12/15 | 9/15 | Balanced -3 |
| nano-AIU | 51,006,847,500 | 61,970,230,000 | Balanced +21.49% |
| Input tokens | 114,197 | 113,786 | Balanced -0.36% |
| Output tokens | 19,183 | 22,126 | Balanced +15.34% |
| Wall time | 619,744 ms | 772,200 ms | Balanced +24.60% |
| Median task time | 40,076 ms | 41,698 ms | Balanced +1,622 ms |
| Model calls | 15 | 15 | tie |
| Infrastructure retries | 0 | 0 | tie |

Balanced used less nano-AIU in 4 of 15 trials and was faster in 5 of 15 trials.

Paired bootstrap 95% intervals for aggregate relative difference (Balanced versus Auto):

- nano-AIU: **+0.85% to +46.55%**
- input tokens: -23.05% to +24.94%
- output tokens: -5.28% to +42.40%
- wall time: -9.40% to +69.99%

The nano-AIU interval is entirely above zero for this tested workload. The evidence supports that Balanced consumed more nano-AIU here.

Both lanes passed all 15 functional trials. With only 15 successes, the exact 95% lower confidence bound for each true success rate is approximately 78.2%; this does not prove a 100% future success rate.

The strict-quality comparison was 12/15 versus 9/15. The exact paired McNemar p-value is 0.375, so this sample does not establish a statistically significant strict-quality difference.

## Invalidated and preserved runs

Earlier runs are preserved but excluded from the valid comparison:

1. Initial configured model `gpt-5.2-codex` was unavailable. The orchestrator failed before generation while Auto ran. This exposed and fixed missing model preflight.
2. A later run suffered DNS/authentication validation failures. The harness was changed to retry transient failures symmetrically and mark exhausted failures `inconclusive`.
3. Initial post-completion checks used `git diff --check`, which did not inspect staged and unstaged patches equivalently. The benchmark now uses `git diff HEAD --check`, and all 30 patches were independently replayed and rescored.

## Conclusion

For these five QuixBugs repairs with Auto and Balanced both resolving to `gpt-5.3-codex`:

- Functional correctness was equal: 15/15 each.
- Balanced did **not** reduce cost: it used 21.49% more nano-AIU.
- Balanced did **not** improve strict patch cleanliness in this sample: 9/15 versus Auto's 12/15.
- Balanced was 24.60% slower in aggregate.

Therefore the claim that the current Balanced workflow is cheaper without quality loss is **not supported** by this benchmark. The correct engineering response is to retain the safety/isolation features, but further reduce prompt/context overhead and avoid claiming cost superiority until larger, diverse benchmarks show it.

## Artifacts

- Repeated raw result: `C:\Users\karanyadav\quixbugs-auto-vs-orchestrator-result-3x.json`
- Independent 30-patch audit: `C:\Users\karanyadav\quixbugs-patch-audit.json`
- Benchmark manifest: `C:\Users\karanyadav\quixbugs-auto-vs-orchestrator.yaml`
- Sanitized benchmark: `C:\Users\karanyadav\QuixBugs-sanitized`
- Hidden oracles: `C:\Users\karanyadav\QuixBugs-hidden-oracles`
- Earlier resilient result: `C:\Users\karanyadav\quixbugs-auto-vs-orchestrator-result-resilient.json`
