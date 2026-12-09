"""Build backend/content/basic-computer-7d.json from the course folder (quiz bank xlsx + module docx).

Usage: python -I scripts/build-course-json.py 7_days_Basic_Computer backend/content/basic-computer-7d.json
Re-run whenever the quiz bank files change; the API upserts questions by their ID (e.g. D1-Q01).
"""
import glob
import json
import os
import re
import sys
import zipfile
from html import unescape

src, out = sys.argv[1], sys.argv[2]


def xlsx_rows(path):
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        sx = z.read("xl/sharedStrings.xml").decode("utf8")
        for si in re.findall(r"<si>.*?</si>", sx, re.S):
            shared.append("".join(unescape(x) for x in re.findall(r"<t(?:\s[^>]*)?>(.*?)</t>", si, re.S)))
    xml = z.read("xl/worksheets/sheet1.xml").decode("utf8")
    rows = []
    for row in re.findall(r"<row[^>]*>(.*?)</row>", xml, re.S):
        cells = {}
        for ref, attrs, body in re.findall(r'<c r="([A-Z]+)\d+"([^>]*)>(.*?)</c>', row, re.S):
            v = re.search(r"<v>(.*?)</v>", body, re.S)
            isv = re.search(r"<t(?:\s[^>]*)?>(.*?)</t>", body, re.S)
            if 't="s"' in attrs and v:
                val = shared[int(v.group(1))]
            elif isv:
                val = unescape(isv.group(1))
            elif v:
                val = unescape(v.group(1))
            else:
                val = ""
            cells[ref] = val.strip()
        rows.append(cells)
    return rows


DIFFICULTY = {"সহজ": "easy", "মাঝারি": "medium", "কঠিন": "hard"}
LETTERS = ["ক", "খ", "গ", "ঘ"]

questions = []
for path in sorted(glob.glob(os.path.join(src, "Class Materials", "*", "*Quiz_Bank*.xlsx"))):
    rows = xlsx_rows(path)
    header = rows[0]
    col = {v: k for k, v in header.items()}
    for r in rows[1:]:
        g = lambda name: r.get(col[name], "") if name in col else ""
        code = g("ID")
        if not code:
            continue
        qtype = "mcq" if g("ধরন").upper() == "MCQ" else "short"
        q = {
            "code": code,
            "day": int(float(g("দিন"))),
            "section": g("অংশ"),
            "difficulty": DIFFICULTY.get(g("কঠিনতা (প্রস্তাবিত)"), "medium"),
            "type": qtype,
            "marks": int(float(g("নম্বর") or 1)),
            "prompt": g("প্রশ্ন"),
        }
        if qtype == "mcq":
            opts = [g("অপশন ক"), g("অপশন খ"), g("অপশন গ"), g("অপশন ঘ")]
            ans = g("সঠিক উত্তর")
            if ans not in LETTERS or not all(opts):
                raise SystemExit(f"Bad MCQ row {code} in {path}: answer={ans!r}")
            q["options"] = opts
            q["correct"] = LETTERS.index(ans)
            if opts[q["correct"]] != g("সঠিক উত্তরের লেখা") and g("সঠিক উত্তরের লেখা"):
                print(f"warning: {code} answer text differs from option", file=sys.stderr)
        else:
            q["modelAnswer"] = g("মডেল উত্তর (লিখিত)") or g("সঠিক উত্তরের লেখা")
        questions.append(q)

# Day titles from the module document: "দিন ১: <Bangla title>" followed by "<English> | সময়: ..."
doc = zipfile.ZipFile(os.path.join(src, "7_Day_Class_Module_Revised.docx")).read("word/document.xml").decode("utf8")
paras = []
for p in re.findall(r"<w:p[ >].*?</w:p>", doc, re.S):
    t = "".join(unescape(x) for x in re.findall(r"<w:t(?:\s[^>]*)?>(.*?)</w:t>", p, re.S)).strip()
    if t:
        paras.append(t)
