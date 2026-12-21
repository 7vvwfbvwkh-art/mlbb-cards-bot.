import re
TOK = re.compile(r'\s*(?:(--[^\n]*)|(\[\s*"((?:[^"\\]|\\.)*)"\s*\])|"((?:[^"\\]|\\.)*)"|(\{)|(\})|(=)|(,)|(;)|(-?\d+(?:\.\d+)?)|(true|false|nil)|(return)|([A-Za-z_][A-Za-z0-9_]*))', re.S)
def tokens(s):
    pos = 0
    while pos < len(s):
        m = TOK.match(s, pos)
        if not m:
            if s[pos:].strip() == "": return
            raise ValueError(s[pos:pos+80])
        pos = m.end()
        if m.group(1): continue
        if m.group(2) is not None: yield ("key", m.group(3))
        elif m.group(4) is not None: yield ("str", m.group(4).encode().decode('unicode_escape').encode('latin1').decode('utf8') if '\\' in m.group(4) else m.group(4))
        elif m.group(5): yield ("{",)
        elif m.group(6): yield ("}",)
        elif m.group(7): yield ("=",)
        elif m.group(8) or m.group(9): yield (",",)
        elif m.group(10): yield ("num", float(m.group(10)))
        elif m.group(11): yield ("lit", {"true": True, "false": False, "nil": None}[m.group(11)])
        elif m.group(12): continue
        elif m.group(13): yield ("name", m.group(13))
def parse(s):
    toks = list(tokens(s)); i = 0
    def val():
        nonlocal i
        t = toks[i]; i += 1
        if t[0] == "{":
            d = {}; arr = []
            while toks[i][0] != "}":
                if toks[i][0] in ("key", "name") and toks[i+1][0] == "=":
                    k = toks[i][1]; i += 2; d[k] = val()
                else:
                    arr.append(val())
                if toks[i][0] == ",": i += 1
            i += 1
            return d if d or not arr else arr
        if t[0] in ("str", "num", "lit"): return t[1]
        raise ValueError(t)
    return val()
