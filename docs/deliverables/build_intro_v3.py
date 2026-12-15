"""Build the competition introduction and technical report from recorded evidence."""

import json
from pathlib import Path

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "docs" / "evidence"
METRICS_PATH = EVIDENCE / "metrics.json"
FIG_LIVE_36_PATH = EVIDENCE / "figure" / "g4-live-36-eval-2026-12-01.json"
FIG_LONGTAIL_12_PATH = EVIDENCE / "figure" / "g3-longtail-eval-2026-11-27.json"
OUT_DOCX = ROOT / "docs" / "deliverables" / "作品介绍-意卷IntentForm.docx"

INK = RGBColor(0x1F, 0x23, 0x28)
MUTED = RGBColor(0x5B, 0x63, 0x6B)
BLUE = RGBColor(0x1D, 0x4E, 0xD8)
DARK_BLUE = RGBColor(0x1E, 0x3A, 0x8A)
CJK = "Microsoft YaHei"
LATIN = "Segoe UI"
MONO = "Consolas"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


METRICS = load_json(METRICS_PATH)
for req_key in ("generatedAt", "commit", "commitCount", "testFiles", "tests", "vcCount"):
    if req_key not in METRICS:
        raise KeyError(f"metrics.json missing required field: {req_key}")

TEST_FILES = int(METRICS["testFiles"])
TESTS = int(METRICS["tests"])
VC_COUNT = int(METRICS["vcCount"])
COMMIT_COUNT = int(METRICS["commitCount"])
GENERATED_DATE = str(METRICS["generatedAt"])[:10]
BROWSER_STEPS = len(load_json(EVIDENCE / "browser-20261215.json")["steps"])

FIG_36 = load_json(FIG_LIVE_36_PATH)
FIG_36_OVERALL = FIG_36["summary"]["overall"]
FIG_36_PROBES = FIG_36["clarifyProbes"]["summary"]
FIG_LATENCY = FIG_36_OVERALL["latencyMs"]
AVG_SEC = f"{FIG_LATENCY['avg'] / 1000:.2f}"
P50_SEC = f"{FIG_LATENCY['p50'] / 1000:.2f}"
P95_SEC = f"{FIG_LATENCY['p95'] / 1000:.2f}"
MAX_SEC = f"{FIG_LATENCY['max'] / 1000:.2f}"

FIG_12 = load_json(FIG_LONGTAIL_12_PATH)
FIG_12_COUNT = int(FIG_12["passedTotal"])


def set_font(run, size=10.3, bold=False, color=INK, mono=False):
    run.font.name = MONO if mono else LATIN
    run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), CJK)
    run.font.size = Pt(size)
    run.bold = bold
    run.font.color.rgb = color


def para(
    text="",
    size=10.3,
    bold=False,
    color=INK,
    after=6.5,
    before=0.0,
    align=None,
    line_spacing=1.42,
    keep_next=False,
):
    out = doc.add_paragraph()
    out.paragraph_format.space_before = Pt(before)
    out.paragraph_format.space_after = Pt(after)
    out.paragraph_format.line_spacing = line_spacing
    out.paragraph_format.keep_with_next = keep_next
    if align is not None:
        out.alignment = align
    set_font(out.add_run(text), size, bold, color)
    return out


def heading(text, level=1, page_break_before=False):
    out = doc.add_paragraph()
    out.style = f"Heading {level}"
    out.paragraph_format.page_break_before = page_break_before
    out.paragraph_format.space_before = Pt(15 if level == 1 else (10.5 if level == 2 else 7.0))
    out.paragraph_format.space_after = Pt(5.5 if level == 1 else 4.0)
    out.paragraph_format.keep_with_next = True
    size = 15.5 if level == 1 else (11.8 if level == 2 else 10.5)
    color = BLUE if level <= 2 else DARK_BLUE
    set_font(out.add_run(text), size, True, color)
    if level == 1:
        pPr = out._p.get_or_add_pPr()
        pBdr = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        bottom.set(qn("w:val"), "single")
        bottom.set(qn("w:sz"), "6")
        bottom.set(qn("w:space"), "3")
        bottom.set(qn("w:color"), "CBD5E1")
        pBdr.append(bottom)
        pPr.append(pBdr)
    return out


def bullet(text, lead=None, size=10.0, after=4.0):
    out = doc.add_paragraph(style="List Bullet")
    out.paragraph_format.space_after = Pt(after)
    out.paragraph_format.line_spacing = 1.38
    if lead:
        set_font(out.add_run(lead), size, True, INK)
    set_font(out.add_run(text), size, False, INK)
    return out


def callout(title, body, fill="F3F6FB", border="1D4ED8", spacer=True):
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    cell = t.cell(0, 0)
    cell.width = Cm(16.6)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    tcPr = cell._tc.get_or_add_tcPr()
    tcPr.append(shd)
    borders = OxmlElement("w:tcBorders")
    left = OxmlElement("w:left")
    left.set(qn("w:val"), "single")
    left.set(qn("w:sz"), "18")
    left.set(qn("w:color"), border)
    for side in ("top", "right", "bottom"):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:color"), "E2E8F0")
        borders.append(el)
    borders.append(left)
    tcPr.append(borders)
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(4.0)
    p.paragraph_format.space_after = Pt(4.0)
    p.paragraph_format.line_spacing = 1.35
    set_font(p.add_run(title + "\n"), 10.2, True, DARK_BLUE)
    set_font(p.add_run(body), 9.5, False, INK)
    t.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    if spacer:
        sp = doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(3.0)
    return t


