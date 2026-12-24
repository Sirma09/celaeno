# CELAENO

Multiple sources. One clear story.

CELAENO is planned as a PWA that collects security news every morning and explains up to five key incidents to beginners, clearly enough that they can follow conversations at work.

## Why

Security news is fast, noisy, and full of jargon. Beginners often see the same incident reported many times, and still cannot tell what happened or why it matters. CELAENO aims to group articles by incident, put official and research sources first, and give a short daily briefing that has an end.

## Status

**Early development. Collection, daily selection, AI explanations with checks, and answers work locally with test data; nothing is deployed, and explanations have not been tried with the real API yet.**

- Done (PR 1–2): design documents, project scaffold (Cloudflare Workers + Hono, Vite + Vanilla TypeScript), CI, and security headers.
- Done (PR 3): a safe fetcher and a daily Cron job that collect CISA KEV and RSS/Atom feeds from an allowlist into D1, recording the status of each source. A minimal page lists the collected headlines. Tested locally only.
- Done (PR 4): grouping articles into incidents by CVE, EPSS scores, the daily selection ("Today" with up to 5 incidents, and "Also today" with headlines and links only), and the list and article pages.
- Done (PR 5): explanations from the Claude API (no tools given to the model), shown only after automated checks against the sources and a second AI review. Tested with fixed sample responses only.
- Done (PR 6, partly): writing your own explanation for each incident, and a Coverage page. Web Push is not built yet.

See [`docs/design.md`](docs/design.md) for the planned PR order.

## Principles

- **Security first.** Every fetched article will be treated as written by an attacker. The AI will get no tools, and its output will be shown only after it passes both programmatic checks against the source text and a review by a separate AI call. A strict Content Security Policy is already applied to every response. External domains, `unsafe-inline`, and `unsafe-eval` will never be added to it. No ads. See [`docs/security.md`](docs/security.md).
- **Public vs. private.** This repository is public. It contains the app code, tests, and design documents, and will contain fictional sample data. The production prompts and concept dictionary will be kept in a private repository. Secrets, personal data, and fetched article text are never committed anywhere.
- **Readable code.** The code is written so that its author can explain how it works. Each PR adds notes to [`docs/LEARNING.md`](docs/LEARNING.md) and records decisions in [`docs/adr/`](docs/adr/).

## Development

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
```

---

## 日本語の要約

CELAENO（セラエノ）は、セキュリティのニュースを毎朝集め、重要な最大5事件を初心者向けに解説する予定の PWA です。

- **現在の状態**：PR 6（自分の言葉で書く欄、Coverage）まで、手元とテストで動いています。Web Push は未実装です。本番には反映しておらず、AI の解説は固定の見本でだけ確かめています。
- **方針**：セキュリティを最優先します。取得した記事は攻撃者が書いたものとして扱う予定です。AI の解説は、プログラムでの原文との照合と、別の AI による検査の両方に通ったものだけを出す予定です。CSP に外部のドメイン、`unsafe-inline`、`unsafe-eval` は足さず、広告は入れません。公開リポジトリにはコード、テスト、設計文書、架空データだけを置き、本番用プロンプトと概念辞典は非公開で管理する予定です。秘密情報、個人データ、記事の本文はどこにもコミットしません。
