"""Build the competition-ready IntentForm project introduction DOCX."""

import json
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "docs" / "evidence"
METRICS_PATH = EVIDENCE / "metrics.json"
OUT = ROOT / "docs" / "deliverables" / "作品介绍-意卷IntentForm.docx"
INK = RGBColor(0x1F, 0x23, 0x28)
MUTED = RGBColor(0x5B, 0x63, 0x6B)
BLUE = RGBColor(0x1D, 0x4E, 0xD8)
CJK = "Microsoft YaHei"
LATIN = "Segoe UI"


def load_metrics(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    for key in ("generatedAt", "testFiles", "tests", "vcCount", "vcRange"):
        if key not in data:
            raise KeyError(f"metrics.json missing required field: {key}")
    return data


METRICS = load_metrics(METRICS_PATH)
TEST_FILES = int(METRICS["testFiles"])
TESTS = int(METRICS["tests"])
VC_COUNT = int(METRICS["vcCount"])
VC_RANGE = str(METRICS["vcRange"])
GENERATED_DATE = str(METRICS["generatedAt"])[:10]


def set_font(run, size=10, bold=False, color=INK):
    run.font.name = LATIN
    run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), CJK)
    run.font.size = Pt(size)
    run.bold = bold
    run.font.color.rgb = color


def para(text="", size=10, bold=False, color=INK, after=6, align=None):
    out = doc.add_paragraph()
    out.paragraph_format.space_after = Pt(after)
    out.paragraph_format.line_spacing = 1.35
    if align is not None:
        out.alignment = align
    set_font(out.add_run(text), size, bold, color)
    return out


def heading(text, level=1):
    out = doc.add_paragraph()
    out.paragraph_format.space_before = Pt(15 if level == 1 else 9)
    out.paragraph_format.space_after = Pt(5)
    out.paragraph_format.keep_with_next = True
    set_font(out.add_run(text), 15 if level == 1 else 11.5, True, BLUE)
    return out


def bullet(text):
    out = doc.add_paragraph(style="List Bullet")
    out.paragraph_format.space_after = Pt(3)
    out.paragraph_format.line_spacing = 1.3
    set_font(out.add_run(text), 10)
    return out


def shade(cell, fill):
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shd)


def table(rows, widths, size=8.7):
    out = doc.add_table(rows=len(rows), cols=len(rows[0]))
    out.style = "Table Grid"
    out.alignment = WD_TABLE_ALIGNMENT.CENTER
    out.autofit = False
    for ri, row in enumerate(rows):
        for ci, value in enumerate(row):
            cell = out.cell(ri, ci)
            cell.text = ""
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if ri == 0:
                shade(cell, "1D4ED8")
            elif ri % 2 == 0:
                shade(cell, "F5F6F8")
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.15
            set_font(p.add_run(str(value)), size, ri == 0, RGBColor(255, 255, 255) if ri == 0 else INK)
    for ci, width in enumerate(widths):
        for row in out.rows:
            row.cells[ci].width = Cm(width)
    for row in out.rows:
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    header_pr = out.rows[0]._tr.get_or_add_trPr()
    header_pr.append(OxmlElement("w:tblHeader"))
    doc.add_paragraph().paragraph_format.space_after = Pt(1)
    return out


def code(lines):
    out = doc.add_paragraph()
    out.paragraph_format.left_indent = Cm(0.3)
    out.paragraph_format.space_after = Pt(7)
    out.paragraph_format.line_spacing = 1.15
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), "F5F6F8")
    out._p.get_or_add_pPr().append(shd)
    for index, line in enumerate(lines):
        if index:
            out.add_run().add_break()
        set_font(out.add_run(line), 8.5)
    return out


def image(name, width, caption):
    out = doc.add_paragraph()
    out.alignment = WD_ALIGN_PARAGRAPH.CENTER
    picture_run = out.add_run()
    picture_run.add_picture(str(EVIDENCE / name), width=Cm(width))
    drawing = picture_run._r.xpath(".//wp:docPr")
    if drawing:
        drawing[0].set("descr", caption)
        drawing[0].set("title", name)
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(8)
    set_font(cap.add_run(caption), 8.5, False, MUTED)