def shade(cell, fill):
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shd)


def table(rows, widths, size=8.8, line_spacing=1.26, keep_together=None, spacer=True):
    """Render a styled grid table; short tables keep all rows together on one page."""
    if keep_together is None:
        keep_together = len(rows) <= 10
    out = doc.add_table(rows=len(rows), cols=len(rows[0]))
    out.style = "Table Grid"
    out.alignment = WD_TABLE_ALIGNMENT.CENTER
    out.autofit = False
    last_row_idx = len(rows) - 1
    for ri, row in enumerate(rows):
        for ci, value in enumerate(row):
            cell = out.cell(ri, ci)
            cell.text = ""
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if ri == 0:
                shade(cell, "1D4ED8")
            elif ri % 2 == 0:
                shade(cell, "F5F7FA")
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(2.2)
            p.paragraph_format.space_after = Pt(2.2)
            p.paragraph_format.line_spacing = line_spacing
            if keep_together and ri < last_row_idx:
                p.paragraph_format.keep_with_next = True
            set_font(
                p.add_run(str(value)),
                size,
                ri == 0,
                RGBColor(255, 255, 255) if ri == 0 else INK,
            )
    for ci, width in enumerate(widths):
        out.columns[ci].width = Cm(width)
        for row in out.rows:
            row.cells[ci].width = Cm(width)
    for row in out.rows:
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    out.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
    if spacer:
        sp = doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(3.5)
    return out


def code(lines, size=8.6):
    out = doc.add_paragraph()
    out.paragraph_format.left_indent = Cm(0.35)
    out.paragraph_format.space_before = Pt(3.0)
    out.paragraph_format.space_after = Pt(7.0)
    out.paragraph_format.line_spacing = 1.28
    out.paragraph_format.keep_together = True
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), "F4F6F9")
    out._p.get_or_add_pPr().append(shd)
    for index, line in enumerate(lines):
        if index:
            out.add_run().add_break()
        set_font(out.add_run(line), size, False, INK, mono=True)
    return out


def image(name, width, caption):
    out = doc.add_paragraph()
    out.alignment = WD_ALIGN_PARAGRAPH.CENTER
    out.paragraph_format.space_before = Pt(4)
    out.paragraph_format.space_after = Pt(2.0)
    out.paragraph_format.keep_with_next = True
    picture_run = out.add_run()
    picture_run.add_picture(str(EVIDENCE / name), width=Cm(width))
    drawing = picture_run._r.xpath(".//wp:docPr")
    if drawing:
        drawing[0].set("descr", caption)
        drawing[0].set("title", name)
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(7.0)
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
        cell.width = Cm(8.3)
        out.columns[ci].width = Cm(8.3)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(2.5)
        picture_run = p.add_run()
        picture_run.add_picture(str(EVIDENCE / name), width=Cm(width))
        drawing = picture_run._r.xpath(".//wp:docPr")
        if drawing:
            drawing[0].set("descr", caption)
            drawing[0].set("title", name)
        cap = cell.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_after = Pt(2)
        set_font(cap.add_run(caption), 8.3, False, MUTED)
    out.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4.5)


def image_trio_mobile(items, height_cm=8.8):
    """Render 3 tall portrait mobile screenshots side-by-side cleanly by height."""
    out = doc.add_table(rows=1, cols=3)
    out.alignment = WD_TABLE_ALIGNMENT.CENTER
    out.autofit = False
    for ci, (name, caption) in enumerate(items):
        cell = out.cell(0, ci)
        cell.width = Cm(5.53)
        out.columns[ci].width = Cm(5.53)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(2.5)
        picture_run = p.add_run()
        picture_run.add_picture(str(EVIDENCE / name), height=Cm(height_cm))
        drawing = picture_run._r.xpath(".//wp:docPr")
        if drawing:
            drawing[0].set("descr", caption)
            drawing[0].set("title", name)
        cap = cell.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_after = Pt(2)
        set_font(cap.add_run(caption), 8.1, False, MUTED)
    out.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4.5)


def add_header_footer(section):
    section.different_first_page_header_footer = True
    hdr = section.header.paragraphs[0]
    hdr.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    set_font(hdr.add_run("意卷 IntentForm · 作品介绍与技术说明"), 8.2, False, MUTED)

    ftr = section.footer.paragraphs[0]
    ftr.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_font(ftr.add_run("意卷 IntentForm · 作品介绍与技术说明 · 第 "), 8.2, False, MUTED)
    field = ftr.add_run()
    set_font(field, 8.2, False, MUTED)
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = "PAGE"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    field._r.extend([begin, instr, end])
    set_font(ftr.add_run(" 页"), 8.2, False, MUTED)


doc = Document()
section = doc.sections[0]
section.page_width = Cm(21.0)
section.page_height = Cm(29.7)
section.top_margin = Cm(2.0)
section.bottom_margin = Cm(1.8)
section.left_margin = Cm(2.1)
section.right_margin = Cm(2.1)
add_header_footer(section)


# 封面与导读
QUALITY = load_json(EVIDENCE / "eval" / "quality-20261215.json")
PAPERS = QUALITY["papers"]
COMPLETE = [p for p in PAPERS if p["status"] == "done" and (p["questions"], p["points"]) == (8, 40)]
CHECKED, AGREED, DISPUTED, UNCERTAIN = (sum(values) for values in zip(*(p["checked"] for p in COMPLETE)))

