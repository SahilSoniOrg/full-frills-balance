"""Summarize production source by surface. Run from the repository root."""
import csv
from pathlib import Path
import re
import subprocess
import sys
from collections import Counter, defaultdict

signals = {
    'await': r'\bawait\b',
    'observer_calls': r'\b(?:observe\w*|useObservable|subscribe|combineLatest)\s*\(',
    'collection_passes': r'\.(?:map|flatMap|filter|reduce|find|sort)\s*\(',
    'schedulers': r'\b(?:setTimeout|setInterval|requestAnimationFrame|runAfterInteractions)\s*\(',
    'lists': r'<(?:FlashList|SectionList|FlatList|ScrollView)\b',
}
totals = defaultdict(Counter)
paths = subprocess.check_output([
    'git', 'ls-files', '-co', '--exclude-standard', '-z', '--',
    'app', 'src', 'modules', 'android/app/src/main', 'ios',
]).decode().split('\0')
for name in sorted(set(paths)):
    path = Path(name)
    if path.suffix not in {'.ts', '.tsx', '.js', '.jsx', '.swift', '.kt', '.java', '.m', '.mm'}:
        continue
    if (not path.is_file() or re.search(r'(__tests__|__mocks__|/testing/|/mocks/|\.test\.|\.spec\.|/build/|/generated/|\.d\.ts$)',name)):
        continue
    depth = 3 if name.startswith(('src/features/', 'src/services/')) else 2
    area = '/'.join(path.parts[:min(depth, len(path.parts)-1)])
    code = path.read_text()
    totals[area].update(files=1, lines=len(code.splitlines()))
    for key, pattern in signals.items():
        totals[area][key] += len(re.findall(pattern, code))
writer = csv.writer(sys.stdout, lineterminator='\n')
writer.writerow(['area','files','lines',*signals])
for area, counts in sorted(totals.items()):
    writer.writerow([area,counts['files'],counts['lines'],*[counts[key] for key in signals]])
