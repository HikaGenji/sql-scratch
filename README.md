# 🦆 QuackPad — a SQL IDE in your browser

A modern, zero-backend SQL IDE inspired by [SQLPad](https://github.com/sqlpad/sqlpad) and
[this zero-cost SQL explorer write-up](https://medium.com/@deepa.account/i-built-a-zero-cost-sql-explorer-with-react-duckdb-wasm-github-vercel-f3bf802f25d9).
Everything runs client-side: the query engine is **DuckDB compiled to WebAssembly**, and
natural-language querying is powered by a **small LLM running in the browser** via WebLLM
(WebAssembly + WebGPU). No server, no API keys — your data never leaves the tab.

## Features

- **SQL editor** — CodeMirror 6 with syntax highlighting, schema-aware autocomplete
  (tables & columns), and `Ctrl/Cmd+Enter` to run the query or just the selected text
- **Multiple query tabs**
- **Schema browser** — expandable tables/views with column types and row counts, one-click preview
- **Saved queries** and **query history** (persisted in `localStorage`, SQLPad-style)
- **Results grid** — fast paged table with sticky headers, NULL styling, row numbers
- **Charts** — bar/line visualization of any result with series pickers and hover tooltips
- **Export** — download results as CSV or JSON
- **Data import** — drag & drop (or pick) CSV / TSV / JSON / NDJSON / **Parquet** files;
  DuckDB sniffs the format and creates a table automatically
- **Demo dataset** — `customers`, `products`, `orders` are seeded on first load
- **Natural-language querying** ✨
  - Type a question like *“top 5 products by price”* or *“revenue by country”*
  - **AI mode**: click *⚡ Enable AI model* to download `Qwen2.5-0.5B-Instruct`
    (~350 MB once, cached by the browser) and run it fully in-browser via
    [WebLLM](https://github.com/mlc-ai/web-llm). The model is prompted with your live
    schema and generates DuckDB SQL. Requires WebGPU (Chrome/Edge 113+, recent Safari).
  - **Instant mode**: a built-in rule-based translator handles common shapes
    (show/count/top-N/avg/sum/group-by) with zero download, and is used automatically
    when the model isn’t loaded or WebGPU isn’t available.

## Development

```bash
npm install
npm run dev        # start dev server
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build locally
```

## Run standalone with Docker

```bash
docker build -t quackpad .
docker run -p 8080:80 quackpad
# or:
docker compose up -d
```

Then open http://localhost:8080.

A prebuilt multi-arch image (amd64 + arm64) is published by CI to GitHub Container Registry:

```bash
docker run -p 8080:80 ghcr.io/hikagenji/quackpad:latest
```

The `docker-publish.yml` workflow also pushes to **Docker Hub** if the repo secrets
`DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` are set, and to **public AWS ECR** if
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `ECR_PUBLIC_ALIAS` are set
(create the public repository named `quackpad` in us-east-1 first). The image is a two-stage build: Node compiles the app,
then nginx serves the static bundle (~40 MB of it is the DuckDB WASM engine) with the
correct `application/wasm` MIME type, gzip, SPA routing, and immutable caching for
hashed assets. Everything except the optional NL model works fully offline once loaded.

## Deployment

The build is a fully static site — deploy `dist/` to GitHub Pages, Vercel, Netlify, or any
static host. No special headers are required (no SharedArrayBuffer / cross-origin isolation
needed). The DuckDB WASM binaries are bundled with the app; the optional NL model is fetched
from the WebLLM CDN on first use and cached.

## Architecture

| Piece | Choice |
|---|---|
| Query engine | `@duckdb/duckdb-wasm` running in a Web Worker |
| Editor | CodeMirror 6 + `@codemirror/lang-sql` (schema fed into autocomplete) |
| NL → SQL | `@mlc-ai/web-llm` (lazy-loaded chunk) + heuristic fallback in `src/lib/nl2sql.ts` |
| State | zustand; saved queries & history in `localStorage` |
| Charts | dependency-free SVG (`src/components/ChartView.tsx`) |

## License

Apache-2.0 — see [LICENSE](./LICENSE).
