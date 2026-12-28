# Inquiry Core · 问学内核

**问学要让一个人能够回看、接续并重新组织自己实际展开理解的过程。** Inquiry Core 负责让这段经历在换了工具、教师或问法之后，仍然有迹可循。

> 谁，在什么追究或活动中，把什么当作什么，凭什么，又到哪里为止？

昨天你读懂了一个证明，今天想知道当初怎样才能想到它。明天你或许会借它解决另一道题，又在不同的条件下发现它失效。证明还是那份证明，你追究的事、它在你手里的用处和你认可的根据都在变。

内核保留这些变化的来路。解释回应了哪一问、你实际用了哪一步、哪一处你说自己想通了，都能分别追问。你也可以推翻旧的整理，按自己的思路把几段经历重新联系起来。

[设计总览](design/README.md) · [第四稿](design/README.md) · [协议 0.6](design/协议.md) · [工程方案](design/工程.md) · [验收题](design/验收.md)

## 当前方向

**[本地规模改造通过隔离验收](docs/规模改造验收.md)。** 已验证百万条双进程写入和千万条短记录的抽样读取。可按作者、原件、入口和时间[筛选历史或限深回查](docs/历史查询.md)。记录协议保持 0.6。生产接线与跨库交换仍单独安排。

[改造方案](design/规模化改造.md)源于[十万条合成记录的基线](docs/规模基线.md)。原有路径即使只取三条授权内容也会回放全部历史。以下是各轮改动和复跑依据。

**第一轮已实现[按编号的当前状态查询](docs/局部读取验收.md)。** 可信调用方可用 `await api.select(ticket, ids)` 查询局部结果。十万条合成事件中固定取三条，经问学授权裁剪后与完整回放一致。只在隔离测试中接线，未切换生产入口。

**第二轮已实现[反向引用分页和增量复核](docs/引用与增量验收.md)。** `api.references` 按固定上界回查引用者，`api.track` 按需复用同一组对象的派生结果。双连接试验覆盖一万多份解释共用同一根据和 512 层依赖。旧库不自动加索引，宿主反馈缓存仍沿用原有检查。

**批量写入和中断恢复已通过隔离验证。** [批量写入说明](docs/批量写入.md)列出同票据批内引用、整批回滚和分段重试的条件。原命令接口仍然可用。

[规模复审与小型学术问题库试验](docs/规模复审与问题库试验.md)覆盖独立编目、跨来源同文、异议和版本追踪。可在单人管理的本地库试点。公共发布和多人协作尚未接入。

## 当前进度

**第四阶段已完成隔离接线验证，真实宿主授权和正式切库尚未开放。** [第四阶段验证与边界](docs/第四阶段验收.md) · [第二、三阶段验收与复跑](docs/第二三阶段验收.md) · [旧图对照](integration/legacy.test.mjs) · [多进程验收](test/process.test.mjs)

同一台机器上，多个可信调用方可以同时连接一份本地 SQLite 学习库。为每个进程创建独立连接，使用相同的 space 与 owner。每个独立分配操作编号的入口持有自己的 writer。

~~~js
import { openCore } from 'inquiry-core'
import { openStore } from 'inquiry-core/core/sqlite'

// path 是调用方选定的本机绝对路径。第一次用 create，后续用 existing。
export function connectStudy(path, mode) {
  return openCore({space:'local', owner:'learner', store:openStore({path,mode})})
}
~~~

create 拒绝覆盖。existing 拒绝缺失文件及非独立内核库。保存、回放和更正与下文使用相同端口。关闭连接保留学习史和授权，撤权请显式调用 revoke。请勿把管理端或数据库文件交给网页、模型或不受信任的插件。未发布 npm 包，未切换个人库。

## 快速开始

[先看验收记录](docs/第一阶段验收.md) · [读一段完整用例](examples/second-reader.mjs)

在 Node 24 下，从仓库根运行下列命令。内存版只使用内置模块。

~~~powershell
node examples/second-reader.mjs
node --test test/*.test.mjs
~~~

### 从一次尚未说清的经历开始

~~~js
import {openCore, snapshot, version} from 'inquiry-core'

const api = await openCore({space:'local', owner:'learner'})
try {
  const ticket = await api.issue({
    actor:'learner', role:'owner', via:'demo', writer:'demo',
    allowed:['say','read']
  })
  const port = await api.connect(ticket)
  const result = await port({
    v:version, op:'say', key:'message.1',
    args:{kind:'experience', text:'这一段听起来有点怪。', links:[]}
  })
  if (!result.ok) throw Error(result.error)
  const history = await snapshot(port)
  console.log(history.items[0].args.text)
} finally {
  await api.close()
}
~~~

管理端负责授予可信身份，签发票据时明确允许的操作。端口可记录原件、说法、判断和更正，读取精确位置的末笔表态或分页历史。每次新操作分配新 key，重试保留原命令。相同内容不构成重试证明。完整约束见[协议](design/协议.md)。

- 根入口和 inquiry-core/core 导出 openCore、version、snapshot、explanationsFor。后者按所问返回整组原解释，包含历史及待核项。用编号对照同一快照的 statements。
- inquiry-core/compat 导出 graphV1。传入受信任的图 v1 查询函数，得到 graph 和 inspect，不打开现有数据库。旧图与 Atlas 验收见[集成测试](integration/legacy.test.mjs)。
- 内存实例关闭后记录不保留。请勿用来存放唯一一份学习记录。当前不提供网络服务或跨库同步。

## 仓库划分

| 项目 | 归属和边界 |
|---|---|
| inquiry-core | 独立私有仓库。本仓库的 design 保存设计和历史样机，core 是正式实现，test 放独立验收。宿主、真实学习库与项目私有资料不随包分发 |
| dsh-inquiry | 现有独立仓库，保留问学、宿主适配、旧图读取与已安装路径。问学负责教学、服务授权与交付 |
| Atlas | 当前随问学 examples/atlas 维护，通过图 v1 读取。项目自行负责组织和编注。未单独拆库 |
| 第二读者 | 保留原 reading-system 工作树，书库、模型、环境与反馈工具均留在当地。只通过受控服务共享必要内容 |

历史设计中的本机文献链接及问学仓库相对路径用于本地溯源。单独克隆不包含原件，运行内核不依赖它们。旧试验用 Node 24 另行执行，须显式指定 INQUIRY_PLUGIN_DIR 为问学仓库绝对路径，READER_MODULE 为第二读者 feedback.js 绝对路径。命令为 node --test design/probe/*.test.mjs。样机只负责复现旧行为。

内核 0.6.0-dev.5 完成[隔离收尾和恢复演练](docs/内核收尾验收.md)，0.6.0-dev.6 补充[按消息读取与反馈性能复验](docs/反馈性能复验.md)。DSH 实机与正式切换条件见[生产接入计划](docs/生产接入计划.md)。