BN = "০১২৩৪৫৬৭৮৯"
days = {}
for i, t in enumerate(paras):
    m = re.match(r"^দিন ([০-৯]): (.+)$", t)
    if m and i + 1 < len(paras) and "সময়" in paras[i + 1]:
        n = BN.index(m.group(1))
        days[n] = {"day": n, "titleBn": m.group(2).strip(), "titleEn": paras[i + 1].split("|")[0].strip()}

# ---------- guided practical guide & self-practice task sheet (student-facing parts only) ----------


def docx_blocks(path):
    """Top-level blocks of a docx: ("p", text) or ("t", [[cell, ...], ...])."""
    xml = zipfile.ZipFile(path).read("word/document.xml").decode("utf8")
    body = re.search(r"<w:body>(.*)</w:body>", xml, re.S).group(1)
    txt = lambda frag: "".join(unescape(x) for x in re.findall(r"<w:t(?:\s[^>]*)?>(.*?)</w:t>", frag, re.S)).strip()
    blocks = []
    for m in re.finditer(r"<w:tbl>.*?</w:tbl>|<w:p[ >].*?</w:p>", body, re.S):
        frag = m.group(0)
        if frag.startswith("<w:tbl>"):
            rows = [[txt(c) for c in re.findall(r"<w:tc>.*?</w:tc>", r, re.S)] for r in re.findall(r"<w:tr[ >].*?</w:tr>", frag, re.S)]
            blocks.append(("t", rows))
        else:
            t = txt(frag)
            if t:
                blocks.append(("p", t))
    return blocks


STEP_RE = re.compile(r"^([০-৯\d]+)\.\s*(.+)$", re.S)


def parse_guide(path):
    """Goals, labs (steps + problems), shortcuts, and trainer-only notes (guide["trainer"], never sent to students)."""
    guide = {"intro": "", "goals": [], "labs": [], "shortcuts": [], "trainer": {"prep": [], "tips": [], "checklist": []}}
    section = None
    for kind, val in docx_blocks(path):
        if kind == "p":
            if val == "আজকের লক্ষ্য":
                section = "goals"
            elif val.startswith("শুরুর আগে প্রস্তুতি"):
                section = "prep"
            elif val.startswith("ট্রেইনারের জন্য"):
                section = "tips"
            elif val.startswith("ল্যাব শেষের চেকলিস্ট"):
                section = "checklist"
            elif re.match(r"^ল্যাব [০-৯\d]+:", val):
                section = "lab"
                guide["labs"].append({"title": val, "goal": "", "steps": [], "problems": []})
            elif val == "আজকের দরকারি শর্টকাট":
                section = "shortcuts"
            elif val == "সাধারণ সমস্যা ও সমাধান":
                section = "problems"
            elif section in ("prep", "tips", "checklist"):
                guide["trainer"][section].append(re.sub(r"^☐\s*", "", val))
            elif section == "goals":
                guide["goals"].append(val)
            elif section == "lab" and val.startswith("লক্ষ্য:"):
                guide["labs"][-1]["goal"] = val.split(":", 1)[1].strip()
        else:
            rows = val
            if len(rows) == 1 and len(rows[0]) == 1 and not guide["intro"]:
                guide["intro"] = rows[0][0]
            elif rows and rows[0][:2] == ["ধাপ", "কী করবেন"] and guide["labs"]:
                for r in rows[1:]:
                    if len(r) >= 3 and r[1]:
                        guide["labs"][-1]["steps"].append({"do": r[1], "expect": r[2]})
            elif rows and rows[0][:2] == ["সমস্যা", "সমাধান"] and guide["labs"]:
                guide["labs"][-1]["problems"] += [{"problem": r[0], "fix": r[1]} for r in rows[1:] if len(r) >= 2 and r[0]]
            elif rows and rows[0][:2] == ["শর্টকাট", "কাজ"]:
                guide["shortcuts"] += [{"keys": r[0], "action": r[1]} for r in rows[1:] if len(r) >= 2 and r[0]]
    assert guide["labs"] and all(l["steps"] for l in guide["labs"]), path
    return guide