def image_pair(left_name, left_width, left_caption, right_name, right_width, right_caption):
    out = doc.add_table(rows=1, cols=2)
    out.alignment = WD_TABLE_ALIGNMENT.CENTER
    out.autofit = False
    for ci, (name, width, caption) in enumerate((
        (left_name, left_width, left_caption),
        (right_name, right_width, right_caption),
    )):
        cell = out.cell(0, ci)
        cell.width = Cm(7.6)
        out.columns[ci].width = Cm(7.6)
        para = cell.paragraphs[0]
        para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        picture_run = para.add_run()
        picture_run.add_picture(str(EVIDENCE / name), width=Cm(width))
        drawing = picture_run._r.xpath(".//wp:docPr")
        if drawing:
            drawing[0].set("descr", caption)
            drawing[0].set("title", name)
        cap = cell.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_after = Pt(3)
        set_font(cap.add_run(caption), 7.8, False, MUTED)
    header_pr = out.rows[0]._tr.get_or_add_trPr()
    header_pr.append(OxmlElement("w:tblHeader"))
    doc.add_paragraph().paragraph_format.space_after = Pt(3)


def page_break():
    doc.add_page_break()


def add_footer(section):
    out = section.footer.paragraphs[0]
    out.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_font(out.add_run("意卷 IntentForm · 项目介绍文档 · "), 8, False, MUTED)
    field = out.add_run()
    set_font(field, 8, False, MUTED)
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = "PAGE"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    field._r.extend([begin, instr, end])


doc = Document()
section = doc.sections[0]
section.top_margin = Cm(1.8)
section.bottom_margin = Cm(1.6)
section.left_margin = Cm(2.2)
section.right_margin = Cm(2.2)
add_footer(section)

para("意卷 IntentForm", 30, True, BLUE, 2)
para("自然语言驱动的智能表单与试卷生成引擎", 14, True, MUTED, 14)
para("项目介绍文档", 15, True, INK, 3)
para(f"传智杯 · AI 创新应用挑战赛 · 赛道 10039 · {GENERATED_DATE}", 10, False, MUTED, 20)
table([
    ["项目", "意卷 IntentForm"],
    ["一句话定位", "教师用一句话描述课程需求，系统生成可填写、可判分、可发布的表单或试卷"],
    ["完整闭环", "需求澄清 → 蓝图 → 流式生成 → 校验/修复 → 保存 → 发布 → 手机作答 → 判分/回收 → 看板"],
    ["技术基线", "TypeScript · React · Node http · SQLite · Zod · KaTeX · pnpm monorepo"],
    ["复现入口", "默认 replay，无需 Key；live 读取服务端 LLM_API_KEY"],
], [3.2, 13.0], 9)
para("给评委的阅读提示", 11, True, BLUE, 3)
para("这不是一个只展示模型输出的页面，而是一条把意图变成受约束结构的生产链。本文按比赛七项要求组织，每一项都给出可运行的命令、代码落点或截图证据；历史评测与本轮复验分开标注，不把 mock/replay 结果冒充 live 质量。", after=10)

heading("1 项目详情及使用方式")
para("意卷面向备课、课堂测验和课程反馈三个场景。教师最费时间的部分不是敲出一道题，而是把课程目标变成题型、题量、分值、答案、发布版本和回收统计彼此一致的一份材料。系统把这段工作压缩成一条可检查的链路。")
table([
    ["角色", "操作", "系统结果"],
    ["教师", "粘贴一句话需求，选择测验或问卷", "必要时先追问数量、分值、题型；可确认结构蓝图"],
    ["教师", "观察时间线中的逐字段生成", "每个节点先校验；坏行进入错误与修复阶段，不直接发布"],
    ["教师", "保存草稿并发布", "发布指向不可变版本，学生短链不受后续草稿修改影响"],
    ["学生", "手机打开匿名短链并填写", "公开视图不含答案、解析、知识点等教师字段"],
    ["教师", "查看判分/回收、批改简答、导出 CSV", "得分、待批分、每题正确率和问卷统计保持同一口径"],
], [2.3, 6.0, 7.9], 8.6)
heading("10 分钟复现", 2)
code(["pnpm install --frozen-lockfile", "pnpm seed", "pnpm dev:server", "pnpm dev:web", "# 打开 http://127.0.0.1:5173", "pnpm verify", "node scripts/browser-closed-loop.mjs"])
para("默认 replay 不需要 Key。评委若没有浏览器，先运行 pnpm verify；要看真实模型质量，再配置服务端环境变量运行 live。自由输入未命中 replay 时会明确报错，不会静默生成假数据。")

