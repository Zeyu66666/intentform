# 交付文档

## 提交物

| 文件 | 用途 | 页数 |
|---|---|---|
| `作品介绍-意卷IntentForm.pdf` / `.docx` | 官方提交页「作品介绍与技术说明」（20–28 页区间）：面向首次阅读的评委与教师，以通俗可读语言完整覆盖产品场景、核心机制、四模块架构、可复现指南、真实评测与原创声明，由 `build_intro_v3.py` 读取 `docs/evidence/metrics.json` 与评测原始 JSON 动态生成 | 20 |

若提交页把「作品介绍文档」与「技术文档」分两个上传栏，同一份文件分别上传即可。

评委复核模型质量时，先看 [`docs/evidence/eval/live-quality-summary-2026-11-12.md`](../evidence/eval/live-quality-summary-2026-11-12.md) 与 [`docs/evidence/figure/g4-live-36-eval-2026-12-01.md`](../evidence/figure/g4-live-36-eval-2026-12-01.md)：其中区分了历史 live 评测、本轮 live 主生成、5 条对抗输入与 36 题全科目配图评测，并列出 tokens、失败数与不能外推的口径边界。

说明：早期 23 页 v1（`build_intro.py`）与精简 7 页 v2（`build_intro_v2.py`）脚本均作为历史版本归档留存，当前正式提交物一律由 `build_intro_v3.py` 生成。

## 生成与校验

```bash
# 0) 同步单一事实源指标（写入 docs/evidence/metrics.json 并更新 README 受控区）
node scripts/metrics.mjs --sync

# 1) 生成 docx（python-docx，自动读取 docs/evidence/metrics.json 与评测 JSON）
python docs/deliverables/build_intro_v3.py

# 2) 导出 PDF（Windows 本机 Word COM 或 LibreOffice；输出已存在时覆盖）
# 方式 A：LibreOffice / LibreOffice Kit
rm -f "docs/deliverables/作品介绍-意卷IntentForm.pdf"
soffice --headless --convert-to pdf --outdir "docs/deliverables" "docs/deliverables/作品介绍-意卷IntentForm.docx"

# 方式 B：Windows PowerShell + Microsoft Word COM（无 LibreOffice 时）
# Word.Application -> Documents.Open("...作品介绍-意卷IntentForm.docx", $false, $true) -> ExportAsFixedFormat("...作品介绍-意卷IntentForm.pdf", 17)

# 3) 校验指标与文档一致（含 metrics.json、两份 README 与 DOCX/PDF 文本层指标）
node scripts/metrics.mjs --check
```

页数以 PDF 实际导出页数（`20` 页，位于 20–28 页区间）为准；表格行统一加 `w:cantSplit` 并配置 `w:tblHeader`（短表同时加 `keep_with_next`），避免跨页断行。

## 内容口径

<!-- metrics:start -->
- 最新指标事实源（`docs/evidence/metrics.json`，更新于 2026-12-08）：125 个测试文件 / 1674 条用例，HTTP 闭环 VC1–VC28（28/28），由 `node scripts/metrics.mjs --sync` 自动同步；`build_intro_v3.py` 生成 `作品介绍-意卷IntentForm.docx` 时直接读取该文件。
<!-- metrics:end -->

- 历史评测与本轮复验分开标注：测试/HTTP/浏览器/安全数字以 `docs/evidence/metrics.json` 与对应脚本实测为准，模型质量以 `docs/evidence/eval/live-quality-summary-2026-11-12.md` 为准；
- 引用的 commit 都能 `git show`；缺陷只写真实发生过的（含"AI 修错又被测试抓回"的反复记录）；
- 截图全部来自 `docs/evidence/` 里同一次真浏览器运行的落盘文件，没有摆拍、没有补图；
- 完整复现命令与证据索引见文档末尾「附录 复现与证据索引」及根仓库 `README.md`。
