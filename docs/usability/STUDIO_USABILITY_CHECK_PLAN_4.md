# Studio usability check: Check and send, factory PDF, and reading copy (Plan 4)

For a fresh nested session started by Hateem. Session name: **Studio usability check: Plan 4**. Give the session **only this file**, not the plan or the code. It stands in for real people; tests with real people stay open.

The set-up commands below were run once on a throwaway copy on 11 December 2026 and worked as written.

## Instructions for the session

You are testing a web app for making clothing tech packs. For Tasks 1 to 3 you are a brand founder (**Elena Vance**). For Task 4 you are a **factory pattern maker** reading the tech pack on a phone. Use the app the way a real person would, in a browser at the given screen width. Do not read the app's code or documents. Do not fix anything.

### For each task, write down

1. Minutes from the start to the end.
2. Every wrong turn: where you clicked or looked first, and why.
3. Any blocker: a point where you could not go on without help.
4. Finished or not.

**Pass:** all 4 tasks finished with no blocker; Task 4 finished in **under 2 minutes**.

## Set-up: throwaway studio with sample accounts

Run these in `~/Sites/run-apparel-tech-pack-studio`, in two terminal windows. The first starts a throwaway copy with a new, empty data folder, never the real one:

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" NODE_ENV=development ALLOW_DEV_AUTH_FIXTURES=true PORT=3995 npm run dev
```

When it says it is listening, run this in the second window. It creates one hoodie pack, **"Winter Trail Hoodie"** (`TRAIL-40`), with **Submission #1** (chest `58 cm`) and **Submission #2** (chest `59.5 cm`), plus a staff feedback note on Submission #1, and saves Submission #2's factory phone reading copy at `/tmp/trail-40-reading-copy.html` for Task 4:

```sh
PORT=3995 node --input-type=module -e '
import fs from "node:fs";
const base = "http://127.0.0.1:" + process.env.PORT;
const cust = { "content-type": "application/json", "x-dev-actor-fixture": "customer_alpha" };
const staff = { "content-type": "application/json", "x-dev-actor-fixture": "run_staff" };

const created = await fetch(base + "/api/v1/projects", {
  method: "POST",
  headers: cust,
  body: JSON.stringify({ styleCode: "TRAIL-40", styleName: "Winter Trail Hoodie", categoryId: "hoodies_sweatshirts" }),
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
    title: "TRAIL-40 — Submission #1",
    customerNotes: "Initial proto pack.",
    includeSubmissionPdf: true,
    expectedRevision: project.revisionNumber,
    confirmedByUser: true,
    idempotencyKey: "usability-p4-sub1",
  }),
});
if (!sub1Res.ok) throw new Error("sub1: " + sub1Res.status + " " + await sub1Res.text());
const { submission: sub1 } = await sub1Res.json();

await fetch(`${base}/api/v1/submissions/${sub1.id}/start-review`, { method: "POST", headers: staff, body: "{}" });
const fbRes = await fetch(`${base}/api/v1/submissions/${sub1.id}/feedback`, {
  method: "POST",
  headers: staff,
  body: JSON.stringify({
    sectionId: "measurements",
    entityType: "pom",
    entityId: project.pointsOfMeasure[0]?.id ?? null,
    entityCodeOrLabel: project.pointsOfMeasure[0]?.pomCode ?? "POM-01",
    category: "measurement_clarification",
    priority: "high",
    description: "Chest width is 58 cm — confirm whether relaxed fit needs 59.5 cm.",
    requestedCorrection: "Update chest width to 59.5 cm.",
  }),
});
if (!fbRes.ok) throw new Error("fb: " + fbRes.status + " " + await fbRes.text());
const { feedbackItem } = await fbRes.json();
await fetch(`${base}/api/v1/submissions/${sub1.id}/decisions`, {
  method: "POST",
  headers: staff,
  body: JSON.stringify({
    decision: "revision_requested",
    rationale: "Please update chest width before cutting Proto 2.",
    associatedFeedbackIds: [feedbackItem.id],
  }),
});

const latest = await (await fetch(`${base}/api/v1/projects/${project.id}`, { headers: cust })).json();
const save2 = await fetch(`${base}/api/v1/projects/${project.id}`, {
  method: "PUT",
  headers: cust,
  body: JSON.stringify({
    project: {
      ...withChest(latest.project, 59.5),
      style: { ...latest.project.style, styleName: "Winter Trail Hoodie — Relaxed" },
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
    title: "TRAIL-40 — Submission #2",
    customerNotes: "Updated chest width to 59.5 cm.",
    previousSubmissionId: sub1.id,
    includeSubmissionPdf: true,
    expectedRevision: project.revisionNumber,
    confirmedByUser: true,
    idempotencyKey: "usability-p4-sub2",
  }),
});
if (!sub2Res.ok) throw new Error("sub2: " + sub2Res.status + " " + await sub2Res.text());
const { submission: sub2 } = await sub2Res.json();

const reading = await fetch(`${base}/api/v1/submissions/${sub2.id}/reading-copy`, { headers: cust });
if (!reading.ok) throw new Error("reading: " + reading.status + " " + await reading.text());
const { html } = await reading.json();
fs.writeFileSync("/tmp/trail-40-reading-copy.html", html);
console.log("Ready: Winter Trail Hoodie — Relaxed (TRAIL-40, Submissions #1 & #2) and /tmp/trail-40-reading-copy.html");
'
```

Open <http://127.0.0.1:3995>. You are **Elena Vance (Atelier Nord)**; she is the sample account the studio opens with.

### 1. Fix a missing item from Check and send, and send a new round for review — laptop (1440 × 900)

Open **"Winter Trail Hoodie — Relaxed"** and go to **Check and send**. Pick one item from the missing/check list, jump to its step, fill it in and save. Return to **Check and send**, send a **new round for review** with a short note for RUN APPAREL staff, and confirm you see a receipt showing the new submission number and download buttons.

### 2. Preview and download the factory PDF — laptop (1440 × 900)

In **"Winter Trail Hoodie — Relaxed"**, open **Factory PDF**. Check that the live preview loads, open **Print settings → Sections** to see how sections are grouped, turn on **"Read this page as text"** to inspect the text view, and download the **PDF**.

### 3. Compare Submission #1 and Submission #2 — phone (390 × 844)

Switch your browser window to phone size (**390 × 844**). In **Check and send**, open **Compare versions** and compare **Submission #1** against **Submission #2**. Find what changed in the **style name** and in the **chest measurement** (`58` → `59.5`), without the page scrolling sideways.

### 4. Factory floor phone check: read a key measurement in under 2 minutes — phone (390 × 844)

At phone size (**390 × 844**), open `file:///tmp/trail-40-reading-copy.html` directly in the browser (as if a factory pattern maker opened the file sent from the brand). Confirm in **under 2 minutes**:
1. Which **revision** and **submission number** this file is for (`Rev 1.0` and `Submission #2`).
2. The exact **starting-size chest measurement** (`59.50 cm`) and its allowed tolerance (`-0.5 / +0.5 cm`).

Stop the studio with Ctrl+C when you finish.

## Send back

A table with one row per task (minutes, finished, blocker, wrong turns), then anything that confused you, in plain words.
