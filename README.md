<p align="center">
  <a href="README.zh-CN.md"><strong>简体中文</strong></a>　 · 　<a href="README.md">English</a>
</p>

![Inquiry Core](docs/inquiry-core.svg)

# Inquiry Core · Start from an everyday network of questions

**An exploration of a new learning paradigm for people and AI: open, personal, interdisciplinary, and free to cross fields.**

Inquiry Core is trying to put forward a new **paradigm for learning infrastructure**. It starts from the concrete, complex, naturally formed networks of questions in everyday life, and aims to build a local kernel that can run on its own and be shared by different learning tools.

Storing questions is only the beginning. Its purpose is to let this network keep growing and expanding into any relevant area of everyday life. The questions we meet in everyday study are concrete and often bound up with one another: a passage you cannot make sense of, a problem that still fails after several attempts, something you thought you had understood and later find does not hold up. These questions lead to new ones and reconnect with questions you set aside long ago. If all that remains is questions and answers, preferences or knowledge points, most of how they arose and changed is lost. Knowledge points are not the whole story. In frontier research, knowledge points are often summarized only later, while **questions come first**. Simply storing this material as memories runs into all sorts of problems with indexing and use. I believe question networks need a storage design of their own. Inquiry Core seeks to store these question networks, together with the attempts, explanations, judgments and revisions people make as they pursue them.

The kernel organises its records along one line:

> Who takes what to be what, in the course of which inquiry or activity, on what grounds, and how far does that judgment hold?

[![Core 0.6.0-dev.7](https://img.shields.io/badge/core-0.6.0--dev.7-126555)](package.json)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-126555)](#quick-start)
[![License Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-354b49)](LICENSE)

[One explanation, several claims](#one-explanation-several-separate-claims) · [Extensibility](#where-extensibility-comes-from) · [Quick start](#quick-start) · [Local integration](#local-integration) · [Design and testing](#design-and-testing) · [License](#license)

To study with AI, install the [Inquiry plugin](https://github.com/3xzn/dsh-inquiry/releases/tag/v2.0.3). It includes a learning mode, a learning view and the Core runtime. If you’re building a reading or teaching tool, start with the standalone example below.

## One explanation, several separate claims

You reach the end of a novel with two questions. Why did the character leave? Which sentence tells us when he left? The AI quotes only the last sentence and uses it to explain both the timing and the motive.

**“I see how you read it. I’ve worked out when he left. But how can you tell why he left from that sentence alone?”**

If all you save is a check mark next to “understood,” which question can the AI skip next time? Inquiry Core distinguishes the separate claims in your reply.

| What you said | What the judgment concerns | What can be checked separately |
| --- | --- | --- |
| I see how you read it. | Your understanding of the explanation | Both questions can be traced against the same explanation. |
| I’ve worked out when he left. | The question you report as resolved | The question of motive remains open. |
| From that sentence alone? | Your objection to the AI’s choice of evidence | You understood the reading and objected to using the last sentence alone as support. |

Understanding an explanation, reporting a question as solved, and accepting or rejecting a choice of evidence are separate claims. Each has its own place and can be withdrawn on its own.

The AI suggests rereading the preceding passage because of your objection. Later, you withdraw the objection. Core flags the suggestion **for review** and preserves your earlier judgments and your earlier report. Next time, the AI can start by asking what you now think about the character’s motives.

## Where extensibility comes from

Networks of questions are open-ended. New fields, kinds of material and ways of teaching bring new relations. Inquiry Core keeps its fixed rules small and leaves room for new uses.

What a record does depends on how it is used in a particular claim. An attempt may support one explanation and become an object of doubt elsewhere. A worked example can help you check a calculation today, become a way to find a new solution tomorrow, and turn into something you question later when its conditions are unclear. The kernel does not lock an item into a permanent class, so one base can hold reading, problem solving, research and teaching.

The protocol gives common relations a precise reading, such as the same question, a reframing, a reported resolution, a teaching suggestion and a synthesis. It also accepts new relations with an `x.` prefix. A reader that does not know an extension keeps the record, marks the unfamiliar term, and returns the rest as usual. A claim that two questions are the same does not merge them. A public answer does not establish that any particular person has understood it.

Inquiry already keeps its live learning library on Core. Core is also designed to sit beneath other learning and research tools, so Inquiry, Second Reader and Atlas do not each need their own way of recording questions, grounds and judgments. Several processes can connect to one local library. Permissions, identifiers, receipts and review of dependent claims follow the same rules.

The same rules can reach beyond individual study. A public question bank in a field can be catalogued with Core: every formulation keeps its sources, different explanations carry their own authors, and claims of sameness, objections and revisions remain traceable. The [small academic question-bank trial](docs/规模复审与问题库试验.md) tests this use with 100 synthetic documents and 1,000 question formulations.

The present implementation is for a trusted single machine and one learner per space. Exchange between libraries, co-editing by independently signed authors and public distribution are not implemented yet.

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

### Call Core from code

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

Give each new operation a fresh `key`. If you never receive a reply, retry the original command with the same key.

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

### Query along the question network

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
