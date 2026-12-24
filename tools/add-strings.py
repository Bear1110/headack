# 開發用：一次在四個語系檔加入（或覆寫）多個字串。
# 用法：python3 tools/add-strings.py strings.json
# strings.json：{ "key": { "en": "...", "zh-TW": "...", "zh-CN": "...", "ja": "..." }, ... }
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent / 'js' / 'locales'
data = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
for lang in ['en', 'zh-TW', 'zh-CN', 'ja']:
    p = root / f'{lang}.js'
    s = p.read_text(encoding='utf-8')
    for key, texts in data.items():
        value = texts[lang].replace('\\', '\\\\').replace("'", "\\'")
        line = f"  '{key}': '{value}',"
        pattern = re.compile(rf"^  '{re.escape(key)}': .*,$", re.M)
        if pattern.search(s):
            s = pattern.sub(lambda _: line, s, count=1)
        else:
            s = s.rstrip()
            assert s.endswith('};')
            s = s[:-2] + line + '\n};\n'
    p.write_text(s, encoding='utf-8')
