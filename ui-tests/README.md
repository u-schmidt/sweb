# Sweb UI tests

Test cases for groundwork-th: steps in plain language, which a model turns
into actions on the running app. Moved here from groundwork-th, which keeps
only examples it can publish; these name this app's story content.

- `testcases/` — one file per case; `"expectedResult": "fail"` marks a
  negative control, a claim that is false on purpose.
- `stepgroups/` — steps several cases share, referenced as `@name`.
- `suites/` — named lists of cases, for groundwork-th's dashboard.

## Running

`groundwork.config.json` names the test build and how to build it; the
model is your own setting (`groundwork init`). From this repository, with
groundwork-th beside it:

```bash
../groundwork-th/bin/groundwork.mjs build sweb --tests ui-tests
../groundwork-th/bin/groundwork.mjs run --tests ui-tests sweb-fluchtversuch-modal
../groundwork-th/bin/groundwork.mjs run --tests ui-tests --suite sweb-beispielstory-smoke
```

The two `-mismatch` cases are negative controls and should fail.
Traces stay in groundwork-th's ignored `traces/`.