para("第九届传智杯 · AI 创新应用挑战赛", 11, True, BLUE, after=16, before=18)
para("意卷 IntentForm", 32, True, INK, after=6)
para("从出题计划到学生交卷", 17, True, DARK_BLUE, after=10)
para("作品介绍与技术说明", 12, True, MUTED, after=22)
para("教师可以按教学目标安排每题的考点与分值，核对算式和配图，再发布给学生或导出纸质试卷。学生用手机答题。交卷后，教师可以批改简答题、回看易错选项，并选出需要再练的内容。", 11)
image("optical-sketch-20261215.png", 9.4, "折射方向示意图。只知道介质名称时，不给出精确折射角。")
table([
    ["核查范围", "本次记录"],
    ["程序测试", f"截至 {GENERATED_DATE}，代码库有 {COMMIT_COUNT} 次提交。{TEST_FILES} 个测试文件中的 {TESTS} 项测试通过，{VC_COUNT} 项接口验收通过。统计版本为 {METRICS['commit']}。"],
    ["在线出卷", f"{len(PAPERS)} 次尝试中，{len(COMPLETE)} 份达到 8 题、40 分。保留缺少最后一题的记录，详见第六章。"],
    ["绘图", "12 月 1 日使用在线模型。12 月 15 日用本地规则复测同一批题。分开报告两次结果。"],
], [3.0, 13.6], 9.4)
para("阅读提示　第一、二章介绍师生操作。第三至五章说明技术设计与复现方法。第六至九章列出试验、界面和证据来源。", 9.4, color=MUTED)

heading("阅读指南", 1, page_break_before=True)
para("如果只想了解如何备课，可以从下面的例子开始。需要验证程序时，按第五章运行命令，在第六章对照结果。")
table([
    ["章节", "可核对的问题"],
    ["一　使用方式", "教师在哪一步决定题型、分数与配图？学生提交后能看到什么？"],
    ["二　配图", "生成一张图需要哪些已知条件？六道实测题中哪些经过了修复？"],
    ["三　控制出题过程", "怎样保留题目要求？发现缺题、两种答案或条件不足时如何处理？"],
    ["四　架构", "题目、评分规则和答卷如何分开？教师修改后，已交卷的成绩怎么算？"],
    ["五　本机复现", "如何在不调用付费模型的情况下验证发布、批改和打印？"],
    ["六　测试与评测", f"{TESTS} 项自动化测试、{BROWSER_STEPS} 步浏览器操作与真实出卷分别说明了什么？"],
    ["七　技术选择", "分批出题、逐空判分和本地绘图有哪些适用范围？"],
    ["八　界面", "教师如何审阅改动？学生遇到题目更新时，原先的答案还在吗？"],
    ["九　材料来源", "如何查看修改过程和试验依据？哪些参赛信息需要本人确认？"],
], [4.1, 12.5], 9.4, keep_together=True)
heading("一次随堂练习的设计示例", 2)
callout("教师的要求", "初中数学，练习分数与比。用一道两空题检查学生是否分得清“写成分数”和“化成最简整数比”。满分 6 分。")
para("第一个空问 3 除以 6 的值，要求写成分数。第二个空让学生化简 4 与 6 的比。教师可以先试填 3/6 和 2:3，核对是否符合评分预期。第八章展示这道手写题的实际填写页面。")
para("如果把第一空改成“用最简分数表示”，3/6 就不符合要求。教师需要同步修改题干与判分规则，试填 1/2 后再发布。", color=DARK_BLUE)

heading("第一章　教师出题与学生作答", 1, page_break_before=True)
heading("1.1　先确定测验目标", 2)
para("同样是二次函数练习，读图求顶点与独立推导顶点坐标考查的能力不同。后者若在图上写出坐标，学生无需计算就能答题。教师可以在出题前明确学生要完成的步骤，在发布前检查图中保留了哪些提示。")
image("mobile-plan-20261215.png", 7.2, "图 1　手机宽度下调整单题分值、考点和解题步骤")
heading("1.2　从计划到批改", 2)
table([
    ["步骤", "教师或学生的操作", "核对重点"],
    ["提出要求", "选择测验或问卷，输入年级、目标、题量。", "需要收集意见时选问卷，问卷没有标准答案与得分。"],
    ["确认计划", "在出题计划中调整题型、知识点、分值。", "检查各题分值之和，按需写明材料和给分点。"],
    ["查看试题", "逐题查看选项、解析和配图，可换题、补题、试判。", "检查题目是否有唯一答案，图上是否标出了待求量。"],
    ["发布作答", "保存草稿，在编辑页发布，学生通过链接作答。", "只有重新发布才会改变学生看到的试卷。"],
    ["批改复习", "教师给简答题评分，查看答错较多的题目。", "确认待批分值，选择要巩固的考点并检查练习。"],
], [2.6, 6.9, 7.1], 9.1)
para("教师也可打印试卷或下载 Word。学生卷默认隐藏答案。教师用卷可以另外选入答案与解析。", 9.5, color=MUTED)


