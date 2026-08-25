# 🦆 QuackPad — a SQL IDE in your browser

A modern SQL IDE inspired by [SQLPad](https://github.com/sqlpad/sqlpad) and
[this zero-cost SQL explorer write-up](https://medium.com/@deepa.account/i-built-a-zero-cost-sql-explorer-with-react-duckdb-wasm-github-vercel-f3bf802f25d9).
Local analysis runs client-side on **DuckDB compiled to WebAssembly**; an optional lightweight
Node backend adds SQLPad-style **connections to external PostgreSQL and MySQL servers with
native dialect execution**. Natural-language querying is powered by a **small LLM running in
the browser** via WebLLM (WebAssembly + WebGPU) — no API keys.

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
- **External database connections** 🔌 (SQLPad-style, needs the bundled server)
  - **PostgreSQL** and **MySQL/MariaDB** connections with **native dialect passthrough** —
    your SQL is sent verbatim to the target database (`ILIKE`, backticks, `SHOW TABLES`, …)
  - **DuckDB + ATTACH** connection type: a server-side DuckDB attaches several external
    databases at once so you can **join across them** (e.g. `pg.public.users` ⋈ `my.shop.orders`)
    in DuckDB SQL
  - Per-tab connection picker, per-connection schema browser and autocomplete, and the SQL
    editor + NL translator switch dialect automatically
  - Connections are managed in the UI and stored server-side (`data/connections.json`);
    passwords are never sent back to the browser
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
npm run dev:server # start the API/connections server on :8080
npm run dev        # start the Vite dev server (proxies /api to :8080)
npm run build      # type-check + production build to dist/
npm run build:server  # compile the server to dist-server/
npm start          # serve dist/ + API from dist-server (production mode)
```

### Configuration (env vars)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Server port |
| `QUACKPAD_PASSWORD` | *(unset)* | When set, the UI and API require this password |
| `QUACKPAD_DATA_DIR` | `./data` | Where `connections.json` is stored |
| `QUACKPAD_MAX_ROWS` | `10000` | Row cap for results returned from external databases |

> **Security note:** connection credentials are stored as plaintext JSON in the data
> directory, and queries run with those credentials. Set `QUACKPAD_PASSWORD` (and use
> HTTPS via a reverse proxy) on any instance that isn't on a trusted network.

## Run standalone with Docker

```bash
docker build -t quackpad .
docker run -p 8080:8080 -v $(pwd)/data:/app/data quackpad
# or:
docker compose up -d
```

Then open http://localhost:8080. The image is a two-stage build: Node compiles the frontend
and the API server, and the runtime image serves both. The DuckDB postgres/mysql scanner
extensions are pre-installed at build time so DuckDB-ATTACH connections work offline.
Mount `./data` to persist connections; set `QUACKPAD_PASSWORD` to require a login.

A prebuilt multi-arch image (amd64 + arm64) is published by CI to GitHub Container Registry:

```bash
docker run -p 8080:8080 ghcr.io/hikagenji/quackpad:latest
```

The `docker-publish.yml` workflow also pushes to **Docker Hub** if the repo secrets
`DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` are set, and to **public AWS ECR** if
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `ECR_PUBLIC_ALIAS` are set
(create the public repository named `quackpad` in us-east-1 first).

## Deployment

The frontend build (`dist/`) is still a fully static site — deploy it to GitHub Pages,
Vercel, Netlify, or any static host and it runs in **local-only mode** (in-browser DuckDB,
no external connections; the app detects the missing backend automatically). No special
headers are required. For external database connections, deploy the Docker image (or
`npm start`) somewhere that can reach your databases.

## Architecture

| Piece | Choice |
|---|---|
| Local query engine | `@duckdb/duckdb-wasm` running in a Web Worker |
| External connections | Express server (`server/`) with `pg`, `mysql2`, and `@duckdb/node-api` for ATTACH mode |
| Editor | CodeMirror 6 + `@codemirror/lang-sql` (schema fed into autocomplete) |
| NL → SQL | `@mlc-ai/web-llm` (lazy-loaded chunk) + heuristic fallback in `src/lib/nl2sql.ts` |
| State | zustand; saved queries & history in `localStorage` |
| Charts | dependency-free SVG (`src/components/ChartView.tsx`) |

## License

Apache-2.0 — see [LICENSE](./LICENSE).
