# Sweb UI tests

Test cases for groundwork-th: steps in plain language, which a model turns
into actions on the running app. Moved here from groundwork-th, which keeps
only examples it can publish; these name this app's story content.

- `testcases/` — one file per case; `"expectedResult": "fail"` marks a
  negative control, a claim that is false on purpose.
- `stepgroups/` — steps several cases share, referenced as `@name`.
- `suites/` — named lists of cases, for groundwork-th's dashboard.

## Running

Build the test build with its WebDriver server (`../build-wdio-test.sh`),
then from groundwork-th:

```bash
GROUNDWORK_APP_BINARY=../sweb/src-tauri/target/release/sweb-tauri \
GROUNDWORK_TESTS_DIR=../sweb/ui-tests \
GROUNDWORK_TESTCASE=../sweb/ui-tests/testcases/sweb-fluchtversuch-modal.json \
npm run test:run
```

The two `-mismatch` cases are negative controls and should fail.
Traces stay in groundwork-th's ignored `traces/`.
