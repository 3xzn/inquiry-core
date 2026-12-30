<p align="center">
  <a href="README.md">简体中文</a>　 · 　<a href="README.en.md"><strong>English</strong></a>
</p>

![Inquiry Core](docs/inquiry-core.svg)

# Inquiry Core · Starting from everyday networks of questions

**Exploring a new paradigm for learning through human–AI interaction: open, personalized, multidisciplinary, and free to cross domain boundaries.**

Inquiry Core is an attempt to propose a new **paradigm for learning infrastructure**. It starts from the concrete, complex networks of questions that arise naturally in everyday life. The aim is to build a local kernel that can operate independently and be shared by different learning tools.

Storing questions is only the beginning. The point is to let their network grow and extend into any relevant area of everyday life. Questions that arise as we learn are often quite specific and entangled with one another: a passage you cannot make sense of, a problem you have tried several times without solving, something you thought you had worked out, only to find later that it does not hold together. Such questions lead to new ones and reconnect with others you set aside long ago.

If all we retain are question-and-answer exchanges, preferences, or individual pieces of knowledge, much of how these questions arose and changed will be lost.

Individual pieces of knowledge, or “knowledge points,” do not encompass the whole of learning, understanding, or even inquiry into questions at the frontiers of research. Even if every such item in a discipline were laid out before you and you understood each one in turn, that alone would not mean you understood how research in that discipline is conducted, what it investigates, or what doing research itself involves. (For the distinction between an idea and a knowledge point as two different objects of understanding, see the [Inquiry plugin](https://github.com/3xzn/dsh-inquiry/blob/main/README.md#what-counts-as-understanding).)

In everyday thinking and in the pursuit of questions at the frontiers of research, we often encounter or summarize individual pieces of knowledge only later. **It is the questions that come first.**

If these networks of questions are treated merely as memory, the references and dependencies between records, the relationships among questions, and other such connections are hard to index or use directly. This is why I believe they call for a storage design of their own. Inquiry Core aims to preserve these networks together with the attempts, explanations, judgments, and revisions people make in the course of pursuing them.

The kernel organizes its records around a guiding question:

> Who, in what inquiry or activity, takes what as what, on what grounds, and within what limits?

[![Core 0.6.0-dev.7](https://img.shields.io/badge/core-0.6.0--dev.7-126555)](package.json)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-126555)](#quick-start)
[![License Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-354b49)](LICENSE)

[Understanding and judgment](#one-explanation-distinct-acts-of-understanding-and-judgment) · [Extensibility](#where-extensibility-comes-from) · [Quick start](#quick-start) · [Local integration](#local-integration) · [Design and testing](#design-and-testing) · [License](#license)

To start learning with AI, install the [Inquiry plugin](https://github.com/3xzn/dsh-inquiry/releases/tag/v2.0.3). It provides Inquiry mode and a learning view, with the Core runtime bundled. If you are developing your own reading or teaching tool, the standalone example below is a good place to start.

<a name="one-explanation-several-separate-claims"></a>

## One explanation, distinct acts of understanding and judgment

You reach the end of a novel with two questions: Why did the character leave? Which sentence tells us when he left? The AI quotes only the last sentence and uses it to explain both the timing and the motive.

**“I see how you read it. I’ve worked out when he left. But how can you tell why he left from that sentence alone?”**

Your reply involves several different things. If all we keep is a single check mark for “understood,” which of the two questions should the AI skip the next time you read the novel? Inquiry Core keeps them separate because they concern different objects.

| What you said | What the response concerns | What can be checked separately |
| --- | --- | --- |
| I see how you read it. | Your understanding of the explanation as a whole | Either question can lead back to the same explanation. |
| I’ve worked out when he left. | Your own report that you have resolved one question | The question of motive remains open to further inquiry. |
| From that sentence alone? | Your objection to the AI’s choice of evidence | You understood the explanation, but object to relying solely on the last sentence. |

Understanding an explanation, reporting that a particular question is resolved, and endorsing or objecting to a choice of evidence are distinct. They can each hold and be withdrawn independently. Each has its own grounds and limited scope: a vague “I understand” should not stand in for all of them.

On that basis, the AI suggests that you reread the preceding passage. Later, you withdraw your objection to the choice of evidence. Core marks the suggestions that depend on that objection for review, but neither erases your earlier understanding nor withdraws the report that your question about the timing has been resolved. The next time you pick up the thread, the AI can still begin by asking what you now think about the character’s motive.

## Where extensibility comes from

A network of questions is open by nature: new disciplines, new materials, and new forms of teaching all bring new relationships into play. Inquiry Core does not try to prescribe every possible relationship in advance. It establishes only the fundamental rules, leaving room for further extensions.

What role a record plays in a particular inquiry depends on how it is used there, rather than on any category assigned to it in advance. An attempt may serve as grounds for one explanation and become the subject of scrutiny in another. The same formula might be something you check one day, use to find a new solution the next, and return to as an object of inquiry when its conditions of application remain unclear.

The core does not confine records to fixed content categories. This is what allows the same underlying infrastructure to accommodate reading, problem solving, research, and teaching.

The protocol specifies how common relations are interpreted, including two formulations of the same question, reframing a question, reports of resolution, teaching suggestions, and syntheses. Applications may also define their own relation terms with an `x.` prefix. If the core encounters an unfamiliar extension term, it preserves the record as-is, marks the term as unrecognized, and continues to return the other records as usual.

Even if someone asserts that two formulations ask the same question, the core does not automatically merge the records. Likewise, a publicly available answer cannot substitute for an individual’s own confirmation that they have understood.

The Inquiry plugin already uses Core for its live learning library. Core is also designed for other learning and research tools, so that Inquiry, Second Reader, and Atlas do not each need to devise a separate way of recording questions, grounds, and judgments. Multiple processes can connect to the same local library at once; permissions, identifiers, receipts, and review triggered by dependency changes are governed by the same rules.

Those rules can also be used beyond individual learning. For example, Core can catalogue a public repository of research questions in a particular field: each formulation retains its source, individual explanations are attributed to their authors, and assertions of question equivalence, objections, and revisions can all be checked. The [small academic question-bank trial](docs/规模复审与问题库试验.md) tested this use with 100 synthetic documents and 1,000 question formulations.

The current implementation is limited to a trusted single machine and one learner per space. Exchange between libraries, collaborative maintenance with independent authorship, and public distribution are not yet implemented.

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

### Minimal read/write example

The code below is a minimal read/write example. To see how Core keeps understanding, a reported resolution and an objection to evidence separate within one explanation, start with the [reading example](examples/second-reader.mjs) above. Save this code as `demo.mjs` in the repository root and run `node demo.mjs`. The import resolves to this repository’s own package. Inquiry Core is not published separately on npm.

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

`create` refuses to overwrite a file. `existing` requires an existing standalone Core database. Multiple processes can open separate connections with the same `space` and `owner`. Each client that allocates its own operation keys needs a distinct `writer`.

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
