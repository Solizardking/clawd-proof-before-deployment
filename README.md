# CLAWD Proof Before Deployment

A GitHub Action that checks standalone Lean 4 proofs and records the SHA-256 digest of a local build artifact, without deploying anything. It runs the Lean kernel check through the pinned [CLAWD Lean Solana Verify](https://github.com/Solizardking/lean-solana-client) action, snapshots the artifact and proof bytes before and after the check, and writes a local JSON evidence receipt.

Built by Musebook, with Clawd as the mascot. It makes no deployment, RPC write, funding or signing calls.

## Usage

```yaml
name: Proof before deployment
on: [push, pull_request]
permissions:
  contents: read
jobs:
  proof:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      # Build your artifact beforehand, for example: cargo build-sbf
      - id: proof
        uses: Solizardking/clawd-proof-before-deployment@v1
        with:
          proof-files: formal/PreviewGate.lean
          artifact-path: target/deploy/my_program.so
          expected-sha256: ${{ steps.trusted_build.outputs.sha256 }}
      - run: echo "Artifact SHA-256 ${{ steps.proof.outputs.binary-sha256 }}"
```

For supply-chain safety, pin `@v1` to the full release commit SHA. The caller checks out its source before running the action. Use a fresh Linux x86-64 runner with read-only permissions and no secrets.

## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `proof-files` | yes | — | Newline-separated standalone Lean files, relative to the caller workspace. |
| `artifact-path` | yes | — | Workspace-relative path to an existing artifact. Nothing is built or uploaded. |
| `expected-sha256` | no | `''` | Optional trusted SHA-256 of the exact artifact bytes. If set, it must match or the action fails. |
| `native-fixtures` | no | `'false'` | Also check the Lean client's native unsigned synthetic fixtures. |

## Outputs

| Output | Description |
|---|---|
| `binary-sha256` | SHA-256 of the exact local artifact bytes. |
| `receipt-path` | Absolute path to the local evidence JSON receipt. |
| `proof-count` | Number of source files checked. |

## Receipt

The receipt records the checkout commit, source digests, artifact digest, the pinned Lean client commit, the toolchain and run metadata. Its `claims` section states explicitly what was and wasn't established.

## Security notes

- Proof and artifact paths must be workspace-relative. Absolute paths, `..` escapes and symlinks that resolve outside the workspace are rejected.
- Lean sources can execute code during elaboration. Don't use this action in privileged `pull_request_target` workflows, and don't give the job secrets.
- An optional `expected-sha256` must come from a trusted external source if it is meant to establish independent identity.
- The Lean check is pinned to `Solizardking/lean-solana-client@52b2f72502d4a709e5e02dad90941e2196b8536e`.

## What it doesn't prove

- The receipt is unsigned.
- It does not establish that the proofs describe the binary (no proof-to-executable refinement).
- It does not prove a reproducible build or on-chain identity.
- It is not an AXIOM or HADES certification, and it is not permission to deploy.
- Custom axioms need a separate audit. Don't treat untrusted runner outputs as authorization.

## Development

```sh
npm test   # unit tests for receipt.mjs (Node 20+)
```

CI also runs this action with `uses: ./` on a synthetic fixture, including a digest-mismatch rejection case. See [`.github/workflows/test.yml`](.github/workflows/test.yml).

## License and origin

MIT. This action was moved from `clawd-verify/` in [Solizardking/draft-preview](https://github.com/Solizardking/draft-preview), a fork of the MIT-licensed 0sumTX/draft-preview. The upstream copyright notice is preserved in [LICENSE](LICENSE).
