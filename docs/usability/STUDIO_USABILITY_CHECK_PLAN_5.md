# Studio usability check: Staff review queue and workspace (Plan 5)

For a fresh nested session started by Hateem. Session name: **Studio usability check: Plan 5**. Give the session **only this file**, not the plan or the code. It stands in for real people; tests with real people stay open.

The set-up commands below were run once on a throwaway copy on 11 December 2026 and worked as written.

## Instructions for the session

You are testing a web app for making clothing tech packs. You are **Sora Takahashi (RUN Technical Dev)**, a RUN APPAREL technical developer reviewing customer tech packs. Use the app the way a real person would, in a browser at the given screen width. Do not read the app's code or documents. Do not fix anything.

### For each task, write down

1. Minutes from the start to the end.
2. Every wrong turn: where you clicked or looked first, and why.
3. Any blocker: a point where you could not go on without help.
4. Finished or not.

**Pass:** all 4 tasks finished with no blocker.

## Set-up: throwaway studio with sample accounts

Run these in `~/Sites/run-apparel-tech-pack-studio`, in two terminal windows. The first starts a throwaway copy with a new, empty data folder, never the real one:

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" NODE_ENV=development ALLOW_DEV_AUTH_FIXTURES=true PORT=3996 npm run dev
```

When it says it is listening, run this in the second window. It creates:
- **"Coastal Heavy Hoodie"** (`COAST-50`) with **Submission #1** (chest `58 cm`) and **Submission #2** (chest `59.5 cm`, unassigned, awaiting review, with one open measurement note that the customer has replied to).
- **"Everyday Jersey Tee"** (`TEE-51`) with **Submission #1** (unassigned, awaiting review) so the queue has multiple real packs.

```sh
PORT=3996 node --input-type=module -e '
const base = "http://127.0.0.1:" + process.env.PORT;
const cust = { "content-type": "application/json", "x-dev-actor-fixture": "customer_alpha" };
const staff = { "content-type": "application/json", "x-dev-actor-fixture": "run_staff" };

const created = await fetch(base + "/api/v1/projects", {
  method: "POST",
  headers: cust,
  body: JSON.stringify({ styleCode: "COAST-50", styleName: "Coastal Heavy Hoodie", categoryId: "hoodies_sweatshirts" }),
});
if (!created.ok) throw new Error("create: " + created.status + " " + await created.text());
let { project } = await created.json();

const withChest = (p, val) => ({
  ...p,
  pointsOfMeasure: p.pointsOfMeasure.map((pom, idx) =>
    idx === 0
      ? {
          ...pom,
          baseSizeValue: { ...pom.baseSizeValue, value: val },
          toleranceMinus: { ...pom.toleranceMinus, value: -0.5 },
          tolerancePlus: { ...pom.tolerancePlus, value: 0.5 },
        }
      : pom,
  ),
});

const save1 = await fetch(`${base}/api/v1/projects/${project.id}`, {
  method: "PUT",
  headers: cust,
  body: JSON.stringify({ project: withChest(project, 58), expectedUpdatedAt: project.updatedAt }),
});
if (!save1.ok) throw new Error("save1: " + save1.status + " " + await save1.text());
({ project } = await save1.json());

const sub1Res = await fetch(`${base}/api/v1/projects/${project.id}/submissions`, {
  method: "POST",
  headers: cust,
  body: JSON.stringify({
    title: "COAST-50 — Submission #1",
    customerNotes: "Initial proto pack for chest and hood check.",
    includeSubmissionPdf: true,
    expectedRevision: project.revisionNumber,
    confirmedByUser: true,
    idempotencyKey: "usability-p5-sub1",
  }),
});
if (!sub1Res.ok) throw new Error("sub1: " + sub1Res.status + " " + await sub1Res.text());
const { submission: sub1 } = await sub1Res.json();

await fetch(`${base}/api/v1/submissions/${sub1.id}/start-review`, { method: "POST", headers: staff, body: "{}" });
await fetch(`${base}/api/v1/submissions/${sub1.id}/decisions`, {
  method: "POST",
  headers: staff,
  body: JSON.stringify({
    decision: "revision_requested",
    rationale: "Please widen chest to 59.5 cm before Proto 2.",
  }),
});

const latest = await (await fetch(`${base}/api/v1/projects/${project.id}`, { headers: cust })).json();
const save2 = await fetch(`${base}/api/v1/projects/${project.id}`, {
  method: "PUT",
  headers: cust,
  body: JSON.stringify({
    project: {
      ...withChest(latest.project, 59.5),
      style: { ...latest.project.style, styleName: "Coastal Heavy Hoodie — Relaxed" },
    },
    expectedUpdatedAt: latest.project.updatedAt,
  }),
});
if (!save2.ok) throw new Error("save2: " + save2.status + " " + await save2.text());
({ project } = await save2.json());

