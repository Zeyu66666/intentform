"""Build the IntentForm product introduction and technical documentation (natural plain-language edition)."""

import json
import tempfile
from pathlib import Path
from PIL import Image, ImageOps

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "docs" / "evidence"
FIGS_NEW = ROOT / "docs" / "deliverables" / "figures_20261225"
FRAMED_DIR = Path(tempfile.gettempdir()) / "intentform_doc_framed_cache"
FRAMED_DIR.mkdir(parents=True, exist_ok=True)

METRICS_PATH = EVIDENCE / "metrics.json"
FIG_LIVE_36_PATH = EVIDENCE / "figure" / "g4-live-36-eval-2026-12-01.json"
FIG_LONGTAIL_12_PATH = EVIDENCE / "figure" / "g3-longtail-eval-2026-11-27.json"
OUT_DOCX = ROOT / "docs" / "deliverables" / "作品介绍-意卷IntentForm.docx"

INK = RGBColor(0x1E, 0x29, 0x3B)
MUTED = RGBColor(0x5B, 0x67, 0x7A)
BLUE = RGBColor(0x1D, 0x4E, 0xD8)
DARK_BLUE = RGBColor(0x0F, 0x29, 0x4A)
TEAL = RGBColor(0x0F, 0x76, 0x6E)
CJK = "Microsoft YaHei"
LATIN = "Segoe UI"
MONO = "Consolas"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


METRICS = load_json(METRICS_PATH)
for req_key in ("generatedAt", "commit", "commitCount", "testFiles", "tests", "vcCount", "browserSteps"):
    if req_key not in METRICS:
        raise KeyError(f"metrics.json missing required field: {req_key}")

TEST_FILES = int(METRICS["testFiles"])
TESTS = int(METRICS["tests"])
VC_COUNT = int(METRICS["vcCount"])
COMMIT_COUNT = int(METRICS["commitCount"])
GENERATED_DATE = str(METRICS["generatedAt"])[:10]
BROWSER_STEPS = int(METRICS["browserSteps"])

FIG_36 = load_json(FIG_LIVE_36_PATH)
FIG_36_OVERALL = FIG_36["summary"]["overall"]
FIG_36_PROBES = FIG_36["clarifyProbes"]["summary"]
FIG_LATENCY = FIG_36_OVERALL["latencyMs"]
AVG_SEC = f"{FIG_LATENCY['avg'] / 1000:.2f}"
P50_SEC = f"{FIG_LATENCY['p50'] / 1000:.2f}"

FIG_12 = load_json(FIG_LONGTAIL_12_PATH)
FIG_12_COUNT = int(FIG_12["passedTotal"])

QUALITY = load_json(EVIDENCE / "eval" / "quality-20261215.json")
PAPERS = QUALITY["papers"]
COMPLETE = [p for p in PAPERS if p["status"] == "done" and (p["questions"], p["points"]) == (8, 40)]
CHECKED, AGREED, DISPUTED, UNCERTAIN = (sum(values) for values in zip(*(p["checked"] for p in COMPLETE)))
OFFLINE = load_json(EVIDENCE / "figure" / "offline-20261215.json")


def framed_image_path(src: Path, border_px: int = 3) -> Path:
    """Add a subtle light-slate border around screenshots so light UI cards stand out cleanly on A4 paper."""
    dst = FRAMED_DIR / src.name
    im = Image.open(src).convert("RGB")
    framed = ImageOps.expand(im, border=border_px, fill=(203, 213, 225))
    framed.save(dst, format="PNG", optimize=True)
    return dst


def set_font(run, size=10.0, bold=False, color=INK, mono=False):
    run.font.name = MONO if mono else LATIN
    run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), CJK)
    run.font.size = Pt(size)
    run.bold = bold
    run.font.color.rgb = color


def para(
    text="",
    size=10.0,
    bold=False,
    color=INK,
    after=5.0,
    before=0.0,
    align=None,
    line_spacing=1.35,
    keep_next=False,
    keep_together=False,
):
    out = doc.add_paragraph()
    out.paragraph_format.space_before = Pt(before)
    out.paragraph_format.space_after = Pt(after)
    out.paragraph_format.line_spacing = line_spacing
    out.paragraph_format.keep_with_next = keep_next
    out.paragraph_format.keep_together = keep_together
    out.paragraph_format.widow_control = True
    if align is not None:
        out.alignment = align
    set_font(out.add_run(text), size, bold, color)
    return out


def heading(text, level=1, page_break_before=False):
    out = doc.add_paragraph()
    out.style = f"Heading {level}"
    out.paragraph_format.page_break_before = page_break_before
    out.paragraph_format.space_before = Pt(13.5 if level == 1 else (8.5 if level == 2 else 6.0))
    out.paragraph_format.space_after = Pt(4.5 if level == 1 else 3.0)
    out.paragraph_format.keep_with_next = True
    size = 14.5 if level == 1 else (11.2 if level == 2 else 10.2)
    color = DARK_BLUE if level == 1 else BLUE
    set_font(out.add_run(text), size, True, color)
    if level == 1:
        pPr = out._p.get_or_add_pPr()
        pBdr = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        bottom.set(qn("w:val"), "single")
        bottom.set(qn("w:sz"), "8")
        bottom.set(qn("w:space"), "3")
        bottom.set(qn("w:color"), "1D4ED8")
        pBdr.append(bottom)
        pPr.append(pBdr)
    return out


def bullet(text, lead=None, size=9.7, after=3.0):
    out = doc.add_paragraph(style="List Bullet")
    out.paragraph_format.space_after = Pt(after)
    out.paragraph_format.line_spacing = 1.32
    out.paragraph_format.widow_control = True
    if lead:
        set_font(out.add_run(lead), size, True, DARK_BLUE)
    set_font(out.add_run(text), size, False, INK)
    return out


def callout(title, body, fill="F1F5FB", border="1D4ED8", spacer=True):
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    cell = t.cell(0, 0)
    cell.width = Cm(17.0)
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
        el.set(qn("w:color"), "DCE4F0")
        borders.append(el)
    borders.append(left)
    tcPr.append(borders)
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(3.5)
    p.paragraph_format.space_after = Pt(3.5)
    p.paragraph_format.line_spacing = 1.33
    set_font(p.add_run(title + "\n"), 9.9, True, DARK_BLUE)
    set_font(p.add_run(body), 9.3, False, INK)
    t.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    if spacer:
        sp = doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after = Pt(2.5)
    return t


def shade(cell, fill):
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shd)


