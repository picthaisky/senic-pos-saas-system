# The integration contract

`product-integration.v1.yaml` is the API this product exposes to the Senic
tenants platform, and `tools/` is the checker that compares a running
product's real answers with it.

These four files are **copies**. The master is kept by the tenants platform.
Do not edit them here: a change is made there first and then copied over
these files unchanged, in one commit. `tools/node_modules/` is never
committed.

Check this checkout against its copy (needs Docker; builds the API, starts it
on an empty database in a throw-away stack, and removes it afterwards):

```bash
node deploy/contract-check.mjs
```

CI runs the same command on every pull request and before every release.
