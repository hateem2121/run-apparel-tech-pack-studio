# Studio usability check: Home, new pack and sign-in (Plan 2)

For a fresh nested session in the Claude desktop app, started by Hateem (decision 3 December 2026). Session name: **Studio usability check: Plan 2**. Give the session **only this file**, not the plan or the code. It stands in for people; tests with real people stay open.

The set-up commands below were run once on a throwaway copy on 4 December 2026 and worked as written.

## Instructions for the session

You are testing a web app for making clothing tech packs, as three different people. Use the app the way that person would, in a browser at the given screen width. Do not read the app's code or documents. Do not fix anything.

### For each task, write down

1. Minutes from the start to the end.
2. Every wrong turn: where you clicked or looked first, and why.
3. Any blocker: a point where you could not go on without help.
4. Finished or not.

**Pass:** all 3 tasks finished with no blocker; task 1 in under 15 minutes.

## Tasks 1 and 2: the studio with sample accounts

Run these in `~/Sites/run-apparel-tech-pack-studio`, in two terminal windows. The first starts a throwaway copy with a new, empty data folder, never the real one:

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" ALLOW_DEV_AUTH_FIXTURES=true PORT=3995 npm run dev
```

When it says it is listening, run this in the second window. It makes one pack, "Trail hoodie", that RUN APPAREL has asked to change:

```sh
PORT=3995 node --input-type=module -e '
const base = "http://127.0.0.1:" + process.env.PORT;
const as = who => ({ "content-type": "application/json", "x-dev-actor-fixture": who });
const post = async (path, who, body) => {
  const res = await fetch(base + path, { method: "POST", headers: as(who), body: JSON.stringify(body) });
  if (!res.ok) throw new Error(path + ": " + res.status + " " + await res.text());
  return res.json();
};
const { project } = await post("/api/v1/projects", "customer_alpha", { styleCode: "TRAIL-01", styleName: "Trail hoodie", categoryId: "hoodies_sweatshirts" });
const { submission } = await post(`/api/v1/projects/${project.id}/submissions`, "customer_alpha", { includeSubmissionPdf: false, expectedRevision: project.revisionNumber, confirmedByUser: true, idempotencyKey: "usability-trail-01" });
await post(`/api/v1/submissions/${submission.id}/start-review`, "run_staff", {});
await post(`/api/v1/submissions/${submission.id}/decisions`, "run_staff", { decision: "revision_requested", rationale: "Please make the hood 2 cm deeper.", associatedFeedbackIds: [] });
console.log("Ready: Trail hoodie (TRAIL-01) has changes requested.");
'
```

Open <http://127.0.0.1:3995>. You are the brand founder **Elena Vance (Atelier Nord)**; she is the sample account the studio opens with. (If it shows someone else, choose her under **Sample account** at the bottom of the Projects page.)

### 1. Brand founder, laptop (1440 × 900)

Start a new tech pack for a hoodie called "Summer hoodie". Then download its factory PDF.

### 2. Brand founder, phone (390 × 844)

RUN APPAREL has asked you to change one of your packs. Find it, and open the place where you see what to change.

Stop the studio with Ctrl+C when you finish.

## Task 3: the studio with real accounts

Start a second throwaway copy, with the sample accounts off:

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" ALLOW_DEV_AUTH_FIXTURES=false ADMIN_BOOTSTRAP_TOKEN=usability-setup-code PORT=3995 npm run dev
```

When it says it is listening, make the account in the second window:

```sh
curl -s -X POST "http://127.0.0.1:3995/api/v1/auth/bootstrap-admin" \
  -H 'content-type: application/json' \
  -d '{"bootstrapSecret":"usability-setup-code","email":"sam@example.test","displayName":"Sam Rivera","password":"Forgotten-pass-2026"}' \
  -o /dev/null -w 'Account ready (HTTP %{http_code}).\n'
```

Open <http://127.0.0.1:3995>.

### 3. Returning person, laptop (1440 × 900)

You are Sam Rivera, email **sam@example.test**. You have forgotten your password. Set a new one and sign in. (This copy has no real email: the reset code appears on the page for you.)

Stop the studio with Ctrl+C when you finish.

## Send back

A table with one row per task (minutes, finished, blocker, wrong turns), then anything that confused you, in plain words.