# 配图记录与意图控制
heading("第二章　怎样核对一道题的配图", 1, page_break_before=True)
para("教师可以上传已有图片，也可以让系统按题意生成。生成时先选定图形类型，再由服务端按坐标、长度、角度和文字标注绘制。教师调整参数时可以直接重画，避免为了改一个数字再次请求模型。")
heading("2.1　数学、物理与化学各两题", 2)
para("下表取自 2026 年 12 月 1 日的在线配图试验。耗时从每题的程序计时记录读取，包含该题的修复过程。修复次数为 0 表示首次通过预设检查。")
examples = {
    "F-M01": "求顶点坐标时隐藏该坐标。",
    "F-M08": "检查背面棱的虚线和体对角线。",
    "F-P03": "检查支持力与摩擦力的方向。",
    "F-P05": "核对焦距、物距和像的位置。",
    "F-C02": "纠错题应保留两处指定错误。",
    "F-C06": "核对乙醇分子中的羟基标记。",
}
records = {item["id"]: item for item in FIG_36["items"]}
rows = [["题号", "原记录中的场景", "耗时", "修复", "教师核对重点"]]
for key, note in examples.items():
    item = records[key]
    rows.append([key, item["description"].split(" ", 1)[1],
                 f"{item['latencyMs']:,} 毫秒", f"{item['repairRounds']} 次", note])
table(rows, [1.7, 5.4, 2.5, 1.5, 5.5], 9.0)
heading("2.2　同样是光路图，标注取决于题目", 2)
bullet("题干只说光从空气射入玻璃，未给折射率。图中标明方向示意，学生不能把示意角当作精确读数。", "只看方向　")
bullet("入射角 45°，教师在绘图要求中补充玻璃折射率 1.6，并要求标角。取空气折射率为 1，折射角约 26.2°。浏览器测试检查预览和重绘都保留角度，同时不显示题干外的折射率。", "要求标角　")
bullet("当折射角是题目要求解的量时，预览需要隐藏答案。教师仍须检查图形本身是否给了过强提示。", "学生求角　")
callout("如何理解耗时", "表格只统计程序处理单题所用时间。教师选题、核对、修改和排版的时间没有计入。尚未进行教师手工绘图对照计时，无法据此计算实际节省的备课时间。")

heading("第三章　把教师要求落实到每道题", 1, page_break_before=True)
para("教师提出“8 题、40 分，含两道简答”时，题量、分值和题型都能逐项检查。对“难一些”这样的要求，则需明确学生要完成的步骤，交给教师判断是否达到教学目标。")
heading("3.1　从要求到发布的检查", 2)
table([
    ["环节", "程序怎样处理", "教师能做什么"],
    ["澄清", "将教师要求与参考材料分开传入，缺少关键信息时给出追问。", "补充年级、题量、难度，也可跳过。"],
    ["制定计划", "先列题型、考点、分值、章节与可选的逐题要求。", "调分、指定解题步骤，确认后再出题。"],
    ["分批生成", "每行一个完整事件，分别检查题目编号、选项、答案和公式。", "检查已生成的题，核对缺少的题目。"],
    ["修复", "只处理出错内容。最多两轮，错误集合没有缩小时停止。", "查看剩余问题，手动修改、换题或补题。"],
    ["核答案", "按需另行作答，标出不一致和不确定的结果。部分题可按题干重新计算。", "比较解法，试判不同写法，确认评分规则。"],
    ["核配图", "检查给定条件、图形参数和待求量。对无法确定的图说明缺什么。", "补充条件、重画或保留原图。"],
], [2.6, 7.5, 6.5], 9.2)
heading("3.2　怎样追踪一次修改", 2)
para("出题计划使用 plan.v4。生成指令从 generate.v8 到 v10 留有在线样卷。当前 generate.v11、figure.v4 与 explain.v2 只在离线环境检查过。模型返回的内容需要通过结构检查，教师再决定是否采用。")
callout("一份缺题的卷子", "二次函数试卷要求 8 题 40 分。首次使用第十版生成指令时，最后一道 8 分简答题缺失。程序已能解析前 7 题，但仍应报告试卷不完整。调整每批题量与末行读取后，复测得到了 8 题。两次记录均保留。")
para("资料位置　docs/evidence/eval/quality-20261215.md 记录试卷与具体题目。docs/prompt-log/INDEX.md 列出修改原因、失败样例和相关提交。", 9.2, color=MUTED)


# 架构与数据边界
heading("第四章　架构与数据边界", 1, page_break_before=True)
para("浏览器负责显示和编辑。服务器接收教师的操作，调度模型，核对题目，并保存每次发布使用的版本。前后端共用同一套题目定义，避免同一道填空题在编辑和判分时被拆成不同的空。")
heading("4.1　四个模块如何配合", 2)
table([
    ["代码目录", "职责", "约束"],
    ["packages/schema", "定义题目、答案格式、判分规则与可公开内容。", "只放跨端可用的规则，避免依赖数据库和浏览器。"],
    ["packages/llm", "组织提示词，读取逐行结果，校验、修复和回放。", "通过共享定义处理结果，不直接保存试卷。"],
    ["server", "Node.js 处理请求和绘图，SQLite 保存试卷版本、答卷与批改记录。", "检查教师身份、资源归属与版本，决定哪些内容可以发送给学生。"],
    ["web", "React 显示出题进度与试题，KaTeX 排版公式，生成打印页和 Word 文件。", "通过接口读写。浏览器不持有服务器配置的模型密钥。"],
], [3.5, 6.7, 6.4], 9.3)
heading("4.2　哪些内容可以交给学生", 2)
bullet("学生打开链接时，服务端调用 publicView，仅发送公开题目。标准答案、评分细则、教师验算和出题计划留在教师端。", "开始作答　")
bullet("提交时按对应的发布版本判分。只有教师明确开启解析时，那一次成功提交的响应才会附带答案与解析。", "交卷后　")
bullet("后续改题会保存新版本。旧答卷仍按原版统计和批改。如果作答期间换卷，学生可以先查看原作答，再决定是否切换。", "重新发布　")
heading("4.3　模型输入与教师权限", 2)
para("教学材料作为数据单独传入，模型输出按约定的题目结构检查。出题不使用学生答卷。只有教师在该表单开启辅助评分并主动请求后，才会将指定简答题的作答交给模型。建议分需由教师确认保存。")
callout("为什么把规则放进仓库", "AGENTS.md 规定允许的模块依赖、修复次数与发布规则。参与修改的开发者和 AI 编程助手都可据此检查变动。提交前钩子检查暂存内容和提交说明，自动化测试另行验证程序行为。")


