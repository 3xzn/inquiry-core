# Inquiry Core · 问学内核

独立维护学习记录的来路、作用、判断、更正与可核对的读法。每项结论只在有证据的范围内成立。

[设计总览](design/README.md) · [第四稿](design/README.md) · [协议 0.6](design/协议.md) · [工程方案](design/工程.md) · [验收题](design/验收.md)

## 仓库划分

| 项目 | 归属和边界 |
|---|---|
| inquiry-core | 独立私有仓库。本仓库的 design 保存设计和历史样机，core 是正式实现，test 放独立验收。宿主、真实学习库与项目私有资料不随包分发 |
| dsh-inquiry | 现有独立仓库，保留问学、宿主适配、旧图读取与已安装路径。问学负责教学、服务授权与交付 |
| Atlas | 当前随问学 examples/atlas 维护，通过图 v1 读取。项目自行负责组织和编注。未单独拆库 |
| 第二读者 | 保留原 reading-system 工作树，书库、模型、环境与反馈工具均留在当地。只通过受控服务共享必要内容 |

历史设计中的本机文献链接及问学仓库相对路径用于本地溯源。单独克隆不包含原件，运行内核不依赖它们。旧试验用 Node 24 另行执行，须显式指定 INQUIRY_PLUGIN_DIR 为问学仓库绝对路径，READER_MODULE 为第二读者 feedback.js 绝对路径。命令为 node --test design/probe/*.test.mjs。样机只负责复现旧行为。
