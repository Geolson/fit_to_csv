# FIT → CSV Converter

A fast, 100% client-side web app for batch-converting Garmin / ANT+ `.fit` activity files to `.csv` directly in your browser—with **no file count limit**, **no server uploads**, and full **lap-level support**.

## Features

- **Unlimited Local Batch Processing:** Drag & drop any number of `.fit` files, drop `.zip` archives containing `.fit` files, or use **Select Folder** to convert an entire rides folder in one shot.
- **4 Export Modes:**
  - **Records + Lap #:** Time-series GPS/sensor rows (typically 1 Hz / 1 row per second) automatically tagged with `lap_number`.
  - **Laps Summary:** One row per lap (`lapMesgs`) with start/end times, elapsed/timer/moving time, distance, avg/max speed, HR, cadence, ascent/descent, grade, calories, and trigger.
  - **Session Summary:** One summary row per ride (`sessionMesgs`).
  - **Events Log:** Timer, lap, and device events (`eventMesgs`).
- **Conversion Options:**
  - Convert Garmin semicircle coordinates (`positionLat` / `positionLong`) to decimal degrees (`latitude_deg`, `longitude_deg`).
  - Include derived units (`speed_kmh`, `distance_km`).
  - Include extra/developer FIT fields so no data is dropped.
  - Choose `ISO-8601 UTC` or `Local Time` timestamps.
- **Flexible Export:**
  - Download an individual `.csv` per file.
  - Download a **Merged CSV** combining all loaded rides (with a `source_file` column).
  - Download **All as .ZIP** containing every individual CSV plus `_combined_<dataset>.csv`.
- **Live Preview:** Inspect ride summary metrics and preview the first 100 rows in-browser before exporting.

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+ recommended; tested with v26 LTS)

### Install & Run

```bash
npm install
npm run dev
```

Open the local URL printed in the terminal (typically `http://localhost:5173/`).

> **Windows PowerShell tip:** If `npm` script execution is blocked, run `npm.cmd run dev` instead of `npm run dev`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start local Vite dev server |
| `npm test` | Run Vitest unit tests (`fitConverter.test.ts`) |
| `npm run build` | Type-check (`tsc -b`) and build production bundle to `dist/` |
| `npm run preview` | Preview the production build locally |

## Why do `Records` CSVs have so many rows?

Cycling computers and GPS watches typically record one `record` message every **1 second** (1 Hz). A 1-hour ride has ~3,600 rows; merging 20 rides produces ~100,000+ rows.
- For **1 row per ride**, switch to **Session Summary**.
- For **1 row per lap**, switch to **Laps Summary**.
- For **separate files per ride**, click the download icon on a file or use **All as .ZIP**.

## Tech Stack

- React 19 + TypeScript + Vite
- Tailwind CSS v3 + Lucide Icons
- [`@garmin/fitsdk`](https://www.npmjs.com/package/@garmin/fitsdk)
- [`jszip`](https://www.npmjs.com/package/jszip)
- Vitest

## Notes

- All parsing happens locally in memory using `@garmin/fitsdk`—your ride files never leave your laptop.
- `package.json` uses `@rollup/wasm-node` via `overrides` so Vite and Vitest run cleanly on Windows systems where unsigned native `.node` binaries are restricted by Application Control policies.