heading("2 项目亮点")
table([
    ["亮点", "可核验的证据"],
    ["流式生成", "SSE 逐字段上屏，时间线记录阶段、摘要、题目、错误、修复和 usage；截图 02-generate.png"],
    ["意图控制", "需求澄清、结构蓝图、Schema 约束、生成后整表门禁和失败修复各有代码边界"],
    ["确定性复现", "replay 键由规范化需求、Prompt 版本、Schema 版本和模型共同决定；未命中显式报错"],
    ["版本安全", "发布快照追加写入；草稿可继续改，学生链接和历史提交仍指向原版本"],
    ["双场景闭环", "quiz 自动判分 + short 人工批改；survey 统计回收，不显示平均分/满分"],
    ["AI 学科配图", "24 类数理化模板 + CUSTOM 长尾原语 + 确定性 <2ms SVG + 词法净室校验 + 白底中文 PNG 光栅化，零依赖全链路"],
    ["安全边界", "学生端白名单投影、CSRF、归属校验、提交限流、Prompt 定界、全历史 secret scan"],
], [3.4, 12.8], 8.7)

page_break()
heading("3 AI 测试技术落地使用情况概述")
para(f"AI 在本项目测试中的角色是扩展用例、提出假设和帮助定位，不是替人宣布通过。每个数字都保留来源；历史交付快照与本轮复验分开记录（本轮指标由 docs/evidence/metrics.json 动态注入，更新日期 {GENERATED_DATE}）。")
table([
    ["口径", "结果", "复核方式"],
    ["本轮测试", f"{TEST_FILES} 个测试文件 / {TESTS} 条用例通过", "pnpm test"],
    ["本轮 HTTP", f"{VC_RANGE} 全部通过（{VC_COUNT}/{VC_COUNT}）", "pnpm verify"],
    ["本轮浏览器", "22 步闭环全绿（含 AI 配图 CSP/打印/Word 闭环）", "node scripts/browser-closed-loop.mjs"],
    ["本轮安全", "工作区与全历史 0 命中", "pnpm secret-scan；pnpm secret-scan:history"],
    ["最新 live 评测", "27/28 达标（96.4%）；澄清 2/2；答案核对 94.3%（5 存疑全检真错 2/格式 3）；AI 配图 36 题 Live：选型 36/36 · 首轮 26/36 → 自动修复 36/36 · 防泄题 5/5 · 长尾 12/12", "live-comparison-2026-11-27.md / g4-live-36-eval-2026-12-01.md"],
    ["历史基线评测", "28/28 达标（100.0%，generate.v3）；澄清 2/2；计划一致 21/28", "live-2026-10-28.md"],
], [3.5, 6.2, 6.5], 8.0)
heading("3.1 AI 协同抓到的真实缺陷", 2)
table([
    ["缺陷", "发现方式", "修复结果"],
    ["Node 直跑 TS 缺少 .ts 导入扩展名，服务无法启动", "真实启动冒烟", "补扩展名并加入启动验证"],
    ["学生公开视图泄出教学字段", "契约测试 + VC3", "改为白名单 publicView"],
    ["mock 修复环只是预置结果，没有真实坏行路径", "端到端审查", "让坏行经过校验、修复、门禁"],
    ["单选选中态算法只认数组，页面不亮", "Chrome 浏览器截图", "增加渲染断言并修复状态算法"],
    ["评测器空成品被判结构通过", "对照判定树自审", "fitness.v3 要求判定条数完整"],
    ["前后端简答分值不一致", "学生分数与服务端对账", "分值进入请求体与总分计算"],
    ["SVG sanitize 实体/CSS 转义与 CUSTOM 极小跨度 Infinity 溢出", "对抗 Fuzz 单测捕获", "4 轮不动点实体解码 + cartesian 最小跨度 0.5 + 钳制拦截"],
    ["Vite <4KB KaTeX woff2 内联触发 font-src 'self' CSP 违规", "浏览器 Step 22 CSP 监听", "设置 assetsInlineLimit: 0，生产构建零 CSP 报错"],
    ["浏览器第 16 步 coverage-gap 历史错断言（P43 遗留）", "22 步全流程重跑", "改为 >=1 个缺口知识点匹配当前覆盖缺口口径"],
], [6.0, 4.2, 6.0], 7.8)
para("失败案例也被保留：历史 live 评测曾发现问卷输出带答案/分值、模型结构偏差和产品表达缺口。报告不把这些失败删出分母，而是区分模型没做到和 Schema 暂时表达不了。", after=4)