def table(rows, widths, size=8.8, line_spacing=1.22, keep_together=None, spacer=True):
    if keep_together is None:
        total_chars = sum(len(str(c)) for r in rows for c in r)
        keep_together = len(rows) <= 5 and total_chars <= 560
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
                shade(cell, "0F294A")
            elif ri % 2 == 0:
                shade(cell, "F6F8FC")
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(2.0)
            p.paragraph_format.space_after = Pt(2.0)
            p.paragraph_format.line_spacing = line_spacing
            if keep_together and ri < last_row_idx:
                p.paragraph_format.keep_with_next = True
            set_font(
                p.add_run(str(value)),
                size,
                ri == 0 or (ci == 0 and len(rows[0]) <= 3 and len(str(value)) <= 16),
                RGBColor(255, 255, 255) if ri == 0 else (DARK_BLUE if ci == 0 else INK),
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
        sp.paragraph_format.space_after = Pt(2.2)
    return out


def code(lines, size=8.3):
    out = doc.add_paragraph()
    out.paragraph_format.left_indent = Cm(0.30)
    out.paragraph_format.space_before = Pt(2.0)
    out.paragraph_format.space_after = Pt(4.5)
    out.paragraph_format.line_spacing = 1.22
    out.paragraph_format.keep_together = True
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), "F4F6F9")
    out._p.get_or_add_pPr().append(shd)
    for index, line in enumerate(lines):
        if index:
            out.add_run().add_break()
        set_font(out.add_run(line), size, False, INK, mono=True)
    return out


def image(src_path: Path, width: float, caption: str, add_frame: bool = True):
    actual = framed_image_path(src_path) if add_frame else src_path
    out = doc.add_paragraph()
    out.alignment = WD_ALIGN_PARAGRAPH.CENTER
    out.paragraph_format.space_before = Pt(3.0)
    out.paragraph_format.space_after = Pt(1.5)
    out.paragraph_format.keep_with_next = True
    picture_run = out.add_run()
    picture_run.add_picture(str(actual), width=Cm(width))
    drawing = picture_run._r.xpath(".//wp:docPr")
    if drawing:
        drawing[0].set("descr", caption)
        drawing[0].set("title", src_path.name)
    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(5.5)
    set_font(cap.add_run(caption), 8.4, False, MUTED)


def image_pair(left_path: Path, left_w: float, left_cap: str, right_path: Path, right_w: float, right_cap: str, by_height: bool = False):
    out = doc.add_table(rows=1, cols=2)
    out.alignment = WD_TABLE_ALIGNMENT.CENTER
    out.autofit = False
    tblPr = out._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), "none")
        borders.append(el)
    tblPr.append(borders)
    for ci, (pth, dim, caption) in enumerate(((left_path, left_w, left_cap), (right_path, right_w, right_cap))):
        actual = framed_image_path(pth)
        cell = out.cell(0, ci)
        cell.width = Cm(8.5)
        out.columns[ci].width = Cm(8.5)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(2.0)
        picture_run = p.add_run()
        if by_height:
            picture_run.add_picture(str(actual), height=Cm(dim))
        else:
            picture_run.add_picture(str(actual), width=Cm(dim))
        drawing = picture_run._r.xpath(".//wp:docPr")
        if drawing:
            drawing[0].set("descr", caption)
            drawing[0].set("title", pth.name)
        cap = cell.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.space_after = Pt(1.5)
        set_font(cap.add_run(caption), 8.2, False, MUTED)
    out.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(3.0)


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
section.top_margin = Cm(1.75)
section.bottom_margin = Cm(1.65)
section.left_margin = Cm(2.0)
section.right_margin = Cm(2.0)
add_header_footer(section)


# ══════════════════════════════════════════════════════════════════════════════
# 封面（第 1 页）
# ══════════════════════════════════════════════════════════════════════════════
para("第九届传智杯 · AI 创新应用挑战赛", 10.8, True, BLUE, after=6, before=2)
para("意卷 IntentForm", 28, True, DARK_BLUE, after=2)
para("让老师可控、可审、可闭环的智能出卷与课堂测验平台", 14.5, True, TEAL, after=4)
para("作品介绍与技术说明", 10.8, True, MUTED, after=8)

para(
    "老师平时准备一份随堂测验或模拟试卷，真正耗时的往往不是“想题目”，而是出完之后的一连串琐事："
    "核对题型分值、画数理化示意图、防止图上提前泄答、排版打印、手机收卷、批改简答题，以及汇总全班易错点。"
    "意卷把这一整套教学流程串成顺畅闭环：先帮老师列出清晰的出题计划，确认后再实时生成试题与配图，"
    "支持一键试判多种答案写法、发布给学生手机作答，并在交卷后自动算分、辅助批改与定位薄弱考点。",
    9.8,
    after=6,
    line_spacing=1.32,
)

image(
    FIGS_NEW / "02_done_19q_top.png",
    13.2,
    "实机界面：高三数学综合模拟卷（19 题 / 150 分），系统自动核验题数、总分与知识点覆盖全部达标",
)

table(
    [
        ["作品概览", "核心能力与实测情况"],
        [
            "产品定位",
            "面向学科教师的智能出卷与测验工作台：先定出题计划、再逐题实时生成试题与防泄答配图，"
            "一次制作同时支持纸质打印/导出 Word 与手机端测验、批改及薄弱考点补练。",
        ],
        [
            "完整流程实测",
            "已实机走通一套 19 题 / 150 分高三数学模拟卷：导入参考卷并联网检索 8 条结构摘要、自动绘制 5 张数学题图、"
            "重点抽审 4 题、导出含图 Word，并跑通手机交卷与教师看板批改（成绩由 62 分实时更新至 120 分）。",
        ],
        [
            "质量与自动化验证",
            f"截至 {GENERATED_DATE}，代码库有 {COMMIT_COUNT} 次提交。{TEST_FILES} 个测试文件中的 {TESTS} 项测试通过，"
            f"{VC_COUNT} 项接口验收通过，完成 {BROWSER_STEPS} 步浏览器完整操作检查及 48 份存档试卷 260 题回归验收。",
        ],
        [
            "零门槛本地体验",
            "默认内置离线回放模式：无需申请付费模型账号或密钥，按第六章三步命令即可在本机完整体验出题、改题、答题与批改。",
        ],
    ],
    [3.3, 13.7],
    8.5,
    line_spacing=1.18,
    keep_together=True,
    spacer=False,
)


# ══════════════════════════════════════════════════════════════════════════════
# 内容导览与核心亮点（第 2 页）
# ══════════════════════════════════════════════════════════════════════════════
heading("内容导览与核心亮点", 1, page_break_before=True)
para(
    "本文按“产品怎么用 → 亮点与实机界面 → 关键技术 → AI 测试实践 → 本地运行与演进背景”的顺序介绍意卷的设计思路与实际表现：",
    keep_next=True,
)

