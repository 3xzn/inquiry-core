<p align="center">
  <a href="README.zh-CN.md"><strong>简体中文</strong></a>　 · 　<a href="README.md">English</a>
</p>

![问学内核 · Inquiry Core](docs/inquiry-core.svg)

# Inquiry Core · 从日常的问题网络出发

**探索新时代的开放、个性化、多学科与领域自由交叉的人机交互学习范式。**

Inquiry Core 在尝试提出一种新的**关于学习的基础设施的范式**。它从日常里具体、复杂、自然形成的问题网络出发，要做一套可以独立运行、也能被多种学习工具共用的本地内核。

问题的存储仅仅只是开始，让这张网络能够在日常生活中的任意相关领域中都不断地生长、扩张，才是它的目的。日常学习里的问题往往很具体，也常常纠缠在一起：一段原文读不懂，一道题试了几次仍做不出来，以为想通了的地方后来又发现说不通。这些问题会带出新的问题，也会重新连上很久以前搁置的疑问。倘若只留下问答、偏好或知识点，那么这些来路和变化大部分都留不下来——要知道知识点并不是全部，并且在前沿的研究中知识点往往都是后来总结的，而**问题才是先行的**。而至于单纯的记忆存储，那么索引、利用效率上则都会出现各种各样的问题，而我本人认为为此专门去设计对应的存储方式是必要的。Inquiry Core 试图专门保存这些问题网络，以及人在追究它们时作出的尝试、解释、判断和修订。

内核沿着一条线索组织记录：

> 谁，在什么追究或活动中，把什么当作什么，凭什么，又到哪里为止？

