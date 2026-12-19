# Studio usability check: Measurements

For a fresh nested session in the Claude desktop app, started by Hateem (decision 3 December 2026). Session name: **Studio usability check: Measurements**. Model in the plan: Sonnet 5.5. Give the session **only this file**, not the plan or the code. It stands in for people; tests with real people stay open.

## Instructions for the session

You are testing a web app for making clothing tech packs, as five different people. Use the app the way that person would, in a browser at the given screen width. Do not read the app's code or documents. Do not fix anything.

### Start a throwaway copy of the studio

Run this in `~/Sites/run-apparel-tech-pack-studio`. It uses a new empty data folder, never the real one.

```sh
TECHPACK_DATA_DIR="$(mktemp -d)" ALLOW_DEV_AUTH_FIXTURES=true PORT=3995 npm run dev
```

Open <http://127.0.0.1:3995>. To act as someone, choose them under **Sample account** at the bottom of the Projects page:

- Brand founder: **Elena Vance (Atelier Nord)**
- For tasks 3 and 4 also use **Elena Vance**, but work as an expert would. (RUN staff accounts can only read a customer's pack, so a staff account would be stopped by permissions, not by the screens.)
- For task 5 use **Elena Vance** too, and only read; change nothing. (There is no factory sample account on this Mac.)

Stop the studio with Ctrl+C when you finish.

### For each task, write down

1. Minutes from the start to the end.
2. Every wrong turn: where you clicked or looked first, and why.
3. Any blocker: a point where you could not go on without help.
4. Finished or not.

**Pass:** 4 of the 5 tasks finished in under 15 minutes each, with no blocker.

## The five tasks

### 1. Brand founder, laptop (1440 × 900)

Start a new tech pack for a hoodie. Enter a chest width of 52.5 cm for size M, with an allowed difference of ±1.0 cm. Download the factory PDF.

### 2. Brand founder, phone (390 × 844)

In your hoodie pack, enter three measurements and their allowed differences. Then save.

### 3. Expert, laptop (1440 × 900), Expert view

Open a pack in the Expert view. Copy this block of numbers from a spreadsheet and paste it into the measurements table, starting at the first row's "Smaller by (−)" cell:

```
0.5	0.5	52.5
1	1	60
0.5	0.5	70
```

Undo the paste. Paste it again. Save.

### 4. Expert, tablet (768 × 1024)

Find the measurement that is still empty and fill it in.

### 5. Factory person, phone (390 × 844)

Open the pack. Read the chest width for size L, and check its allowed difference.

## Send back

A table with one row per task (minutes, finished, blocker, wrong turns), then anything that confused you, in plain words.
