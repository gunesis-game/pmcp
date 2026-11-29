"""Public shape, strict argument and default rule tests; no PMCP server required.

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
        (True, {"limit": 50, "query": "OAuth2"}),
        (False, {"limit": 51, "query": "OAuth2"}),
        (False, {"limit": 1.5, "query": "OAuth2"}),
        (False, {"limit": 9007199254740992, "query": "OAuth2"}),
        (False, {"kinds": ["frame"]}),
        (False, {"kinds": ["context", "context"]}),
        (False, {"scope": []}),
        (False, {"scope": ["Authentication"]}),
        (False, {"where_used": "authentication"}),
        (False, {"where_used": "authentication#context/oauth2@r2\n"}),
        # Shape validation accepts redundant cursor fields; the server compares them
        # with the original effective search (see behavioral fixtures).
        (True, {"cursor": "opaque", "query": "oauth"}),
        (True, {"cursor": "opaque", "limit": 2}),
        (False, {"cursor": "opaque", "limit": 51}),
        (False, {"cursor": "opaque", "kinds": ["invalid"]}),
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
        (False, {"references": ["authentication"], "max_bytes": 1}),
        (False, {"references": ["authentication"], "max_bytes": 1023}),
        (True, {"references": ["authentication"], "max_bytes": 1024}),
        (True, {"references": ["authentication"], "max_bytes": 16384}),
        (True, {"references": ["authentication"], "max_bytes": 65536}),
        (False, {"references": ["authentication"], "max_bytes": 65537}),
        (False, {"references": ["authentication"], "max_bytes": True}),
        (False, {"references": ["authentication"], "overview": "true"}),
        (False, {"references": ["authentication"], "if_revision": {"authentication": "r8"}}),
    ],
    "write-knowledge": [
        (True, {"operation": "create", "markdown": MD}),
        (True, {"operation": "replace", "markdown": "# Collection: authentication@r8\n"}),
        (True, {"operation": "update", "markdown": MD}),
        (True, {"collection": "authentication@r8", "operation": "update", "remove": REMOVE}),
        (True, {"operation": "update", "markdown": "# Collection: authentication@r8\n",
                "remove": REMOVE}),
        (False, {}),
        (False, {"operation": "create"}),
        (False, {"operation": "create", "markdown": " "}),
        (False, {"operation": "create", "markdown": MD, "remove": REMOVE}),
        (False, {"operation": "create", "markdown": MD, "base_revision": "r8"}),
        (True, {"operation": "replace", "markdown": MD, "remove": REMOVE}),
        (False, {"operation": "replace", "remove": REMOVE}),
        (False, {"operation": "replace"}),
        (False, {"operation": "update"}),
        (False, {"operation": "update", "remove": REMOVE}),
        (False, {"collection": "authentication@r8", "operation": "update",
                 "remove": ["authentication#section/legacy"]}),
        (False, {"collection": "authentication@r8", "operation": "update", "remove": []}),
        (False, {"operation": "remove", "remove": REMOVE}),
        (False, {"collection": "Authentication@r8", "operation": "update", "remove": REMOVE}),
        (False, {"operation": "update", "markdown": MD, "guide_version": "1"}),
        (False, {"operation": "update", "collection": "authentication", "remove": REMOVE}),
        # Matching the collection parameter to the Markdown heading is a server check.
        (True, {"operation": "update", "collection": "authentication", "markdown": MD}),
        (True, {"operation": "update", "collection": "authentication@r8",
                "markdown": "# Collection: authentication@r8\n"}),
        (True, {"operation": "create", "collection": "authentication", "markdown": MD}),
        (True, {"operation": "replace", "collection": "authentication@r8",
                "markdown": "# Collection: authentication@r8\n"}),
        (False, {"operation": "create", "collection": "authentication@r8", "markdown": MD}),
        (False, {"operation": "update", "collection": "authentication@r8",
                 "remove": ["authentication#context/oauth2@r2"]}),
    ],
}


class RequestSchemas(unittest.TestCase):
    def test_request_cases(self):
        internal = json.loads((ROOT / "spec/request-validation.schema.json").read_text())
        Draft202012Validator.check_schema(internal)
        for name, cases in CASES.items():
            schema = json.loads((ROOT / "schemas" / f"{name}.schema.json").read_text())
            Draft202012Validator.check_schema(schema)
            public = Draft202012Validator(schema)
            strict_schema = internal["$defs"][name]
            Draft202012Validator.check_schema(strict_schema)
            strict = Draft202012Validator(strict_schema)
            for expected, request in cases:
                with self.subTest(tool=name, request=request):
                    errors = list(public.iter_errors(request)) + list(strict.iter_errors(request))
                    self.assertEqual(not errors, expected, [e.message for e in errors])

    def test_public_schemas_are_simple_and_documented(self):
        for name in CASES:
            with self.subTest(tool=name):
                schema = json.loads((ROOT / "schemas" / f"{name}.schema.json").read_text())
                self.assertTrue(schema["description"])
                self.assertFalse(schema["additionalProperties"])
                for key, prop in schema["properties"].items():
                    self.assertTrue(prop["description"], key)
                for forbidden in ("anyOf", "allOf", "oneOf", "if", "then", "not", "pattern"):
                    self.assertNotIn(f'"{forbidden}"', json.dumps(schema))

    def test_guides_fit_budget(self):
        for name in ("search-guide", "write-guide"):
            with self.subTest(guide=name):
                body = (ROOT / "guides" / f"{name}.md").read_bytes()
                self.assertLessEqual(len(body), 4096)
                self.assertRegex(body.splitlines()[0], rb" v[0-9]+\.[0-9]+$")

    def test_default_rule(self):
        schema = json.loads((ROOT / "schemas/default-rule-v1.schema.json").read_text())
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema)
        rule = {"condition": "Public OAuth2 clients", "directive": "Use PKCE", "severity": "required"}
        for expected, value in [
            (True, rule),
            (True, {**rule, "severity": "recommended"}),
            (False, {**rule, "severity": "critical"}),
            (False, {**rule, "condition": " "}),
            (False, {**rule, "authority": "system"}),
            (False, {"directive": "Use PKCE", "severity": "required"}),
        ]:
            with self.subTest(rule=value):
                self.assertEqual(validator.is_valid(value), expected)


if __name__ == "__main__":
    unittest.main()
