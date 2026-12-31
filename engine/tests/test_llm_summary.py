"""Optional LLM con-call summaries: env config, request shape, validation, fail-soft."""

from __future__ import annotations

import json

from alphadesk.collectors import llm_summary as llm_mod
from alphadesk.collectors.llm_summary import llm_summary, parse_llm_summary
from alphadesk.config import LlmConfig

TRANSCRIPT = ("Management said revenue growth is expected at 18 to 20 percent for FY27. "
              "EBITDA margin expanded to 21.4 percent. The order book stands at Rs 6,200 crore. ") * 8


class FakeResp:
    def __init__(self, status_code: int = 200, payload: dict | None = None, text: str = ""):
        self.status_code = status_code
        self._payload = payload or {}
        self.text = text

    def json(self) -> dict:
        return self._payload


def _cfg(**overrides) -> LlmConfig:
    base = dict(
        api_key="test-key",
        model="test-model",
        base_url="https://llm.example/v1",
        max_input_chars=18000,
        timeout_s=5,
    )
    base.update(overrides)
    return LlmConfig(**base)


def test_llm_config_env_provider_defaults(monkeypatch):
    for var in (
        "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL", "LLM_PROVIDER",
        "GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY",
        "LLM_MAX_INPUT_CHARS", "LLM_TIMEOUT_SECONDS",
    ):
        monkeypatch.delenv(var, raising=False)
    assert not LlmConfig().enabled

    monkeypatch.setenv("GEMINI_API_KEY", "g-key")
    monkeypatch.setenv("LLM_MODEL", "gemini-2.5-flash")
    cfg = LlmConfig()
    assert cfg.enabled
    assert cfg.api_key == "g-key"
    assert cfg.base_url == "https://generativelanguage.googleapis.com/v1beta/openai"

    # Both keys present: Gemini wins by default, LLM_PROVIDER switches to Groq.
    monkeypatch.setenv("GROQ_API_KEY", "q-key")
    assert LlmConfig().api_key == "g-key"
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    cfg = LlmConfig()
    assert cfg.enabled
    assert cfg.api_key == "q-key"
    assert cfg.base_url == "https://api.groq.com/openai/v1"
    monkeypatch.setenv("LLM_PROVIDER", "nope")
    assert not LlmConfig().enabled
    monkeypatch.delenv("LLM_PROVIDER")

    monkeypatch.setenv("LLM_BASE_URL", "https://custom.example/v1/")
    assert LlmConfig().base_url == "https://custom.example/v1"


def test_llm_summary_parses_fenced_json_and_sends_prompt(monkeypatch):
    captured: dict = {}
    content = (
        "```json\n"
        + json.dumps({
            "sections": {
                "guidance": ["Revenue growth guided at 18-20% for FY27."],
                "risks": [],
            },
            "key_quotes": ["Margins expanded to 21.4%."],
        })
        + "\n```"
    )

    def fake_post(url, headers=None, json=None, timeout=None):
        captured.update(url=url, headers=headers, body=json, timeout=timeout)
        return FakeResp(200, payload={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(llm_mod.requests, "post", fake_post)
    summary = llm_summary(
        TRANSCRIPT, _cfg(), context={"symbol": "TEST", "quarter": "Q2 FY27"}
    )
    assert summary is not None
    assert summary["method"] == "llm"
    assert summary["version"] == "llm_v1"
    assert summary["model"] == "test-model"
    assert summary["sections"] == {"guidance": ["Revenue growth guided at 18-20% for FY27."]}
    assert summary["key_quotes"] == ["Margins expanded to 21.4%."]
    assert "AI-generated" in summary["note"]
    assert captured["url"] == "https://llm.example/v1/chat/completions"
    assert captured["headers"]["Authorization"] == "Bearer test-key"
    assert captured["body"]["model"] == "test-model"
    user_msg = captured["body"]["messages"][1]["content"]
    assert "Symbol: TEST" in user_msg
    assert "Quarter: Q2 FY27" in user_msg
    assert "TRANSCRIPT:" in user_msg


def test_llm_summary_truncates_long_transcripts(monkeypatch):
    captured: dict = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["body"] = json
        return FakeResp(400, text="bad request")

    monkeypatch.setattr(llm_mod.requests, "post", fake_post)
    llm_summary(TRANSCRIPT * 20, _cfg(max_input_chars=900))
    user_msg = captured["body"]["messages"][1]["content"]
    assert "[...]" in user_msg
    assert len(user_msg) < 1400


def test_llm_summary_returns_none_on_invalid_json(monkeypatch):
    monkeypatch.setattr(
        llm_mod.requests, "post",
        lambda *a, **k: FakeResp(200, payload={
            "choices": [{"message": {"content": "not valid json"}}]
        }),
    )
    assert llm_summary(TRANSCRIPT, _cfg()) is None


def test_llm_summary_http_error_is_fail_soft(monkeypatch):
    calls = []

    def fake_post(*a, **k):
        calls.append(1)
        return FakeResp(401, text="unauthorized")

    monkeypatch.setattr(llm_mod.requests, "post", fake_post)
    assert llm_summary(TRANSCRIPT, _cfg()) is None
    assert len(calls) == 1  # non-retryable HTTP errors are not retried


def test_llm_summary_retries_transient_then_succeeds(monkeypatch):
    calls = []

    def fake_post(*a, **k):
        calls.append(1)
        if len(calls) == 1:
            return FakeResp(429, text="rate limited")
        return FakeResp(200, payload={"choices": [{"message": {"content": json.dumps({
            "sections": {"guidance": ["point"]},
            "key_quotes": ["takeaway"],
        })}}]})

    monkeypatch.setattr(llm_mod.requests, "post", fake_post)
    monkeypatch.setattr(llm_mod.time, "sleep", lambda _s: None)
    summary = llm_summary(TRANSCRIPT, _cfg())
    assert summary is not None and summary["method"] == "llm"
    assert len(calls) == 2


def test_llm_summary_disabled_without_key_or_model(monkeypatch):
    called = []

    def fake_post(*a, **k):
        called.append(1)
        return FakeResp(200)

    monkeypatch.setattr(llm_mod.requests, "post", fake_post)
    assert llm_summary(TRANSCRIPT, _cfg(api_key="")) is None
    assert llm_summary(TRANSCRIPT, _cfg(model="")) is None
    assert llm_summary(TRANSCRIPT, _cfg(base_url="")) is None
    assert not called


def test_parse_llm_summary_validates_and_limits():
    assert parse_llm_summary("", "m") is None
    assert parse_llm_summary('{"sections": {}, "key_quotes": []}', "m") is None
    parsed = parse_llm_summary(
        json.dumps({
            "sections": {
                "guidance": ["a", "b", "c", "d", "e"],
                "unknown": ["drop me"],
                "risks": "not a list",
            },
            "key_quotes": ["1", "2", "3", "4", "5", "6", "7"],
        }),
        "m",
    )
    assert parsed is not None
    assert len(parsed["sections"]["guidance"]) == 4
    assert "unknown" not in parsed["sections"]
    assert "risks" not in parsed["sections"]
    assert len(parsed["key_quotes"]) == 5