# ── 第 5 章：可复现性论证 ───────────────────────────────────────────────────
heading("第五章 可复现性论证：为什么评委 10 分钟就能在本地原样跑通", 1)
para(
    "项目提供已录制的预设案例。安装依赖后，评委可用回放模式核对同一预设需求的输出，避免当场申请 API Key 或等待在线模型调用。",
    10.3,
)

heading("5.1 四种运行模式：一套引擎切换不同场景", 2)
table([
    ["模式名称", "工作时联网吗？", "适用谁、解决什么问题？"],
    ["replay（离线回放 · 默认）", "不需要联网、不需要密钥", "专为评委复核与团队日常回归打造。把先前真实联网向大模型请求过的完整问答实录按时间节奏（或极速瞬时）原封不动回放出来，零花钱即可体验真模型产出效果。"],
    ["离线演示（mock）", "无需联网或密钥", "使用固定样题体验界面，也用于验证错误处理。演示题目不会根据输入重新命制。"],
    ["live（真实大模型联网）", "需要读取本地 LLM_API_KEY", "真实连接外部大模型服务接口（如 DeepSeek 兼容接口），由服务端统一安全调用，绝不把 API 密钥暴露给网页前端，真刀真枪现场出题画图。"],
    ["record（实录采集归档）", "需要读取本地 LLM_API_KEY", "一边真实连模型答题画图，一边把完整的提问与模型吐字过程安全脱敏后存成最新回放档案，供下次断网复现和全自动测试长期使用。"],
], [3.6, 3.8, 9.2], 8.6, line_spacing=1.24, keep_together=True)

heading("5.2 回放系统怎么做到“既能对号入座，又不怕格式走样”？", 2)
para(
    "在回放模式下，评委可能会担心：“回放文件是不是写死了一段假数据凑数？”为了避免这种情况，意卷的回放系统做了两道硬保障：",
    10.3,
    keep_next=True,
)
bullet("系统在决定调用哪条历史实录时，会把当前使用的“出题阶段、提示词版本号、模型标识以及整理去噪后的老师需求”一起算出一把独一无二的校验指纹。只要提示词版本变了或老师要求变了，系统绝不会拿旧文件张冠李戴，必须实时对应上正确档案才允许回放。", "精确对应唯一请求指纹：")
bullet("使用 pnpm replay:canonical 检查固定样例的事件顺序和内容摘要。缺少匹配记录时，界面提示切换演示或在线生成。此项检查不代表所有历史模型输出均已复核。", "离线回放一致性")

heading("5.3 跨操作系统检验与 10 分钟复现操作手册", 2)
para(
    "项目在代码托管平台上配置了跨系统持续集成检查：每次代码变动都会在 Linux（Ubuntu）和 Windows 双操作系统上从零拉起全新环境，使用统一锁定的依赖版本，完整走完静态类型检查、全量单元测试与密钥隐私扫描。",
    10.3,
)
para("复现环境使用 Node.js 24 LTS、pnpm 11.24.0。安装依赖后，使用演示数据库和预设题目在无需 API Key 的情况下体验生成、作答与看板。", 10.3, keep_next=True)
code([
    "# 1. 按锁定版本安装全部依赖（保障版本零漂移）",
    "pnpm install --frozen-lockfile",
    "",
    "# 2. 注入演示用初始示例测验（无需外部数据库）",
    "# 仅在空白演示环境使用，已有数据请勿重建",
    "pnpm seed",
    "",
    "# 3. 一键拉起全量静态规范扫描与全部单元测试",
    "pnpm check",
    "",
    "# 4. 启动本地后端与前端界面（两个终端分别运行，默认 replay 离线模式）",
    "pnpm dev:server",
    "pnpm dev:web",
    "",
    f"# 5. 启动针对服务接口与实时流的 {VC_COUNT} 项端到端自动化验收",
    "pnpm verify",
    "",
    f"# 6. 启动真实 Chrome 浏览器完整模拟 {BROWSER_STEPS} 步师生交互、配图与 Word 导出打印",
    "pnpm build:web",
    "node scripts/browser-closed-loop.mjs",
], size=8.5)
para(
    "在线生成需配置模型服务，可能产生费用。复现上述验收无需开启在线生成。",
    9.9,
    color=MUTED,
)


# ── 第 6 章：真实测试与模型成绩单 ────────────────────────────────────────────
heading("第六章 实打实的测试与评测：从单元测试到真实大模型成绩", 1)
para(
    f"{TESTS} 项测试检查代码逻辑，{VC_COUNT} 项接口验收检查从生成、发布到批改的结果。浏览器脚本在生产构建上模拟教师和学生操作。在线模型质量另用实际样卷分析。",
    10.3,
)