page_break()
heading("4 项目关键技术")
heading("4.1 流式管线三层边界", 2)
para("上游层手写 OpenAI 兼容 SSE 读取，协议层把增量拆成 NDJSON 行，应用层按 Schema 接受字段并即时发出 SSE 事件。前端 reducer 按 seq 重排、记录坏帧和缺号，时间线展示实际发生的阶段，不用一个转圈动画掩盖过程。")
heading("4.2 校验与修复", 2)
para("每行先经过结构与语义校验，错误只回喂失败行；修复最多两轮，并要求错误集合严格减少。整表门禁在 done 之前检查总分、题型和问卷约束，门禁失败不会发出成功终态。")
heading("4.3 快照与版本一致性", 2)
para("form_versions 追加写入，发布只是移动 published_version_id 指针。草稿编辑、发布快照、学生提交和历史判分都带 versionId。打印页也可以明确选择当前草稿或已发布版。")
table([
    ["模块", "职责", "代码落点"],
    ["schema", "Zod 类型、规则、SSE 契约、publicView", "packages/schema/src"],
    ["llm", "Provider、replay/mock/live、逐行校验、repair", "packages/llm/src"],
    ["server", "鉴权、CSRF、限流、快照、判分、看板", "server/src"],
    ["web", "生成页、时间线、预览、学生页、打印、看板", "web/src"],
], [2.5, 8.3, 5.4], 8.6)

page_break()
heading("5 项目相关图片与场景")
para("以下截图来自真实 Chrome 生产构建 22 步闭环运行，生成步骤使用 mock 以保证截图可复现；它们证明界面和数据链路可点通，不冒充 live 模型质量。")
image("02-generate.png", 13.0, "图 1：三栏生成页，逐字段预览与思考时间线")
image_pair(
    "07-dashboard.png", 6.8, "图 2：教师看板与逐题统计",
    "04-student.png", 3.5, "图 3：学生手机视口",
)
image_pair(
    "13-survey-generated.png", 6.8, "图 4：问卷生成与收集",
    "18-dark-dashboard.png", 6.8, "图 5：暗色主题",
)
image_pair(
    "36-ai-figure-editor.png", 7.0, "图 6：编辑器 AI 配图与图内中文标注",
    "37-ai-figure-student-mobile.png", 3.6, "图 7：学生手机端 AI 配图作答",
)

heading("6 项目此前是否发表或获奖")
para("本项目为本次比赛的首次提交作品。此前未作为论文、公开产品、应用商店成品或获奖项目发表。项目未使用商用图片、音频或视频素材；界面、测试数据和演示数据库均为自制或虚构数据。")

heading("7 是否基于其他项目优化")
para("本项目不是在其他参赛项目、课程模板或商业脚手架上改造而来。运行期开源依赖仅包括 React、KaTeX、better-sqlite3、@node-rs/argon2 与 Zod，构建与质量工具链使用 Vite、Tailwind CSS、TypeScript、Vitest 与 oxlint；零 HTTP 框架、零大模型厂商 SDK、零外部绘图/TikZ/Word 库，核心 Schema DSL、流式 SSE 协议、校验规则、修复环、版本快照、24 类与 CUSTOM 受约束 SVG 渲染引擎、白底 PNG 光栅化、OMML Word 导出和验收脚本均由本项目自主实现。AI 助手参与代码和测试迭代，但每个功能由本人通过类型检查、单元测试、HTTP 验收和浏览器闭环裁定。")

heading("附录 复现与证据索引")
table([
    ["证据", "用途", "位置"],
    ["README", "环境变量、启动、四种模式、10 分钟零 Key 配图体验与限制", "README.md"],
    ["Prompt 归档", "每轮提问、AI 建议、Bug 引导、结果（含索引）", "docs/prompt-log/INDEX.md（P00–P52）"],
    ["live 摘要", "历史 live 与本轮 live 调用分开说明", "docs/evidence/eval/live-quality-summary-2026-11-12.md"],
    ["AI 配图实测与样张", "36 题 Live（36/36）+ 12 题长尾 + 24 类画册 + 3 科样卷 + 教师成本对照", "eval/run-figure.mjs / docs/evidence/figure/"],
    ["回放夹具校验", "24/24 条真实 DeepSeek 实录夹具协议与时长核验", "packages/llm/src/check-fixtures.ts"],
    ["HTTP 验收", f"{VC_COUNT} 条 VC 语义闭环（{VC_RANGE}）", "scripts/verify.mjs"],
    ["浏览器验收", "22 步真实 Chrome 闭环（含 AI 配图与零 CSP 校验）与截图", "scripts/browser-closed-loop.mjs / docs/evidence"],
], [3.2, 6.8, 6.2], 8.5)


doc.core_properties.title = "意卷 IntentForm 项目介绍文档"
doc.core_properties.subject = "传智杯 AI 创新应用挑战赛赛道 10039"
doc.core_properties.author = "IntentForm"
doc.save(OUT)
print(OUT)
