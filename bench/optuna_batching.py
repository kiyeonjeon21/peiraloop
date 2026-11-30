"""Optuna TPE search over the batching configuration. No model calls.
Usage: optuna_batching.py <worktree> <seed> <trials>. Prints {"best", "value", "trials"}."""
import json, subprocess, sys
import optuna

wt, seed, n = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
optuna.logging.set_verbosity(optuna.logging.WARNING)

def objective(trial):
    cfg = {
        "batchSize": trial.suggest_int("batchSize", 1, 512, log=True),
        "flushMs": round(trial.suggest_float("flushMs", 0, 100), 3),
        "workers": trial.suggest_int("workers", 1, 2),
    }
    with open(f"{wt}/config.json", "w") as f:
        json.dump(cfg, f)
    r = subprocess.run(["node", "sim/bench.js"], cwd=wt, capture_output=True, text=True)
    if r.returncode != 0:
        return 1e9
    m = json.loads(r.stdout.strip().splitlines()[-1])["metrics"]
    return 1e9 if m["dropped"] > 0 else m["p99_ms"]

study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=seed))
study.optimize(objective, n_trials=n)
p = study.best_params
best = {"batchSize": p["batchSize"], "flushMs": round(p["flushMs"], 3), "workers": p["workers"]}
print(json.dumps({"best": best, "value": study.best_value, "trials": n}))