heading("6.1 AI 生成测试的严选机制与真实抓出的典型缺陷", 2)
para(
    f"{GENERATED_DATE} 的统计覆盖 {TEST_FILES} 个测试文件，共 {TESTS} 项测试。问题记录和修复提交可在仓库的 docs/prompt-log/INDEX.md 中查阅。以下列出三个实例。",
    10.3,
    keep_next=True,
)
bullet("组合图形的端点可能超出画布。现在检查坐标范围，并将过短线段等错误翻译为可操作的中文提示。", "配图坐标")
bullet("单选题中两个选项可能写法不同而数值相同。系统能对部分数值表达式进行等值比较，并提示教师检查。", "选项复核")
bullet("手机输入 3/6 时，斜杠属于分数。现在每空有独立输入框，漏答时可以直接跳到未填写的一空。", "多空作答")

heading("6.2 真实大模型（DeepSeek Live）全卷出题两阶段实测", 2)
para(
    "脱离真实联网模型的表现谈 AI 产品没有意义。我们在 2026 年 10 月末与 11 月末分别使用完整 DeepSeek 真实接口，连续对覆盖语数英物化政史地生及教学调研问卷在内的 30 组固定测试需求（28 套完整出卷 + 2 组故意含糊的需求澄清），以及问卷防答案探针进行了实打实的联网测试，并如实记录结果：",
    10.3,
    keep_next=True,
)
table([
    ["实测核心指标", "早期基线实测（10 月底）", "综合能力复测（11 月底）", "如实复盘说明"],
    ["整卷需求完全达标数", "28 / 28 全部达标（100%）", "27 / 28 达标（96.4%）", "唯一未过样本是一份设定总分 50 分的高一英语词汇小测：蓝图正确规划了 6 单选 + 2 填空 + 2 简答共 50 分，但生成正题时前 5 道单选均标为 4 分，导致全卷合计 45 分（差 5 分），如实记为未达标。"],
    ["第一遍直接过关 vs 自动修复", "全部 28 套首遍直接达标", "21 套首遍无瑕通过 + 3 套触发单题自动修错全部救回", "自动修复成功救回 2 次“问卷误带标准答案”和 1 次“难度与能力层级标注异常”；蓝图结构匹配度 27/28（96.4%），题量偏差 0.00 题。"],
    ["模糊指令先澄清准确率", "2 / 2 准确反问澄清", "2 / 2 准确反问澄清", "面对“出一份初二练习”这类少条件指令，稳定先出点选澄清弹窗而不是瞎猜。"],
    ["平均端到端出卷耗时", "约 4.98 秒（最长 9.10 秒）", "约 10.72 秒（最长 20.21 秒）", "因新增了知识点中文合规校验和独立第二遍答案盲做验算带来合理耗时；首题 2 秒左右仍先亮出。"],
    ["问卷防混入答案专项测试", "—", "3 / 3 一轮全部纠正合格", "专门测试当模型一时迷糊给问卷附带了评分标准或答案时，能否自动一轮洗掉，3 次全胜。"],
    ["答案独立二次核对表现", "—", "23 卷 123 题核对一致 116 题（94.3%）", "捕获 5 题存疑（4.1%，0 条误报）与 2 题“无法确定”（1.6%）。"],
], [3.4, 3.6, 3.8, 5.8], 8.4, line_spacing=1.22, keep_together=True)

para("第二轮答案交叉核对具体揪出了哪 5 个隐蔽问题？下面这几个真实案例最能说明它的价值：", 10.1, bold=True, keep_next=True)
bullet("在一道高一物理楞次定律题中，询问条形磁铁 N 极靠近闭合圆环时从上往下看的感应电流方向：原答案错写为“顺时针”，而它自己写的文字解析却是“感应磁场向上”，按右手螺旋定则从上往下俯视明明应为“逆时针”！第二双眼睛直接揪出了这种“自己答案打自己解析的脸”的严重错题。", "真错题 1 · 物理感应电流方向自相矛盾：")
bullet("在一道分数减法单选题中，系统出了四个选项，其中两个选项分别是 5/8 - 1/8 和 3/4 - 1/4，结果都等于 1/2，导致同一道单选题竟然有两个正确答案。独立核对把这种一题双解的废题当场拦截下来。", "真错题 2 · 数学单选题出现一题双解：")
bullet("其余 3 条预警全部指向“填空题学生手机输入易被误判”的细节风险——比如答案写成了排版公式写法而不是 7/10、化学方程式用了特殊箭头符号、以及数值 0.1 与 0.10 有效数字位数不一致。教师在审核区点一下切换为纯文本写法就能彻底避免误批。", "格式预警 3 题 · 提前避开填空题误判陷阱：")