table(
    [
        ["章节", "主题", "内容速览"],
        ["第一章", "项目简介与使用方式", "一线备课的真实痛点、从一句话出题到讲评的五步完整用法，以及课后学习反馈问卷支持。"],
        ["第二章", "核心亮点解析", "先计划后出题的六道把关、防泄答参数化学科配图、逐空试判与锁版双端贯通。"],
        ["第三章", "实机界面与完整流程展示", "同卷高清实录：压轴题公式解析、填空试判、含图 Word 导出、手机防漏填作答与看板讲评。"],
        ["第四章", "关键技术与安全设计", "分层协作与答案防泄露、课堂并发与防丢防覆盖、逐题实时生成、学科判分与矢量绘图。"],
        ["第五章", "AI 测试实践与质量评测", f"{TESTS} 项自动化测试、{BROWSER_STEPS} 步浏览器操作，“一毫安误判成一兆安”协同修复与多学科评测。"],
        ["第六章", "本地运行与体验方式", "免密钥三步本地启动方法、四种灵活运行模式，以及一键复核自动化测试的命令说明。"],
        ["第七章", "项目背景、演进与补充说明", "既往发表与获奖情况、从零原创基础与版本五大升级对比，以及仓库可查证据索引。"],
    ],
    [2.0, 4.5, 10.5],
    8.6,
    line_spacing=1.18,
    keep_together=True,
)

heading("五大核心产品亮点", 2)
bullet("普通 AI 聊天工具往往直接输出一大段文字，题数分值经常对不上；意卷要求“先定出题计划、再逐题生成”，老师在动笔出题前就能敲定每道题的考点、分值、四档难度与配图开关。", "一、先看计划再出题，告别“开盲盒”：", size=9.5, after=2.4)
bullet("普通 AI 生图容易出现文字扭曲、几何比例失真甚至图上泄答；意卷先理解题意，再由程序按精确坐标和公式绘制矢量题图，自动隐藏待求量，改一个参数即可秒级重画。", "二、参数化矢量题图，精准且防泄答：", size=9.5, after=2.4)
bullet("学生填“-1.0”还是“-1”、写“0.001 A”还是“1 mA”、用普通分数还是最简分数？老师可给每个空设定清晰的判分规则，并在发布前当场输入多种写法“试判”，提前消除判分争议。", "三、逐空试判等价写法，减少判分争议：", size=9.5, after=2.4)
bullet("一套试卷既可一键生成排版整齐的打印版与含图可编辑 Word（分学生卷与教师解析卷），也可锁定版本生成手机答题链接；后续修订草稿不会改坏已交卷学生的历史成绩。", "四、锁版发布，纸笔与手机双端贯通：", size=9.5, after=2.4)
bullet("面向真实课堂，提供全班同时交卷防误拦、超时答题自动续签、多窗口防覆盖保护及免密钥离线回放模式，既保障课堂稳定运行，也让本地体验与复查零门槛。", "五、贴合真实课堂，稳定且零门槛体验：", size=9.5, after=2.4)


# ══════════════════════════════════════════════════════════════════════════════
# 第一章：项目简介与使用方式
# ══════════════════════════════════════════════════════════════════════════════
heading("第一章　项目简介与使用方式", 1, page_break_before=True)
heading("1.1　解决老师备课的“最后一公里”", 2)
para(
    "学科老师准备一次随堂测验或综合模拟考，通常要在好几个工具之间来回倒腾：先在对话式 AI 或题库里找题，再复制到文档里重新调整数学公式和版面，"
    "接着用绘图软件画函数图像或受力示意图，印成纸卷考完收上来后，还要人工逐题批改、手工录表统计，才能看清全班哪个知识点没学透。"
    "很多时候，AI 省下了 5 分钟出题时间，老师却要多花 1 小时去改错、调排版和善后。"
)
para(
    "意卷不是“另一个问答聊天框”，而是一套围绕教学全过程设计的工作台。它让老师始终掌握命题与教学主动权："
    "AI 承担起草试题、规范公式、绘制初图与批改客观题这些繁重事务，老师把精力聚焦在审定考点、把关压轴题思路以及针对全班薄弱点做精准讲评。"
)

heading("1.2　五步使用方式：从一句话出题到精准讲评", 2)
para(
    "以一套 19 题、满分 150 分的高三数学综合模拟卷为例，师生在实际使用中只需五个自然连贯的步骤即可走完闭环：",
    keep_next=True,
)

table(
    [
        ["使用步骤", "老师与学生的操作", "带来的直接便利"],
        [
            "第一步\n提出要求与参考",
            "在首页选择“测验”，用日常语言说明年级、考查范围与压轴重点；若有往年样卷，可上传 Word 文档作为结构参考，并按需勾选“先确认出题计划”和“联网参考”。",
            "支持自由表达；若遗漏题量或总分，系统会先礼貌追问再推进。参考文档只提取题型与分值结构，不照搬原题。",
        ],
        [
            "第二步\n确认出题计划",
            "系统联网检索考试结构摘要并结合参考文档，生成包含大题结构、四档难度（基础/提升/综合/压轴）、逐题考点步骤及“自动配图计划”的蓝图，由老师核对调整。",
            "结构约束在出题前全部公开透明，老师可随时修改任意一题的分值、考点或解题要求，也能单独开关题图。",
        ],
        [
            "第三步\n实时出卷与抽审",
            "点击“按这个结构生成”后，题目分批并发生成并实时显示，数学公式自动排版，所需题图同步绘制。成卷后可切换“学生视角”核对防泄答，也可发起“重点抽审”。",
            "边生成边预览，不用干等整卷；顶部自动核验题数、总分与知识点是否 100% 达标；重点抽审先独立解题再核对原答案，辅助挑出隐蔽错误。",
        ],
        [
            "第四步\n精修、试判与发布",
            "保存草稿进入编辑页，可改写题干与解析、对照改动差异并撤销重做；填空题可配置数值/单位判分规则并现场“试判其他写法”；确认无误后锁定发布，同时支持打印与下载 Word。",
            "一次制作兼顾纸笔考试与线上测验；发布后版本立即锁定，后续继续修改草稿也不会影响已发出的试卷。",
        ],
        [
            "第五步\n手机答题与讲评",
            "在看板设置班级名单、截止时间与交卷后是否展示解析。学生手机打开链接即可答题，漏填必填项会标红一键跳回；交卷后客观题即时出分，老师批完简答即可导出成绩表并对薄弱考点一键生成巩固练习。",
            "从出卷、收卷、批改到错题补练自然衔接，全班失分最重的知识点一目了然。",
        ],
    ],
    [2.6, 7.7, 6.7],
    8.7,
)

image(
    FIGS_NEW / "01_search_plan.png",
    13.4,
    "图 1-1　联网参考回执与结构化出题计划：实时获取 8 条参考摘要，清晰列出 19 题 / 150 分四大题型结构供老师审定",
)

heading("1.3　兼顾课后学习反馈问卷", 2)
para(
    "除带标准答案与分值的学科测验外，在首页切换到“问卷”模式即可快速生成课后学情调查或课堂意见表。"
    "问卷场景自动隐藏答案、分值与批改栏，学生同样通过手机打开链接填写，老师在看板实时查看各选项分布和开放建议，一套工具兼顾随堂测验与学情调研。",
    keep_together=True,
)


# ══════════════════════════════════════════════════════════════════════════════
# 第二章：核心亮点解析
# ══════════════════════════════════════════════════════════════════════════════
heading("第二章　核心亮点解析", 1, page_break_before=False)