[![Core 0.6.0-dev.7](https://img.shields.io/badge/core-0.6.0--dev.7-126555)](package.json)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-126555)](#快速开始)
[![License Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-354b49)](LICENSE)

[同一份解释，几件不同的事](#同一份解释几件不同的事) · [可扩展性](#可扩展性从哪里来) · [快速开始](#快速开始) · [接入本地应用](#接入本地应用) · [设计与验证](#设计与验证) · [许可](#许可)

想直接和 AI 一起学，可以安装[问学插件](https://github.com/3xzn/dsh-inquiry/releases/tag/v2.0.3)。插件提供求索模式和学习视图，安装包已包含内核运行时。开发自己的阅读或教学工具，可以从下面的示例开始。

## 同一份解释，几件不同的事

读到小说结尾，你问了两个问题。人物为什么离开？哪句话交代了他离开的时间？AI 只引了最后一句，用它同时解释时间和动机。

你说，**「我明白你是怎么读的。时间我想通了，可只凭这一句，怎么知道他为什么走？」**

如果只留一个「已理解」的勾，下次再读，AI 该跳过哪一问？Inquiry Core 把这句话里的几件事分开。

| 你说的话 | 这次判断指向什么 | 可以分别核对什么 |
| --- | --- | --- |
| 我明白你是怎么读的 | 对整份解释的理解 | 从任一问题都能找回同一份解释 |
| 时间我想通了 | 你自己报告解开的那一问 | 动机仍可继续追问 |
| 只凭这一句？ | 对 AI 选取依据的异议 | 你反对的是只选结尾一句，仍然看懂了解释 |

看懂一份解释、解开某一问、认可或反对一次选据，在这里是三件事。它们各有自己的位置，可以分别成立，也可以分别撤回。

AI 据此建议你先重读上文。后来你撤回了对选据的异议。内核会把依赖这条异议的建议标为**需要复核**，保留你先前的理解和表态。下一次，AI 可以先问你对动机有了什么新看法。

## 可扩展性从哪里来

问题网络是开放的。新学科、新材料和新的教学方式都会带来新的关系。Inquiry Core 只固定很少的规则，给新的用法留出空间。

一条记录起什么作用，由它这次被怎样使用决定。一次尝试可以成为某份解释的依据，也可以在别处成为被质疑的对象。昨天拿来验算一个公式的例子，今天可以成为发现新解法的工具，后来又会因为适用条件不清楚而重新成为追究的对象。内核不把内容锁在固定的类别里，同一份底层因此可以容纳阅读、解题、研究和教学。

协议规定了常用关系怎样读，例如同题、改问、解答报告、教学建议和总括；也接受以 `x.` 开头的新关系。遇到不认识的扩展词，记录会原样保留并标出这个词，其余部分照常读取。有人说两处问的是同一个问题，内核不会因此把它们合并；一个公开的解答，也不会替某个人认定他已经想通。

问学已经将内核用于正式学习库。内核的设计也面向其他学习和研究工具，问学、第二读者和 Atlas 不必各自另造一套记录问题、根据和判断的方式。多个进程可以连接同一份本地库；权限、编号、回执和依赖复核遵循同一套规则。

同一套规则也可以用在个人学习之外。一个领域的公开问题库可以用内核编目：每条问法保留出处，不同的解释各有署名，同题、异议和修订都能查到。[小型学术问题库试验](docs/规模复审与问题库试验.md)用一百份合成文献和一千条问法检验了这类用法。

现在的实现面向单机可信环境和每个空间一名学习者。跨库交换、多人独立署名协作和公共分发尚未实现。

## 快速开始

使用 **Node.js 24 或更高版本**，在仓库根目录运行[阅读示例](examples/second-reader.mjs)。示例只用内置模块和内存中的合成记录，无需安装插件或连接模型。

```sh
node examples/second-reader.mjs
```

最后两行对照撤回前后的状态。这里的「清空」只针对选据这项判断。

```text
清空之前 理解解读 true 反对选据 true 建议需复核 false
清空之后 理解解读 true 反对选据 false 建议需复核 true
```

### 在代码里调用内核

把下面的代码保存为仓库根目录下的 `demo.mjs`，运行 `node demo.mjs`。这里通过包名引用仓库自身，内核尚未作为独立 npm 包发布。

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
    args: { kind: 'question', text: '人物为什么离开？', links: [] }
  })
  if (!reply.ok) throw new Error(reply.error)
  const view = await snapshot(port)
  console.log(view.items[0].args.text)
} finally {
  await api.close()
}
```

每次新操作都分配新 `key`。如果写入后没收到结果，用原命令和原 `key` 重试。

## 接入本地应用

### 保存到 SQLite

上例的内存记录随实例关闭而消失。要在重启后接着读，用下面的函数替换创建实例的步骤。传入本机绝对路径，首次用 `create`，以后用 `existing`。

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

`create` 拒绝覆盖文件，`existing` 要求路径指向已有的独立内核库。多个进程可各自打开连接，使用相同的 `space` 和 `owner`。每个独立分配操作编号的入口使用自己的 `writer`。

### 身份与权限

可信宿主核实操作者身份，调用 `issue` 签发限定操作的票据，再通过 `connect` 取得端口。模型自报的身份不能作为授权依据。管理接口和数据库文件应留在可信宿主内。关闭持久库连接会保留授权，撤权需显式调用 `revoke`。

### 沿问题网络查询

| 想做的事 | 从哪里入手 |
| --- | --- |
| 找回一问之下的全部解释 | 对 `snapshot(port)` 返回的快照调用 `explanationsFor(view, questionId)`，按编号对照 `view.statements` 查看待复核项 |
| 只看几个对象的当前状态 | [按编号读取](docs/局部读取验收.md) · [历史筛选与限深回查](docs/历史查询.md) |
| 查谁引用了某条依据，追踪后续变化 | [反向引用分页与增量复核](docs/引用与增量验收.md) |
| 一次写入多条相互引用的记录 | [批量写入、回滚与重试](docs/批量写入.md) |

### 问学插件已有的学习库

问学 2.0.2 起通过 `inquiry-core/compat/live` 接入内核。插件新库采用 **SQLite 库结构 v7**，学习记录仍遵循[协议 0.6](design/协议.md)。两者独立演进。

**请勿用独立建库示例打开或升级插件库。** 插件启动时不会自动升级 v6。先备份，再按[插件迁移与恢复说明](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md)在离线副本上迁移和核验。v7 已有新写入时，回退前需保全新记录。

## 设计与验证

- [设计总览](design/README.md)和[验收题](design/验收.md)说明哪些区别需要保留。[记录协议](design/协议.md)和[工程方案](design/工程.md)给出实现约束。
- [规模测试](docs/规模改造验收.md)记录合成数据下的并发写入和抽样读取。[正式入口验收](docs/正式入口验收.md)记录本机 HTTP 反馈延迟，未计模型推理、外网和手机渲染。
- [学术问题库试验](docs/规模复审与问题库试验.md)展示如何追溯出处、异议和修订。当前内核面向本机使用，尚未提供跨库同步服务。

在仓库根目录运行 `node --test test/*.test.mjs` 验证独立内核。宿主集成测试另见 [integration](integration/) 和[复跑说明](docs/第二三阶段验收.md)。

## 许可

版权所有 (c) 2026 3xzn。

本仓库采用 [Apache License 2.0](LICENSE)。问学 2.0.2 起随插件分发的内核运行时采用同一许可。此前已按 MITNC-1.1 分发的源码修订，对这些副本仍适用原许可。

[问学插件 2.0.0](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md) 已分发的 `runtime-core` 副本沿用该版本随附的 MIT 许可。问学插件 2.0.1 随包提供的内核运行时采用 MITNC-1.1。