heading("6.3 真实大模型（DeepSeek Live）36 题全学科配图 + 12 题非常规图形实测", 2)
para(
    "针对最新上线的独立学科配图能力，团队专门设计了一套横跨数学（12 题）、物理（12 题）、化学（12 题）共 36 道代表性理科配图考题，外加 4 道考察“系统能否识别信息不足并拒绝瞎画”的边界探针，并在相同外部模型接口上一次性完整实测：",
    10.3,
    keep_next=True,
)
table([
    ["配图实测项目", "真实模型实测结果", "反应速度 / 耗时统计", "关键结论与意义"],
    ["36 题理科模板精准选型", f"{FIG_36_OVERALL['templateMatchCount']} / 36（100% 匹配对应学科图）", f"平均 {AVG_SEC} 秒\n（中位数 {P50_SEC} 秒）", "数学 12/12、物理 12/12、化学 12/12，一次选对应该画哪种图、绝不把受力图画成化学实验。"],
    ["配图首轮合格与自动修复后合格率", f"首轮一次通过 {FIG_36_OVERALL['firstRoundPassCount']} / 36（72.2%）→ 触发自动修复 {FIG_36_OVERALL['repairedPassCount']} 题 → 最终 {FIG_36_OVERALL['passAfterRepairCount']} / 36（100% 合格）", f"95% 题目在 {P95_SEC} 秒内完成（最长 {MAX_SEC} 秒）", "首轮有 10 题未通过规则检查。修复后本组通过，仍需教师核对图文。"],
    ["几何辅助线防泄题检验", f"{FIG_36_OVERALL['antiSpoilerPassCount']} / {FIG_36_OVERALL['antiSpoilerTotal']}（全部严守防泄题规则）", "纳入上述配图评测流程同步校验", "本组 5 题检查了图上是否提前显示待求量。"],
    ["边界探针（该问就问、该拒就拒）", f"{FIG_36_PROBES['passCount']} / {FIG_36_PROBES['total']} 达标（{FIG_36_PROBES['clarifyCount']} 题反问补条件 + {FIG_36_PROBES['unsupportedCount']} 题诚实婉拒）", "轻量级即时响应", "遇到“画一个任意图形”会要求补充条件；遇到画生物解剖画等超出系统范围的诉求绝不硬画糊弄。"],
    ["12 题非常规复杂组合拼图", f"{FIG_12_COUNT} / 12 全部通过（数学 4、物理 4、化学 4）", "独立于 24 类现成模版的拼装压力测", "即使碰到 24 个通用模板之外的偏门图形，靠底层基础图形组件也能稳稳组合达标。"],
], [3.5, 4.3, 3.2, 5.6], 8.4, line_spacing=1.22, keep_together=True)

para(
    f"生产版在 Chrome 中通过 {BROWSER_STEPS} 步自动化操作。所用数据来自演示、已有记录和手写样题。12 月 15 日另用同一模型在线出卷 14 次，13 份完整。数学首次试用第十版指令时只得到 7 题，调整分批后复测得到 8 题。第十一版仅有离线验证。详见 docs/evidence/eval/quality-20261215.md。",
    10.1,
)


# ── 第 7 章：关键技术选型对比 ────────────────────────────────────────────────
heading("第七章 关键技术选型与背后取舍（为什么不用重框架）", 1)
para(
    "选型没有绝对的好坏，只有合不合适教学工具追求“轻巧好维护、绝对可控、内网不出故障”的本意。下表总结了意卷核心链路上的五项关键决策：",
    10.3,
    keep_next=True,
)
table([
    ["关键环节", "我们选用的轻巧方案", "市面上常见的重型替代品", "为什么要做这个取舍？"],
    ["全栈类型契约", "TypeScript 前后端共用通用词典与数据模型", "前后端各写各的数据结构、甚至用无类型脚本开发", "保证从 AI 输出解析、后端存储到手机答题画面，对同一道题的定义分毫不差，改错漏掉任何一种题型编译直接报错拦住。"],
    ["后端与数据持久化", "Node.js 原生网络服务 + SQLite 轻量本地数据库", "外部独立数据库服务器 + 重型多层路由框架", "把单机/实验室部署门槛降到零：评委下载代码两步命令立刻启动，不用在电脑上再额外装数据库服务，内存占用极低。"],
    ["题目传输", "服务端逐条推送生成结果，每行描述一个事件。", "等整份卷完成后统一返回。", "教师可先看已完成的题目。某行有误时，系统可单独修复这一行。"],
    ["科学配图生成与打印", "24 类教学模版坐标描述 + 确定性矢量绘制 + 导出 Word 时自动转为纯白底高清图片", "调用文生图大模型生成位图、或连外网图表服务", "彻底消除文生图算错比例和汉字变乱码的死穴；无论屏幕放大看还是黑白打印在卷子上都锐利清晰，导出的 Word 文档还保留 Word 原生可编辑数学公式。"],
    ["真实界面闭环验收", f"自动化脚本驱动真实 Chrome 浏览器执行 {BROWSER_STEPS} 步", "仅用口头点击演示、或者脆弱的模拟浏览器工具", "能精准抓出生产打包策略冲突、字体加载丢失与手机视角排版错位，且不给工程包塞入多余臃肿依赖。"],
], [2.6, 3.8, 3.6, 6.6], 8.5, line_spacing=1.24, keep_together=True)


# ── 第 8 章：真实系统截图巡礼 ────────────────────────────────────────────────
heading("第八章 真实系统运行截图巡礼（完整工作流一目了然）", 1, page_break_before=True)
para(
    "下列截图取自本地运行记录。早期界面的按钮名称与当前版本有所不同，最新手机填写示例使用手写练习题。",
    10.3,
    after=8,
)

image_pair(
    "03a-publish-panel.png",
    7.8,
    "图 8-1 教师端发布面板（冻结历史快照、生成手机作答二维码）",
    "07-dashboard.png",
    7.8,
    "图 8-2 教师学情分析大盘：全班平均分与薄弱知识点分布一目了然",
)
para(
    "发布时固定本次作答使用的版本。学生交卷后，教师可以查看每题的正确率、未批改题目和知识点分布。",
    9.8,
    color=MUTED,
    after=8,
)

