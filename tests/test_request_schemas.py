"""Public request-schema tests only; no PMCP server required.

Run from the repo root:
    python -m pip install -r tests/requirements.txt
    python -m unittest discover -s tests -p "test_*.py" -v
"""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
MD = "# Collection: authentication\n"
REMOVE = ["authentication#section/legacy@r3"]
CASES = {
    "search-guide": [
        (True, {}),
        (False, {"query": "OAuth2"}),
        (False, None),
    ],
    "write-guide": [
        (True, {}),
        (False, {"guide_version": "1"}),
        (False, []),
    ],
    "search-knowledge": [
        (True, {"query": "OAuth2"}),
        (True, {"kinds": ["context", "rule"]}),
        (True, {"scope": ["authentication"], "limit": 5}),
        (True, {"where_used": "authentication#context/oauth2@r2"}),
        (True, {"where_used": "authentication#rule/pkce"}),
        (True, {"cursor": "opaque-cursor"}),
        (False, {}),
        (False, {"query": "  "}),
        (False, {"limit": 3}),
        (False, {"limit": 0, "query": "OAuth2"}),
        (False, {"limit": 1.5, "query": "OAuth2"}),
        (False, {"limit": 9007199254740992, "query": "OAuth2"}),
        (False, {"kinds": ["frame"]}),
        (False, {"kinds": ["context", "context"]}),
        (False, {"scope": []}),
        (False, {"scope": ["Authentication"]}),
        (False, {"where_used": "authentication"}),
        (False, {"where_used": "authentication#context/oauth2@r2\n"}),
        (False, {"cursor": "opaque", "query": "changed"}),
        (False, {"cursor": "opaque", "limit": 2}),
        (False, {"query": "x", "unexpected": True}),
    ],
    "get-knowledge": [
        (True, {"references": ["authentication"]}),
        (True, {"references": ["authentication@r8"], "overview": True}),
        (True, {"references": ["authentication#section/login", "security#rule/pkce@r2"],
                "known": ["authentication#context/oauth2@r2"], "max_bytes": 4096}),
        (True, {"references": ["authentication"], "known": ["authentication@r8"]}),
        (False, {}),
        (False, {"references": []}),
        (False, {"references": "authentication"}),
        (False, {"references": ["authentication", "authentication"]}),
        (False, {"references": ["authentication#frame/login"]}),
        (False, {"references": ["authentication#section/Login"]}),
        (False, {"references": ["authentication@"]}),
        (False, {"references": ["authentication\n"]}),
        (False, {"references": ["authentication"], "known": ["authentication"]}),
        (False, {"references": ["authentication"], "known": []}),
        (False, {"references": ["authentication"], "max_bytes": 0}),
        (False, {"references": ["authentication"], "max_bytes": True}),
        (False, {"references": ["authentication"], "overview": "true"}),
        (False, {"references": ["authentication"], "if_revision": {"authentication": "r8"}}),
    ],
    "write-knowledge": [
        (True, {"collection": "authentication", "operation": "create", "markdown": MD}),
        (True, {"collection": "authentication", "operation": "replace", "markdown": MD,
                "base_revision": "r8"}),
        (True, {"collection": "authentication", "operation": "update", "markdown": MD}),
        (True, {"collection": "authentication", "operation": "update", "remove": REMOVE,
                "base_revision": "r8"}),
        (True, {"collection": "authentication", "operation": "update", "markdown": MD,
                "remove": REMOVE, "base_revision": "r8"}),
        (False, {}),
        (False, {"collection": "authentication", "operation": "create"}),
        (False, {"collection": "authentication", "operation": "create", "markdown": " "}),
        (False, {"collection": "authentication", "operation": "create", "markdown": MD,
                 "remove": REMOVE}),
        (False, {"collection": "authentication", "operation": "create", "markdown": MD,
                 "base_revision": "r8"}),
        (False, {"collection": "authentication", "operation": "replace", "markdown": MD,
                 "remove": REMOVE}),
        (False, {"collection": "authentication", "operation": "replace"}),
        (False, {"collection": "authentication", "operation": "update"}),
        (False, {"collection": "authentication", "operation": "update", "remove": REMOVE}),
        (False, {"collection": "authentication", "operation": "update", "base_revision": "r8",
                 "remove": ["authentication#section/legacy"]}),
        (False, {"collection": "authentication", "operation": "update", "base_revision": "r8",
                 "remove": []}),
        (False, {"collection": "authentication", "operation": "remove", "remove": REMOVE}),
        (False, {"collection": "Authentication", "operation": "create", "markdown": MD}),
        (False, {"collection": "authentication", "operation": "update", "markdown": MD,
                 "guide_version": "1"}),
    ],
}


class RequestSchemas(unittest.TestCase):
    def test_request_cases(self):
        for name, cases in CASES.items():
            schema = json.loads((ROOT / "schemas" / f"{name}.schema.json").read_text())
            Draft202012Validator.check_schema(schema)
            validator = Draft202012Validator(schema)
            for expected, request in cases:
                with self.subTest(tool=name, request=request):
                    errors = list(validator.iter_errors(request))
                    self.assertEqual(not errors, expected, [e.message for e in errors])


if __name__ == "__main__":
    unittest.main()
