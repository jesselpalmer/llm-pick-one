# Contributing

Use Node.js 24.21.0 and npm 11.19.0 to reproduce the release archive. CI
also checks Node.js 22.12.0 and 26.x. From a clean clone, run these commands.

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

## Review a release

Run the clean checks above on the intended `main` commit. Review the package
name, version, ownership, registry, license and files. For a previously
private repository, review its history before sharing it. Record the commit
and SHA-256, and compare a second build with the archive the tests installed.

```sh
git rev-parse HEAD
version=$(node -p "require('./package.json').version")
archive="llm-pick-one-$version.tgz"
out=$(mktemp -d)
npm pack --pack-destination "$out"
cmp "$archive" "$out/$archive"
tar tzf "$archive"
shasum -a 256 "$archive"
npm publish --dry-run --ignore-scripts --access public --registry=https://registry.npmjs.org "./$archive"
```

Get approval for those exact bytes. If the archive changes, repeat the
review. Never reuse a version already distributed with different contents.

### First release

Wait for the owner to make the repository public and approve publication.
Even [staging a new name](https://docs.npmjs.com/staged-publishing/) creates
a public placeholder. Verify the registry name is available and sign in
with two-factor authentication. Publish the reviewed archive by filename
using the dry-run command above with `--dry-run` removed. Confirm the
registry package links back to this repository.

### Later releases

After the first release, configure the GitHub environment `npm` to allow
deployments only from the `main` branch. In the package's npm settings, add
a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for
`jesselpalmer/llm-pick-one`, workflow `stage.yml`, environment `npm`.
Allow staging only. Configure it when ready to use it, since a new trust
configuration expires after two days without its first successful publish.

1. Run **Stage npm release** from **Actions** on `main` with the reviewed
   SHA-256. Pushes, PRs, tags and GitHub releases never trigger staging.
2. Check the run's commit. The workflow rebuilds and tests the package and
   checks the digest before and after transferring the archive to a clean
   job. Only that job can request an npm identity token.
3. In npm's **Staged Packages**, check the version and dist-tag. Download
   the staged archive with `npm stage download <stage-id>` into a separate
   directory and compare its SHA-256. Approve it with two-factor
   authentication only if it matches the reviewed release.

### Verify each publication

In a fresh directory, download the published version with
`npm pack --ignore-scripts --registry=https://registry.npmjs.org "llm-pick-one@$version"`. Compare the SHA-256
with the approved archive, then tag the reviewed commit `v$version` and
create its GitHub release with the digest and release notes.
