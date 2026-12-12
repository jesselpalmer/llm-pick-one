# Contributing

Use Node 24.21.0 and npm 11.19.0 for release bytes. The checks also run on
Node 22.23.5. From a clean clone, run these commands.

```sh
npm ci
npm run check
```

This runs strict TypeScript checks on the library, example and tests, builds
both module formats and runs Vitest. It checks the contents of the archive
and installs it offline in a temporary project. It then verifies local links
in the packaged guides, runs the README snippet, checks both declaration
formats and classic Node resolution, and runs the installed document example.
No service credentials are needed. Use `npm run example` to repeat the packed
consumer checks. To run just the tests from a clean install, build first with
`npm run build && npm test`.

Editors and `npm run typecheck` use `tsconfig.json` to check the library,
example and tests directly from source. To build only the library and its
declarations, run `npm run build:lib`. This uses `tsconfig.build.json`.

Edit the TypeScript sources in `example/*.mts`. After `npm ci`, either
`npm run build:example` or `npm run build` builds the library first, then
compiles the runner, workflow and adapter to sibling `.mjs` files for Node.
Run `node example/run.mjs` to try the scripted example. The package includes
both versions of those three files. Tests stay in the source checkout.

For changes to outcomes or timing, add a failing contract test first. Use a
controlled clock and pending promises for races. Keep provider details in
adapters. Use invented fixtures and omit credentials and application data.

## Manual release review

1. Review the version, ownership, license, registry name and account access.
   Review all history before sharing a previously private repository.
2. Run the clean checks above. For 0.3.0, repeat the pack and compare bytes.

   ```sh
   out=$(mktemp -d)
   npm pack --pack-destination "$out"
   cmp llm-pick-one-0.3.0.tgz "$out/llm-pick-one-0.3.0.tgz"
   tar tzf llm-pick-one-0.3.0.tgz
   shasum -a 256 llm-pick-one-0.3.0.tgz
   node scripts/consumer.mjs llm-pick-one-0.3.0.tgz
   ```

3. Inspect the contents, record the source commit and digest, and obtain
   release approval for those bytes. A change requires another review and a
   new version for any already distributed immutable artifact.
4. Only after explicit publication approval, publish the reviewed tarball
   by filename, verify registry integrity and tag the matching commit.
   CI only checks changes. It has no publication step.
