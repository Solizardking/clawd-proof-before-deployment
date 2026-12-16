import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {spawnSync, execFileSync} from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const receipt = join(here, "receipt.mjs");
const sha = (b) => createHash("sha256").update(b).digest("hex");

function setup() {
  const root = mkdtempSync(join(tmpdir(), "clawd-proof-test-"));
  const ws = join(root, "ws");
  mkdirSync(join(ws, "formal"), {recursive: true});
  mkdirSync(join(root, "tmp"));
  writeFileSync(join(ws, "formal", "Gate.lean"), "theorem t : True := trivial\n");
  writeFileSync(join(ws, "artifact.bin"), "CLAWD synthetic fixture\n");
  writeFileSync(join(root, "outside.bin"), "outside\n");
  execFileSync("git", ["init", "-q"], {cwd: ws});
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "add", "."], {cwd: ws});
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "init"], {cwd: ws});
  const out = join(root, "output");
  writeFileSync(out, "");
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: ws,
    RUNNER_TEMP: join(root, "tmp"),
    GITHUB_OUTPUT: out,
    GITHUB_REPOSITORY: "example/repo",
    GITHUB_RUN_ID: "1",
    GITHUB_RUN_ATTEMPT: "1",
    PROOF_FILES: "formal/Gate.lean",
    ARTIFACT_PATH: "artifact.bin",
    EXPECTED_SHA256: "",
  };
  return {root, ws, out, env};
}
function run(env, mode) {
  const r = spawnSync(process.execPath, [receipt, mode], {env, encoding: "utf8"});
  return {...r, outputs: Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))};
}
function cleanup(t) { rmSync(t.root, {recursive: true, force: true}); }

test("capture then finish writes a scoped receipt", () => {
  const t = setup();
  try {
    const digest = sha("CLAWD synthetic fixture\n");
    const cap = run({...t.env, EXPECTED_SHA256: digest.toUpperCase()}, "capture");
    assert.equal(cap.status, 0, cap.stderr);
    const fin = run({...t.env, EXPECTED_SHA256: digest, SNAPSHOT: cap.outputs.snapshot, PROOF_COUNT: "1", TOOLCHAIN: "leanprover/lean4:v4.36.0", NATIVE_FIXTURES: "false"}, "finish");
    assert.equal(fin.status, 0, fin.stderr);
    assert.equal(fin.outputs["binary-sha256"], digest);
    const rec = JSON.parse(readFileSync(fin.outputs["receipt-path"], "utf8"));
    assert.equal(rec.artifact.sha256, digest);
    assert.equal(rec.lean.clientRef, "Solizardking/lean-solana-client@v1");
    assert.equal(rec.claims.expectedDigestMatched, true);
    assert.equal(rec.claims.standaloneProofCheckPassed, true);
    for (const k of ["executionAuthorized", "deployPerformed", "chainIdentityVerified", "proofToExecutableRefinement", "reproducibleBuildProven"]) assert.equal(rec.claims[k], false, k);
  } finally { cleanup(t); }
});

test("expected digest mismatch is rejected", () => {
  const t = setup();
  try {
    const r = run({...t.env, EXPECTED_SHA256: "0".repeat(64)}, "capture");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /digest mismatch/);
  } finally { cleanup(t); }
});

test("invalid expected digest is rejected", () => {
  const t = setup();
  try {
    const r = run({...t.env, EXPECTED_SHA256: "not-a-digest"}, "capture");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Invalid expected digest/);
  } finally { cleanup(t); }
});

test("artifact outside the workspace is rejected", () => {
  const t = setup();
  try {
    for (const p of ["../outside.bin", join(t.root, "outside.bin")]) {
      const r = run({...t.env, ARTIFACT_PATH: p}, "capture");
      assert.notEqual(r.status, 0, p);
    }
    symlinkSync(join(t.root, "outside.bin"), join(t.ws, "link.bin"));
    const r = run({...t.env, ARTIFACT_PATH: "link.bin"}, "capture");
    assert.notEqual(r.status, 0, "symlink");
    assert.match(r.stderr, /outside workspace/);
  } finally { cleanup(t); }
});

test("proof symlink outside the workspace is rejected", () => {
  const t = setup();
  try {
    writeFileSync(join(t.root, "outside.lean"), "theorem x : True := trivial\n");
    symlinkSync(join(t.root, "outside.lean"), join(t.ws, "formal", "link.lean"));
    const r = run({...t.env, PROOF_FILES: "formal/link.lean"}, "capture");
    assert.notEqual(r.status, 0);
  } finally { cleanup(t); }
});

test("non-Lean proof paths and empty artifact are rejected", () => {
  const t = setup();
  try {
    assert.notEqual(run({...t.env, PROOF_FILES: "artifact.bin"}, "capture").status, 0);
    writeFileSync(join(t.ws, "empty.bin"), "");
    const r = run({...t.env, ARTIFACT_PATH: "empty.bin"}, "capture");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Empty artifact/);
  } finally { cleanup(t); }
});

test("artifact changed during verification is rejected", () => {
  const t = setup();
  try {
    const cap = run(t.env, "capture");
    assert.equal(cap.status, 0, cap.stderr);
    writeFileSync(join(t.ws, "artifact.bin"), "changed\n");
    const fin = run({...t.env, SNAPSHOT: cap.outputs.snapshot, PROOF_COUNT: "1", TOOLCHAIN: "leanprover/lean4:v4.36.0", NATIVE_FIXTURES: "false"}, "finish");
    assert.notEqual(fin.status, 0);
    assert.match(fin.stderr, /changed during verification/);
  } finally { cleanup(t); }
});

test("unexpected Lean evidence is rejected", () => {
  const t = setup();
  try {
    const cap = run(t.env, "capture");
    const fin = run({...t.env, SNAPSHOT: cap.outputs.snapshot, PROOF_COUNT: "2", TOOLCHAIN: "leanprover/lean4:v4.36.0", NATIVE_FIXTURES: "false"}, "finish");
    assert.notEqual(fin.status, 0);
    assert.match(fin.stderr, /Unexpected Lean action evidence/);
  } finally { cleanup(t); }
});

test("action.yml references root receipt.mjs and pins the Lean client", () => {
  const y = readFileSync(join(here, "action.yml"), "utf8");
  assert.match(y, /name: CLAWD Proof Before Deployment/);
  assert.match(y, /GITHUB_ACTION_PATH\/receipt\.mjs/);
  assert.doesNotMatch(y, /clawd-verify/);
  assert.match(y, /Solizardking\/lean-solana-client@v1/);
});
