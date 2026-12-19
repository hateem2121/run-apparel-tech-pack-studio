# Studio usability check: The seven-step editor, import and samples (Plan 3)

For a fresh nested session started by Hateem. Session name: **Studio usability check: Plan 3**. Give the session **only this file**, not the plan or the code. It stands in for real people; tests with real people stay open.

The set-up commands below were run once on a throwaway copy on 11 December 2026 and worked as written.

## Instructions for the session

You are testing a web app for making clothing tech packs, as a brand founder. Use the app the way a real person would, in a browser at the given screen width. Do not read the app's code or documents. Do not fix anything.

### For each task, write down

1. Minutes from the start to the end.
2. Every wrong turn: where you clicked or looked first, and why.
3. Any blocker: a point where you could not go on without help.
4. Finished or not.

**Pass:** all 4 tasks finished with no blocker; task 1 in under 15 minutes.

## Set-up: throwaway studio with sample accounts

Run these in `~/Sites/run-apparel-tech-pack-studio`, in two terminal windows. The first starts a throwaway copy with a new, empty data folder, never the real one:

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" ALLOW_DEV_AUTH_FIXTURES=true PORT=3995 npm run dev
```

When it says it is listening, run this in the second window. It creates one hoodie pack, **"Studio hoodie"** (`STUDIO-01`), with a ready chest measurement, and writes an Excel measurement sheet at `/tmp/studio-hoodie-measurements.xlsx` for Task 3:

```sh
PORT=3995 node --input-type=module -e '
import ExcelJS from "exceljs";
const base = "http://127.0.0.1:" + process.env.PORT;
const headers = { "content-type": "application/json", "x-dev-actor-fixture": "customer_alpha" };
const created = await fetch(base + "/api/v1/projects", {
  method: "POST",
  headers,
  body: JSON.stringify({ styleCode: "STUDIO-01", styleName: "Studio hoodie", categoryId: "hoodies_sweatshirts" }),
});
if (!created.ok) throw new Error("create: " + created.status + " " + await created.text());
const { project } = await created.json();
const baseSize = project.sizeSystem.sizes.find(s => s.isBaseSize) ?? project.sizeSystem.sizes[0];
const poms = project.pointsOfMeasure.map((pom, idx) =>
  idx === 0
    ? {
        ...pom,
        baseSizeValue: { ...pom.baseSizeValue, value: 58 },
        toleranceMinus: { ...pom.toleranceMinus, value: 0.5 },
        tolerancePlus: { ...pom.tolerancePlus, value: 0.5 },
      }
    : pom,
);
const saved = await fetch(`${base}/api/v1/projects/${project.id}`, {
  method: "PUT",
  headers,
  body: JSON.stringify({ project: { ...project, pointsOfMeasure: poms }, expectedUpdatedAt: project.updatedAt }),
});
if (!saved.ok) throw new Error("save: " + saved.status + " " + await saved.text());
const wb = new ExcelJS.Workbook();
const sheet = wb.addWorksheet("Measurements");
sheet.addRow(["POM Code", "Point of Measure", "Unit", baseSize.code]);
const first = poms[0];
const second = poms[1] ?? poms[0];
sheet.addRow([first.pomCode, first.name, first.unit, 59.5]);
if (second !== first) sheet.addRow([second.pomCode, second.name, second.unit, 72.0]);
await wb.xlsx.writeFile("/tmp/studio-hoodie-measurements.xlsx");
console.log("Ready: Studio hoodie (STUDIO-01) and /tmp/studio-hoodie-measurements.xlsx");
'
```

Open <http://127.0.0.1:3995>. You are the brand founder **Elena Vance (Atelier Nord)**; she is the sample account the studio opens with. (If it shows someone else, choose her under **Sample account** at the bottom of the Projects page.)

### 1. Start a hoodie pack, fill in steps 1–4, and download its factory PDF — laptop (1440 × 900)

Start a brand-new tech pack for a hoodie called **"Winter fleece hoodie"**. Fill in the basics across **Steps 1 to 4** (style and sizes, at least one measurement, at least one fabric or colour, and at least one sewing note or care instruction), save your work, and download its **factory PDF**. Try to finish in **under 15 minutes**.

### 2. Add a fabric and a colour, then undo a mistake — phone (390 × 844)

Switch your browser window to phone size (**390 × 844**) and open **"Studio hoodie"**. Go to the materials and colours step, add a **new fabric/part** and a **new colour**, then change a field by mistake and **undo** that mistake so the pack goes back to how it was before the mistake.

### 3. Bring in a measurement sheet from Excel — laptop (1440 × 900)

Back at laptop size (**1440 × 900**), open **"Studio hoodie"** and bring in the Excel measurement file at `/tmp/studio-hoodie-measurements.xlsx`. Check what the studio read, match the columns if needed, review the changes, and bring them into the pack. Confirm the updated measurement shows in Step 2.

### 4. Record a sample round with one value out of range — laptop (1440 × 900)

In **"Studio hoodie"**, go to the **Samples and fit** step. Start a new sample round, enter a measured value for the first measurement that is **outside the allowed difference** (for example, `62` cm when the spec is `58` cm ± `0.5` cm), check that the studio clearly says in plain words that it is over the allowed difference, and save the pack.

Stop the studio with Ctrl+C when you finish.

## Send back

A table with one row per task (minutes, finished, blocker, wrong turns), then anything that confused you, in plain words.
