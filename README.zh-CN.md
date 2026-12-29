<p align="center">
  <a href="README.zh-CN.md"><strong>简体中文</strong></a>　 · 　<a href="README.md">English</a>
</p>

![问学内核 · Inquiry Core](docs/inquiry-core.svg)

# Inquiry Core · 换了问法，怎样接着上次的思路往下走？

**探索新时代的开放、个性化、多学科与领域自由交叉的人机交互学习范式。**

Inquiry Core 是[问学](https://github.com/3xzn/dsh-inquiry/blob/main/README.zh-CN.md)的本地数据内核，专为问答与理解过程设计。它把问题、原件、解释和你自己的判断联系起来，保留每次修订的来路。几个月后，哪怕换了工具或老师，你仍能查到**当时在追究什么，凭什么接受了哪一步，还有哪一问悬着**。

[![Core 0.6.0-dev.7](https://img.shields.io/badge/core-0.6.0--dev.7-126555)](package.json)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-126555)](#快速开始)
[![License MITNC-1.1](https://img.shields.io/badge/license-MITNC--1.1-354b49)](LICENSE)

[一份解释，两种追问](#一份解释两种追问) · [快速开始](#快速开始) · [接入本地应用](#接入本地应用) · [设计与验证](#设计与验证) · [许可](#许可)

想直接和 AI 一起学，可以安装[问学插件](https://github.com/3xzn/dsh-inquiry/releases/tag/v2.0.0)。插件提供求索模式和学习视图，安装包已包含内核运行时。开发自己的阅读或教学工具，可以从下面的独立示例开始。

## 一份解释，两种追问

读到小说结尾，你问了两个问题。人物为什么离开？哪句话交代了他离开的时间？老师只引了最后一句，用它同时解释时间和动机。

你说，**「我明白你是怎么读的。时间我想通了，可只凭这一句，怎么知道他为什么走？」**

如果只留一个「已理解」的勾，下次再读，老师该跳过哪一问？问学把这句话里的几件事分别记下来。

| 你说的话 | 这次判断指向什么 | 下次可以查到什么 |
| --- | --- | --- |
| 我明白你是怎么读的 | 对整份解释的理解 | 从任一问题都能找回同一份解释 |
| 时间我想通了 | 你自己报告解开的那一问 | 动机仍可继续追问 |
| 只凭这一句？ | 对老师选取依据的异议 | 你反对的是只选结尾一句，仍然看懂了解释 |

老师据此建议你先重读上文。后来你撤回了对选据的异议。内核会把依赖这条异议的建议标为**需要复核**，保留你先前的理解和表态。下一次，老师可以先问你对动机有了什么新看法。

> 谁，在什么追究或活动中，把什么当作什么，凭什么，又到哪里为止？

这一问贯穿[设计稿](design/README.md)。在代码里，可以沿着一份解释回查它回应的问题，也可以反过来查，哪些建议有赖于你后来改过的判断。

## 快速开始

使用 **Node.js 24 或更高版本**，在仓库根目录运行[上面的阅读示例](examples/second-reader.mjs)。示例只用内置模块和内存中的合成记录，无需安装插件或连接模型。

```sh
node examples/second-reader.mjs
```

最后两行对照撤回前后的状态。这里的「清空」只针对选据这项判断。

```text
清空之前 理解解读 true 反对选据 true 建议需复核 false
清空之后 理解解读 true 反对选据 false 建议需复核 true
```

### 写下第一个问题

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

每次新操作都分配新 `key`。如果写入后没收到结果，用原命令和原 `key` 重试。同一句话隔天再问，仍然可以是一次新的追问。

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

### 按问题查回记录

| 想做的事 | 从哪里入手 |
| --- | --- |
| 找回一问之下的全部解释 | 对 `snapshot(port)` 返回的快照调用 `explanationsFor(view, questionId)`，按编号对照 `view.statements` 查看待复核项 |
| 只看几个对象的当前状态 | [按编号读取](docs/局部读取验收.md) · [历史筛选与限深回查](docs/历史查询.md) |
| 查谁引用了某条依据，追踪后续变化 | [反向引用分页与增量复核](docs/引用与增量验收.md) |
| 一次写入多条相互引用的记录 | [批量写入、回滚与重试](docs/批量写入.md) |

### 问学插件已有的学习库

问学 2.0.0 通过 `inquiry-core/compat/live` 接入内核。插件新库采用 **SQLite 库结构 v7**，学习记录仍遵循[协议 0.6](design/协议.md)。两者独立演进。

**请勿用独立建库示例打开或升级插件库。** 插件启动时不会自动升级 v6。先备份，再按[插件迁移与恢复说明](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md)在离线副本上迁移和核验。v7 已有新写入时，回退前需保全新记录。

## 设计与验证

- [设计总览](design/README.md)和[验收题](design/验收.md)说明哪些区别需要保留。[记录协议](design/协议.md)和[工程方案](design/工程.md)给出实现约束。
- [规模测试](docs/规模改造验收.md)记录合成数据下的并发写入和抽样读取。[正式入口验收](docs/正式入口验收.md)记录本机 HTTP 反馈延迟，未计模型推理、外网和手机渲染。
- [学术问题库试验](docs/规模复审与问题库试验.md)展示如何追溯出处、异议和修订。当前内核面向本机使用，尚未提供跨库同步服务。

在仓库根目录运行 `node --test test/*.test.mjs` 验证独立内核。宿主集成测试另见 [integration](integration/) 和[复跑说明](docs/第二三阶段验收.md)。

## 许可

本仓库采用 [MIT + No Capture 1.1](LICENSE)（[MITNC-1.1](https://github.com/the-shop/mitnc/tree/v1.1)）。许可允许符合条件的使用者商用、修改和再分发，排除范围及具体条件见许可全文。

[问学插件 2.0.0](https://github.com/3xzn/dsh-inquiry/blob/main/docs/CORE.md) 已分发的 `runtime-core` 副本沿用该版本随附的 MIT 许可。

问学插件 2.0.1 随包提供的内核运行时采用 MITNC-1.1。
