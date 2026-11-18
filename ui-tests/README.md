# Sweb UI tests

A groundwork-th test project: tests in plain language, which a model turns
into actions on the running app.

- `groundwork.config.json` — the project: the test build and how to build it.
- `testcases/` — one test per file. `"expectedResult": "fail"` marks a
  negative control, a claim that is false on purpose.
- `stepgroups/` — steps several tests share, used as `@name`.
- `suites/` — named selections of tests.

The tests here do not depend on the content of a particular story. They need
an open story with World-Lore and Guidelines documents.

## Running

The model is your own setting (`groundwork init`). From this folder, with
groundwork-th beside the repository:

```bash
../../groundwork-th/bin/groundwork.mjs dashboard   # opens this project
../../groundwork-th/bin/groundwork.mjs build
../../groundwork-th/bin/groundwork.mjs run sweb-docsection-open-disambiguation
```

The run history is kept outside this repository, in groundwork's data folder.
