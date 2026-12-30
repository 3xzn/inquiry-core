<p align="center">
  <a href="README.zh-CN.md"><strong>简体中文</strong></a>　 · 　<a href="README.md">English</a>
</p>

![Inquiry Core](docs/inquiry-core.svg)

# Inquiry Core · How do you pick up where you left off?

**An experiment in open-ended, personal learning across disciplines, with the learner free to choose the direction, the method and the point of arrival.**

Inquiry Core is the local database behind [Inquiry](https://github.com/3xzn/dsh-inquiry). It connects questions, source material, explanations and your own judgments, keeping a history of what changed and why. Months later, even if you’ve switched tools or teachers, you can still find **what you were trying to work out, why you accepted a particular step and which questions remain open**.

[![Core 0.6.0-dev.7](https://img.shields.io/badge/core-0.6.0--dev.7-126555)](package.json)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-126555)](#quick-start)
[![License Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-354b49)](LICENSE)

[One explanation, two questions](#one-explanation-two-questions) · [Quick start](#quick-start) · [Local integration](#local-integration) · [Design and testing](#design-and-testing) · [License](#license)

To study with AI, install the [Inquiry plugin](https://github.com/3xzn/dsh-inquiry/releases/tag/v2.0.3). It includes a learning mode, a learning view and the Core runtime. If you’re building a reading or teaching tool, try the standalone example below.

## One explanation, two questions

You reach the end of a novel with two questions. Why did the character leave? Which sentence tells us when he left? Your teacher quotes the last sentence to explain both the timing and the motive.

**“I see how you read it. I’ve worked out when he left. But how can you tell why he left from that sentence alone?”**

If all you save is a check mark next to “understood,” which question can your teacher skip next time? Inquiry records each part of your reply separately.

| What you said | What it concerns | What you can recover later |
| --- | --- | --- |
| I see how you read it. | Your understanding of the explanation | Either question leads back to the same explanation. |
| I’ve worked out when he left. | The question you say you’ve resolved | The question of motive remains open. |
| From that sentence alone? | Your objection to the choice of evidence | You understood the reading and questioned whether the last sentence was enough to support it. |

Your teacher suggests rereading the preceding passage because of your objection. Later, you withdraw the objection. Core flags the suggestion **for review** and preserves your earlier judgments. Next time, your teacher can start by asking what you now think about the character’s motives.

> Who takes what to be what, in the course of which inquiry or activity, on what grounds, and how far does that judgment hold?

This question runs through the [design notes](design/README.md). In code, you can trace an explanation back to the questions it addresses or follow a judgment forward to see which suggestions depend on it.

## Quick start

With **Node.js 24 or later**, run the [reading example](examples/second-reader.mjs) from the repository root. It uses built-in modules and synthetic records in memory. No plugin or model connection is required.

```sh
node examples/second-reader.mjs
```

The example prints in Chinese. Its last two lines show what changes when you withdraw only the objection to the choice of evidence.

| State | Understands the explanation | Objects to the evidence selected | Suggestion needs review |
| --- | --- | --- | --- |
| Before | true | true | false |
| After | true | false | true |

### Record your first question

Save this as `demo.mjs` in the repository root and run `node demo.mjs`. The import resolves to this repository’s own package. Inquiry Core is not published separately on npm.

```js
import { openCore, snapshot, version } from 'inquiry-core'

const api = await openCore({ space: 'local', owner: 'reader' })
try {
  const ticket = await api.issue({
    actor: 'reader', role: 'owner', via: 'book', writer: 'book',
    allowed: ['say', 'read']
  })
  const port = await api.connect(ticket)
  const reply = await port({
    v: version, op: 'say', key: 'question.1',
    args: { kind: 'question', text: 'Why did the character leave?', links: [] }
  })
  if (!reply.ok) throw new Error(reply.error)
  const view = await snapshot(port)
  console.log(view.items[0].args.text)
} finally {
  await api.close()
}
```

Give each new operation a fresh `key`. If you never receive a reply, retry the original command with the same key. Asking the same question again tomorrow can be a new operation.

## Local integration

### Persist records in SQLite

Closing the in-memory instance discards its records. To resume after a restart, save the following helper as `study.mjs` alongside `demo.mjs`.

```js
import { openCore } from 'inquiry-core'
import { openStore } from 'inquiry-core/core/sqlite'

export function connectStudy(path, mode) {
  return openCore({
    space: 'local', owner: 'reader',
    store: openStore({ path, mode })
  })
}
```

In `demo.mjs`, import `connectStudy` from `./study.mjs` and replace the call to `openCore` with `await connectStudy(path, mode)`. Supply an absolute local path. Use `create` the first time and `existing` thereafter.

`create` refuses to overwrite a file. `existing` requires an existing standalone Core database. Multiple processes can open separate connections with the same `space` and `owner`. Give each client that allocates its own operation keys a distinct `writer`.

### Identity and permissions

The trusted host verifies the caller’s identity, calls `issue` to grant specific operations and uses `connect` to obtain a port. Never grant access based on a model’s claim about its identity. Keep the management API and database file inside the trusted host. Grants survive closing a persistent database connection. Call `revoke` to withdraw access.

### Follow a question through the records

| Task | Where to start |
| --- | --- |
| Find all explanations for a question | Get a view with `await snapshot(port)`, call `explanationsFor(view, questionId)` and match IDs in `view.statements` to check what needs review. |
| Inspect a few records | [Read by ID](docs/局部读取验收.md) · [Filter history and limit traversal depth](docs/历史查询.md) |
| Find references to a source and track changes | [Reverse references and incremental review](docs/引用与增量验收.md) |
| Write related records together | [Batch writes, rollback and retries](docs/批量写入.md) |

### Existing Inquiry plugin libraries

Inquiry 2.0.2 and later use `inquiry-core/compat/live`. New plugin libraries use **SQLite schema v7**. Learning records follow [protocol 0.6](design/协议.md). The schema and protocol evolve independently.

**Do not use the standalone example to open or upgrade a plugin library.** The plugin leaves v6 libraries untouched at startup. Make a backup, then follow the [migration and recovery guide](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md) to migrate and verify an offline copy. Preserve any new writes to v7 before rolling back.

## Design and testing

The linked design documents and test reports are in Chinese.

- The [design overview](design/README.md) and [acceptance scenarios](design/验收.md) explain which distinctions Core preserves. The [record protocol](design/协议.md) and [engineering plan](design/工程.md) describe the implementation constraints.
- [Scale tests](docs/规模改造验收.md) cover concurrent writes and sampled reads on synthetic data. [Host integration tests](docs/正式入口验收.md) measure local HTTP feedback latency, excluding model inference, external network traffic and mobile rendering.
- The [academic question bank experiment](docs/规模复审与问题库试验.md) traces sources, objections and revisions. Core runs locally and currently provides no synchronization service between libraries.

Run `node --test test/*.test.mjs` from the repository root to test the standalone core. For host integration tests, see [integration](integration/) and the [test instructions](docs/第二三阶段验收.md).

## License

Copyright (c) 2026 3xzn.

This repository is licensed under the [Apache License, Version 2.0](LICENSE). Inquiry 2.0.2 and later bundle the runtime under the same license. Revisions previously distributed under MITNC-1.1 retain that license for those copies.

Copies of `runtime-core` already distributed with [Inquiry 2.0.0](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md) retain the MIT license included in that release. Inquiry 2.0.1 bundled this runtime under MITNC-1.1.
