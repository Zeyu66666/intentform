# 交付文档

## 提交物

| 文件 | 用途 | 页数 |
|---|---|---|
| `作品介绍-意卷IntentForm.pdf` / `.docx` | 官方提交页「作品介绍文档」（兼作 2.3「技术文档（≤30 页）」）：按组委会七项要求直接成章，历史/本轮数字分栏，由 `build_intro_v2.py` 读取 `docs/evidence/metrics.json` 动态生成 | 6 |

若提交页把「作品介绍文档」与「技术文档」分两个上传栏，同一份文件分别上传即可。

评委复核模型质量时，先看 [`docs/evidence/eval/live-quality-summary-2026-11-12.md`](../evidence/eval/live-quality-summary-2026-11-12.md)：其中区分了历史 live 评测、本轮 live 主生成和 5 条对抗输入，并列出 tokens、失败数与不能外推的口径边界。

说明：早期 23 页 v1 成品（`作品介绍-意卷IntentForm-v1.*`）与更早的 10 页《参赛说明》均已下线，不再作为提交物；`build_intro.py` 仅作历史 v1 生成脚本归档留存，当前交付物一律由 `build_intro_v2.py` 生成。

## 生成与校验

```bash
# 0) 同步单一事实源指标（写入 docs/evidence/metrics.json 并更新 README 受控区）
node scripts/metrics.mjs --sync

# 1) 生成 docx（python-docx，自动读取 docs/evidence/metrics.json）
python docs/deliverables/build_intro_v2.py

# 2) 导出 PDF（Windows 本机 Word COM 或 LibreOffice；输出已存在时覆盖）
# 方式 A：LibreOffice / LibreOffice Kit
rm -f "docs/deliverables/作品介绍-意卷IntentForm.pdf"
soffice --headless --convert-to pdf --outdir "docs/deliverables" "docs/deliverables/作品介绍-意卷IntentForm.docx"

# 方式 B：Windows PowerShell + Microsoft Word COM（无 LibreOffice 时）
# Word.Application -> Documents.Open("...作品介绍-意卷IntentForm.docx") -> ExportAsFixedFormat("...作品介绍-意卷IntentForm.pdf", 17)

# 3) 校验指标与文档一致
node scripts/metrics.mjs --check
```

页数以 PDF 实际导出页数（`6` 页）为准；表格行统一加 `w:cantSplit` 并配置 `w:tblHeader`，避免跨页断行。

## 内容口径

<!-- metrics:start -->
- 最新指标事实源（`docs/evidence/metrics.json`，更新于 2026-11-27）：103 个测试文件 / 1174 条用例，HTTP 闭环 VC1–VC21（21/21），由 `node scripts/metrics.mjs --sync` 自动同步；`build_intro_v2.py` 生成 `作品介绍-意卷IntentForm.docx` 时直接读取该文件。
<!-- metrics:end -->

- 历史评测与本轮复验分开标注：测试/HTTP/浏览器/安全数字以 `docs/evidence/metrics.json` 与对应脚本实测为准，模型质量以 `docs/evidence/eval/live-quality-summary-2026-11-12.md` 为准；
- 引用的 commit 都能 `git show`；缺陷只写真实发生过的（含"AI 修错又被测试抓回"的反复记录）；
- 截图全部来自 `docs/evidence/` 里同一次真浏览器运行的落盘文件，没有摆拍、没有补图；
- 完整复现命令与证据索引见文档末尾「附录 复现与证据索引」及根仓库 `README.md`。
