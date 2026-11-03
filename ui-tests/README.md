# Sweb UI tests

A groundwork-th test project: tests in plain language, which a model turns
into actions on the running app. Moved here from groundwork-th, which keeps
only examples it can publish; these name this app's story content.

- `groundwork.config.json` — the project: the test build and how to build it.
- `testcases/` — one test per file; `"expectedResult": "fail"` marks a
  negative control, a claim that is false on purpose.
- `stepgroups/` — steps several tests share, used as `@name`.
- `suites/` — named selections of tests.

## Running

The model is your own setting (`groundwork init`). From this folder, with
groundwork-th beside the repository:

```bash
../../groundwork-th/bin/groundwork.mjs dashboard   # opens this project
../../groundwork-th/bin/groundwork.mjs build
../../groundwork-th/bin/groundwork.mjs run sweb-fluchtversuch-modal
../../groundwork-th/bin/groundwork.mjs run --suite sweb-beispielstory-smoke
```

The two `-mismatch` tests are negative controls and should fail. The run
history is kept outside this repository, in groundwork's data folder.
