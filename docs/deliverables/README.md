# 作品介绍与技术说明

[PDF 阅读版](作品介绍-意卷IntentForm.pdf) · [Word 可编辑版](作品介绍-意卷IntentForm.docx)

本次用 Word 导出 14 页 A4，已逐页检查。第 5 章说明本机复现方式，第 6 章列出自动化检查、在线出卷和配图结果，第 8 章展示演示表单。第 9 章中的发表、获奖和项目来源需本人核实。第 9 章的开发记录可对照[重构会话全文与截图](../prompt-log/README.md)。

<!-- metrics:start -->
- 最新指标事实源（`docs/evidence/metrics.json`，更新于 2026-12-15）：156 个测试文件 / 2415 条用例，HTTP 闭环 VC1–VC33（33/33），由 `node scripts/metrics.mjs --sync` 自动同步；`build_intro_v3.py` 生成 `作品介绍-意卷IntentForm.docx` 时直接读取该文件。
<!-- metrics:end -->

## 重新生成

在仓库根目录使用 Node.js 24、pnpm 11.24.0 和已安装 python-docx 的 Python。第一条命令会重新执行测试和接口验收，并更新统计。浏览器结果单独从[实测摘要](../evidence/browser-20261215.json)读取。

```sh
node scripts/metrics.mjs --sync
python docs/deliverables/build_intro_v3.py
```

用 Word 打开生成的 DOCX，导出同名 PDF 后执行 `node scripts/metrics.mjs --check`。检查两种文件的文本和页数，PDF 不超过 30 页。

[本次出卷记录](../evidence/eval/quality-20261215.md)、[历史在线配图](../evidence/figure/g4-live-36-eval-2026-12-01.md)和[当前离线配图](../evidence/figure/offline-20261215.json)分别报告。演示答卷未用于评定教学效果。
