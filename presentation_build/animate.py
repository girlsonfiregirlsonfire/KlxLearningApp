"""Add a fade transition to every slide, and auto-playing fade-in animations per group.

Shapes named "A<n>_..." form group n. Groups play in order, one after the other, as soon as
the slide opens (no clicks needed). Usage: python animate.py in.pptx out.pptx
"""
import re
import sys
import zipfile

from lxml import etree

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}
P = "{%s}" % NS["p"]
FADE_MS = 450
START_DELAY_MS = 300


def build_timing(groups):
    ids = iter(range(3, 10_000))
    pars, bld = [], []
    t = START_DELAY_MS
    for _, members in groups:
        effects = []
        for k, (spid, tag) in enumerate(members):
            node = "afterEffect" if k == 0 else "withEffect"
            e_id, set_id, fx_id = next(ids), next(ids), next(ids)
            grp = ' grpId="0"' if tag == "sp" else ""
            effects.append(
                f'<p:par><p:cTn id="{e_id}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold"'
                f'{grp} nodeType="{node}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
                f'<p:set><p:cBhvr><p:cTn id="{set_id}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>'
                f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>'
                f'</p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>'
                f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{fx_id}" dur="{FADE_MS}"/>'
                f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>'
                f'</p:childTnLst></p:cTn></p:par>'
            )
            if tag == "sp":
                bld.append(f'<p:bldP spid="{spid}" grpId="0" animBg="1"/>')
        g_id = next(ids)
        pars.append(f'<p:par><p:cTn id="{g_id}" fill="hold"><p:stCondLst><p:cond delay="{t}"/></p:stCondLst>'
                    f'<p:childTnLst>{"".join(effects)}</p:childTnLst></p:cTn></p:par>')
        t += FADE_MS
    root_click = next(ids)
    return (
        f'<p:timing xmlns:p="{NS["p"]}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
        f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
        f'<p:par><p:cTn id="{root_click}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>'
        f'<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>{"".join(pars)}</p:childTnLst></p:cTn></p:par>'
        f'</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
        f'<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
        f'</p:childTnLst></p:cTn></p:par></p:tnLst>'
        + (f'<p:bldLst>{"".join(bld)}</p:bldLst>' if bld else "")
        + "</p:timing>"
    )


def process(xml: bytes) -> bytes:
    root = etree.fromstring(xml)
    tree = root.find("p:cSld/p:spTree", NS)
    groups = {}
    for el in tree:
        tag = etree.QName(el).localname
        if tag not in ("sp", "pic", "graphicFrame"):
            continue
        c = el.find(".//p:cNvPr", NS)
        m = re.match(r"A(\d+)_", c.get("name", ""))
        if not m:
            continue
        kind = "sp" if tag == "sp" else "other"
        if tag == "graphicFrame":
            continue  # charts stay visible: no build entry needed
        groups.setdefault(int(m.group(1)), []).append((c.get("id"), kind))
    for old in root.findall("p:transition", NS) + root.findall("p:timing", NS):
        root.remove(old)
    anchor = root.find("p:clrMapOvr", NS)
    idx = list(root).index(anchor) + 1 if anchor is not None else list(root).index(root.find("p:cSld", NS)) + 1
    trans = etree.fromstring(f'<p:transition xmlns:p="{NS["p"]}" spd="med"><p:fade/></p:transition>')
    root.insert(idx, trans)
    if groups:
        root.insert(idx + 1, etree.fromstring(build_timing(sorted(groups.items()))))
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def main(src: str, dst: str) -> None:
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if re.fullmatch(r"ppt/slides/slide\d+\.xml", item.filename):
                data = process(data)
            zout.writestr(item, data)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