def parse_practice(path):
    """Tasks (steps, notes, completion check), extra record tables, self-check and homework."""
    pr = {"instructions": "", "tasks": [], "extras": [], "selfCheck": [], "homework": ""}
    section = None
    pending_title = None  # heading paragraph waiting for its table (extras)
    for kind, val in docx_blocks(path):
        if kind == "p":
            if re.match(r"^টাস্ক [০-৯\d]+:", val):
                section = "task"
                pr["tasks"].append({"title": val, "items": [], "done": ""})
            elif val == "নিজেকে যাচাই করুন":
                section = "self"
            elif val == "হোমওয়ার্ক":
                section = "homework"
            elif val.startswith("ট্রেইনারের মন্তব্য"):
                section = "skip"
            elif section == "task" and val.startswith("☐"):
                pr["tasks"][-1]["done"] = re.sub(r"^☐\s*(কাজ শেষ:)?\s*", "", val)
                section = "after_task"
            elif section == "task":
                m = STEP_RE.match(val)
                pr["tasks"][-1]["items"].append({"type": "step", "text": m.group(2).strip()} if m else {"type": "note", "text": val})
            elif section == "after_task":
                if pr["extras"] and pr["extras"][-1].get("rows") and not pending_title:
                    pr["extras"][-1]["note"] = val  # line under a record table, e.g. typing target
                else:
                    pending_title = val
        else:
            rows = val
            if section is None and len(rows) == 1 and len(rows[0]) == 1:
                pr["instructions"] = rows[0][0]
            elif section == "self":
                pr["selfCheck"] += [r[0] for r in rows[1:] if r and r[0]]
            elif section == "homework":
                pr["homework"] = " ".join(c for r in rows for c in r if c)
            elif section == "after_task":
                pr["extras"].append({"title": pending_title or "", "rows": rows})
                pending_title = None
    assert pr["tasks"], path
    return pr


SLIDES_DIR = os.path.join(os.path.dirname(os.path.abspath(out)), "slides", "basic-computer-7d")
materials = os.path.join(src, "Class Materials")
for n, mod in days.items():
    folder = next(d for d in os.listdir(materials) if d.startswith(f"Day {n} "))
    mod["guide"] = parse_guide(os.path.join(materials, folder, f"Day{n}_Guided_Practical_Guide.docx"))
    mod["practice"] = parse_practice(os.path.join(materials, folder, f"Day{n}_Self_Practice_Task_Sheet.docx"))
    slide_dir = os.path.join(SLIDES_DIR, f"day{n}")
    mod["slides"] = len([f for f in os.listdir(slide_dir) if f.endswith(".jpg")]) if os.path.isdir(slide_dir) else 0

course = {
    "slug": "basic-computer-7d",
    "title": "7 Days Basic Computer Course",
    "titleBn": "৭ দিনের বেসিক কম্পিউটার প্রশিক্ষণ",
    "modules": [days[n] for n in sorted(days)],
    "questions": questions,
}
assert len(course["modules"]) == 7, course["modules"]
with open(out, "w", encoding="utf8") as f:
    json.dump(course, f, ensure_ascii=False, indent=1)

from collections import Counter
print("modules:", [(d["day"], d["titleEn"], "slides", d["slides"], "labs", [len(l["steps"]) for l in d["guide"]["labs"]], "tasks", len(d["practice"]["tasks"]), "extras", len(d["practice"]["extras"]), "self", len(d["practice"]["selfCheck"])) for d in course["modules"]])
print("questions:", len(questions), Counter((q["day"], q["type"]) for q in questions))
print("mcq difficulty per day:", sorted(Counter((q["day"], q["difficulty"]) for q in questions if q["type"] == "mcq").items()))
