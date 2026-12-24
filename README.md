# Plantes

Houseplant care that learns: the app asks to check each plant's soil, you answer in one gesture, and it learns each plant's watering interval. An installable web app, in French.

## Run it

Node.js 24 or later, and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm dev      # http://127.0.0.1:8800
pnpm test     # the tests; also pnpm typecheck and pnpm lint
```

## Your data

The app keeps its data in `data/`, on the machine that runs it. Git ignores that folder. The files in `fixtures/` are invented.

The code's comments cite an internal specification (`SPEC §…`, `ADR`, `wi-…`) that is not part of this repository.