heading("2.1　先定计划、六道把关：告别“AI 出题开盲盒”", 2)
para(
    "直接使用通用大模型出大卷时，常见困扰是总分算不齐、难度跑偏，或者写到最后几道大题突然中断。"
    "意卷把成卷过程拆成六道清晰可控的工序，每一步都有程序自动校验，最终决定权始终留在老师手中：",
    keep_next=True,
)

table(
    [
        ["工序", "系统自动完成的工作", "老师的介入方式"],
        [
            "1. 需求澄清",
            "将文字要求与上传的参考文档分开解析；若缺少题量、总分或题型分配，先暂停并提出简洁追问。",
            "补齐关键要求，或直接跳过进入规划。",
        ],
        [
            "2. 确认计划",
            "生成结构化蓝图：明确每大题数量、四档难度分布、单题分值、主考点、解题步骤与自动配图清单。",
            "直接修改任意一题的分值、难度、考点与关键步骤，确认后再动笔出题。",
        ],
        [
            "3. 分批实时生成",
            "按大题分批并发出题，每生成一道就即时校验格式、选项、答案与数学公式，合格即刻呈现在页面上。",
            "实时浏览已生成题目；即便某批中途波动，前面已通过检查的好题也会完整保留。",
        ],
        [
            "4. 局部自动修补",
            "仅对格式有误或遗漏的少数题目做定点修补，严格限定最多两轮，问题未减少即刻停止，避免无效重试。",
            "根据清晰提示自由选择一键补题、单题重出或手工微调。",
        ],
        [
            "5. 独立重点抽审",
            "成卷后可不看原参考答案先独立重做重点题，再与原答案及目标难度逐项比对，标出可疑题目。",
            "点击抽审项中的题号直达原题，对照独立解题过程决定保留或修改。",
        ],
        [
            "6. 发布前核验",
            "发布前统一检查是否存在空答案、填空空数是否与题干一致、配图是否遮挡或泄答，全部通过才允许锁定发布。",
            "编辑页随时对比修改前后差异并撤销重做，确认放心后再发布给学生。",
        ],
    ],
    [2.8, 7.4, 6.8],
    8.7,
)

para("针对“联网参考”与“参考卷导入”场景，系统同时设下四道原创与安全防线：", keep_next=True)
bullet("联网检索必须同时满足实时联网模式、老师手动勾选开关、配置搜索地址与搜索密钥四个条件；在离线回放模式下绝不向外发送任何网络请求。", "四重闸门，离线零外呼：")
bullet("检索摘要与上传的参考文档只用于制定出题计划（学习题型结构与命题风格）；进入正式写题阶段后不传入参考原题，从流程上防止照搬原题。", "只学结构，不碰原题：")
bullet("网络搜索超时或异常时自动降级为本地规划并在页面如实告知状态，不中断正常出卷；所有模型与搜索密钥仅留在服务端内存中，不传向浏览器，也不写入日志或导出文件。", "容错降级与密钥保护：")

image(
    FIGS_NEW / "06_review_result.png",
    13.8,
    "图 2-1　四题重点抽审实录：提前标明预计调用次数与抽审题号，复核完成后点击题号即可跳转对照独立解题依据",
)

heading("2.2　参数化矢量配图：数理化精准作图与防泄答", 2)
para(
    "数理化试卷离不开示意图，但普通 AI 绘画往往坐标刻度错乱、受力或光路方向不准，甚至直接把待求答案画在图上。"
    "意卷采用“先从题意提取几何与物理参数，再由程序按精确公式画出矢量图”的两步法：图形印刷放大清晰锐利，自动隐藏题目要求学生求解的数值标注；老师若想挪动顶点位置或调整角度，改一个参数即可在本地立刻重画，无需反复调用大模型。"
)

image_pair(
    FIGS_NEW / "03_parabola_fig.png",
    8.2,
    "图 2-2　教师视角：自动绘制二次函数抛物线题图，同屏核对答案与解析",
    FIGS_NEW / "04_student_fig.png",
    8.2,
    "图 2-3　学生视角：保留清晰坐标系与曲线，答案与解析彻底隐藏",
)

para(
    "在覆盖数学、物理、化学共 36 道标准题的在线绘图实测中，程序单图平均耗时 "
    f"{AVG_SEC} 秒（中位数 {P50_SEC} 秒，不含教师人工选题与审图时间）。下表节选 6 道跨学科代表题目，展示防泄答与作图核对要点：",
    keep_next=True,
)

examples = [
    ("F-M01", "初中数学 · 二次函数图像", "题目要求求顶点坐标时，图上自动隐藏顶点数值标注"),
    ("F-M08", "高中数学 · 立体几何长方体", "背面不可见棱自动采用虚线绘制，体对角线连接准确"),
    ("F-P03", "高中物理 · 斜面物体受力分析", "核对重力、支持力与沿斜面摩擦力的方向和作用点"),
    ("F-P05", "初中物理 · 凸透镜成像光路", "核对焦点、物距与实像位置是否符合光学成像规律"),
    ("F-C02", "初中化学 · 实验装置纠错题", "忠实保留题干指定的两处错误，不擅自替学生画对"),
    ("F-C06", "高中化学 · 有机物结构式", "准确绘制乙醇分子中的羟基位置与化学键连接关系"),
]
records = {item["id"]: item for item in FIG_36["items"]}
rows = [["学科与题型场景", "程序生成耗时", "自动修正", "防泄答与教学核对要点"]]
for key, label, note in examples:
    item = records[key]
    rows.append([label, f"{item['latencyMs'] / 1000:.2f} 秒", f"{item['repairRounds']} 次", note])
table(rows, [4.6, 2.5, 2.1, 7.8], 8.8)

para("以常见的“光从空气斜射入玻璃”为例，配图策略会根据考查目标自动切换：", keep_next=True)
bullet("题干只提介质、未给折射率时，图上标注“仅示意偏折方向”，避免学生误把示意图夹角当作精确测量值。", "只看偏折趋势：")
bullet("给定入射角 45°、折射率 1.6 且要求标角时，程序按折射定律算出约 26.2° 并准确标注，同时不泄露题干未给出的额外量。", "条件齐全需标角：")
bullet("当折射角本身就是待求量时，系统自动隐藏结果角度标注，交由老师确认后再发布。", "折射角为待求量：")

image(
    EVIDENCE / "optical-sketch-20261215.png",
    7.6,
    "图 2-4　光学折射示意图实例：未提供折射率时仅展示正确偏折方向，不伪造具体角度数值",
)

