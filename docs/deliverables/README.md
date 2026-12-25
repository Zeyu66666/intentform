# 作品介绍与技术说明

[PDF 阅读版](作品介绍-意卷IntentForm.pdf) · [Word 可编辑版](作品介绍-意卷IntentForm.docx)

本次用 Word 导出 16 页 A4（7 章自然阅读结构，通俗可读，纯匿名格式），已逐页视觉复查。第 1–3 章介绍产品用法、核心亮点与 19 题 / 150 分同卷全流程实机界面，第 4 章说明关键技术与安全设计，第 5 章呈现“1 mA / 1 MA”AI 协同修复、自动化检查及多学科评测，第 6 章给出免密钥本机运行方式，第 7 章说明发表获奖、版本演进与仓库可查证据（开发记录见[AI 协同会话索引](../prompt-log/INDEX.md)）。

<!-- metrics:start -->
- 最新指标事实源（`docs/evidence/metrics.json`，更新于 2026-12-25）：232 个测试文件 / 2919 条用例，HTTP 闭环 VC1–VC34（34/34），由 `node scripts/metrics.mjs --sync` 自动同步；`build_intro_v3.py` 生成 `作品介绍-意卷IntentForm.docx` 时直接读取该文件。
<!-- metrics:end -->

## 重新生成

在仓库根目录使用 Node.js 24、pnpm 11.24.0 和已安装 `python-docx`、`Pillow` 的 Python。第一条命令会重新执行测试和接口验收，并更新统计。浏览器实测结果取自[31 步生产闭环摘要](../evidence/browser-fixes-20261222.json)。

```sh
node scripts/metrics.mjs --sync
python docs/deliverables/build_intro_v3.py
```

用 Word 打开生成的 DOCX，导出同名 PDF 后执行 `node scripts/metrics.mjs --check`。检查两种文件的文本和页数，PDF 不超过 30 页。

[12 月 22 日重点修复与回归报告](../evidence/eval/final-fixes-20261222.md)、[多学科在线出卷记录](../evidence/eval/quality-20261215.md)、[历史在线配图](../evidence/figure/g4-live-36-eval-2026-12-01.md)和[离线配图复测](../evidence/figure/offline-20261215.json)分别留档。演示答卷均为虚构数据，未用于评定教学效果。