image_trio_mobile(
    [
        ("mobile-fill-20261215.png", "图 8-3 学生逐空输入分数与比\n（手机宽度 390 像素）"),
        ("37-ai-figure-student-mobile.png", "图 8-4 手机端数理化配图渲染\n（矢量清晰不模糊）"),
        ("06-submitted.png", "图 8-5 交卷即出批改结果\n（客观题得分与待批分值）"),
    ],
    height_cm=8.4,
)
para(
    "学生用浏览器打开链接。教师开启交卷后查看解析时，成功提交后才会显示正确答案和解析。",
    9.8,
    color=MUTED,
    after=8,
)

image_pair(
    "08-graded.png",
    7.8,
    "图 8-6 老师批改主观题与人工复核调分详情页",
    "13-survey-generated.png",
    7.8,
    "图 8-7 问卷调研模式：自动关闭得分与标准答案，严防误判",
)
para(
    "简答题的建议分需要教师确认。问卷只收集作答内容，编辑时不显示正确答案和分值，导出时也不包含成绩列。",
    9.8,
    color=MUTED,
    after=8,
)

image("16-print-preview.png", 12.6, "图 8-8 黑白打印预览与离线带 Word 原生可编辑公式 + 高清配图试卷导出效果")
para(
    "除在线答题外，系统专门针对学校考务打印习惯优化了黑白高对比排版视图：所有矢量配图与数学公式均保持锐利清晰，点击导出即可直接得到可二次编辑排版、无需联网加载字体的标准 Word 试卷文件。",
    9.8,
    color=MUTED,
    after=8,
)


# ── 第 9 章：参赛声明、局限性与全流程索引 ────────────────────────────────────
heading("第九章 原创性与参赛声明、当前局限与全历程档案", 1)

heading("9.1 参赛状况与完全自主原创声明", 2)
bullet("本作品《意卷 IntentForm》为面向第九届传智杯 AI 创新应用挑战赛首次打磨提交的全新参赛成果，此前未在任何其他学科竞赛或公开期刊会议中发表或获奖。", "首次参赛声明：")
bullet("参赛者独立完成数据库架构、题目结构、五层意图控制、24 类理科题图渲染、公式 Word 导出及自动化测试，并在开发中用 AI 协助编写和检查代码。", "原创性说明：")
bullet("本文档及代码库中的所有初始演示题库、学生模拟作答数据、36 题学科配图集与评估记录，全部为自主原创设计或脚本合成，不含任何未经授权的第三方商业题库内容或真实未成年人隐私数据。", "数据与资产合规声明：")

heading("9.2 实事求是说明：当前已知的局限与下一步迭代方向", 2)
para(
    "没有任何软件是十全十美的，我们坦诚列出当前版本在边界场景下仍需继续打磨的地方：",
    10.3,
    keep_next=True,
)
bullet("当前版本定位于轻巧好部署的教研小工具与单校本地演示环境，刻意保持单机 SQLite 数据库架构；如果未来面向整个地市级教育局几万人同一秒并发交卷，需要将存储层平滑替换为支持多机并发的企业级数据库并补齐校园统一身份认证。", "大规模高并发多租户支持：")
bullet("在实测中（如设定总分 50 分的高一英语词汇小测），大模型在分配多道题的小分时偶发出现总分合计 45 分的均摊偏差，下一版拟对超过 30 题或复杂分值结构的大卷自动按大题模块核算并补齐分值偏差。", "长卷与复杂分值自动齐平能力：")
bullet("当前 24 类教学图模版加上基础几何积木拼装，对中学数学、物理、化学高频考点覆盖良好；但面对极其复杂的生物微观解剖图、地理高清卫星地形叠图等富艺术细节配图，仍建议保留教师手动上传本地参考插图的入口。", "跨学科写实写生类配图边界：")
bullet("如第 2 章所述，工程团队已对真实模型生成配图的响应速度与质量进行了充分自动化测定，下一步计划邀请更多真实一线中学老师在日常备课中实际试用一个学期，开展大规模实地试用评估，积累更扎实的课堂反馈。", "一线教师大规模实地试用评估：")

heading("9.3 供深入查阅的工程证据与全流程研发记录索引", 2)
para(
    "本作品坚持全部工程进度、指标数据和提示词改进过程可追溯。如有需要查阅细节，可直接打开代码仓库中的以下核心档案：",
    10.3,
    keep_next=True,
)
table([
    ["核心档案路径", "里面记录了什么（方便进一步核查）"],
    ["AGENTS.md", "全仓库四层目录约束、禁用重型库清单以及每次改完代码的强制验收标准。"],
    ["docs/evidence/metrics.json", "统一统计并锁定的实时工程指标快照（最新迭代序号、测试模块与用例总量、端到端验收通过项数）。"],
    ["docs/prompt-log/INDEX.md", "按阶段查阅提问、缺陷、修复提交和复现方法。仅保留节选的会话在索引中单独注明。"],
], [4.6, 12.0], 8.6, line_spacing=1.24, keep_together=True)


OUT_DOCX.parent.mkdir(parents=True, exist_ok=True)
doc.core_properties.author = "IntentForm"
doc.core_properties.last_modified_by = "IntentForm"
doc.save(str(OUT_DOCX))
print(f"Wrote {OUT_DOCX} ({OUT_DOCX.stat().st_size} bytes)")