heading("2.3　逐空试判、锁版发布与纸笔/手机双端贯通", 2)
para(
    "除智能出题与配图外，意卷在“收卷前把关”和“收卷后减负”两个环节同样做了细致打磨："
)
bullet("填空题常因小数写法、分数约分或物理单位换算引发判分争议。老师可在编辑页为每个空设定判分规则，并随时输入不同学生写法现场“试判”，发布前就把误判隐患排干净。", "发布前现场试判：")
bullet("同一份试卷既可导出带排版公式与内嵌题图的打印版和可编辑 Word 文档（支持一键切换学生卷与含解析教师卷），也可锁定发布给全班扫码作答。", "纸笔与线上一次成型：")
bullet("每次发布都保存为不可篡改的独立快照：即便老师课后又在草稿中修订题干，已交卷学生的历史成绩与对错记录依然保持原貌、互不串扰。", "锁版快照互不污染：")


# ══════════════════════════════════════════════════════════════════════════════
# 第三章：产品实机界面与完整流程展示
# ══════════════════════════════════════════════════════════════════════════════
heading("第三章　产品实机界面与完整流程展示", 1, page_break_before=False)
para(
    "本章界面均截取自同一场高三数学综合模拟卷（19 题 / 150 分）的完整实机运行过程，使用虚构演示账号与虚构学生名单（同学甲、同学乙、同学丙），"
    "完整呈现从压轴题解析、填空试判、Word 导出到手机作答和教师讲评的真实使用画面。"
)

heading("3.1　压轴题公式排版与完整分步解析", 2)
image(
    FIGS_NEW / "05_finale_rubric.png",
    15.8,
    "图 3-1　压轴大题界面实录：解析几何与导数公式清晰渲染，展开“解析”即可核对完整推导过程与分步评分要点",
)

heading("3.2　填空等价试判与纸质打印 / Word 导出", 2)
image_pair(
    FIGS_NEW / "07_try_fill_equiv.png",
    8.2,
    "图 3-2　编辑器填空试判：标准答案为 -1，输入等价写法 -1.0 实时判对，输入错误值 16 实时判错",
    FIGS_NEW / "08_print_answers.png",
    8.2,
    "图 3-3　打印预览与导出：勾选“含答案与解析”即切为教师讲评卷，一键下载 671 KB 含图可编辑 Word",
)

heading("3.3　学生手机端防漏填作答与交卷即时算分", 2)
para(
    "学生无需下载安装 App 或注册账号，手机打开链接、输入个人提交码即可答题。若漏填必填空，提交时页面底部立即标红提示并支持一键跳回漏题；"
    "补齐提交后，客观题当场算分，简答题清楚标明“待老师批改”的分值，不混淆最终总分。",
    keep_next=True,
)
image_pair(
    FIGS_NEW / "09_mobile_missing.png",
    5.2,
    "图 3-4　手机端漏填必填空时自动拦截，并提供可一键跳转定位的漏题提醒",
    FIGS_NEW / "10_mobile_submitted.png",
    5.2,
    "图 3-5　交卷回执页：客观题即时得 62 分，明确提示简答题 77 分待批改并展示解析",
    by_height=False,
)

heading("3.4　教师批改简答与薄弱考点精准补练", 2)
para(
    "回到教师看板刷新后，老师打开“批改简答”对照评分要点为 5 道解答题逐题给分，保存后同学甲总分实时由 62 分更新为 120 分，支持一键导出成绩表格。"
    "下方的“知识点得分率”矩阵直观标出全班薄弱项——点击得分率 0% 的“数列通项与求和”，顶部“生成巩固练习”按钮随即亮起，直接开启下一轮针对性练习。",
    keep_next=True,
)
image_pair(
    FIGS_NEW / "11_dashboard_grade.png",
    8.2,
    "图 3-6　批改 5 道简答并保存后，看板实时显示同学甲成绩更新为 120 / 150 分，支持一键导出表格",
    FIGS_NEW / "12_mastery_remedial.png",
    8.2,
    "图 3-7　知识点得分率矩阵：选中薄弱考点（得分率 0%）后，右侧“生成巩固练习”入口自动激活",
)


# ══════════════════════════════════════════════════════════════════════════════
# 第四章：关键技术与系统设计
# ══════════════════════════════════════════════════════════════════════════════
heading("第四章　关键技术与系统设计", 1, page_break_before=False)

heading("4.1　清晰的分层分工与答案防泄露机制", 2)
para(
    "为了保证答案不泄露、分数不算错且便于持续扩展，系统将整体职责清晰划分为四个单向协作的功能层：",
    keep_next=True,
)

table(
    [
        ["功能层次", "职责说明", "带来的直接优势"],
        [
            "题目与判分统一规范层",
            "集中定义每种题型的结构、填空拆空方式、答案等价规则，以及哪些内容可以向学生公开。",
            "老师编辑界面与后台自动判分共用同一套规则，杜绝“编辑时是一个空、判分时拆成两个空”的错位。",
        ],
        [
            "大模型调度与质检层",
            "整理出题要求、分批并发调用大模型、逐题实时检查输出，并在离线模式下回放历史出卷记录。",
            "把大模型的不稳定输出挡在质量闸门之外，且方便灵活切换不同模型服务商。",
        ],
        [
            "服务端数据与安全层",
            "负责教师登录验证、保管标准答案与评分要点、精确绘制矢量题图，并将每次发布保存为独立快照。",
            "模型密钥、标准答案与评分细则全部留在服务器端；同一试卷多次修订发布，各版本成绩互不干扰。",
        ],
        [
            "师生交互界面层",
            "为老师提供三栏联动出卷台、编辑页、批改看板与打印/Word 导出；为学生提供轻快手机答题页。",
            "数学公式自动排版成清晰印刷样式；学生端轻量加载，免注册、免安装即可顺畅作答。",
        ],
    ],
    [3.8, 6.7, 6.5],
    8.8,
)

para("在考试安全方面，系统从数据流头上切断答案提前泄露的可能：", keep_next=True)
bullet("学生打开答题链接时，服务器会先过滤掉标准答案、评分要点、教师批注和出题计划，只把题干、选项与题图发送到学生手机；即使查看网页底层数据也获取不到任何答案。", "答题期间零泄密：")
bullet("学生提交答卷后，服务器按当前发布版本现场判分；只有当老师明确打开“交卷后展示答案解析”开关时，回执页才会下发解析内容。", "交卷后按需展示：")
bullet("若老师在作答中途修正错别字并发布新版，已交卷学生的成绩仍按原版归档；正在作答的学生会收到温和提醒，可先对照自己已写内容，再决定是否切换新版。", "中途改卷不乱账：")

heading("4.2　面向真实教室的高并发与防丢防覆盖保护", 2)
para("针对学校机房集中测验和老师多标签页备课的真实场景，系统内置三项稳定性保护：", keep_next=True)
bullet("早期按共用网络出口统一限制提交频率时，一个班几十名同学在机房同时交卷容易互相误拦。现改为按试卷与学生身份独立计数，在 50 并发、两张试卷合计 1,000 人同时交卷的模拟压测下全部顺利入库。", "全班共用机房网络不误拦：")
bullet("学生打开手机答题页后若思考或离开超过两小时，原本的安全凭据会过期，直接刷新往往导致辛苦写的解答丢失。现只要试卷未截止且未重复交卷，后台会自动续签凭据并原样提交，长答案无需重写。", "超时作答自动续签不丢字：")
bullet("老师同时打开两个浏览器窗口修改同一份试卷草稿时，后台在保存时会自动核对版本先后顺序，拦截过期的旧窗口提交，避免“旧页面悄悄覆盖新改动”。", "多窗口同时改卷防覆盖：")

