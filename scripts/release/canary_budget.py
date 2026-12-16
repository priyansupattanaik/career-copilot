"""Persistent pre-request canary budget controller.

Reserves request, token, and financial capacity before every external inference
call (including indirect ATS/Stage 1 calls, retries, and repairs), and persists
the ledger across failed or relaunched canary runs so budgets cannot be reset.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


class CanaryBudgetExceeded(RuntimeError):
    """Raised before dispatching a call that would exceed an authorized ceiling."""


@dataclass
class CanaryBudgetController:
    ledger_path: Path
    epoch: str
    max_requests: int
    max_tokens: int
    max_usd: float
    usd_per_million_tokens: float = 0.50

    def _load(self) -> dict[str, Any]:
        if self.ledger_path.is_file():
            data = json.loads(self.ledger_path.read_text(encoding="utf-8"))
            if data.get("epoch") == self.epoch:
                return data
        return {
            "epoch": self.epoch,
            "limits": {
                "max_requests": self.max_requests,
                "max_tokens": self.max_tokens,
                "max_usd": self.max_usd,
            },
            "used_requests": 0,
            "used_tokens": 0,
            "used_usd": 0.0,
            "entries": [],
        }

    def _save(self, state: dict[str, Any]) -> None:
        self.ledger_path.parent.mkdir(parents=True, exist_ok=True)
        self.ledger_path.write_text(json.dumps(state, indent=2), encoding="utf-8")

    def reserve(self, step_name: str, *, estimated_requests: int = 1, estimated_tokens: int = 3500) -> dict[str, Any]:
        state = self._load()
        next_req = state["used_requests"] + estimated_requests
        next_tok = state["used_tokens"] + estimated_tokens
        next_usd = round((next_tok * self.usd_per_million_tokens) / 1_000_000.0, 6)
        if next_req > self.max_requests or next_tok > self.max_tokens or next_usd > self.max_usd:
            raise CanaryBudgetExceeded(
                f"Budget exceeded before '{step_name}': req={next_req}/{self.max_requests}, "
                f"tok={next_tok}/{self.max_tokens}, usd={next_usd:.6f}/{self.max_usd:.6f}"
            )
        reservation = {
            "step": step_name,
            "status": "reserved",
            "timestamp_utc": datetime.now(UTC).isoformat(),
            "estimated_requests": estimated_requests,
            "estimated_tokens": estimated_tokens,
        }
        state["entries"].append(reservation)
        self._save(state)
        return state

    def reconcile(self, step_name: str, *, actual_requests: int, actual_tokens: int) -> dict[str, Any]:
        state = self._load()
        state["used_requests"] += actual_requests
        state["used_tokens"] += actual_tokens
        state["used_usd"] = round((state["used_tokens"] * self.usd_per_million_tokens) / 1_000_000.0, 6)
        state["entries"].append(
            {
                "step": step_name,
                "status": "reconciled",
                "timestamp_utc": datetime.now(UTC).isoformat(),
                "actual_requests": actual_requests,
                "actual_tokens": actual_tokens,
                "cumulative_requests": state["used_requests"],
                "cumulative_tokens": state["used_tokens"],
                "cumulative_usd": state["used_usd"],
            }
        )
        self._save(state)
        return state
