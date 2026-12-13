#!/usr/bin/env python3
"""Lightweight ADB UIAutomator helper for BaiShou Mobile real-device E2E tests."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


def adb(*args, check=True, capture=True):
    cmd = ["adb", *args]
    res = subprocess.run(cmd, check=check, capture_output=capture, text=True)
    return res.stdout if capture else ""


def dump_xml():
    adb("shell", "uiautomator", "dump", "/sdcard/ui_dump.xml")
    return adb("exec-out", "cat", "/sdcard/ui_dump.xml")


def parse_nodes(xml_text):
    root = ET.fromstring(xml_text)
    nodes = []
    for elem in root.iter("node"):
        bounds = elem.attrib.get("bounds", "")
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", bounds)
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        nodes.append(
            {
                "text": elem.attrib.get("text", ""),
                "desc": elem.attrib.get("content-desc", ""),
                "cls": elem.attrib.get("class", ""),
                "clickable": elem.attrib.get("clickable") == "true",
                "focused": elem.attrib.get("focused") == "true",
                "bounds": (x1, y1, x2, y2),
                "cx": (x1 + x2) // 2,
                "cy": (y1 + y2) // 2,
            }
        )
    return nodes


def print_tree():
    for n in parse_nodes(dump_xml()):
        if n["text"] or n["desc"] or "EditText" in n["cls"]:
            print(
                f"({n['cx']:4d},{n['cy']:4d}) [{n['bounds'][0]},{n['bounds'][1]}..{n['bounds'][2]},{n['bounds'][3]}] "
                f"cls={n['cls'].split('.')[-1]} click={int(n['clickable'])} text={n['text']!r} desc={n['desc']!r}"
            )


def find_node(pattern, exact=False):
    matches = []
    for n in parse_nodes(dump_xml()):
        for field in (n["text"], n["desc"]):
            if not field:
                continue
            if exact and field == pattern:
                matches.append(n)
                break
            if not exact and pattern in field:
                matches.append(n)
                break
    return matches


def tap_text(pattern, exact=False, index=0):
    matches = find_node(pattern, exact=exact)
    if not matches:
        raise SystemExit(f"NOT FOUND: {pattern!r}")
    node = matches[index]
    adb("shell", "input", "tap", str(node["cx"]), str(node["cy"]))
    print(f"Tapped {pattern!r} at ({node['cx']}, {node['cy']}) [text={node['text']!r} desc={node['desc']!r}]")


def tap_xy(x, y):
    adb("shell", "input", "tap", str(x), str(y))
    print(f"Tapped ({x}, {y})")


def escape_adb_text(text):
    safe = text.replace("%", "%s").replace(" ", "%s")
    for ch in ["&", "|", ";", "<", ">", "(", ")", "$", "`", "\\", '"', "'", "!"]:
        safe = safe.replace(ch, "\\" + ch)
    return safe


def is_ime_shown():
    out = adb("shell", "dumpsys", "input_method", check=False)
    return "mInputShown=true" in out


def hide_ime_if_shown():
    """Dismiss soft keyboard only when visible so Chinese IMEs (e.g. FlyIME) don't rewrite ASCII punctuation."""
    if is_ime_shown():
        adb("shell", "input", "keyevent", "4")
        time.sleep(0.35)
        return True
    return False


def type_text(text):
    adb("shell", "input", "text", escape_adb_text(text))
    print(f"Typed len={len(text)}")


def type_ascii(text):
    """Safely type ASCII (URLs, emails, passwords) without Chinese IME full-width punctuation conversion."""
    time.sleep(0.35)
    hide_ime_if_shown()
    adb("shell", "input", "text", escape_adb_text(text))
    print(f"Typed ascii len={len(text)}")


def type_email(email):
    """Safely type an email address without Chinese IME converting '.' to '。'."""
    type_ascii(email)


def clear_field(count=32):
    """Use MOVE_END + repeated DEL so MIUI/custom IMEs reliably clear the field."""
    keys = ["123"] + ["67"] * max(1, count)
    adb("shell", "input", "keyevent", *keys)
    print(f"Cleared field ({count} DEL)")


def screenshot(out_path):
    res = subprocess.run(["adb", "exec-out", "screencap", "-p"], check=True, capture_output=True)
    with open(out_path, "wb") as f:
        f.write(res.stdout)
    print(f"Saved screenshot to {out_path}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: adb-ui.py <dump|tap|xy|type|type-ascii|type-email|hide-ime|clear|shot|swipe> ...")
    cmd = sys.argv[1]
    if cmd == "dump":
        print_tree()
    elif cmd == "tap":
        exact = "--exact" in sys.argv
        idx = 0
        for a in sys.argv[3:]:
            if a.startswith("--index="):
                idx = int(a.split("=", 1)[1])
        tap_text(sys.argv[2], exact=exact, index=idx)
    elif cmd == "xy":
        tap_xy(int(sys.argv[2]), int(sys.argv[3]))
    elif cmd == "type":
        type_text(sys.argv[2])
    elif cmd == "type-ascii":
        type_ascii(sys.argv[2])
    elif cmd == "type-email":
        type_email(sys.argv[2])
    elif cmd == "hide-ime":
        print("Hidden IME" if hide_ime_if_shown() else "IME already hidden")
    elif cmd == "clear":
        clear_field(int(sys.argv[2]) if len(sys.argv) > 2 else 32)
    elif cmd == "shot":
        screenshot(sys.argv[2])
    elif cmd == "swipe":
        adb(
            "shell",
            "input",
            "swipe",
            sys.argv[2],
            sys.argv[3],
            sys.argv[4],
            sys.argv[5],
            sys.argv[6] if len(sys.argv) > 6 else "300",
        )
    else:
        raise SystemExit(f"Unknown cmd: {cmd}")