const sub2Res = await fetch(`${base}/api/v1/projects/${project.id}/submissions`, {
  method: "POST",
  headers: cust,
  body: JSON.stringify({
    title: "COAST-50 — Submission #2",
    customerNotes: "Widened chest to 59.5 cm as requested.",
    previousSubmissionId: sub1.id,
    includeSubmissionPdf: true,
    expectedRevision: project.revisionNumber,
    confirmedByUser: true,
    idempotencyKey: "usability-p5-sub2",
  }),
});
if (!sub2Res.ok) throw new Error("sub2: " + sub2Res.status + " " + await sub2Res.text());
const { submission: sub2 } = await sub2Res.json();

// Seed one open feedback item with a customer reply on Submission #2 for Task 3
const fb2Res = await fetch(`${base}/api/v1/submissions/${sub2.id}/feedback`, {
  method: "POST",
  headers: staff,
  body: JSON.stringify({
    sectionId: "measurements",
    entityType: "pom",
    entityId: project.pointsOfMeasure[0]?.id ?? null,
    entityCodeOrLabel: project.pointsOfMeasure[0]?.pomCode ?? "POM-01",
    category: "measurement_clarification",
    priority: "normal",
    description: "Confirm tolerance stays +/- 0.5 cm on the widened chest.",
    requestedCorrection: "Reply to confirm tolerance.",
  }),
});
if (!fb2Res.ok) throw new Error("fb2: " + fb2Res.status + " " + await fb2Res.text());
const { feedbackItem: fb2 } = await fb2Res.json();
const reply2Res = await fetch(`${base}/api/v1/submissions/${sub2.id}/feedback/${fb2.id}/respond`, {
  method: "POST",
  headers: cust,
  body: JSON.stringify({
    customerResponseStatus: "addressed_by_customer",
    responseText: "Confirmed: tolerance stays +/- 0.5 cm.",
  }),
});
if (!reply2Res.ok) throw new Error("reply2: " + reply2Res.status + " " + await reply2Res.text());

// Second pack in the queue
const teeRes = await fetch(base + "/api/v1/projects", {
  method: "POST",
  headers: cust,
  body: JSON.stringify({ styleCode: "TEE-51", styleName: "Everyday Jersey Tee", categoryId: "tshirts_polos" }),
});
if (!teeRes.ok) throw new Error("tee: " + teeRes.status + " " + await teeRes.text());
const { project: tee } = await teeRes.json();
const teeSub = await fetch(`${base}/api/v1/projects/${tee.id}/submissions`, {
  method: "POST",
  headers: cust,
  body: JSON.stringify({
    title: "TEE-51 — Submission #1",
    customerNotes: "Check rib neck width.",
    includeSubmissionPdf: false,
    expectedRevision: tee.revisionNumber,
    confirmedByUser: true,
    idempotencyKey: "usability-p5-tee1",
  }),
});
if (!teeSub.ok) throw new Error("teeSub: " + teeSub.status + " " + await teeSub.text());

console.log("Ready: COAST-50 (Submissions #1 & #2) and TEE-51 (Submission #1)");
'
```

Open <http://127.0.0.1:3996>. Switch the sample account (bottom of the Projects page under **Sample account**) to **Sora Takahashi (RUN Technical Dev)**, then open **Review queue**.

### 1. Find an unassigned submission, assign it to yourself, and open it — laptop (1440 × 900)

In **Review queue**, filter to **Unassigned** submissions and find **Coastal Heavy Hoodie — Relaxed** (`COAST-50`, Submission #2). Assign it to yourself (`Assign to me`) and open it into the review workspace. Start the technical review (`Start review`).

### 2. Inspect measurements and pin both a measurement note and a 2D drawing note — laptop (1440 × 900)

In **COAST-50 (Submission #2)**:
1. Open **Measurements**, toggle **Show all sizes**, and pin a feedback note onto the first measurement row (`Chest`) asking to check the graded L measurement.
2. Open **Drawings**, click on the flat drawing (or use **Pin note on this drawing**) to place a non-destructive staff review pin (`R1`) and save a short note about hood seam topstitching. Confirm the pin appears on the drawing.

### 3. Compare two rounds and verify a customer-replied note resolved — laptop (1440 × 900)

Still in **COAST-50 (Submission #2)**:
1. Open **Compare rounds** and confirm you can see the change from **Submission #1** to **Submission #2** (style name and chest measurement `58` → `59.5`).
2. Find the note where the customer replied `"Confirmed: tolerance stays +/- 0.5 cm."` and mark it **Verify resolved**.

### 4. Record a technical review decision on a phone and confirm factory sign-off stays separate — phone (390 × 844)

Switch your browser window to phone size (**390 × 844**). Stay on **COAST-50 (Submission #2)**, open **Review decision**, choose **Accept technical review**, read the notice about factory sign-off, enter a short reason, and save the decision. Confirm:
1. The round status updates to **Staff accepted**.
2. The page still clearly shows **Not approved for factory use** (technical review never approves factory production by itself).
3. You did not have to scroll the page sideways.

Stop the studio with Ctrl+C when you finish.

## Send back

A table with one row per task (minutes, finished, blocker, wrong turns), then anything that confused you, in plain words.