heading("4.3　逐题实时生成与缺题局部修补", 2)
para(
    "传统做法是等大模型写完一整份 19 题大卷、拼成大段文本后再统一解析，一旦最后几道压轴题超时或写满字数截断，整份试卷就会报废。"
    "意卷改为让大模型分批并发、按“每行一道完整题目”实时输出：服务器每收到完整一行就立即校验编号、选项、分值与公式格式，合格一道就立刻推送到界面显示一道。"
    "全部收齐后再与出题计划总账核对；即便极端情况下某批少了两道题，前面生成的好题依然完好保留，老师点击“补齐缺题”只需补回缺失部分。"
)

heading("4.4　学科语义填空判分与题干验算边界", 2)
para("填空判分既不能死板比对字符，也不能一味放宽导致错答混过。系统按学科特点拆分判分规则，并划清程序自动核对与老师人工把关的边界：", keep_next=True)
table(
    [
        ["学科场景", "程序可准确自动核对的范围", "主动交由老师人工判断的情况"],
        [
            "数值与分数等价",
            "自动识别 -5/2 与 -2.5、-1 与 -1.0 等价；若题目要求“化成最简分数”，则严格拦截未约分的 3/6。",
            "含复杂未知数的任意代数式等价变换，或需要分情况文字阐述的解答题。",
        ],
        [
            "物理单位与化学符号",
            "开启单位换算时支持 1 mA 与 0.001 A 匹配；同时严守大小写，精准拦截 1 MA、FE、Co/CO 混写。",
            "未明确指定单位换算规则，或实验开放性描述题。",
        ],
        [
            "分段运动与统计验算",
            "如速度-时间折线依次经过 (0, 4)、(2, 12)、(6, -4)，第 5 秒速度过零，程序可自动区分有向位移 32 米与总路程 36 米。",
            "题干缺少运动规律前提、时间段存在空缺，或需先清洗筛选数据再统计的变式题。",
        ],
    ],
    [3.4, 7.0, 6.6],
    8.8,
)

heading("4.5　参数化矢量绘图引擎与离线回放本地存储", 2)
para(
    "在学科配图方面，系统把数学函数、平面/立体几何、物理受力光路、化学实验与分子结构抽象为可计算的几何参数（如函数系数、顶点坐标、受力角度与隐藏标注清单），"
    "由服务端矢量绘图引擎直接算出精准曲线与文字位置：只要参数不变，每次绘图分毫不差，文字公式清晰锐利。"
    "同时，系统内置离线回放机制与轻量单文件本地存储：按规范化后的出题要求精确重放录制好的真实出卷过程，离线也能呈现完整实时流式体验；"
    "所有草稿、发布快照、学生名单与批改记录统一落在轻量本地库中，零配置即可单机部署（当前架构面向单校/单班部署与本地复现，尚未针对跨省大规模统考做分布式集群压测）。",
    keep_together=True,
)


# ══════════════════════════════════════════════════════════════════════════════
# 第五章：AI 测试实践与质量评测
# ══════════════════════════════════════════════════════════════════════════════
heading("第五章　AI 测试实践与质量评测", 1, page_break_before=False)
para(
    f"{TESTS} 项测试检查代码逻辑，{VC_COUNT} 项接口验收检查从生成、发布到批改的端到端结果。生产版在 Chrome 中通过 {BROWSER_STEPS} 步自动化操作，"
    "所有检查均可在无付费模型环境下离线重复运行。"
)

heading("5.1　AI 辅助测试如何融入日常研发闭环", 2)
para(
    f"{GENERATED_DATE} 的统计覆盖 {TEST_FILES} 个测试文件，共 {TESTS} 项测试。在意卷的研发过程中，AI 测试不是事后补交的形式化用例，"
    "而是深度嵌入“实机试用找反例 → 先写失败测试 → 定向修复与冲突消解 → 历史存档全量回归”的四步质量闭环：",
    keep_next=True,
)
bullet("每当实机出卷或课堂试测发现题目深度不够、配图泄答、填空误判或高并发阻塞时，直接把截图、原题文本和错误现象交给 AI 编程助手，先约定清晰的判错标准再改代码。", "真实场景驱动反例：")
bullet("先由 AI 助手补写能稳定复现该缺陷的自动化测试（确认修改前必失败），再定向修改核心逻辑并重跑全套单测与浏览器完整操作检查。", "先写失败用例再修复：")
bullet("每次调整判分或出题逻辑后，都用仓库积累的历史存档试卷做全量回填复验，确保在拦住新错误的同时，原有正确判例 100% 保持通过。", "历史试卷全量回归守门：")

heading("5.2　核心案例：“一毫安误判成一兆安”的 AI 协同排查与修复", 2)
para(
    "在深度质量排查中，团队借助 AI 编程助手揪出了两类对理科测验影响极大的隐藏判分缺陷："
)
bullet(
    "物理题标准答案为“1 mA（一毫安）”，若学生误写为大写“1 MA（一兆安）”，两个物理量整整相差十亿倍；化学题把铁元素“Fe”错写成“FE”，旧版竟同样给分。排查发现，原判分逻辑为了兼容普通英文大小写，在比对前把答案整体转成了小写，顺带抹平了物理单位与化学符号中至关重要的大小写区别。",
    "隐患一　物理单位与化学符号大小写被抹平：",
)
bullet(
    "数学题标准答案为“(2/3)²（即九分之四）”，若学生漏掉括号写成“2/3²（即九分之二）”，两者相差一倍，旧版解析分式乘方时丢失了括号整体分组，导致错答也被误判得分。",
    "隐患二　分式整体乘方丢失括号分组：",
)

image_pair(
    FIGS_NEW / "13_ai_1ma_bug.png",
    8.2,
    "图 5-1　问题直观对照：一字大小写之差，物理量相差十亿倍",
    FIGS_NEW / "15_ai_fraction_bug.png",
    8.2,
    "图 5-2　数学分式分组对照：整体平方（4/9）与仅分母平方（2/9）须严格区分",
)

para(
    "明确“拦住错答、同时保留正确单位换算（如 1 mA = 0.001 A）”的标准后，AI 助手收窄了忽略大小写的适用范围：普通英文单词继续兼容大小写，物理单位与化学符号严格区分大小写，数学分式完整保留括号分组。"
    "全量运行测试时，还顺带发现一条旧测试本身写成了“要求化学符号忽略大小写”，团队及时拆分修正了该规则冲突。"
    "最后用仓库中 48 份存档试卷回填了 260 道客观题标准答案做全量回归，260/260 全部通过——新错彻底拦下，老题零误伤。"
)

