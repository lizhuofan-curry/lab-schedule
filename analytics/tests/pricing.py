"""Pure tests for the non-secret model price configuration."""

import os
import runpy

settings = runpy.run_path("settings.py")
model_pricing = settings["model_pricing"]

old = os.environ.get("BOARD_MODEL_PRICES_JSON")
try:
    os.environ["BOARD_MODEL_PRICES_JSON"] = (
        '{"deepseek-flash":{"yuan_per_million_total":4},'
        '"blank":{"yuan_per_million_total":0},'
        '"bad":{"yuan_per_million_total":-1},'
        '"split":{"input":1,"output":4,"cached":0.1},'
        '"badBool":{"yuan_per_million_total":true},'
        '"badNumber":{"input":1e999,"output":3},'
        '"incomplete":{"input":4},"leak":{"input":1,"output":4,"extra":"private"},'
        '"mixed":{"input":1,"output":4,"yuan_per_million_total":2},'
        '"unknown":{},"": {"yuan_per_million_total": 2}}'
    )
    assert model_pricing() == {
        "deepseek-flash": {"yuan_per_million_total": 4.0},
        "blank": {"yuan_per_million_total": 0.0},
        "split": {"input": 1, "output": 4, "cached": 0.1},
    }
    os.environ["BOARD_MODEL_PRICES_JSON"] = "not-json"
    assert model_pricing() == {}
finally:
    if old is None:
        os.environ.pop("BOARD_MODEL_PRICES_JSON", None)
    else:
        os.environ["BOARD_MODEL_PRICES_JSON"] = old

print("Model price configuration validates safely and keeps zero-price entries")
