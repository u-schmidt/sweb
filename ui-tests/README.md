# Sweb UI tests

A groundwork-th test project: tests in plain language, which a model turns
into actions on the running app.

- `groundwork.config.json` — the project: the test build and how to build it.
- `testcases/` — one test per file. `"expectedResult": "fail"` marks a
  negative control, a claim that is false on purpose.
- `stepgroups/` — steps several tests share, used as `@name`.

Use a demo story with a World-Lore document and a Guidelines document.
Open its Story page so the document buttons are visible. The test steps name
the buttons in German, so set the interface to German before running them.

## Running

These native tests require a separate `groundwork-th` checkout beside the
Sweb repository. Configure a model with `groundwork init`. The test build
also requires the [macOS build tools and dependencies](../docs/setup.md)
and `cargo tauri` on your PATH. From this folder:

```bash
../../groundwork-th/bin/groundwork.mjs dashboard   # opens this project
../../groundwork-th/bin/groundwork.mjs build
../../groundwork-th/bin/groundwork.mjs run sweb-docsection-open-disambiguation
```

The run history is kept outside this repository, in groundwork's data folder.