image(
    FIGS_NEW / "14_ai_before_after.png",
    13.8,
    "图 5-3　项目真实判分函数修复前后对照：“1 MA”“FE”等错答被准确拦下，“0.001 A”等正确换算依然通过",
)

heading("5.3　更多典型质量缺陷的 AI 辅助拦截", 2)
table(
    [
        ["真实问题场景", "AI 辅助构造的验证反例", "修复后自动化验收结果"],
        [
            "统计加权平均数误算",
            "题目要求先按条件筛选数据再求平均，旧程序可能把整张表直接代入计算。",
            "限定仅在条件齐全且直接求平均时自动验算；96 项相关测试全通过。",
        ],
        [
            "普通分数与最简分数混淆",
            "把 3/6、1/2、0.5 分别置于“写成分数”与“化成最简分数”两类题下交叉试判。",
            "严格区分普通分数与最简分数要求；325 项判分相关测试全通过。",
        ],
        [
            "光学图补充条件重绘异常",
            "补充折射率预览后再改参数重画，首次修复意外触发两项既有检查失败。",
            "收紧补充条件的作用范围后，327 项相关测试全通过。",
        ],
        [
            "全班千人并发交卷与续签",
            "模拟两张试卷各 500 人、50 并发且在截止前 45 秒凭据同时过期的极端压力。",
            "1,000 份答卷全部自动续签并准确入库计分，超限与超时请求精准拦截。",
        ],
    ],
    [3.9, 6.3, 6.8],
    8.7,
)

heading("5.4　多学科在线出卷与配图实测结果", 2)
para("除离线自动化测试外，团队在不同阶段完整留存了在线出卷与配图的真实评测记录：", keep_next=True)
bullet(
    "高三数学 19 题 / 150 分全流程实测（2026 年 12 月 25 日）：导入参考卷并联网获取 8 条参考摘要，一次完整产出 19 题 / 150 分（零缺题、零截断、11 个目标知识点全覆盖），同步绘制 5 张数学题图并完成 4 题重点抽审；随后完整跑通编辑试判、发布、导出 671 KB 含图 Word、手机交卷（62 分，简答 77 分待批）与教师批改（实时更新至 120 分）。",
    "19 题大卷全闭环实测：",
)
bullet(
    f"六大理科主题横向试测（2026 年 12 月 15 日）：在二次函数、直线运动、分段函数、直流电路、统计概率、三角形与圆等主题共做 {len(PAPERS)} 次在线出卷，其中 {len(COMPLETE)} 份达到完整的 8 题 40 分（覆盖 {CHECKED} 道客观题，独立重做一致 {AGREED} 道、存疑 {DISPUTED} 道、不确定 {UNCERTAIN} 道），同时也保留了早期 1 次缺失压轴简答的原始记录以推动后续改进。",
    "六大理科主题对比试测：",
)

table(
    [
        ["多学科配图核查指标（36 道标准题集）", "12 月 1 日在线模型实测", "12 月 15 日本地规则复测"],
        ["选中的图形类型符合题意", f"{FIG_36_OVERALL['templateMatchCount']} / 36", f"{OFFLINE['templateMatchCount']} / 36"],
        ["首次绘制即通过质量检查", f"{FIG_36_OVERALL['firstRoundPassCount']} / 36", f"{OFFLINE['firstRoundPassCount']} / 36"],
        ["经自动修复后通过检查", f"{FIG_36_OVERALL['passAfterRepairCount']} / 36", f"{OFFLINE['passAfterRepairCount']} / 36"],
        ["生成的矢量图文件完整规范", f"{FIG_36_OVERALL['svgOkCount']} / 36", f"{OFFLINE['svgOkCount']} / 36"],
        ["同一参数重复绘制完全一致", f"{FIG_36_OVERALL['deterministicOkCount']} / 36", f"{OFFLINE['deterministicOkCount']} / 36"],
        ["成功隐藏待求量或保留指定错误", f"{FIG_36_OVERALL['antiSpoilerPassCount']} / {FIG_36_OVERALL['antiSpoilerTotal']}", f"{OFFLINE['antiSpoilerPassCount']} / {OFFLINE['antiSpoilerTotal']}"],
        ["条件不足或超范围时主动提醒", f"{FIG_36_PROBES['passCount']} / {FIG_36_PROBES['total']}", f"{OFFLINE['probesPassed']} / {OFFLINE['probeCount']}"],
    ],
    [6.8, 5.1, 5.1],
    8.8,
)

callout(
    "人机协作边界说明",
    f"在 {len(COMPLETE)} 份完整样卷中独立复核一致率很高，但同一模型仍可能两次忽略相同隐含条件（例如未写明“匀变速”前提）；另在 11 月 27 日 12 道复杂组合图试测中通过了 {FIG_12_COUNT} 题。因此意卷始终定位于“AI 辅助起草、教师把关定稿”，通过计划确认、抽审提示与逐空试判，帮助老师把精力集中在最关键的审定环节。",
)


# ══════════════════════════════════════════════════════════════════════════════
# 第六章：本地运行与体验方式
# ══════════════════════════════════════════════════════════════════════════════
heading("第六章　本地运行与体验方式", 1, page_break_before=False)
para(
    "为方便零成本体验完整功能，意卷默认开启“离线回放模式”。只需本机具备 Node.js 24 与 pnpm 11.24.0，无需申请任何付费模型账号或密钥，"
    "在代码仓库根目录按以下三步即可运行完整系统（如需跑浏览器自动化验收，本机安装 Chrome 或 Edge 即可）："
)

heading("6.1　三步启动本地离线体验", 2)
para("以下为 Windows PowerShell 命令（# 开头为中文说明，按顺序执行即可）：", color=DARK_BLUE, keep_next=True)
code([
    "# 第 1 步：安装依赖、指定独立演示数据文件并开启免密钥“离线回放”模式",
    "pnpm install --frozen-lockfile",
    '$env:DATABASE_PATH = "./data/intentform-demo.db"',
    '$env:LLM_MODE = "replay"',
    "pnpm seed",
    "# 第 2 步：启动后台服务",
    "pnpm dev:server",
    "# 第 3 步：另开一个命令行窗口，在仓库根目录启动网页界面",
    "pnpm dev:web",
])
para(
    "启动后用浏览器打开 http://127.0.0.1:5173，使用终端自动打印的演示教师账号与密码登录。"
    "在首页点击任一示例需求，即可完整体验出题计划确认、逐题实时生成、保存草稿、编辑试判、发布、手机作答、批改看板与打印导出 Word。"
)

heading("6.2　四种灵活运行模式", 2)
table(
    [
        ["运行模式", "适用场景与特点"],
        ["离线回放模式（默认）", "零网络调用、零费用。按严格匹配规则重放已录制的真实大模型出卷记录，稳定呈现完整流式生成过程。"],
        ["本地演示模式", "完全脱离外部接口，使用内置固定样卷，适合快速演示格式校验与自动修复机制。"],
        ["实时联网模式", "接入自行配置的兼容大模型与搜索服务（如火山引擎或 DeepSeek），按任意新要求实时联网出卷、配图与抽审。"],
        ["在线录制模式", "在实时出卷的同时把返回过程保存为可复用的回放记录，便于沉淀标准教学示范样卷。"],
    ],
    [4.4, 12.6],
    8.8,
)

heading("6.3　一键运行全部自动化测试与验收", 2)
para("如需在本地逐项复核第五章汇报的全部测试与接口验收结果，可在仓库根目录依次执行以下免密钥命令：", keep_next=True)
code([
    "# 1) 运行全量单元测试与代码类型检查",
    "pnpm check",
    f"# 2) 启动针对服务接口与实时流的 {VC_COUNT} 项端到端自动化验收",
    "pnpm verify",
    "# 3) 校验标准离线回放样卷一致性",
    "pnpm replay:canonical",
    "# 4) 复核历史存档试卷质量统计",
    "node eval/quality-audit.mjs",
    "# 5) 自动驱动浏览器走通师生完整流程",
    "node scripts/browser-closed-loop.mjs",
])
para(
    "以上命令均无需联网或付费密钥。浏览器自动化脚本会先构建正式页面，再自动驱动浏览器完成登录、出卷、改题、作答与导出 Word 全部步骤，并生成截图和核查摘要。",
    9.1,
    color=MUTED,
)


# ══════════════════════════════════════════════════════════════════════════════
# 第七章：项目背景、版本演进与补充说明
# ══════════════════════════════════════════════════════════════════════════════
heading("第七章　项目背景、版本演进与补充说明", 1, page_break_before=False)

heading("7.1　既往发表与获奖情况", 2)
table(
    [
        ["说明项", "具体情况"],
        [
            "学术发表情况",
            "本项目未在任何学术期刊、学术会议或公开出版物上发表过论文或文章。",
        ],
        [
            "既往参赛与获奖",
            "本项目系参加第九届传智杯 AI 创新应用挑战赛的原创作品：已通过省赛阶段并晋级全国总决赛；除本届赛事省赛晋级外，未在其他竞赛中获奖或重复提交。",
        ],
        [
            "演示数据说明",
            "本文档及配套演示视频中的所有教师账号、学生名单、答卷与分数均为本地虚构演示数据，不涉及真实学生信息，亦未用于评定实际课堂提分效果。",
        ],
    ],
    [4.0, 13.0],
    9.0,
)

heading("7.2　原创基础与版本演进亮点", 2)
para(
    "意卷 IntentForm 为从零独立研发的原创项目（仅基于 React、Node.js、SQLite、KaTeX 等通用公开基础库开发，未在任何第三方成品或开源整站项目上二次改造）。"
    "自省赛初版以来，团队围绕真实课堂场景与长卷稳定性，完成了以下五项主要演进升级：",
    keep_next=True,
)
table(
    [
        ["演进方向", "早期版本状态", "当前版本升级"],
        [
            "1. 大卷出题深度与联网规划",
            "以 8 题小测为主，长卷压轴题偶发尾部截断或深度不足。",
            "升级分批并发与压轴命题策略，接入联网参考与参考卷导入，实测 19 题 / 150 分高三数学卷一次完整生成，同步绘制 5 张题图。",
        ],
        [
            "2. 判分精度与历史回归",
            "填空默认整体转小写，存在物理单位（1 mA / 1 MA）、化学符号（Fe / FE）及分式括号误判隐患。",
            "收窄大小写忽略范围、保留分式括号分组并支持单位换算；补齐边界测试并用 48 份存档试卷 260 道客观题完成全量回归。",
        ],
        [
            "3. 课堂高并发与防错保护",
            "共用网络出口交卷易互相误拦；长时答题刷新易丢内容；多窗口改卷存在覆盖风险。",
            "实现按试卷与学生身份独立限流（千人并发压测全通）、两小时自动续签凭据、多窗口保存防覆盖保护，并修复教师看板保存名单时的重复显示问题。",
        ],
        [
            "4. 教师把关体验升级",
            "主要依赖全卷复核，编辑期验证等价写法不够直观。",
            "新增轻量“重点抽审（最多 2 次调用）”、逐空“试判其他写法”与自动判分建议采纳，打印与 Word 导出全面支持题图内嵌。",
        ],
        [
            "5. 自动化测试规模跃升",
            "12 月 15 日为 156 个测试文件、2,415 项测试、33 项接口验收、30 步浏览器操作验证。",
            f"提升至 {TEST_FILES} 个测试文件、{TESTS} 项测试、{VC_COUNT} 项接口验收与 {BROWSER_STEPS} 步完整浏览器操作验证，全部支持离线一键复跑。",
        ],
    ],
    [3.4, 5.4, 8.2],
    8.7,
)

heading("7.3　仓库可查材料与配套实录", 2)
para(
    "本文涉及的全部测试统计、缺陷修复记录、评测数据与演示截图均在代码仓库留有原始档案，可按以下路径直接查证：",
    keep_next=True,
)
table(
    [
        ["仓库路径", "对应的原始记录"],
        ["README.md 与 .env.example", "安装步骤、运行模式、离线演示库启动方法与已知边界说明。"],
        ["docs/evidence/metrics.json", f"自动化采集的指标记录（统计日期 {GENERATED_DATE}，对应代码版本 {METRICS['commit']}）。"],
        ["docs/evidence/eval/final-fixes-20261222.md", "12 月 22 日 13 项重点缺陷修复、并发压测与 260 题历史回归报告。"],
        ["docs/evidence/browser-fixes-20261222.json", f"生产版 Chrome 浏览器 {BROWSER_STEPS} 步完整流程操作耗时与验收记录。"],
        ["docs/evidence/eval/quality-20261215.md", "六大理科主题 14 次在线出卷记录（含早期缺题样本与复测对比）。"],
        ["docs/evidence/figure/", "36 道数理化标准题在线与离线配图评测记录及示例图。"],
        ["docs/prompt-log/INDEX.md", "研发全过程 AI 协同对话索引、问题定位记录与对应代码提交清单。"],
    ],
    [7.2, 9.8],
    8.8,
)

callout(
    "配套材料与复查说明",
    "本文档与配套 7 分 12 秒项目演示视频完全同源：视频中展示的 19 题 / 150 分高三数学联网成卷、5 张自动题图、填空试判、671 KB 含图 Word 导出、手机交卷批改，以及 2 分 44 秒的 AI 协同排查复现，均可与本文插图及上述仓库档案一一对照；按第六章三步命令即可免密钥在本地亲自运行体验。",
    spacer=False,
)

OUT_DOCX.parent.mkdir(parents=True, exist_ok=True)
doc.core_properties.author = "IntentForm"
doc.core_properties.last_modified_by = "IntentForm"
doc.core_properties.title = "意卷 IntentForm 作品介绍与技术说明"
doc.save(str(OUT_DOCX))
print(f"Wrote {OUT_DOCX} ({OUT_DOCX.stat().st_size} bytes)")
